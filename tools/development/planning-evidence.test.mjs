import {test} from 'node:test'
import assert from 'node:assert/strict'
import {beginPlanningEvidence,withPlanningEvidence,inPlanningPhase,childEvidence,PLANNING_EVIDENCE_EVENT} from '../../src/core/planning-evidence.ts'
import {createDshJsonCompletion} from '../../src/executor/dsh-json.ts'
import {OrchError} from '../../src/core/errors.ts'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,loadSteps,defaultMigrationsDir} from '../../src/infra/db/migrate.ts'
import {appendEvent} from '../../src/infra/db/ledger.ts'
const scope=(x)=>({source_scope:x,request_key:'req-'+x,entry:'orc'})
const route={provider:'fixture',model:'selected',reasoningEffort:'low'}
const signal=()=>new AbortController().signal
const delay=()=>new Promise(r=>setImmediate(r))
test('actual direct model adapter: every correction has distinct receipt, route, usage, hashes, no raw content; original result unchanged',async t=>{
 const db=openDb(':memory:');t.after(()=>db.raw.close());applySteps(db,loadSteps(defaultMigrationsDir()));let call=0
 const complete=createDshJsonCompletion({async prepareCall(config){return {config,async *stream(options){assert.deepEqual(options.tools,[]);call++;yield {type:'text-delta',text:'private reasoning marker'};yield {type:'usage',usage:{inputTokens:13,outputTokens:2}};yield {type:'block-end',block:{type:'text',text:call===1?'invalid private response':'{"ok":true}'}};yield {type:'finish',reason:{kind:'stop'}}}}}},'admission')
 const result=await withPlanningEvidence(scope('a'),payload=>withTx(db,tx=>appendEvent(tx,{type:PLANNING_EVIDENCE_EVENT,payload})),()=>complete(route,'private system marker',{secret:'private user marker'},signal(),()=>{}))
 assert.deepEqual(result,{ok:true});assert.equal(call,2)
 const events=db.raw.prepare('SELECT payload_redacted FROM events WHERE type=? ORDER BY seq').all(PLANNING_EVIDENCE_EVENT).map(r=>JSON.parse(r.payload_redacted))
 assert.deepEqual(events.map(e=>e.ordinal),Array.from({length:events.length},(_,i)=>i+1));assert.ok(events.every(e=>e.source_scope==='a'&&e.request_key==='req-a'))
 const calls=events.filter(e=>e.event==='call_started');assert.deepEqual(calls.map(e=>e.variant),['initial','correction']);assert.notEqual(calls[0].call_id,calls[1].call_id)
 const ends=events.filter(e=>e.event==='call_settled');assert.deepEqual(ends.map(e=>e.outcome),['threw','returned']);assert.equal(ends[0].reason_code,'semantic_output_invalid');assert.equal(ends[1].usage.inputTokens,13);assert.equal(ends[1].usage.cacheReadTokens,null);assert.equal(ends[1].progress_events,1);assert.ok(ends[1].output.sha256)
 assert.ok(events.some(e=>e.event==='model_prepared'&&e.effective_route.model==='selected'));assert.ok(events.some(e=>e.event==='stream_submitted'&&e.messages.sha256));assert.ok(!JSON.stringify(events).includes('private'));assert.equal(events.at(-1).recording_failures,0)
})
test('actual adapter abort keeps snapshot and does not assert physical stop, no late write after trace closes',async()=>{
 const records=[];let release,entered;const blocked=new Promise(r=>release=r),started=new Promise(r=>entered=r);const c=new AbortController()
 const complete=createDshJsonCompletion({async prepareCall(config){return {config,async *stream(){yield {type:'text-delta',text:'progress'};entered();await blocked;yield {type:'finish',reason:{kind:'stop'}}}}}},'admission')
 const task=withPlanningEvidence(scope('x'),p=>records.push(p),()=>complete(route,'fixture',{},c.signal,()=>{}))
 await started;c.abort(new OrchError('OPERATION_TIMEOUT','private detail',{boundary:'maximum'}));await assert.rejects(task);const count=records.length
 const a=records.find(e=>e.event==='call_aborted');assert.ok(a);assert.equal(a.provider_stop_confirmed,false);assert.equal(a.progress_events,1);assert.equal(records.at(-1).event,'trace_closed');release();await delay();assert.equal(records.length,count)
})
test('two concurrent request/phase scopes do not mix; outside scope no trace or new control path',async()=>{
 const a=[],b=[];assert.equal(beginPlanningEvidence('stage','bounded',signal()),undefined)
 await Promise.all([withPlanningEvidence(scope('a'),r=>a.push(r),()=>inPlanningPhase('plan_generation',async()=>{await delay();const call=beginPlanningEvidence('planner_child','correction',signal());call.finish('returned');return 1})),withPlanningEvidence(scope('b'),r=>b.push(r),()=>inPlanningPhase('handoff_context',async()=>{const call=beginPlanningEvidence('direct_model','initial',signal());await delay();call.finish('returned');return 2}))]);assert.ok(a.every(r=>r.source_scope==='a'));assert.ok(b.every(r=>r.source_scope==='b'));assert.notEqual(a[0].trace_id,b[0].trace_id);assert.equal(a[1].phase,'plan_generation');assert.equal(b[1].phase,'handoff_context')
})
test('failed evidence write never changes business outcome, gap and recording failure exposed',async()=>{
 const records=[];const result=await withPlanningEvidence(scope('a'),r=>{if(r.event==='call_started')throw Error('disk');records.push(r)},async()=>{const call=beginPlanningEvidence('stage','bounded',signal());call.finish('returned');return 42});assert.equal(result,42);assert.equal(records.at(-1).recording_failures,1);assert.deepEqual(records.map(x=>x.ordinal),[1,3,4])
 const error=new Error('business failure');await assert.rejects(withPlanningEvidence(scope('a'),()=>{throw Error('disk')},async()=>{throw error}),e=>e===error)
})
test('child metadata preserves per-turn, retry and request header observations without raw messages; cap disclosed',()=>{
 const events=[{type:'request/header',seq:0,time:1,data:{header:{config:{...route,maxTokens:8192,apiKey:'private'},system:'private'}}},{type:'turn/start',seq:1,time:2,data:{turn:1}},{type:'assistant/attempt',seq:2,data:{turn:1,step:1,stream:[{type:'chunk',chunk:{type:'usage',usage:{inputTokens:5}}}]}},{type:'llm/retry-started',seq:3,data:{turn:1,step:1}},{type:'assistant/message',seq:4,data:{turn:1,step:1,message:{content:[{type:'text',text:'private'}]},usage:{inputTokens:4,outputTokens:2}}},{type:'turn/end',seq:5,data:{turn:1,reason:{kind:'max-tokens',error:'private'}}},{type:'turn/start',seq:6,data:{turn:2}},{type:'turn/end',seq:7,data:{turn:2,reason:{kind:'completed'}}}]
 const snap=childEvidence(events);assert.equal(snap.observed_request_headers,1);assert.equal(snap.records[0].route.model,'selected');assert.equal(snap.records[2].usage.inputTokens,5);assert.deepEqual(snap.records.filter(r=>r.type==='turn/end').map(r=>r.finish),['max-tokens','completed']);assert.ok(!JSON.stringify(snap).includes('private'));assert.equal(childEvidence(Array.from({length:129},(_,seq)=>({type:'turn/start',seq,data:{turn:seq}}))).records_truncated,true)
})
