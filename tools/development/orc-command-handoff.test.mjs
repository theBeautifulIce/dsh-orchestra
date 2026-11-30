import test from 'node:test'
import assert from 'node:assert/strict'
import {parseOrcCommand,captureOrcHandoff,resolveHandoffReferences,handoffPlanningSources,handoffContextPages,selectHandoffPage,narrowHandoffSnapshot,requiresHandoffReview,resolveFinalHandoffReferences,handoffOmittedCount,safeOrcFields,orcIssueFields,orcRunState} from '../../src/core/command-handoff.ts'
import {generatedGraphPositions} from '../../src/core/generated-graph.ts'
const user=(id,text,source={kind:'user',rpcId:'rpc-'+id},content=[{type:'text',text}])=>({type:'user/message',data:{id,role:'user',source,content}})
const assistant=(id,text)=>({type:'assistant/message',data:{message:{id,role:'assistant',source:{kind:'model'},content:[{type:'text',text},{type:'reasoning',text:'hidden'}]}}})
test('final handoff accepts current message exactly once without widening history selection',()=>{
 const snapshot=captureOrcHandoff([user('old','original')],'current',parseOrcCommand('/orc do it'))
 assert.deepEqual(resolveFinalHandoffReferences(snapshot,['current']),[])
 assert.deepEqual(resolveFinalHandoffReferences(snapshot,['current','old']),resolveHandoffReferences(snapshot,['old']))
 for(const ids of [['current','current'],['old','old'],['foreign']])assert.throws(()=>resolveFinalHandoffReferences(snapshot,ids),e=>e.code==='PAYLOAD_SCHEMA_INVALID'&&e.details.reason==='handoff_reference_invalid')
 assert.throws(()=>selectHandoffPage(snapshot,snapshot.context,{source_message_ids:['current']}))
})
test('diagnostics keep field paths, not arbitrary model keys or values, and never assert a failed launch did not run',()=>{
 assert.deepEqual(orcIssueFields([{path:['constraints',0,'gate_name']},{path:['secret-provider-token']},{path:[]}]),['constraints.0.gate_name','field','root'])
 assert.deepEqual(safeOrcFields(['workflow.name','workflow.name','api_key=secret','constraints.0.quote']),['workflow.name','field','constraints.0.quote'])
 for(const phase of ['replay','profile','approval','launch','record_started'])assert.equal(orcRunState(phase),'check_receipt')
 for(const phase of ['command_parse','snapshot','handoff','workflow','proposal'])assert.equal(orcRunState(phase),'not_started')
})
test('only exact lexical /orc; no aliases, quoted commands or ordinary intent',()=>{
  for(const text of ['开始做吧','请帮我执行','/orchestra 开始','/orcx 开始','/ORC 开始','引用 /orc','`/orc`','/orc：开始'])assert.equal(parseOrcCommand(text),undefined,text)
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
