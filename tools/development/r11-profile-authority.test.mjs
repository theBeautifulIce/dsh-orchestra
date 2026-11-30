import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, withTx, makeTx } from '../../src/infra/sqlite/driver.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { localProfileAuthority, localProfileLedgerName, PROFILE_AUTHORITY_KEY, assertLocalProfileLedgerStartup, claimLocalProfileLedgerStartup, assertLocalProfileLedgerReady, assertNotProfileLedgerStartup, hasLocalExecutionAuthority } from '../../src/service/local-profile-authority.ts'
import { ledgerIdentity, deriveLedgerSecret, OWNER_KEY } from '../../src/service/local-task-ownership.ts'
import { localAuthorityScope, localBoundSource, bindLocalTaskSource, bindLocalPlanSource, registerLocalExecutionSource } from '../../src/service/local-task-authority.ts'
import { bindLocalWorkflowSource, localWorkflowWorkspace } from '../../src/service/local-workflow-directory.ts'
const human='local-dsh:operator', master='c'.repeat(64), now='2026-11-28T00:00:00Z', steps=loadSteps(defaultMigrationsDir())
const origin=(sessionId,workspaceId='w1')=>({sessionId,workspaceId,workspacePath:workspaceId==='w1'?'C:/test':'C:/other',identity:ledgerIdentity({id:workspaceId,path:workspaceId==='w1'?'C:/test':'C:/other'},sessionId,human)})
const A=origin('A'),B=origin('B'),C=origin('C','w2')
function fixture(t){const dir=mkdtempSync(join(tmpdir(),'orch-v2-profile-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const authority=localProfileAuthority(join(dir,'profile'),human),secret=deriveLedgerSecret(master,authority.identity),file=join(dir,localProfileLedgerName(authority));return {dir,authority,secret,file}}
function start(f){assertLocalProfileLedgerStartup(f.file,f.authority,f.secret);const epoch=bumpEpoch(f.file,tx=>claimLocalProfileLedgerStartup(tx,f.authority,f.secret));const db=openDb(f.file);try{assert.equal(db.epoch,epoch);applySteps(db,steps);assertLocalProfileLedgerReady(db,f.authority,f.secret);return db}catch(e){db.raw.close();throw e}}
const error=code=>e=>e?.code===code
function task(tx,id){tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,'reserved',?,?)",[id,id,now,now])}
function run(tx,id,t){tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES(?,?,'running',?,?)",[id,t,now,now])}
function plan(tx,id){tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES(?,?,'{}','{}','{}',?,?,?)`,[id,human,'hash-'+id,'op-'+id,now])}
function workflow(tx,id){tx.run("INSERT INTO workflows(workflow_id,name,status,current_version,created_by,updated_by,created_at,updated_at,scope) VALUES(?,?,'active','1',?,?,?,?,'reusable')",[id,id,human,human,now,now])}
function version(tx,id){tx.run("INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at,published_by) VALUES(?,'1','hash','{}',?,?)",[id,now,human])}

test('empty profile ledger is already a scoped authority; standalone remains unchanged',t=>{
 const f=fixture(t),db=start(f),tx=makeTx(db.raw);try{
  assert.equal(hasLocalExecutionAuthority(tx),true);assert.throws(()=>localAuthorityScope(tx),error('FORBIDDEN'));assert.throws(()=>localWorkflowWorkspace(tx),error('FORBIDDEN'));assert.throws(()=>localBoundSource(tx,'task','x'),error('FORBIDDEN'));
  assert.throws(()=>withTx(db,tx=>{task(tx,'x');run(tx,'rx','x')}),/profile run requires bound task/);assert.equal(tx.get('SELECT 1 FROM tasks'),undefined);
  assert.throws(()=>withTx(db,tx=>{workflow(tx,'wf');version(tx,'wf')}),/profile workflow version requires bound workflow/);
  assert.throws(()=>db.raw.exec(`DELETE FROM service_meta WHERE key='${PROFILE_AUTHORITY_KEY}'`),/profile authority is immutable/);
 }finally{db.raw.close()}
 const standalone=openDb(':memory:');try{applySteps(standalone,steps);assert.equal(hasLocalExecutionAuthority(makeTx(standalone.raw)),false);assert.equal(localAuthorityScope(makeTx(standalone.raw)),undefined);withTx(standalone,tx=>{task(tx,'x');run(tx,'rx','x')})}finally{standalone.raw.close()}
})
test('profile ownership and generation survive restart; foreign profile cannot claim or open a copied ledger',t=>{
 const f=fixture(t);let db=start(f);assert.equal(db.epoch,1);db.raw.close();db=start(f);assert.equal(db.epoch,2);db.raw.close();
 const before=readFileSync(f.file);assert.throws(()=>assertLocalProfileLedgerStartup(f.file,f.authority,'d'.repeat(64)),error('FORBIDDEN'));assert.throws(()=>assertNotProfileLedgerStartup(f.file),error('FORBIDDEN'));assert.deepEqual(readFileSync(f.file),before);
 const other=localProfileAuthority(join(f.dir,'other-profile'),human),copy=join(f.dir,localProfileLedgerName(other));copyFileSync(f.file,copy);assert.throws(()=>assertLocalProfileLedgerStartup(copy,other,deriveLedgerSecret(master,other.identity)),error('FORBIDDEN'));
 const rename=join(f.dir,'renamed.sqlite');copyFileSync(f.file,rename);assert.throws(()=>assertNotProfileLedgerStartup(rename),error('FORBIDDEN'));
})
test('profile startup rejects old data, wrong name, symlink-like or orphaned sidecar; failed claim rolls back epoch',t=>{
 const f=fixture(t);assert.throws(()=>assertLocalProfileLedgerStartup(join(f.dir,'bad.sqlite'),f.authority,f.secret),error('FORBIDDEN'));writeFileSync(f.file+'-wal','orphan');assert.throws(()=>assertLocalProfileLedgerStartup(f.file,f.authority,f.secret),error('FORBIDDEN'));rmSync(f.file+'-wal');
 assert.throws(()=>bumpEpoch(f.file,tx=>{claimLocalProfileLedgerStartup(tx,f.authority,f.secret);throw Error('interrupted')}),/interrupted/);const db=openDb(f.file);try{assert.equal(db.epoch,0);assert.equal(makeTx(db.raw).get('SELECT 1 FROM service_meta WHERE key=?',[PROFILE_AUTHORITY_KEY]),undefined)}finally{db.raw.close()}
 const resumed=start(f);resumed.raw.close();
 const g=fixture(t);const foreign=openDb(g.file);try{applySteps(foreign,steps);withTx(foreign,tx=>task(tx,'history'))}finally{foreign.raw.close()}
 assert.throws(()=>assertLocalProfileLedgerStartup(g.file,g.authority,g.secret),error('FORBIDDEN'));
})
test('profile requires explicit bound tasks, plans and publications; independent sources are preserved at restart',t=>{
 const f=fixture(t);let db=start(f);try{
  withTx(db,tx=>{for(const s of [A,B,C])registerLocalExecutionSource(tx,s);task(tx,'a');bindLocalTaskSource(tx,'a',A.identity);run(tx,'ra','a');plan(tx,'pa');bindLocalPlanSource(tx,'pa',A.identity);workflow(tx,'wf');bindLocalWorkflowSource(tx,'wf',B.identity);version(tx,'wf')});
  const tx=makeTx(db.raw);assert.equal(localAuthorityScope(tx,B.identity),B.identity);assert.equal(localWorkflowWorkspace(tx,B.identity).workspace_id,'w1');assert.throws(()=>localAuthorityScope(tx),error('FORBIDDEN'));assert.throws(()=>localAuthorityScope(tx,'not-registered'),error('FORBIDDEN'));
  assert.throws(()=>withTx(db,tx=>{plan(tx,'bad');tx.run("INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES('op-bad','a','ra',?)",[now])}),/profile launch requires matching bound plan/);
  assert.throws(()=>withTx(db,tx=>tx.run('INSERT INTO local_legacy_source VALUES(1,?)',[A.identity])),/cannot adopt a legacy owner/);
 }finally{db.raw.close()}
 db=start(f);try{assert.equal(db.epoch,2);assert.equal(localBoundSource(makeTx(db.raw),'task','a'),A.identity)}finally{db.raw.close()}
})
test('startup rejects persisted unbound business records before new epoch',t=>{
 const f=fixture(t),db=start(f);try{withTx(db,tx=>task(tx,'unbound'))}finally{db.raw.close()};assert.throws(()=>start(f),/未绑定来源/);const ro=openDb(f.file,{readonly:true});try{assert.equal(ro.epoch,1)}finally{ro.raw.close()}
})
test('existing legacy owner or forged source cannot be accepted as shared profile provenance',t=>{
 const f=fixture(t),db=start(f);try{assert.throws(()=>withTx(db,tx=>registerLocalExecutionSource(tx,{...A,identity:'a'.repeat(64)})),/来源身份不一致/);assert.equal(makeTx(db.raw).get('SELECT 1 FROM local_execution_sources'),undefined);withTx(db,tx=>tx.run('INSERT INTO local_execution_sources VALUES(?,?,?,?)',['a'.repeat(64),A.workspaceId,A.workspacePath,A.sessionId]))}finally{db.raw.close()};assert.throws(()=>start(f),/来源身份不一致/);
 const g=fixture(t),other=start(g);try{withTx(other,tx=>tx.run('INSERT INTO service_meta VALUES(?,?,?)',[OWNER_KEY,'forged',now]))}finally{other.raw.close()};assert.throws(()=>start(g),/旧账本不能/);
})
