import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { bindChatPlan, bindProvenLegacyChatScopes, findChatPlan, chatRun, chatRunByTitle, latestDeliveredChatRun, pendingChatReports, reportChatRun } from '../../src/service/chat-task-receipts.ts'
import { beginPlanningProgress, bindPlanningProgress, advancePlanning } from '../../src/service/chat-planning-progress.ts'
const now='2026-11-28T00:00:00Z',actor='local-dsh:same-user',A='source-A',B='source-B'
const steps=loadSteps(defaultMigrationsDir())
function ledger(t,version=82){const db=openDb(':memory:');t.after(()=>db.raw.close());applySteps(db,steps.slice(0,version));return db}
function origin(s,id){return {sourceScope:s,messageKey:'msg-'+id,requestKey:'req-'+id,inputHash:'hash-'+id,signal:new AbortController().signal,assertCurrent(){}}}
function plan(tx,id,owner=actor){tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES(?,?,'{}','{}','{}',?,?,?)`,['p-'+id,owner,'hash-'+id,'op-'+id,now])}
function launch(tx,id,title='same title'){
 tx.run('INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,\'succeeded\',?,?)',['t-'+id,title,now,now]);
 tx.run('INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES(?,?,\'succeeded\',?,?)',['r-'+id,'t-'+id,now,now]);
 tx.run('INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES(?,?,?,?)',['op-'+id,'t-'+id,'r-'+id,now]);
 tx.run(`INSERT INTO run_acceptance_results(result_id,run_id,plan_id,content_hash,rule_version,deliverable_key,kind,outcome,evidence_json,evaluated_at) VALUES(?,?,?,?, '1','original','artifact','passed','{}',?)`,['result-'+id,'r-'+id,'p-'+id,'hash-'+id,now]);
}
function add(db,s,id,owner=actor){withTx(db,tx=>{plan(tx,id,owner);bindChatPlan(tx,origin(s,id),'p-'+id);launch(tx,id)})}
function error(code){return e=>e?.code===code}
test('same operator and same title across sources: run lookup, explicit ID, title, notification cursor all isolated',t=>{
 const db=ledger(t);add(db,A,'a');add(db,B,'b');
 assert.equal(chatRun(db,actor,A),'r-a');assert.equal(chatRun(db,actor,B),'r-b');
 assert.equal(chatRun(db,actor,A,'r-b'),undefined);assert.equal(chatRunByTitle(db,actor,A,'same title'),'r-a');
 assert.deepEqual(pendingChatReports(db,actor,A,0,16).map(x=>x.run_id),['r-a']);
 assert.deepEqual(pendingChatReports(db,actor,B,0,16).map(x=>x.run_id),['r-b']);
 assert.equal(chatRun(db,'different-user',A),undefined);
 add(db,A,'a2');assert.throws(()=>chatRunByTitle(db,actor,A,'same title'),error('RESOLUTION_NOT_AVAILABLE'));
 assert.equal(chatRunByTitle(db,actor,B,'same title'),'r-b');
 const page=pendingChatReports(db,actor,A,0,1);assert.deepEqual(pendingChatReports(db,actor,A,page[0].cursor,16).map(x=>x.run_id),['r-a2']);
});
test('authenticated request replay cannot be claimed by a different source or changed input',t=>{
 const db=ledger(t);add(db,A,'a');add(db,B,'b');
 assert.equal(findChatPlan(db,origin(A,'a')),'p-a');
 assert.throws(()=>findChatPlan(db,origin(B,'a')),error('OPERATION_ID_CONFLICT'));
 assert.throws(()=>findChatPlan(db,{...origin(A,'a'),inputHash:'changed'}),error('OPERATION_ID_CONFLICT'));
 assert.throws(()=>findChatPlan(db,{...origin(A,'a'),requestKey:'req-b'}),error('OPERATION_ID_CONFLICT'));
 assert.throws(()=>withTx(db,tx=>{plan(tx,'unbound');bindChatPlan(tx,origin('', 'unbound'),'p-unbound')}),error('FORBIDDEN'));
 assert.equal(db.raw.prepare("SELECT 1 FROM task_plans WHERE plan_id='p-unbound'").get(),undefined);
 assert.throws(()=>withTx(db,tx=>{plan(tx,'aborted');bindChatPlan(tx,{...origin(A,'aborted'),assertCurrent(){throw Error('authorization revoked')}},'p-aborted')}),/authorization revoked/);
 assert.equal(db.raw.prepare("SELECT 1 FROM task_plans WHERE plan_id='p-aborted'").get(),undefined);
});
test('terminal delivery and last original are scoped; forged ack neither updates receipt nor source cursor',t=>{
 const db=ledger(t);add(db,A,'a');add(db,B,'b');
 assert.throws(()=>reportChatRun(db,actor,A,'r-b','delivered:terminal:succeeded',99),error('FORBIDDEN'));
 assert.throws(()=>reportChatRun(db,'wrong-user',B,'r-b','delivered:terminal:succeeded',99),error('FORBIDDEN'));
 assert.equal(latestDeliveredChatRun(db,actor,A),undefined);
 reportChatRun(db,actor,A,'r-a','delivered:terminal:succeeded',1);
 assert.equal(latestDeliveredChatRun(db,actor,A),'r-a');assert.equal(latestDeliveredChatRun(db,actor,B),undefined);
 reportChatRun(db,actor,B,'r-b','delivered:terminal:succeeded',3);
 assert.equal(latestDeliveredChatRun(db,actor,B),'r-b');assert.equal(latestDeliveredChatRun(db,actor,A),'r-a');
 db.raw.prepare("UPDATE service_meta SET value=? WHERE key=?").run(JSON.stringify({runId:'r-b',seq:100}),'chat_last_original/'+A);
 assert.equal(latestDeliveredChatRun(db,actor,A),undefined);
 assert.deepEqual(pendingChatReports(db,actor,B,0,16),[]);
});
test('082 migration preserves original receipt, fails closed until proven single-source adoption, and does not rewrite hash or key',t=>{
 const db=ledger(t,81);
 withTx(db,tx=>{plan(tx,'old');tx.run("INSERT INTO chat_task_receipts(message_key,request_key,input_hash,plan_id,reported_key) VALUES('msg-old','req-old','hash-old','p-old','delivered:terminal:succeeded')");launch(tx,'old')});
 const old=db.raw.prepare('SELECT * FROM chat_task_receipts').get();
 assert.deepEqual(applySteps(db,steps),[82,83,84,85,86,87,88,89]);assert.deepEqual(applySteps(db,steps),[]);
 assert.equal(chatRun(db,actor,A,'r-old'),undefined);assert.throws(()=>findChatPlan(db,origin(A,'old')),error('OPERATION_ID_CONFLICT'));
 withTx(db,tx=>bindProvenLegacyChatScopes(tx,A));withTx(db,tx=>bindProvenLegacyChatScopes(tx,A));
 const {source_scope,...after}=db.raw.prepare('SELECT * FROM chat_task_receipts').get();assert.deepEqual(after,{...old});assert.equal(source_scope,A);
 assert.equal(chatRun(db,actor,A,'r-old'),'r-old');assert.equal(chatRun(db,actor,B,'r-old'),undefined);
 assert.equal(latestDeliveredChatRun(db,actor,A),'r-old');
 assert.throws(()=>db.raw.exec("UPDATE chat_task_receipts SET source_scope='forged'"),/immutable/);
 assert.throws(()=>db.raw.exec("UPDATE chat_task_receipts SET source_scope=NULL"),/immutable/);
 assert.throws(()=>withTx(db,tx=>{plan(tx,'invalid');tx.run("INSERT INTO chat_task_receipts(message_key,request_key,input_hash,plan_id) VALUES('msg-invalid','req-invalid','hash-invalid','p-invalid')")}),/requires a source/);
});
test('legacy adoption refuses inconsistent scopes without mutating historical data',t=>{
 const db=ledger(t,81);withTx(db,tx=>{plan(tx,'old');tx.run("INSERT INTO chat_task_receipts(message_key,request_key,input_hash,plan_id) VALUES('msg-old','req-old','hash-old','p-old')");beginPlanningProgress(tx,{request:'req-old',actor,scope:B,hash:'hash-old'},0)});
 applySteps(db,steps);assert.throws(()=>withTx(db,tx=>bindProvenLegacyChatScopes(tx,A)),error('FORBIDDEN'));
 assert.equal(db.raw.prepare('SELECT source_scope FROM chat_task_receipts').get().source_scope,null);
});
test('plan progress cannot adopt a receipt or launch from another source with same operator',t=>{
 const db=ledger(t);add(db,B,'b');const key={request:'req-b',actor,scope:A,hash:'hash-b'};
 withTx(db,tx=>{beginPlanningProgress(tx,key,0);bindPlanningProgress(tx,key.request,B,'p-b','wrong source',1);bindPlanningProgress(tx,key.request,A,'p-b','wrong receipt',1);assert.equal(tx.get("SELECT plan_id FROM chat_planning_progress WHERE request_key='req-b'").plan_id,null);assert.equal(advancePlanning(tx,key,'started','r-b',2),0)});
 assert.equal(db.raw.prepare('SELECT stage FROM chat_planning_progress').get().stage,'planning');
});
