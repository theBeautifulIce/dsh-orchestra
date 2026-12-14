import { test } from 'node:test'
import { OrchError } from '../../src/core/errors.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { ledgerIdentity, deriveLedgerSecret, ledgerOwnerRecord, OWNER_KEY, assertLocalLedgerStartup } from '../../src/service/local-task-ownership.ts'
import { bindProvenLegacyChatScopes, bindChatPlan } from '../../src/service/chat-task-receipts.ts'
import { adoptProvenLocalLegacyAuthority, registerLocalExecutionSource, bindLocalTaskSource, bindLocalPlanSource, resolveLocalNodeAuthority, resolveLocalRunAuthority, assertLocalNodeAuthority, resolveRegisteredLocalSource, selectBoundPlanningScope, scopedOperationFields } from '../../src/service/local-task-authority.ts'
import { createLocalExecutionResourceRouter,createLocalSourceResourceRouter,localPreflightDenialEligibility,isLocalExecutionDenial } from '../../src/service/local-execution-resources.ts'
const now='2026-11-28T00:00:00Z',human='local-dsh:test',master='d'.repeat(64),steps=loadSteps(defaultMigrationsDir())
const origin=(w,s)=>({identity:ledgerIdentity(w,s,human),workspaceId:w.id,workspacePath:w.path,sessionId:s})
const A=origin({id:'workspace-1',path:'C:/test'},'A'),B=origin({id:'workspace-1',path:'C:/test'},'B'),C=origin({id:'workspace-2',path:'C:/other'},'C')
const secret=deriveLedgerSecret(master,A.identity)
function ledger(t,version=84){const db=openDb(':memory:');t.after(()=>db.raw.close());applySteps(db,steps.slice(0,version));return db}
function setOwner(tx){tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[OWNER_KEY,ledgerOwnerRecord(A,secret),now])}
function task(tx,id){tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,'reserved',?,?)",[id,id,now,now])}
function plan(tx,id,owner=null){tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at,owner_task_id) VALUES(?,?,'{}','{}','{}',?,?,?,?)`,[id,human,'hash-'+id,'op-'+id,now,owner])}
function run(tx,id,taskId,parent=null){tx.run("INSERT INTO runs(run_id,task_id,status,parent_run_id,created_at,updated_at) VALUES(?,?,'running',?,?,?)",[id,taskId,parent,now,now])}
function node(tx,id,runId,attempt=1){tx.run("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,attempt,created_at,updated_at) VALUES(?,?,?,1,'agent','queued',?,?,?)",[id,runId,id,attempt,now,now])}
function launch(tx,id,taskId,runId){tx.run('INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES(?,?,?,?)',['op-'+id,taskId,runId,now])}
const adopt=tx=>{bindProvenLegacyChatScopes(tx,A.identity);adoptProvenLocalLegacyAuthority(tx,A,secret)}
const error=code=>e=>e?.code===code
const receipt=(s,id)=>({sourceScope:s,messageKey:'m-'+id,requestKey:'r-'+id,inputHash:'h-'+id,signal:new AbortController().signal,assertCurrent(){}})
test('local source is adopted once from a signed ledger, old plan and task identities stay unchanged',t=>{
 const db=ledger(t,82);withTx(db,tx=>{setOwner(tx);task(tx,'old');plan(tx,'old-plan','old');run(tx,'old-run','old');node(tx,'old-node','old-run');launch(tx,'old-plan','old','old-run');bindChatPlan(tx,receipt(A.identity,'old'),'old-plan')});
 const old=db.raw.prepare('SELECT * FROM task_plans').all()
 const pending=steps.filter(step=>step.version>82).map(step=>step.version)
 assert.deepEqual(applySteps(db,steps),pending)
 withTx(db,adopt);withTx(db,adopt);
 assert.deepEqual(db.raw.prepare('SELECT * FROM task_plans').all(),old);assert.deepEqual(resolveLocalNodeAuthority(db,'old-node'),{...A,taskId:'old',runId:'old-run',nodeRunId:'old-node',attempt:1});assert.deepEqual(applySteps(db,steps),[]);
 assert.throws(()=>withTx(db,tx=>adoptProvenLocalLegacyAuthority(tx,B,deriveLedgerSecret(master,B.identity))),error('FORBIDDEN'));
})
test('all legacy reservation, plan revisions, start receipt and child attempts are attached by the actual insert transactions',t=>{
 const db=ledger(t);withTx(db,tx=>{setOwner(tx);adopt(tx);task(tx,'t1');plan(tx,'p1','t1');plan(tx,'p2','t1');bindChatPlan(tx,receipt(A.identity,'p2'),'p2');run(tx,'r1','t1');launch(tx,'p2','t1','r1');run(tx,'child','t1','r1');node(tx,'n1','r1');node(tx,'n2','child',2)});
 assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM local_plan_sources').get().n,2);assert.equal(assertLocalNodeAuthority(db,'n2',A,2).taskId,'t1');
 assert.throws(()=>assertLocalNodeAuthority(db,'n2',B,2),error('FORBIDDEN'));assert.throws(()=>assertLocalNodeAuthority(db,'n2',A,1),error('STALE_GENERATION'));
 assert.throws(()=>withTx(db,tx=>{task(tx,'t2');run(tx,'r2','t2');launch(tx,'p1','t2','r2')}),/local plan launch source mismatch/);assert.equal(db.raw.prepare("SELECT 1 FROM tasks WHERE task_id='t2'").get(),undefined);
 assert.throws(()=>withTx(db,tx=>{plan(tx,'bad');bindChatPlan(tx,receipt(B.identity,'bad'),'bad')}),/local chat plan source mismatch/);assert.equal(db.raw.prepare("SELECT 1 FROM task_plans WHERE plan_id='bad'").get(),undefined);
})
test('shared-source records are immutable and a cross-source plan launch rolls back even with the same actor',t=>{
 const db=ledger(t);withTx(db,tx=>{registerLocalExecutionSource(tx,A);registerLocalExecutionSource(tx,B);registerLocalExecutionSource(tx,C);task(tx,'a');bindLocalTaskSource(tx,'a',A.identity);plan(tx,'pa');bindLocalPlanSource(tx,'pa',A.identity);run(tx,'ra','a');node(tx,'na','ra')});
 assert.throws(()=>withTx(db,tx=>{task(tx,'b');bindLocalTaskSource(tx,'b',B.identity);run(tx,'rb','b');launch(tx,'pa','b','rb')}),/local plan launch source mismatch/);assert.equal(db.raw.prepare("SELECT 1 FROM tasks WHERE task_id='b'").get(),undefined);
 assert.throws(()=>withTx(db,tx=>bindLocalTaskSource(tx,'a',C.identity)),error('FORBIDDEN'));assert.throws(()=>withTx(db,tx=>registerLocalExecutionSource(tx,{...A,workspacePath:'C:/wrong'})),error('FORBIDDEN'));
 assert.throws(()=>db.raw.exec("UPDATE local_task_sources SET source_scope='"+B.identity+"'"),/immutable/);
 assert.throws(()=>db.raw.exec("DELETE FROM local_plan_sources"),/immutable/);assert.equal(resolveLocalNodeAuthority(db,'na').identity,A.identity);
 assert.throws(()=>withTx(db,tx=>{task(tx,'new');run(tx,'new-r','new')}),/local run requires bound task/);assert.throws(()=>resolveLocalNodeAuthority(db,'new-n'),error('FORBIDDEN'));
})
test('task and node identities cannot be reassigned after they have an authority',t=>{
 const db=ledger(t);withTx(db,tx=>{setOwner(tx);adopt(tx);task(tx,'t1');task(tx,'t2');run(tx,'r1','t1');run(tx,'r2','t2');node(tx,'n1','r1')});
 assert.throws(()=>db.raw.exec("UPDATE runs SET task_id='t2' WHERE run_id='r1'"),/local run task is immutable/);assert.throws(()=>db.raw.exec("UPDATE node_runs SET run_id='r2' WHERE node_run_id='n1'"),/local node run is immutable/);
})
test('unproven adoption and mixed-source state fail closed and leave no legacy marker',t=>{
 const db=ledger(t);withTx(db,tx=>{task(tx,'t1');plan(tx,'p1')});assert.throws(()=>withTx(db,adopt),error('FORBIDDEN'));
 withTx(db,tx=>{setOwner(tx);registerLocalExecutionSource(tx,B);bindLocalTaskSource(tx,'t1',B.identity)});assert.throws(()=>withTx(db,adopt),error('FORBIDDEN'));assert.equal(db.raw.prepare('SELECT 1 FROM local_legacy_source').get(),undefined);assert.equal(db.raw.prepare('SELECT source_scope FROM local_task_sources').get().source_scope,B.identity);
})
test('reopening an adopted ledger rejects inconsistent mapping before epoch can change',t=>{
 const dir=mkdtempSync(join(tmpdir(),'orch-r11-auth-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const file=join(dir,A.identity+'.sqlite'),db=openDb(file);
 try{applySteps(db,steps);withTx(db,tx=>{setOwner(tx);adopt(tx);task(tx,'t1')});assertLocalLedgerStartup(file,A,secret);db.raw.exec('DROP TRIGGER local_task_sources_immutable_delete');db.raw.exec('DELETE FROM local_task_sources');assert.throws(()=>assertLocalLedgerStartup(file,A,secret),/来源绑定不一致/);assert.throws(()=>withTx(db,adopt),/缺少任务来源/)}finally{db.raw.close()}
})

test('explicit shared binding rejects foreign reserved tasks and cross-task child runs',t=>{
 const db=ledger(t);withTx(db,tx=>{registerLocalExecutionSource(tx,A);registerLocalExecutionSource(tx,B);task(tx,'a');task(tx,'b');bindLocalTaskSource(tx,'a',A.identity);bindLocalTaskSource(tx,'b',B.identity);run(tx,'ra','a');run(tx,'rb','b')});
 assert.throws(()=>withTx(db,tx=>{plan(tx,'p','a');bindLocalPlanSource(tx,'p',B.identity)}),/reserved task source mismatch/);
 assert.throws(()=>withTx(db,tx=>run(tx,'child','b','ra')),/local child task mismatch/);
 assert.throws(()=>db.raw.exec("UPDATE runs SET parent_run_id='ra' WHERE run_id='rb'"),/local child task mismatch/);
 withTx(db,tx=>{plan(tx,'good','a');bindLocalPlanSource(tx,'good',A.identity);run(tx,'child','a','ra')});
 assert.equal(db.raw.prepare("SELECT task_id FROM runs WHERE run_id='child'").get().task_id,'a');
})

test('one ledger routes root, child and attempts to their own tools and workspace resources',t=>{
 const db=ledger(t);withTx(db,tx=>{for(const s of [A,B,C])registerLocalExecutionSource(tx,s);for(const [id,s] of [['a',A],['b',B],['c',C]]){task(tx,id);bindLocalTaskSource(tx,id,s.identity);run(tx,'r'+id,id);node(tx,'n'+id,'r'+id)}run(tx,'child','a','ra');node(tx,'child-n','child',2)});
 const resources=s=>({origin:s,registry:{label:s.sessionId},runner:{root:s.workspacePath},projectContext:{workspaceRoot:s.workspacePath,isAuthorized:()=>true}});
 const pool=new Map([A,B,C].map(s=>[s.identity,resources(s)])),seen=[];
 const router=createLocalExecutionResourceRouter(db,origin=>{seen.push(origin);return pool.get(origin.identity)});
 assert.equal(router.forRun('ra').registry.label,'A');assert.equal(router.forRun('rb').registry.label,'B');assert.equal(router.forNode('nc',1).runner.root,C.workspacePath);assert.equal(router.forNode('child-n',2).registry.label,'A');
 assert.deepEqual(resolveLocalRunAuthority(db,'child'),{...A,taskId:'a',runId:'child'});assert.equal(seen.at(-1).attempt,2);
 const n=seen.length;assert.throws(()=>router.forNode('child-n',1),error('STALE_GENERATION'));assert.equal(seen.length,n);
 assert.throws(()=>router.forRun('missing'),error('FORBIDDEN'));
 const single=createLocalExecutionResourceRouter(db,origin=>pool.get(origin.identity),A);assert.throws(()=>single.forRun('rb'),error('FORBIDDEN'));
 pool.set(A.identity,resources(B));assert.throws(()=>router.forRun('ra'),error('FORBIDDEN')); // same root but wrong source
 pool.set(A.identity,{...resources(A),runner:{root:C.workspacePath}});assert.throws(()=>router.forRun('ra'),error('FORBIDDEN'));
 pool.set(A.identity,{...resources(A),projectContext:{workspaceRoot:C.workspacePath}});assert.throws(()=>router.forNode('na'),error('FORBIDDEN'));
 pool.set(A.identity,{...resources(A),projectContext:{workspaceRoot:A.workspacePath,isAuthorized:()=>false}});assert.throws(()=>router.forNode('na'),e=>e.code==='FORBIDDEN'&&e.details.reason==='local_source_unavailable');assert.equal(router.forRun('rb').registry.label,'B');
 pool.delete(A.identity);assert.throws(()=>router.forRun('ra'),error('FORBIDDEN'));assert.equal(router.forRun('rb').registry.label,'B');
})

test('source denial may settle only the same queued attempt and never another run or cancellation',t=>{
 // Execution starts after the writer has applied the current task-control schema.
 const db=ledger(t,steps.length);withTx(db,tx=>{registerLocalExecutionSource(tx,A);registerLocalExecutionSource(tx,B);for(const [id,source] of [['a',A],['b',B]]){task(tx,id);bindLocalTaskSource(tx,id,source.identity);run(tx,'r'+id,id);node(tx,'n'+id,'r'+id)}});
 const read=(run,node,attempt=1)=>localPreflightDenialEligibility(db,run,node,attempt);
 const gen=db.raw.prepare("SELECT action_generation FROM node_runs WHERE node_run_id='na'").get().action_generation;
 assert.deepEqual(localPreflightDenialEligibility(db,'ra','na',1,gen),{kind:'eligible'});
 assert.deepEqual(localPreflightDenialEligibility(db,'ra','na',1,gen+1),{kind:'moved',status:'queued'});
 assert.deepEqual(read('ra','na'),{kind:'eligible'});assert.deepEqual(read('rb','na'),{kind:'unbound'});assert.deepEqual(read('ra','na',2),{kind:'moved',status:'queued'});
 db.raw.prepare('UPDATE tasks SET operator_paused_at=? WHERE task_id=?').run(now,'a')
 assert.deepEqual(read('ra','na'),{kind:'moved',status:'queued'})
 assert.deepEqual(read('rb','nb'),{kind:'eligible'})
 db.raw.prepare('UPDATE tasks SET operator_paused_at=NULL WHERE task_id=?').run('a')
 assert.deepEqual(read('ra','na'),{kind:'eligible'})
 db.raw.prepare('UPDATE runs SET cancel_requested_at=? WHERE run_id=?').run(now,'ra');assert.deepEqual(read('ra','na'),{kind:'moved',status:'queued'});assert.deepEqual(read('rb','nb'),{kind:'eligible'});
 db.raw.exec("UPDATE node_runs SET status='started' WHERE node_run_id='nb'");assert.deepEqual(read('rb','nb'),{kind:'moved',status:'started'});
 assert.equal(isLocalExecutionDenial(new Error('FORBIDDEN')),false);
})


test('planning selects registered sources before a task exists, and cannot override a bound source',t=>{
 const db=ledger(t);withTx(db,tx=>{for(const s of [A,B,C])registerLocalExecutionSource(tx,s)});
 const resources=s=>({origin:s,registry:{label:s.sessionId},runner:{root:s.workspacePath},projectContext:{workspaceRoot:s.workspacePath,isAuthorized:()=>true}});
 const pool=new Map([A,B,C].map(s=>[s.identity,resources(s)])),seen=[];
 const route=createLocalSourceResourceRouter(db,s=>{seen.push(s);return pool.get(s.identity)});
 assert.deepEqual(resolveRegisteredLocalSource(db,A.identity),A);assert.equal(route(A.identity).registry.label,'A');assert.equal(route(B.identity).registry.label,'B');assert.equal(route(C.identity).runner.root,C.workspacePath);
 assert.equal(selectBoundPlanningScope(A.identity,undefined),A.identity);assert.equal(selectBoundPlanningScope(undefined,B.identity),B.identity);assert.throws(()=>selectBoundPlanningScope(A.identity,B.identity),error('FORBIDDEN'));
 const before=seen.length;assert.throws(()=>route('missing'),error('FORBIDDEN'));assert.equal(seen.length,before);
 const single=createLocalSourceResourceRouter(db,s=>{seen.push(s);return pool.get(s.identity)},A);assert.throws(()=>single(B.identity),error('FORBIDDEN'));assert.equal(seen.length,before);
 const old=route(A.identity);pool.set(A.identity,resources(A));assert.notEqual(route(A.identity),old);pool.set(A.identity,resources(B));assert.throws(()=>route(A.identity),error('FORBIDDEN'));
 pool.set(A.identity,{...resources(A),projectContext:{workspaceRoot:A.workspacePath,isAuthorized:()=>false}});assert.throws(()=>route(A.identity),error('FORBIDDEN'));assert.equal(route(B.identity).registry.label,'B');
})


test('legacy operation hashes remain byte identical; shared operations bind the authenticated source before replay',t=>{
 const standalone=ledger(t);withTx(standalone,tx=>assert.deepEqual(scopedOperationFields(tx),{}));
 const legacy=ledger(t);withTx(legacy,tx=>{setOwner(tx);adopt(tx);assert.deepEqual(scopedOperationFields(tx),{});assert.deepEqual(scopedOperationFields(tx,A.identity),{});registerLocalExecutionSource(tx,B);assert.throws(()=>scopedOperationFields(tx,B.identity),error('FORBIDDEN'));});
 const shared=ledger(t);withTx(shared,tx=>{registerLocalExecutionSource(tx,A);registerLocalExecutionSource(tx,B);assert.deepEqual(scopedOperationFields(tx,A.identity),{source_scope:A.identity});assert.deepEqual(scopedOperationFields(tx,B.identity),{source_scope:B.identity});assert.throws(()=>scopedOperationFields(tx),error('FORBIDDEN'));assert.throws(()=>scopedOperationFields(tx,C.identity),error('FORBIDDEN'));});
})


// The classifier accepts only the two host-routing denial reasons. Other
// OrchErrors retain their ordinary error code and are not routing denials.
test('local execution denial classifies only trusted routing errors',()=>{
 for(const reason of ['local_source_unavailable','local_source_mismatch']) {
  const error=new OrchError('FORBIDDEN','source denied',{reason});assert.equal(isLocalExecutionDenial(error),true);
  assert.equal(isLocalExecutionDenial(new OrchError('TOOL_NOT_ALLOWED','tool denied',{reason})),false);
 }
 for(const code of ['TOOL_NOT_ALLOWED','TOOL_NOT_REGISTERED','RUN_TOOL_NOT_READ_ONLY','FORBIDDEN','SERVICE_UNAVAILABLE']) {
  const error=new OrchError(code,'ordinary denial',{reason:'other'});assert.equal(isLocalExecutionDenial(error),false);assert.equal(error.code,code);assert.equal(error.message,'ordinary denial');
 }
 assert.equal(isLocalExecutionDenial({code:'FORBIDDEN',details:{reason:'local_source_unavailable'}}),false);
 assert.equal(isLocalExecutionDenial(null),false);
})
