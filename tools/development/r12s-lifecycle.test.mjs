import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nativeHandoffMaterials, selectHandoffMaterials, readHandoffMaterials, assertHandoffMaterialRead } from '../../src/core/handoff-materials.ts'
import { captureOrcHandoff, parseOrcCommand } from '../../src/core/command-handoff.ts'
import { sha256Hex } from '../../src/core/canonical.ts'
import { finalPublicationReceipt, finalPublicationReport } from '../../src/executor/completion-receipt.ts'
import { withPlanningEvidence, pinPlanningRoute, pinnedPlanningRoute, inPlanningPhase } from '../../src/core/planning-evidence.ts'
const body='原始材料\nA,3\nB,4\n', bytes=Buffer.from(body), digest=sha256Hex(bytes)
const message=(id,name='source.csv',source={kind:'user',rpcId:id})=>({id,role:'user',source,content:[{type:'file',attachment:{attachmentId:'sha256:'+digest,name,bytes:bytes.length}}]})
const ref=nativeHandoffMaterials(message('current')).refs[0]
const signal=new AbortController().signal
const reader=async function*(){yield bytes.subarray(0,4);yield bytes.subarray(4)}
test('native authenticated attachment and historical inventory preserve exact source identity',()=>{
 assert.equal(ref.attachment_id,'sha256:'+digest);assert.equal(ref.status,'readable_text');assert.notEqual(nativeHandoffMaterials(message('other')).refs[0].id,ref.id)
 assert.equal(nativeHandoffMaterials(message('foreign','source.csv',{kind:'user',rpcId:'x',principal:'other'})).refs.length,0)
 const current={...message('current'),content:[{type:'text',text:'/orc 整理材料'},...message('current').content]}
 const snapshot=captureOrcHandoff([{type:'user/message',data:message('earlier','historical.md')},{type:'user/message',data:current}],current.id,parseOrcCommand('/orc 整理材料'),[],current)
 assert.deepEqual(snapshot.materials.map(m=>m.message_id),['current','earlier']);assert.equal(snapshot.materials[0].part,1)
})
test('current attachment cannot be silently omitted and historical references cannot invent IDs',()=>{
 const other=nativeHandoffMaterials(message('older','a.md')).refs[0]
 assert.deepEqual(selectHandoffMaterials('current',[ref,other],[],0,0),[ref]);assert.deepEqual(selectHandoffMaterials('current',[ref,other],[],0,0,['older']),[ref,other])
 for(const [ids,omitted,unknown] of [[['bad'],0,0],[[ref.id,ref.id],0,0],[[],1,0],[[],0,1]])assert.throws(()=>selectHandoffMaterials('current',[ref],ids,omitted,unknown))
})
test('unsupported current material and ambiguous names fail closed',()=>{
 for(const name of ['a.pdf','a.zip','a.png','txt']){const r=nativeHandoffMaterials(message('current',name)).refs[0];assert.equal(r.status,'unsupported');assert.throws(()=>selectHandoffMaterials('current',[r],[],0,0))}
 const other=nativeHandoffMaterials(message('older')).refs[0];assert.throws(()=>selectHandoffMaterials('current',[ref,other],[other.id],0,0))
})
test('material reader validates actual bytes and exact UTF8 including split multibyte chunks',async()=>{
 const items=await readHandoffMaterials([ref],reader,signal,()=>{});assert.equal(items[0].body,body);assert.doesNotThrow(()=>assertHandoffMaterialRead([ref],items));assert.throws(()=>assertHandoffMaterialRead([ref],[{...items[0],body:'fake'}]));assert.throws(()=>assertHandoffMaterialRead([ref],[]))
 for(const bad of [undefined,async function*(){yield bytes.subarray(1)},async function*(){yield Buffer.alloc(bytes.length)},async function*(){yield Buffer.concat([bytes,bytes])}])await assert.rejects(readHandoffMaterials([ref],bad,signal,()=>{}))
})
test('material read abort and lost live source fail without returning content',async()=>{
 const c=new AbortController(); await assert.rejects(readHandoffMaterials([ref],async function*(){yield bytes.subarray(0,4);c.abort();yield bytes.subarray(4)},c.signal,()=>{}));await assert.rejects(readHandoffMaterials([ref],reader,signal,()=>{throw Error('revoked')}))
})
const report={status:'done',output:{completion:{outcome:'completed'},summary:'已按授权完成'}}
const receipt={callId:'call',text:'receipt',report}
const events=()=>[{type:'tool/call',data:{callId:'call',turn:1,step:1}},{type:'tool/result',data:{turn:1,step:1,message:{toolCallId:'call',content:[{type:'text',text:'receipt'}]}}},{type:'turn/end',data:{turn:1,reason:{kind:'completed'}}}]
test('only explicit structured final report and exact committed final call qualify',()=>{
 assert.deepEqual(finalPublicationReport(report),report);assert.deepEqual(finalPublicationReceipt(events(),receipt),report);assert.equal(finalPublicationReceipt(events(),undefined),undefined)
 for(const bad of [{...report,status:'failed'},{...report,output:{...report.output,completion:{outcome:'blocked'}}},{...report,output:{...report.output,completion:{outcome:'completed',missing:['x']}}}])assert.equal(finalPublicationReport(bad),undefined)
})
test('reject missing or changed receipt, tool failure, sibling batch, later call, duplicate, stale turn and abnormal end',()=>{
 for(const mutate of [e=>e.splice(1,1),e=>e[1].data.message.content[0].text='wrong',e=>e[1].data.message.isError=true,e=>e.splice(1,0,{type:'tool/call',data:{callId:'other',turn:1,step:1}}),e=>e.splice(2,0,{type:'tool/call',data:{callId:'other',turn:1,step:2}}),e=>e.splice(2,0,structuredClone(e[1])),e=>e[2].data.turn=2,e=>e[2].data.reason.kind='error']){const e=events();mutate(e);assert.equal(finalPublicationReceipt(e,receipt),undefined)}
})
test('planning route is pinned across stages and not shared across concurrent traces or nonplanning review',async()=>{
 const trace=(key,model)=>withPlanningEvidence({source_scope:key,request_key:key,entry:'orc'},()=>{},async()=>{const route={provider:'p',model,reasoningEffort:'low'};pinPlanningRoute(route);await Promise.resolve();assert.deepEqual(inPlanningPhase('workflow_generation',()=>pinnedPlanningRoute()),route);assert.equal(inPlanningPhase('rework',()=>pinnedPlanningRoute()),undefined);assert.throws(()=>pinPlanningRoute({...route,model:'other'}));return pinnedPlanningRoute()});const both=await Promise.all([trace('one','a'),trace('two','b')]);assert.deepEqual(both.map(r=>r.model),['a','b']);assert.equal(pinnedPlanningRoute(),undefined)
})

test('substantive output after final publication cannot be silently replaced by prior success',()=>{
 for(const text of ['actual failure\n{"status":"failed"}', 'material missing; unable to finish']){const e=events();e.splice(2,0,{type:'assistant/message',data:{message:{content:[{type:'text',text}]}}});assert.equal(finalPublicationReceipt(e,receipt),undefined)}
 const e=events();e.splice(2,0,{type:'assistant/message',data:{message:{content:[{type:'text',text:''}]}}});assert.deepEqual(finalPublicationReceipt(e,receipt),report)
})

test('new input or a new step invalidates an earlier final publication',()=>{
 for(const type of ['user/message','step/start','turn/start']){
  const e=events();e.splice(2,0,{type,data:{turn:1,step:2}})
  assert.equal(finalPublicationReceipt(e,receipt),undefined)
 }
})

test('effective default planning effort is pinned once and cannot change between stages',async()=>{
 await withPlanningEvidence({source_scope:'scope',request_key:'request',entry:'orc'},()=>{},async()=>{
  pinPlanningRoute({provider:'p',model:'m'})
  assert.deepEqual(pinPlanningRoute({provider:'p',model:'m',reasoningEffort:'medium'},true),{provider:'p',model:'m',reasoningEffort:'medium'})
  assert.throws(()=>pinPlanningRoute({provider:'p',model:'m',reasoningEffort:'high'},true))
 })
})
