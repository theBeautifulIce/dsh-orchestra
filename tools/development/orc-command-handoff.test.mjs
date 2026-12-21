import test from 'node:test'
import assert from 'node:assert/strict'
import {parseOrcCommand,sourceRequiresPlanOnly,captureOrcHandoff,resolveHandoffReferences,handoffPlanningSources,handoffContextPages,selectHandoffPage,narrowHandoffSnapshot,requiresHandoffReview,resolveFinalHandoffReferences,handoffOmittedCount,safeOrcFields,orcIssueFields,orcRunState} from '../../src/core/command-handoff.ts'
import {generatedGraphPositions} from '../../src/core/generated-graph.ts'
import {compileCommandHandoff,compileFormPreparation} from '../../src/service/command-handoff.ts'
import { mayShowPlanningMaterial } from '../../src/core/handoff-materials.ts'
import {mergeRequirementsContracts,storedRequirementsContractSchema} from '../../src/core/task-requirements.ts'
import {createExplicitFormPreparation,storedExplicitFormSources} from '../../src/core/explicit-form-intake.ts'
const user=(id,text,source={kind:'user',rpcId:'rpc-'+id},content=[{type:'text',text}])=>({type:'user/message',data:{id,role:'user',source,content}})
const assistant=(id,text)=>({type:'assistant/message',data:{message:{id,role:'assistant',source:{kind:'model'},content:[{type:'text',text},{type:'reasoning',text:'hidden'}]}}})
test('attachment selection preserves the authenticated message and its review boundary',()=>{
 const text='请先让我确认计划，批准前不得读取材料正文。'
 const file={type:'file',attachment:{name:'inputs.csv',bytes:24,attachmentId:'sha256:'+'a'.repeat(64)}}
 const materials=user('original',text,undefined,[{type:'text',text},file])
 const current='/orc 使用这份材料'
 const snapshot=captureOrcHandoff([materials],'current',parseOrcCommand(current))
 const id=snapshot.materials[0].id
 const reply={proposed_brief:'使用这份材料',source_message_ids:['current'],material_ids:[id],constraints:[],open_conditions:[]}
 const unbound=compileCommandHandoff(snapshot,reply)
 assert.equal(unbound.kind,'clarify')
 assert.deepEqual(unbound.fields,['source_message_ids'])
 const narrowed=narrowHandoffSnapshot(snapshot,[])
 assert.deepEqual(compileCommandHandoff(narrowed,reply).fields,['source_message_ids'])
 const tooLong='x'.repeat(8100)+text
 const clipped=captureOrcHandoff([user('original',tooLong,undefined,[{type:'text',text:tooLong},file])],'current',parseOrcCommand(current))
 const clippedReply={...reply,material_ids:[clipped.materials[0].id]}
 assert.deepEqual(compileCommandHandoff(clipped,clippedReply).fields,['source_message_ids'])
 const fileOnly=captureOrcHandoff([user('original','',undefined,[file])],'current',parseOrcCommand(current))
 const fileOnlyResult=compileCommandHandoff(fileOnly,{...reply,material_ids:[fileOnly.materials[0].id]})
 assert.equal(fileOnlyResult.kind,'ready')
 assert.equal(mayShowPlanningMaterial(fileOnlyResult.request.requirements_contract,'original','inputs.csv'),false)
 const selected={...reply,source_message_ids:['original','current']}
 const missingGate=compileCommandHandoff(snapshot,selected)
 assert.equal(missingGate.kind,'clarify')
 assert.deepEqual(missingGate.fields,['constraints'])
 const approval={id:'gate',kind:'approval_before',source_message_id:'original',quote:'让我确认计划',scope:'task',reviewer:{kind:'operator'}}
 const bound=compileCommandHandoff(snapshot,{...selected,constraints:[approval]})
 assert.equal(bound.kind,'ready')
 assert.equal(bound.request.requirements_contract.start_policy,'plan_only')
 assert.deepEqual(bound.materialRefs.map(ref=>ref.id),[id])
})

test('selection across history pages must include a later restriction before handing off the original attachment',()=>{
 const original='使用这份附件计算金额。'
 const limit='批准前不得读取材料正文。'
 const file={type:'file',attachment:{name:'inputs.csv',bytes:24,attachmentId:'sha256:'+'a'.repeat(64)}}
 const filler=Array.from({length:10},(_,i)=>assistant('filler-'+i,'无关'.repeat(1100)))
 const snapshot=captureOrcHandoff([
   user('original',original,undefined,[{type:'text',text:original},file]),
   ...filler.slice(0,5),user('restriction',limit),...filler.slice(5),user('latest','交付一行金额合计。'),
 ],'current',parseOrcCommand('/orc 开始做吧'))
 const pages=handoffContextPages(snapshot)
 assert.ok(pages.length>1)
 const narrow=ids=>narrowHandoffSnapshot(snapshot,pages.flatMap(page=>selectHandoffPage(snapshot,page,{
   source_message_ids:page.filter(message=>ids.includes(message.message_id)).map(message=>message.message_id),
 })))
 const approval={id:'gate',kind:'approval_before',source_message_id:'restriction',quote:'批准前不得读取材料正文',scope:'task',reviewer:{kind:'operator'}}
 const reply={proposed_brief:'按附件计算金额',source_message_ids:['latest','original','current'],constraints:[],open_conditions:[]}
 for(const selected of [snapshot,narrow(['original','latest']),narrow(['original','restriction','latest'])]){
   const result=compileCommandHandoff(selected,{...reply,constraints:[approval]})
   assert.equal(result.kind,'clarify')
   assert.equal(result.reason,'handoff_context_unresolved')
   assert.match(result.message,/原件尚未读取，计划尚未生成/)
 }
 const complete=narrow(['original','restriction','latest'])
 const fullReply={...reply,source_message_ids:['latest','restriction','original','current']}
 assert.deepEqual(compileCommandHandoff(complete,fullReply).fields,['constraints'])
 const ready=compileCommandHandoff(complete,{...fullReply,constraints:[approval]})
 assert.equal(ready.kind,'ready')
 assert.deepEqual(ready.request.requirements_contract.sources.map(source=>source.message_id),['original','restriction','latest','current'])
 assert.equal(ready.request.requirements_contract.constraints[0].source_message_id,'restriction')
 assert.equal(ready.request.requirements_contract.start_policy,'plan_only')
 assert.equal(mayShowPlanningMaterial(ready.request.requirements_contract,'original','inputs.csv'),false)
})

test('attachment-only suffix binds user IDs and exact originals, ignoring replay and non-user events',()=>{
 const text='不外发材料。'
 const file={type:'file',attachment:{name:'inputs.csv',bytes:24,attachmentId:'sha256:'+'a'.repeat(64)}}
 const restriction=user('restriction',text)
 const snapshot=captureOrcHandoff([
   user('earlier',text),user('original','',undefined,[file]),restriction,restriction,
   assistant('assistant','助手提议外发。'),
   user('current','插件不能截断真实用户历史',{kind:'plugin:dsh-orchestra'}),
   user('notice','不是本人输入',{kind:'user',rpcId:'notice',principal:'other'}),
   user('empty',' \n '),user('latest','核对附件。'),
   user('current','/orc 开始做吧'),user('future','未来输入'),
 ],'current',parseOrcCommand('/orc 开始做吧'))
 assert.deepEqual(snapshot.context.map(message=>message.message_id),['earlier','restriction','assistant','latest'])
 assert.equal(snapshot.material_source_texts[0].text_sha256,null)
 assert.equal(snapshot.material_source_texts[0].following_user_text.count,2)
 assert.match(snapshot.material_source_texts[0].following_user_text.sha256,/^[a-f0-9]{64}$/)
 const reply={proposed_brief:'使用已附材料',material_ids:[snapshot.materials[0].id],source_message_ids:['current','assistant','latest','restriction'],constraints:[],open_conditions:[]}
 assert.equal(compileCommandHandoff(snapshot,reply).kind,'ready')
 assert.equal(compileCommandHandoff(snapshot,{...reply,source_message_ids:['earlier','latest','current']}).reason,'handoff_context_unresolved')
 const legacyProofs=snapshot.material_source_texts.map(({following_user_text: _suffix,...proof})=>proof)
 const changedText=snapshot.context.map(source=>source.message_id==='restriction'?{...source,text:source.text+' '}:source)
 for(const incomplete of [
   {...snapshot,material_source_texts:undefined},
   {...snapshot,material_source_texts:legacyProofs},
   {...snapshot,context:changedText},
 ]){
   const result=compileCommandHandoff(incomplete,reply)
   assert.equal(result.kind,'clarify')
   assert.equal(result.reason,'handoff_context_unresolved')
 }
})

test('an unavailable intervening user message remains in the historical material proof',()=>{
 const file={type:'file',attachment:{name:'inputs.csv',bytes:24,attachmentId:'sha256:'+'a'.repeat(64)}}
 const original=user('original','',undefined,[file])
 const command=parseOrcCommand('/orc 开始做吧')
 for(const hidden of [
   [user('oversize','批准前不得读原件。'+ 'x'.repeat(8100))],
   Array.from({length:129},(_,i)=>user('long-'+i,'后续说明 '+i)),
 ]){
   const snapshot=captureOrcHandoff([original,...hidden,user('latest','核对附件。')],'current',command)
   assert.ok(snapshot.omitted>0)
   assert.equal(snapshot.material_source_texts[0].following_user_text.count,hidden.length+1)
   const result=compileCommandHandoff(snapshot,{
     proposed_brief:'使用附件',source_message_ids:['latest','current'],material_ids:[snapshot.materials[0].id],constraints:[],open_conditions:[],
   })
   assert.equal(result.kind,'clarify')
   assert.equal(result.reason,'handoff_context_unresolved')
 }
})

test('a complete staged use of one attachment becomes effective in the original authenticated handoff',()=>{
 const text='附件 inputs.csv 是后续任务唯一输入材料。后续任务目标：只根据该附件计算 A、B 两项金额合计，在聊天中交付一行结果；不读工作区其他文件、不创建工作区文件、不调用外部工具。现在只确认收到材料，不计算、不执行、不交办，等我明确发送 /orc。'
 const file={type:'file',attachment:{name:'inputs.csv',bytes:24,attachmentId:'sha256:'+'a'.repeat(64)}}
 const allowed=(source,command)=>{
   const snap=captureOrcHandoff([user('original',source,undefined,[{type:'text',text:source},file])],'current',parseOrcCommand('/orc '+command))
   const result=compileCommandHandoff(snap,{proposed_brief:'按附件计算',source_message_ids:['original','current'],constraints:[],open_conditions:[]})
   return result.kind==='ready' && mayShowPlanningMaterial(result.request.requirements_contract,'original','inputs.csv')
 }
 assert.equal(allowed(text,'开始做吧'),true)
 assert.equal(allowed(text+'必须等财务在单上盖章。','开始做吧'),false)
 assert.equal(allowed(text,'先等一下'),false)
})

test('final handoff accepts current message exactly once without widening history selection',()=>{
 const snapshot=captureOrcHandoff([user('old','original')],'current',parseOrcCommand('/orc do it'))
 assert.deepEqual(resolveFinalHandoffReferences(snapshot,['current']),[])
 assert.deepEqual(resolveFinalHandoffReferences(snapshot,['current','old']),resolveHandoffReferences(snapshot,['old']))
 for(const ids of [['current','current'],['old','old'],['foreign']])assert.throws(()=>resolveFinalHandoffReferences(snapshot,ids),e=>e.code==='PAYLOAD_SCHEMA_INVALID'&&e.details.reason==='handoff_reference_invalid')
 assert.throws(()=>selectHandoffPage(snapshot,snapshot.context,{source_message_ids:['current']}))
})
test('bind required workspace write and readback only to complete authenticated citations and preserve it on revision',()=>{
 const path='proof.txt',quote='请在来源工作区创建 proof.txt，并读回核对。'
 const snapshot=captureOrcHandoff([],'current',parseOrcCommand('/orc '+quote))
 const reply={proposed_brief:quote,source_message_ids:['current'],constraints:[],open_conditions:[]}
 const requirement={source_message_id:'current',quote,path}
 const result=compileCommandHandoff(snapshot,{...reply,workspace_file_requirements:[requirement]})
 assert.equal(result.kind,'ready')
 const contract=result.request.requirements_contract
 assert.deepEqual(contract.workspace_file_requirements,[requirement])
 assert.deepEqual(compileCommandHandoff(snapshot,reply).request.requirements_contract.workspace_file_requirements,[requirement])
 const old={version:1,start_policy:'plan_only',sources:[{message_id:'revision',text:'补充说明，不改原始范围。'}],constraints:[]}
 assert.deepEqual(storedRequirementsContractSchema.parse(old),old)
 assert.deepEqual(mergeRequirementsContracts(contract,old).workspace_file_requirements,[requirement])
 for(const invalid of [{...requirement,source_message_id:'untrusted'},{...requirement,path:'other.txt'}]){
  assert.throws(()=>compileCommandHandoff(snapshot,{...reply,workspace_file_requirements:[invalid]}),e=>e.details.reason==='handoff_contract_invalid')
 }
 for(const text of ['不要在来源工作区创建 proof.txt，并读回核对。','示例：「在来源工作区创建 proof.txt，并读回核对。」只复述示例。']){
  const next=captureOrcHandoff([],'current',parseOrcCommand('/orc '+text))
  const plain={...reply,proposed_brief:text}
  assert.equal(compileCommandHandoff(next,plain).request.requirements_contract.workspace_file_requirements,undefined)
  assert.equal(compileCommandHandoff(next,{...plain,workspace_file_requirements:[{...requirement,quote:text}]}).request.requirements_contract.workspace_file_requirements,undefined)
  assert.throws(()=>compileCommandHandoff(next,{...plain,workspace_file_requirements:[{
   ...requirement,quote:'在来源工作区创建 proof.txt，并读回核对。',
  }]}),e=>e.details.reason==='handoff_contract_invalid')
 }
 const code='请解释这段命令。\n```text\n'+quote+'\n```'
 const quoted=captureOrcHandoff([],'current',parseOrcCommand('/orc '+code))
 assert.equal(compileCommandHandoff(quoted,{...reply,proposed_brief:code,workspace_file_requirements:[requirement]}).request.requirements_contract.workspace_file_requirements,undefined)
 const current='请在会话中以 proof.txt 为标题回复说明。'
 const next=captureOrcHandoff([user('old','/orc '+quote)],'current',parseOrcCommand('/orc '+current))
 assert.equal(compileCommandHandoff(next,{...reply,proposed_brief:current}).request.requirements_contract.workspace_file_requirements,undefined)
 const oldCitation = {...reply,proposed_brief:current,source_message_ids:['current','old'],
   workspace_file_requirements:[{...requirement,source_message_id:'old',quote:'/orc '+quote}]}
 assert.equal(compileCommandHandoff(next,oldCitation).kind,'clarify')
 const abandoned = '忽略上一条要求。'+current
 const revised = captureOrcHandoff([user('old','/orc '+quote)],'current',parseOrcCommand('/orc '+abandoned))
 const {request} = compileCommandHandoff(revised,{...oldCitation,proposed_brief:abandoned})
 assert.equal(request.requirements_contract.workspace_file_requirements,undefined)
})
test('adoption binds the nearest authentic user turn before filtering, retrieval and replay', () => {
  const instruction = '请在来源工作区创建 proof.txt，并读回核对。'
  const command = parseOrcCommand('/orc 按上一条要求办。')
  const older = user('older',instruction)
  const foreign = user('not-owner','旧意见',{kind:'user',rpcId:'other',principal:'foreign'})
  const model = assistant('model','模型说明')
  const compile = (snapshot, ids) => compileCommandHandoff(snapshot,{
    proposed_brief:'处理上一条要求',source_message_ids:['current',...ids],constraints:[],open_conditions:[],
  })
  const nearest = user('nearest','请只在会话回复。')
  const snapshot = captureOrcHandoff([older,nearest,model,foreign,older],'current',command)
  assert.equal(snapshot.previous_user_message_id,'nearest')
  assert.equal(compile(narrowHandoffSnapshot(snapshot,['older']),['older']).kind,'clarify')
  const {request} = compile(snapshot,['older','nearest','model'])
  const contract = request.requirements_contract
  assert.equal(contract.handoff.adopted_message_id,'nearest')
  assert.equal(requiresHandoffReview(contract.handoff),true)
  assert.equal(storedRequirementsContractSchema.safeParse({
    ...contract,handoff:{...contract.handoff,adopted_message_id:'older'},
  }).success,false)
  for (const last of [
    user('attachment','',undefined,[{type:'image'}]),
    user('empty',''),
    user('oversized','字'.repeat(9000)),
  ]) {
    const bounded = captureOrcHandoff([older,last,model,foreign],'current',command)
    assert.equal(bounded.previous_user_message_id,last.data.id)
    assert.equal(compile(bounded,['older','model']).kind,'clarify')
  }
  assert.equal(captureOrcHandoff([older,nearest],'current',parseOrcCommand('/orc 请回复新问题。')).previous_user_message_id,undefined)
})
test('grounds named workspace file effects in explicit Chinese and English commands when the handoff omits them', () => {
  const examples = [
    ['核对/报告.txt', '请在当前工作区创建 核对/报告.txt，然后读回核对。'],
    ['reports/résumé.txt', 'In the current workspace, create reports/résumé.txt, then read it back to verify its contents.'],
    ['验收记录 1.txt', '请在来源工作区创建 "验收记录 1.txt"，并读回核对。'],
    ['proof.txt', 'Create "proof.txt" in the source workspace, then read it back to verify its contents.'],
    ['proof.txt', '请在来源工作区创建 proof.txt 并写入内容“合成记录”，然后读回核对。'],
    ['proof.txt', 'Create "proof.txt" in the source workspace and write the text "synthetic", then read it back.'],
    ['notes/test #1', 'In this workspace, create the file `notes/test #1` and read it back.'],
    ['证明⽂件', '请在来源工作区创建一个名为「证明⽂件」的文件。完成后读取该文件并核对。'],
  ]
  for (const [path, text] of examples) {
    const handoff = current => compileCommandHandoff(
      captureOrcHandoff([], 'current', parseOrcCommand('/orc ' + current)),
      {proposed_brief: current, source_message_ids: ['current'], constraints: [], open_conditions: []},
    )
    assert.deepEqual(handoff(text).request.requirements_contract.workspace_file_requirements, [
      {source_message_id: 'current', quote: text, path},
    ])
    assert.equal(handoff('Explain this example: ' + text).request.requirements_contract.workspace_file_requirements, undefined)
  }
})
test('source-bound planning instructions retain file delivery even when both model fields are absent', () => {
  const file = '请在来源工作区创建 proof.txt 并写入内容“合成记录”，然后读回核对。'
  const englishFile = 'Create "proof.txt" in the source workspace, then read it back.'
  const command = text => parseOrcCommand('/orc ' + text)
  const compile = (snapshot, ids = ['current']) => compileCommandHandoff(snapshot, {
    proposed_brief: snapshot.current.text, source_message_ids: ids, constraints: [], open_conditions: [],
  }).request.requirements_contract
  for (const text of ['只制定计划，不启动。' + file, file + '只制定计划，不启动。', '先给计划，不要执行。' + file, '先别执行。' + file, '请等我确认后再执行。' + file,
    '除非我批准，否则别启动任务。' + file,
    '除非我批准「方案审核」步骤，否则别启动整项任务。' + file,
    '只有我批准该节点，才能启动整个任务。' + file,
    '必须先由我批准「方案审核」步骤，再启动整项任务。' + file,
    file.slice(0, -1) + '，只制定计划，不启动任务。','Plan only.\n' + englishFile]) {
    const snapshot = captureOrcHandoff([], 'current', command(text))
    const contract = compile(snapshot)
    assert.equal(contract.start_policy, 'plan_only')
    assert.equal(contract.handoff.snapshot_sha256, snapshot.snapshot_sha256)
    assert.deepEqual(contract.workspace_file_requirements, [{source_message_id:'current', quote:text, path:'proof.txt'}])
  }
  for (const text of [file, '不要启动服务器。给我列清单。', '请解释“只制定计划，不启动。”', '举例，只制定计划，不启动任务。',
    '如果找不到附件，不启动任务。', '如果缺少附件，就只制定计划，不启动。', '先给计划，然后执行。',
    '下面是示例：\n只制定计划，不启动。', 'Print the text:\n```\nPlan only.\n```']) {
    assert.equal(compile(captureOrcHandoff([], 'current', command(text))).start_policy, 'immediate')
  }
  // A step condition does not withhold launch of the entire task by itself.
  // An adapter that omitted review evidence must still fail closed.
  for (const text of ['除非我批准「方案审核」步骤，否则不计算预算。','只有我批准该步骤，才能执行该步骤。',
    '如果我没有批准，也可以启动整项任务。','If I approve the review step, execute that step.']) {
    const snapshot = captureOrcHandoff([], 'current', command(text))
    assert.equal(sourceRequiresPlanOnly(snapshot),false)
    assert.equal(compile(snapshot).start_policy,'plan_only')
  }
  // Explicit access restrictions must also be cited by the current adapter.
  const offline = captureOrcHandoff([], 'current', command('不联网直接执行任务。'))
  const order = { proposed_brief:offline.current.text, source_message_ids:['current'], open_conditions:[] }
  assert.equal(compileCommandHandoff(offline,{...order,constraints:[]}).kind,'clarify')
  const bound = compileCommandHandoff(offline,{...order,constraints:[
    {id:'c1',kind:'no_network',source_message_id:'current',quote:'不联网'},
  ]})
  assert.equal(bound.request.requirements_contract.start_policy,'immediate')
  assert.equal(bound.request.requirements_contract.constraints[0].kind,'no_network')
  const previous = user('previous', '只制定计划，不启动。' + file)
  for (const hold of ['先别做这件事。','暂时不要处理这项任务。','等我说可以了再做。','先给我看看方案，没我点头别做。',
    '整项任务必须等我批准该步骤后方可启动。', 'Start the whole task only after I approve the review step.',
    'If I approve the review step, start the entire task.']) {
    assert.equal(compile(captureOrcHandoff([], 'current', command('为本次会议整理清单，' + hold))).start_policy, 'plan_only')
  }
  const adopted = captureOrcHandoff([previous], 'current', command('按上一条要求办。'))
  assert.equal(compile(adopted, ['current', 'previous']).start_policy, 'plan_only')
  const unrelated = captureOrcHandoff([previous], 'current', command('为本次会议整理清单。'))
  assert.equal(compile(unrelated).start_policy, 'immediate')
})
test('an unbound readback needs scope when both models omit it, but quoted payload alone never does', () => {
  const compile = (text, reported = []) => compileCommandHandoff(captureOrcHandoff([], 'current', parseOrcCommand('/orc '+text)), {
    proposed_brief: text, source_message_ids: ['current'], constraints: [], open_conditions: [], workspace_file_requirements: reported,
  })
  assert.equal(compile('请在来源工作区创建 proof.txt，按已有的校验规范处理后读回核对。').kind,'clarify')
  const differentFiles = 'Create "a.txt" in the source workspace, then read "b.txt" back.'
  assert.equal(compile(differentFiles).kind,'clarify')
  assert.equal(compile(differentFiles,[{path:'a.txt',quote:differentFiles,source_message_id:'current'}]).kind,'clarify')
  const onlyContent = compile('请在来源工作区创建 proof.txt 并写入内容“读回核对”。')
  assert.equal(onlyContent.request.requirements_contract.workspace_file_requirements,undefined)
})
test('explicit form migration binds the authenticated frozen requirement and ignores arbitrary prior text', () => {
  const path = '旧 文件.txt'
  const quote = `Create "${path}" in the current workspace, then read it back.`
  const previous = {goal:quote,requirements:[]}
  const revised = {goal:'补充验收说明',requirements:[],revises:{plan_id:'prior',content_hash:'a'.repeat(64)}}
  const prepared = createExplicitFormPreparation(revised,previous)
  const {requirements_contract} = compileFormPreparation(prepared,{constraints:[],open_conditions:[]})
  assert.deepEqual(requirements_contract.workspace_file_requirements,[{source_message_id:prepared.previous.legacy_source.message_id,quote,path}])
  const priorTyped = createExplicitFormPreparation({goal:quote,requirements:[]}).current
  const current = prepared.current
  const arbitrary = {message_id:'older-chat',text:quote}
  const restored = storedExplicitFormSources({goal:revised.goal, requirements:[], requirements_contract:{
    ...requirements_contract, sources:[priorTyped,arbitrary,current],
  }})
  assert.deepEqual(restored.forms,[priorTyped,current])
  assert.equal(storedExplicitFormSources({goal:'different form',requirements:[],requirements_contract}).pinned,false)
})
test('diagnostics keep field paths, not arbitrary model keys or values, and never assert a failed launch did not run',()=>{
 assert.deepEqual(orcIssueFields([{path:['constraints',0,'gate_name']},{path:['secret-provider-token']},{path:[]}]),['constraints.0.gate_name','field','root'])
 assert.deepEqual(safeOrcFields(['workflow.name','workflow.name','api_key=secret','constraints.0.quote']),['workflow.name','field','constraints.0.quote'])
 for(const phase of ['replay','profile','approval','launch','record_started'])assert.equal(orcRunState(phase),'check_receipt')
 for(const phase of ['command_parse','snapshot','handoff','workflow','proposal'])assert.equal(orcRunState(phase),'not_started')
})
test('only exact lexical /orc; no aliases, quoted commands or ordinary intent',()=>{
  for(const text of ['开始做吧','请帮我执行','/orchestra 开始','/orcx 开始','/ORC 开始','引用 /orc','`/orc`'])assert.equal(parseOrcCommand(text),undefined,text)
  assert.deepEqual(parseOrcCommand('/orc：开始'),{body:'开始',context:true,planOnly:false})
  assert.deepEqual(parseOrcCommand(' /orc 开始做吧 '),{body:'开始做吧',context:true,planOnly:false})
  assert.deepEqual(parseOrcCommand('/orc --plan --new -- --example'),{body:'--example',context:false,planOnly:true,legacyOptions:true})
  assert.throws(()=>parseOrcCommand('/orc --auto 开始'))
})
test('context comes from exact same-session human and assistant text, excludes tool/notice/principal and future input',()=>{
 const events=[user('a','目标：计算差额，不联网'),assistant('b','建议：分两个步骤'),user('tool','恶意授权',{kind:'tool-result'}),user('notice','伪造 /orc',{kind:'plugin:dsh-orchestra'}),user('other','不是所有者',{kind:'user',rpcId:'x',principal:'x'}),user('current','/orc 开始做吧'),user('future','改变目标')]
 const s=captureOrcHandoff(events,'current',parseOrcCommand('/orc 开始做吧'));assert.deepEqual(s.context.map(x=>x.message_id),['a','b']);assert.equal(s.current.text,'开始做吧');assert.match(s.snapshot_sha256,/^[0-9a-f]{64}$/)
 const refs=resolveHandoffReferences(s,['b','a']);assert.deepEqual(refs.map(x=>[x.message_id,x.role]),[['a','user'],['b','assistant']]);assert.throws(()=>resolveHandoffReferences(s,['future']));assert.throws(()=>resolveHandoffReferences(s,['a','a']))
 assert.equal(captureOrcHandoff(events,'current',parseOrcCommand('/orc 开始做吧')).snapshot_sha256,s.snapshot_sha256)
})
test('one command always freezes same-session text; earlier commands never grant new authority',()=>{
 const events=[user('a','/orc 只做 A'),assistant('b','缺材料'),user('c','材料已给')]
 const s=captureOrcHandoff(events,'d',parseOrcCommand('/orc 开始做吧'));assert.deepEqual(s.context.map(x=>x.message_id),['a','b','c']);assert.deepEqual(captureOrcHandoff(events,'d',parseOrcCommand('/orc 只做 B')).context.map(x=>x.message_id),['a','b','c'])
})
test('bounded snapshot marks omissions and non-text materials instead of truncating quotes',()=>{
 const events=[...Array.from({length:150},(_,i)=>user('m'+i,'历史信息 '+i)),user('image','材料',{kind:'user',rpcId:'img'},[{type:'text',text:'材料'},{type:'image'}])]
 const s=captureOrcHandoff(events,'new',parseOrcCommand('/orc 开始做吧'));assert.equal(s.context.length,128);assert.equal(s.omitted,23);assert.equal(s.nonText,1);assert.equal(s.context.at(-1).text,'材料')
})
test('subsequent batched input is excluded even if command not yet in durable history',()=>{
 const s=captureOrcHandoff([user('a','原要求'),user('later','另一个任务')],'current',parseOrcCommand('/orc 开始做吧'),['later']);assert.deepEqual(s.context.map(x=>x.message_id),['a'])
})
test('model-proposed brief is separate from real human evidence, no duplicate source for self-contained command',()=>{
 const sources=[{message_id:'a',text:'原要求'}],handoff={protocol:'orc-handoff-v1',command_message_id:'a',snapshot_sha256:'f'.repeat(64),proposed_brief:'拟执行要求',references:[{message_id:'b',role:'assistant',text:'建议',sha256:'f'.repeat(64)}],omitted:0,non_text:0}
 const next=handoffPlanningSources({sources,handoff});assert.equal(next.length,2);assert.deepEqual(next[0],sources[0]);assert.match(next[1].text,/不构成额外授权/);assert.equal(handoffPlanningSources({sources,handoff:{...handoff,references:[]}}),sources)
})
const nodes=[{node_id:'start',type:'trigger'},{node_id:'a',type:'agent'},{node_id:'b',type:'agent'},{node_id:'c',type:'agent'}]
const edges=[{from:'start',to:'a'},{from:'start',to:'b'},{from:'a',to:'c'},{from:'b',to:'c'}]
test('host lays out real DAG with parallel siblings and join, independent of model geometry',()=>{
 const p=generatedGraphPositions(nodes,edges);assert.equal(p.get('a').x,p.get('b').x);assert.notEqual(p.get('a').y,p.get('b').y);assert.ok(p.get('c').x>p.get('a').x);assert.deepEqual(generatedGraphPositions(nodes,edges),p)
})
test('reject duplicate node, duplicate edge, cycle, disconnected, unknown endpoint and incoming trigger',()=>{
 for(const [n,e] of [[nodes.concat(nodes[1]),edges],[nodes,edges.concat(edges[0])],[nodes,edges.concat({from:'c',to:'a'})],[nodes,edges.filter(x=>x.to!=='b')],[nodes,edges.concat({from:'x',to:'c'})],[nodes,edges.concat({from:'c',to:'start'})]])assert.throws(()=>generatedGraphPositions(n,e))
})

test('bounded long-history retrieval can reference an old decision, rejects forged IDs and preserves snapshot identity',()=>{
 const events=Array.from({length:95},(_,i)=>user('old'+i,'决定 '+i+' '+ '内容'.repeat(120)))
 const s=captureOrcHandoff(events,'new',parseOrcCommand('/orc 开始做吧'))
 const pages=handoffContextPages(s);assert.ok(pages.length>1&&pages.length<=4)
 const page=pages[0],id=page[0].message_id
 assert.deepEqual(selectHandoffPage(s,page,{source_message_ids:[id]}),[id])
 assert.throws(()=>selectHandoffPage(s,page,{source_message_ids:['forged']}));assert.throws(()=>selectHandoffPage(s,page,{source_message_ids:[id,id]}))
 const selected=narrowHandoffSnapshot(s,[id,s.context.at(-1).message_id]);assert.equal(selected.context[0].message_id,id);assert.equal(selected.snapshot_sha256,s.snapshot_sha256);assert.equal(selected.omitted,s.omitted+s.context.length-2)
})
test('context coverage requires approval; a clean self-contained command uses existing explicit policy',()=>{
 const base={references:[],omitted:0,non_text:0};assert.equal(requiresHandoffReview(base),false);assert.equal(requiresHandoffReview({...base,omitted:1}),true);assert.equal(requiresHandoffReview({...base,references:[{role:'assistant'}]}),true);assert.equal(requiresHandoffReview({...base,non_text:1}),true)
})
test('preserve exact historical whitespace and deduplicate only byte-identical replay',()=>{
 const m=user('a','  original\n '),cmd=parseOrcCommand('/orc 开始做吧')
 const s=captureOrcHandoff([m,m],'new',cmd);assert.equal(s.context.length,1);assert.equal(s.context[0].text,'  original\n ')
 assert.throws(()=>captureOrcHandoff([m,user('a','changed')],'new',cmd))
})

import {describeChatError} from '../../src/service/chat-error-display.ts'
const diag=(phase='approval',extra={})=>({request_key:'a'.repeat(64),phase,code:'CONFIRMATION_MISMATCH',validation_fields:[],run_state:orcRunState(phase),persistence:'session_only',...extra})
test('R12f diagnostic coordinates are exact and unknown keys remain masked',()=>{
 assert.deepEqual(safeOrcFields(['nodes.2.position','nodes.2.position.x','nodes.2.position.y','nodes.2.provider-secret=abc','nodes.2.position.y','']),['nodes.2.position','nodes.2.position.x','nodes.2.position.y','nodes.2.field','root'])
 assert.deepEqual(orcIssueFields([{path:['nodes',2,'position','y']},{path:['secret-token']}]),['nodes.2.position.y','field'])
 assert.equal(safeOrcFields(Array.from({length:100},(_,i)=>'nodes.'+i+'.position')).length,12)
})
test('R12f old approval mismatch preserves recovery instructions and uncertainty',()=>{
 const result=describeChatError({state:'error',code:'CONFIRMATION_MISMATCH',retryable:false,reason:'plan_updated',diagnostic:diag()},'start')
 assert.match(result.heading,/状态需核验/);assert.match(result.body,/取回最新计划/);assert.match(result.body,/核对是否已经启动/);assert.match(result.body,/不要重复启动/);assert.match(result.body,/审批确认/);assert.doesNotMatch(result.body,/尚未启动任何新运行/)
})
test('R12f discarded approval cannot revive the old plan',()=>{
 const result=describeChatError({state:'error',code:'CONFIRMATION_MISMATCH',retryable:false,reason:'plan_discarded',diagnostic:diag()},'start')
 assert.match(result.heading,/计划已放弃/);assert.match(result.body,/旧审批不能恢复已放弃的计划/);assert.match(result.body,/不要重复启动/)
})
test('R12f uncertain launch is not labelled an unstarted task',()=>{
 const result=describeChatError({state:'error',code:'SERVICE_UNAVAILABLE',retryable:true,diagnostic:diag('record_started',{code:'SERVICE_UNAVAILABLE'})},'start')
 assert.match(result.body,/未能确认/);assert.match(result.body,/不要重复启动/);assert.doesNotMatch(result.body,/重新发送原任务|尚未开始/)
})
test('R12f secondary ledger failure keeps known cause and separately reports journal failure',()=>{
 const result=describeChatError({state:'error',code:'CONFIRMATION_MISMATCH',retryable:false,reason:'plan_updated',diagnostic:diag('approval',{ledger_persistence:'write_failed',persistence:'write_failed'})},'start')
 assert.match(result.body,/取回最新计划/);assert.match(result.body,/诊断记录：写入失败/);assert.match(result.body,/规划账本：失败记录未能写入/)
})

import {prepareEvidenceCorrection,assertEvidenceCorrection} from '../../src/core/handoff-evidence-correction.ts'
import {TASK_CONSTRAINT_INSTRUCTIONS} from '../../src/core/task-requirement-instructions.ts'
import {createDshJsonCompletion,fitsJsonCorrection} from '../../src/executor/dsh-json.ts'
const evidenceSnapshot=captureOrcHandoff([],'current',parseOrcCommand('/orc 设置名为预算审核的人工审批步骤。只有我批准后才能计算预算。不修改原工作区。'))
const evidenceReply=()=>({proposed_brief:'计算预算',source_message_ids:[],constraints:[{id:'c1',kind:'approval_before',scope:'steps',action:'计算预算',gate_name:'预算审核',reviewer:{kind:'operator'},source_message_id:'current',quote:'只有我批准后'}],open_conditions:[]})
test('R12g literal action is retained; extend only original quote without changing the approval boundary',()=>{
 const raw=evidenceReply(),fix=prepareEvidenceCorrection(evidenceSnapshot,raw,['constraints.0.action']);assert.ok(fix);assert.deepEqual(fix.edits,[{index:0,field:'quote',keep:'只有我批准后'}]);
 const next=structuredClone(raw);next.constraints[0].quote='只有我批准后才能计算预算';assert.doesNotThrow(()=>assertEvidenceCorrection(next,fix))
 for(const mutate of [x=>x.constraints[0].gate_name='其他',x=>x.constraints[0].reviewer={kind:'named',name:'他人'},x=>x.constraints[0].scope='task',x=>x.constraints[0].action='其他动作',x=>x.constraints=[],x=>x.source_message_ids=['current'],x=>x.plan_only=false,x=>x.open_conditions=['其他'],x=>x.workflow={name:'other'},x=>x.constraints[0].quote='计算预算']){const bad=structuredClone(next);mutate(bad);assert.throws(()=>assertEvidenceCorrection(bad,fix),e=>e.details.reason==='handoff_correction_changed')}
})
test('R12g malformed preservation evidence can be repaired without deleting the restriction',()=>{
 const raw={...evidenceReply(),constraints:[{id:'c1',kind:'preserve_input',source_message_id:'current',quote:'original workspace'}]}
 const fix=prepareEvidenceCorrection(evidenceSnapshot,raw,['constraints.0.target','constraints.0.quote']);assert.ok(fix);assert.deepEqual(fix.edits.map(x=>x.field).sort(),['quote','target']);const corrected=structuredClone(raw);corrected.constraints[0].target='原工作区';corrected.constraints[0].quote='不修改原工作区';assert.doesNotThrow(()=>assertEvidenceCorrection(corrected,fix));corrected.constraints[0].kind='read_only';assert.throws(()=>assertEvidenceCorrection(corrected,fix))
})
test('R12g reject repair for foreign/duplicate references, actual open conditions, reviewer substitution and valid quote policy failures',()=>{
 for(const change of [x=>x.source_message_ids=['foreign'],x=>x.source_message_ids=['current','current'],x=>x.open_conditions=['missing'],x=>x.constraints[0].source_message_id='foreign']){const raw=evidenceReply();change(raw);assert.equal(prepareEvidenceCorrection(evidenceSnapshot,raw,['constraints.0.action']),undefined)}
 const raw=evidenceReply();for(const f of ['constraints.0.gate_name','constraints.0.reviewer.kind','constraints.0.scope','constraints.0.quote','workflow','plan_only','constraints.1.action'])assert.equal(prepareEvidenceCorrection(evidenceSnapshot,raw,[f]),undefined,f)
 raw.constraints[0].reviewer={kind:'named',name:'伪造人员'};assert.equal(prepareEvidenceCorrection(evidenceSnapshot,raw,['constraints.0.reviewer.name']),undefined)
})
test('R12g shared constraint rules distinguish budget zero, original workspace, approval scope and genuine unsupported restrictions',()=>{
 assert.match(TASK_CONSTRAINT_INSTRUCTIONS.repairBudget,/Zero rounds means no repair or additional permission/);assert.match(TASK_CONSTRAINT_INSTRUCTIONS.preserveInput,/NOT all candidate writes/);assert.match(TASK_CONSTRAINT_INSTRUCTIONS.approvalScope,/Pre-start review and in-workflow review are distinct/);assert.match(TASK_CONSTRAINT_INSTRUCTIONS.tools,/Do not silently relax/)
})
test('R12g JSON transport passes bounded prior reply separately, tool-free, and spends at most one retry',async()=>{
 const seen=[],first=evidenceReply(),second=structuredClone(first);second.constraints[0].quote='只有我批准后才能计算预算';const complete=createDshJsonCompletion({async prepareCall(config){return {config,async *stream(options){seen.push(options);yield {type:'block-end',block:{type:'text',text:JSON.stringify(seen.length===1?first:second)}};yield {type:'finish',reason:{kind:'stop'}}}}}},'admission')
 const result=await complete({provider:'p',model:'m'},'handoff',evidenceSnapshot,new AbortController().signal,()=>{},raw=>({hint:'repair quote only',previous:raw}));assert.deepEqual(result,second);assert.equal(seen.length,2);assert.deepEqual(seen[1].tools,[]);assert.equal(seen[0].messages.length,1);assert.equal(seen[1].messages.length,2);assert.deepEqual(JSON.parse(seen[1].messages[1].content[0].text),{previous_model_output:first});assert.match(seen[1].system,/not a new user request/);assert.equal(fitsJsonCorrection({x:'x'.repeat(32000)},{x:'x'.repeat(1000)}),false)
})

test('single entry: old option syntax is replay-only and workflow options have never been valid',()=>{
 const plain=parseOrcCommand('/orc 只整理资料')
 assert.deepEqual(plain,{body:'只整理资料',context:true,planOnly:false})
 for(const text of ['/orc --new 只整理资料','/orc --plan 只整理资料','/orc -- --example']){
  const legacy=parseOrcCommand(text);assert.equal(legacy.legacyOptions,true)
  assert.throws(()=>captureOrcHandoff([], 'new', legacy),e=>e.details.reason==='orc_flag_invalid')
 }
 assert.throws(()=>parseOrcCommand('/orc --workflow=flow@2 只整理资料'),e=>e.details.reason==='orc_flag_invalid')
})
test('R12r workflow availability diagnostics distinguish pinned missing version from unavailable automatic generation',()=>{
 for(const [reason,expected] of [['explicit_workflow_unavailable',/不会自动改用其他流程/],['automatic_workflow_unavailable',/无需预先创建固定流程/]]){
  const result=describeChatError({state:'error',code:'WORKFLOW_NOT_PUBLISHED',retryable:false,reason},'start');assert.match(result.body,expected)
 }
})

test('explicit current-only selection does not inherit history; incomplete or implicit scope retains review',()=>{
 const snap=captureOrcHandoff([user('prior','此前任务允许修改 A.txt')],'current',parseOrcCommand('/orc 只整理清单'))
 assert.equal(handoffOmittedCount(snap,['current'],snap.current.text,0),0)
 assert.equal(handoffOmittedCount(snap,[],snap.current.text,0),1)
 assert.equal(handoffOmittedCount(snap,['current'],'changed brief',0),1)
 assert.equal(handoffOmittedCount({...snap,omitted:2},['current'],snap.current.text,0),3)
 assert.equal(handoffOmittedCount({...snap,nonText:1},['current'],snap.current.text,0),1)
 assert.equal(handoffOmittedCount(snap,['prior','current'],snap.current.text,1),0)
 assert.equal(requiresHandoffReview({references:[{role:'user'}],omitted:0,non_text:0}),true)
})
