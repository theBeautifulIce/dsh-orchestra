import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { canonicalJson } from '../../src/core/canonical.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb,withTx,makeTx } from '../../src/infra/sqlite/driver.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { applySteps,loadSteps,defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { localProfileAuthority,localProfileLedgerName,claimLocalProfileLedgerStartup } from '../../src/service/local-profile-authority.ts'
import { ledgerIdentity,deriveLedgerSecret } from '../../src/service/local-task-ownership.ts'
import { registerLocalExecutionSource,bindLocalTaskSource,bindLocalPlanSource } from '../../src/service/local-task-authority.ts'
import { bindLocalWorkflowSource } from '../../src/service/local-workflow-directory.ts'
import { authorizeLocalProfileHttp } from '../../src/service/local-profile-http.ts'
import { withLocalProfileOperation } from '../../src/service/local-profile-operations.ts'
import { runIdempotentCommand,requestHashOf } from '../../src/service/commands/idempotency.ts'
import { profileTaskPredicate,profileQueryScope,profileRunQueryScope,profileCursorFilter } from '../../src/service/local-query-scope.ts'
import { nextInvalidationSeq } from '../../src/core/invalidation-sequence.ts'
import { appendEvent } from '../../src/infra/db/ledger.ts'
import { listEvents,listEventHistory } from '../../src/service/queries/list_events.ts'
const now='2026-11-28T00:00:00Z', human='local-dsh:operator', steps=loadSteps(defaultMigrationsDir()), master='c'.repeat(64)
const origin=(sessionId,workspaceId='w1')=>{const workspacePath=workspaceId==='w1'?'C:/test':'C:/other';return {sessionId,workspaceId,workspacePath,identity:ledgerIdentity({id:workspaceId,path:workspacePath},sessionId,human)}}
const A=origin('a'),B=origin('b'),C=origin('c','w2')
const op=i=>`018f0000-0000-7000-8000-${String(i).padStart(12,'0')}`
const forbidden=e=>e?.code==='FORBIDDEN'||e?.code==='WORKFLOW_NOT_FOUND'
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'orch-profile-http-'));const authority=localProfileAuthority(join(dir,'profile'),human),secret=deriveLedgerSecret(master,authority.identity),file=join(dir,localProfileLedgerName(authority))
 bumpEpoch(file,tx=>claimLocalProfileLedgerStartup(tx,authority,secret));const db=openDb(file);t.after(()=>{db.raw.close();rmSync(dir,{recursive:true,force:true})});applySteps(db,steps)
 // The actual cutover mechanism is tested separately against SQLite backups.
 // Seed its signed activation fact for a read projection fixture.
 const body=canonicalJson({authority:authority.identity,version:2,directory:'engine-v2-backup-fixture',backups:[]})
 withTx(db,tx=>tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',['local_profile_cutover_v2',JSON.stringify({body,mac:createHmac('sha256',secret).update('orchestra-engine-v2-cutover\0'+body).digest('hex')}),now]))
 const authorized=new Set([A.identity,B.identity,C.identity]);const gateway={db,assertCurrent(s){if(!authorized.has(s))throw Object.assign(Error('revoked'),{code:'FORBIDDEN'})}}
 withTx(db,tx=>{for(const [i,source] of [A,B,C].entries()){
  registerLocalExecutionSource(tx,source)
  tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,'reserved',?,?)",[`task-${i}`,'same title',now,now]);bindLocalTaskSource(tx,`task-${i}`,source.identity)
  tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES(?,?,'running',?,?)",[`run-${i}`,`task-${i}`,now,now])
  tx.run("INSERT INTO workflows(workflow_id,name,status,created_by,updated_by,created_at,updated_at,scope) VALUES(?,?,'active',?,?,?,?,'reusable')",[`wf-${i}`,'same name',human,human,now,now]);bindLocalWorkflowSource(tx,`wf-${i}`,source.identity)
  tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES(?,?,'{}','{}','{}',?,?,?)`,[`plan-${i}`,human,`hash-${i}`,op(100+i),now]);bindLocalPlanSource(tx,`plan-${i}`,source.identity)
 }})
 const auth=(source,method,path,body)=>authorizeLocalProfileHttp(gateway,source?.identity,method,new URL(path,'http://localhost'),body)
 return {db,gateway,authorized,auth}
}
test('gateway distinguishes execution origin, workspace publication and unsupported routes',t=>{
 const {auth,authorized}=fixture(t)
 assert.equal(auth(A,'GET','/v1/tasks/get?task_id=task-0'),A.identity)
 assert.throws(()=>auth(B,'GET','/v1/tasks/get?task_id=task-0'),forbidden)
 assert.throws(()=>auth(A,'GET','/v1/runs/get?run_id=run-1'),forbidden)
 assert.equal(auth(B,'GET','/v1/workflows/get?workflow_id=wf-0'),B.identity)
 assert.throws(()=>auth(C,'GET','/v1/workflows/get?workflow_id=wf-0'),forbidden)
 assert.throws(()=>auth(A,'GET','/v1/tasks/get?task_id=task-0&task_id=task-1'),forbidden)
 assert.throws(()=>auth(A,'POST','/v1/task-plans',{revises:{plan_id:'plan-1'}}),forbidden)
 assert.throws(()=>auth(A,'POST','/v1/runs/start',{workflow_id:'wf-0'}),forbidden)
 assert.throws(()=>auth(undefined,'GET','/v1/tasks'),forbidden)
 authorized.delete(A.identity);assert.throws(()=>auth(A,'GET','/v1/tasks'),forbidden)
})
test('scope predicate is applied before LIMIT and cursor binds to source',t=>{
 const {db}=fixture(t),tx=makeTx(db.raw)
 assert.throws(()=>profileQueryScope(tx),forbidden)
 const scope=profileQueryScope(tx,A.identity)
 const rows=tx.all('SELECT r.task_id FROM runs r WHERE '+profileTaskPredicate(scope,'run')+' ORDER BY r.run_id DESC LIMIT 1',[scope])
 assert.equal(rows[0].task_id,'task-0');assert.notDeepEqual(profileCursorFilter({status:'running'},A.identity),profileCursorFilter({status:'running'},B.identity))
})
test('native run projection requires the authenticated source, even for a terminal run or same-workspace sibling',t=>{
 const {db}=fixture(t),tx=makeTx(db.raw)
 assert.deepEqual(profileRunQueryScope(tx,'run-0',A.identity),{localSourceScope:A.identity})
 assert.deepEqual(profileRunQueryScope(tx,'run-1',B.identity),{localSourceScope:B.identity})
 for(const scope of [B.identity,C.identity,'',undefined,'unregistered'])assert.throws(()=>profileRunQueryScope(tx,'run-0',scope),forbidden)
 assert.throws(()=>profileRunQueryScope(tx,'missing',A.identity),forbidden)
 withTx(db,tx=>tx.run("UPDATE runs SET status='cancelled' WHERE run_id='run-0'"))
 assert.deepEqual(profileRunQueryScope(tx,'run-0',A.identity),{localSourceScope:A.identity})
 assert.throws(()=>profileRunQueryScope(tx,'run-0',B.identity),forbidden)
 const standalone=openDb(':memory:');try{applySteps(standalone,steps);assert.deepEqual(profileRunQueryScope(makeTx(standalone.raw),'legacy-run','legacy-source'),{})}finally{standalone.raw.close()}
})
test('idempotency receipt is bound in same transaction, cannot replay from another or absent source',t=>{
 const {db,auth}=fixture(t),id=op(1)
 const cmd=()=>withTx(db,tx=>runIdempotentCommand(tx,{kind:'test',operationId:id,requestHash:requestHashOf('test',{}),now},()=>({secret:'result'})))
 const invoke=source=>withLocalProfileOperation(db,source.identity,id,cmd)
 assert.equal(invoke(A).replayed,false);assert.equal(invoke(A).replayed,true)
 assert.throws(()=>invoke(B),forbidden);assert.throws(cmd,forbidden)
 assert.throws(()=>auth(B,'GET',`/v1/operations/get?operation_id=${id}`),forbidden)
 assert.equal(auth(A,'GET',`/v1/operations/get?operation_id=${id}`),A.identity)
 const id2=op(2);assert.throws(()=>withLocalProfileOperation(db,A.identity,id2,()=>withTx(db,tx=>runIdempotentCommand(tx,{kind:'test',operationId:id2,requestHash:'hash',now},()=>{throw Error('rollback')}))),/rollback/)
 assert.equal(makeTx(db.raw).get('SELECT 1 FROM inbox WHERE operation_id=?',[id2]),undefined)
 assert.equal(makeTx(db.raw).get('SELECT 1 FROM local_operation_sources WHERE operation_id=?',[id2]),undefined)
})
test('async source revocation and detached command reject before writing',async t=>{
 const {db,gateway,authorized}=fixture(t),id=op(3)
 const cmd=()=>withTx(db,tx=>runIdempotentCommand(tx,{kind:'test',operationId:id,requestHash:'hash',now},()=>1))
 await assert.rejects(withLocalProfileOperation(db,A.identity,id,async()=>{await Promise.resolve();authorized.delete(A.identity);return cmd()},()=>gateway.assertCurrent(A.identity)),forbidden)
 assert.equal(makeTx(db.raw).get('SELECT 1 FROM inbox WHERE operation_id=?',[id]),undefined)
 let detached;withLocalProfileOperation(db,B.identity,id,()=>{detached=new Promise(resolve=>setImmediate(()=>{assert.throws(cmd,forbidden);resolve()}))});await detached
 assert.equal(makeTx(db.raw).get('SELECT 1 FROM inbox WHERE operation_id=?',[id]),undefined)
})
test('scoped event reads omit hidden events and chain visible sequence without false resync',t=>{
 const {db}=fixture(t)
 withTx(db,tx=>{appendEvent(tx,{type:'run.test',runId:'run-0',payload:{}});appendEvent(tx,{type:'run.test',runId:'run-1',payload:{}});appendEvent(tx,{type:'run.test',runId:'run-0',payload:{}});appendEvent(tx,{type:'task.reserved',payload:{task_id:'task-2'}})})
 const first=listEvents(db,{fromSeq:0,limit:1,localSourceScope:A.identity});assert.equal(first.rows.length,1);const e1=first.rows[0];assert.equal(e1.run_id,'run-0');assert.equal(nextInvalidationSeq(0,e1,true),e1.seq)
 const next=listEvents(db,{fromSeq:e1.seq,limit:2,localSourceScope:A.identity});assert.equal(next.rows.length,1);const e2=next.rows[0];assert.equal(e2.run_id,'run-0');assert.equal(e2.seq,e1.seq+2);assert.equal(nextInvalidationSeq(e1.seq,e2,true),e2.seq);assert.equal(nextInvalidationSeq(e1.seq,e2,false),null)
 assert.equal(nextInvalidationSeq(0,e2,true),null);assert.throws(()=>listEvents(db,{}),forbidden);assert.equal(listEventHistory(db,{localSourceScope:A.identity}).items.length,2)
})

test('global workbench discovers one profile ledger, filters authorization and distinguishes old origin keys',async t=>{
 const {db}=fixture(t),{scanLocalTaskProjection}=await import('../../src/service/local-task-projection.ts'),{profileSourceKey,getAuthorizedProfileSource}=await import('../../src/service/local-profile-reads.ts'),{dirname}=await import('node:path')
 const authority=localProfileAuthority(join(dirname(db.file),'profile'),human)
 // Use actual projection rows: the schema deliberately hides reserved tasks
 // without a launched run, so explicitly make each test task a current run.
 withTx(db,tx=>{for(let i=0;i<3;i++){tx.run("UPDATE tasks SET status='running',current_run_id=? WHERE task_id=?",[`run-${i}`,`task-${i}`])}})
 let workspaces=[{id:'w1',path:'C:/test',sessionIds:['a','b']},{id:'w2',path:'C:/other',sessionIds:['c']}]
 const registry={list:()=>workspaces,archivedSessionIds:[]},directory=dirname(db.file)
 const page=async(params={})=>scanLocalTaskProjection(directory,registry,human,master,{limit:1,...params},undefined,authority)
 const first=await page();assert.equal(first.total,3);assert.equal(first.ledger_count,1);assert.notEqual(first.page[0].origin.ledger_id,A.identity)
 const second=await page({cursor:first.next_cursor});assert.notEqual(first.page[0].task_id,second.page[0].task_id)
 assert.equal((await page({workspace:'w1'})).total,2)
 const id=profileSourceKey(authority,A.identity);assert.equal(getAuthorizedProfileSource(directory,authority,master,registry,id,(_db,origin)=>origin.identity),A.identity)
 assert.throws(()=>getAuthorizedProfileSource(directory,authority,master,registry,A.identity,()=>1),forbidden)
 workspaces=workspaces.filter(w=>w.id!=='w2');assert.equal((await page()).total,2);assert.throws(()=>getAuthorizedProfileSource(directory,authority,master,registry,profileSourceKey(authority,C.identity),()=>1),forbidden)
 await assert.rejects(page({cursor:first.next_cursor}),e=>e.code==='CURSOR_EXPIRED')
})
