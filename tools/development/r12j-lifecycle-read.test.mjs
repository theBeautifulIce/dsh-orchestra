import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {stopDecisionText} from '../../src/core/stop-decision-summary.ts'
import {readStopDecisionSummary} from '../../src/service/queries/stop-decisions.ts'
import {taskDetailRead} from '../../src/client/api/task-detail-read.ts'
import {createResourcesApi} from '../../src/client/api/resources.ts'

test('exact-run ledger counts cancelled separately from approved/rejected and foreign pending',()=>{
 const raw=new DatabaseSync(':memory:');try{
 raw.exec("CREATE TABLE decisions(run_id TEXT,status TEXT,closed_reason TEXT); INSERT INTO decisions VALUES ('a','resolved','cancelled'),('a','resolved','approved'),('a','resolved','rejected'),('a','pending',NULL),('a','acknowledged',NULL),('a','blocked_for_human',NULL),('b','pending',NULL),('b','resolved','cancelled')")
 assert.deepEqual(readStopDecisionSummary({raw},'a'),{cancelled:1,pending:3})
 assert.deepEqual(readStopDecisionSummary({raw},'b'),{cancelled:1,pending:1})
 assert.deepEqual(readStopDecisionSummary({raw},'missing'),{cancelled:0,pending:0})
 }finally{raw.close()}
})
test('supplemental read failure is unknown, never zero',()=>{
 const raw=new DatabaseSync(':memory:');try{assert.equal(readStopDecisionSummary({raw},'a'),null)}finally{raw.close()}
 assert.match(stopDecisionText(null),/尚未核验/);assert.doesNotMatch(stopDecisionText(null),/当前没有待处理/)
})
test('stop receipt distinguishes cancelled decisions from approval and genuine pending',()=>{
 const text=stopDecisionText({cancelled:2,pending:1});assert.match(text,/2 项人工决定因取消而关闭/);assert.match(text,/取消不等于批准或拒绝/);assert.match(text,/仍有 1 项/)
 assert.match(stopDecisionText({cancelled:1,pending:0}),/当前没有待处理/)
})
test('read deadline rejects even a transport ignoring abort; late reply cannot change outcome',async()=>{
 let signal,finish;const read=taskDetailRead('步骤',s=>{signal=s;return new Promise(resolve=>{finish=resolve})},undefined,10)
 await assert.rejects(read,e=>e.code==='OPERATION_TIMEOUT'&&e.message.includes('步骤'));assert.equal(signal.aborted,true);finish('late')
})
test('scope abort cancels outstanding read and prevents pre-aborted network calls',async()=>{
 const abort=new AbortController();let called=0;const read=taskDetailRead('任务',async()=>{called++;return new Promise(()=>{})},abort.signal,1000)
 await Promise.resolve();abort.abort(new Error('scope changed'));await assert.rejects(read,/scope changed/);assert.equal(called,1)
 await assert.rejects(taskDetailRead('任务',async()=>{called++},abort.signal,1000),/scope changed/);assert.equal(called,1)
})
test('completed reads retain original errors and clear timeout',async()=>{
 let signal;assert.equal(await taskDetailRead('运行',async s=>{signal=s;return 12},undefined,10),12)
 await new Promise(r=>setTimeout(r,20));assert.equal(signal.aborted,false)
 const e=new Error('transport error');await assert.rejects(taskDetailRead('运行',async()=>{throw e}),x=>x===e)
})
test('all affected resource GETs forward the same cancellation signal; no POST',async()=>{
 const calls=[];const api=createResourcesApi({get:async(...args)=>{calls.push(args);return {data:{},as_of_seq:1}},post:()=>{throw Error('unexpected write')}})
 const signal=new AbortController().signal
 await Promise.all([api.getTask('t',signal),api.listRuns({task_id:'t'},signal),api.getRun('r',signal),api.listNodes('r',50,undefined,undefined,signal),api.listRunArtifacts('r',{},signal),api.listDecisions({run_id:'r'},signal),api.listRework('r',signal)])
 assert.equal(calls.length,7);assert.ok(calls.every(c=>c[2]===signal))
})
