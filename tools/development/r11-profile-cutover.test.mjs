import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,readFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import fsPromises from 'node:fs/promises'
import {syncBuiltinESMExports} from 'node:module'
import {createHmac} from 'node:crypto'
import {openDb,withTx,makeTx,backupSqliteFile} from '../../src/infra/sqlite/driver.ts'
import {applySteps,loadSteps,defaultMigrationsDir} from '../../src/infra/db/migrate.ts'
import {canonicalJson,sha256Hex} from '../../src/core/canonical.ts'
import {ledgerIdentity,ledgerOwnerRecord,deriveLedgerSecret,OWNER_KEY} from '../../src/service/local-task-ownership.ts'
import {localProfileAuthority,localProfileLedgerName,claimLocalProfileLedgerStartup} from '../../src/service/local-profile-authority.ts'
import {prepareProfileCutover,readProfileActivation,settlementLocation,withLegacyTaskLedger} from '../../src/service/engine-v2-cutover.ts'
import {readLegacyArchive} from '../../src/service/local-legacy-archive.ts'
import {resolveSemanticWorkflow} from '../../src/service/semantic-workflow.ts'
import {registerLocalExecutionSource,bindLocalTaskSource} from '../../src/service/local-task-authority.ts'
import {assertArchivedWorkflowIdAvailable,assertEditableWorkflow,assertLocalPublishedClosure,assertLocalWorkflowAccess} from '../../src/service/local-workflow-directory.ts'
import {profileActivationPresent} from '../../src/service/local-profile-reads.ts'
import {pendingChatReports,reportChatRun} from '../../src/service/chat-task-receipts.ts'
const human='local-dsh:test',master='a'.repeat(64),now='2026-11-28T00:00:00Z',steps=loadSteps(defaultMigrationsDir())
function fixture(t,targetSteps=steps){
 const directory=mkdtempSync(join(tmpdir(),'orch-cutover-')),authority=localProfileAuthority(join(directory,'profile'),human),secret=deriveLedgerSecret(master,authority.identity),w={id:'w',path:'C:/project',sessionIds:['a','b']},registry={list:()=>[w],archivedSessionIds:[]},origin=s=>({identity:ledgerIdentity(w,s,human),workspaceId:w.id,workspacePath:w.path,sessionId:s}),held=new Set();
 const lock=async(path)=>{if(held.has(path))throw Error('locked');held.add(path);return async()=>{assert.ok(held.delete(path))}}
 const input={directory,authority,master,registry,lock}; const target=openDb(join(directory,localProfileLedgerName(authority)));withTx(target,tx=>claimLocalProfileLedgerStartup(tx,authority,secret));applySteps(target,targetSteps)
 const legacy=(s,fill=()=>{},opts={})=>{const source=opts.workspace?{identity:ledgerIdentity(opts.workspace,s,human),workspaceId:opts.workspace.id,workspacePath:opts.workspace.path,sessionId:s}:origin(s),file=join(directory,source.identity+'.sqlite'),db=openDb(file);applySteps(db,steps.slice(0,81));withTx(db,tx=>{if(!opts.ownerless)tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[OWNER_KEY,ledgerOwnerRecord(source,deriveLedgerSecret(opts.badSecret?'b'.repeat(64):master,source.identity)),now]);fill(tx,source)});db.raw.close();return file}
 t.after(()=>{target.raw.close();rmSync(directory,{recursive:true,force:true})});return {directory,authority,secret,held,input,target,legacy,w,origin}
}
function publication(tx,id,opts={}){const def={workflow_id:id,workflow_version:'1',nodes:opts.nodes??[{node_id:'a',type:'agent'}],edges:[]};tx.run("INSERT INTO workflows(workflow_id,name,status,current_version,created_by,updated_by,created_at,updated_at,scope,owner_task_id) VALUES(?,?,'active','1',?,?,?,?,'reusable',NULL)",[id,opts.name??id,human,human,now,now]);tx.run('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at,published_by) VALUES(?,?,?,?,?,?)',[id,'1',sha256Hex(canonicalJson(def)),canonicalJson(def),now,human])}
const validate=def=>assert.ok(def.nodes?.length)
function insertOldRun(tx,status) {
 tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('t','old task','queued',?,?)",[now,now])
 tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('r','t',?,?,?)",[status,now,now])
}
test('authorized unfinished work has one signed management copy across restart and keeps the original frozen',async t=>{
 const f=fixture(t),id=f.origin('a').identity,file=f.legacy('a',tx=>insertOldRun(tx,'running')),before=readFileSync(file)
 const activation=await prepareProfileCutover(f.input)
 let record
 try{record=await activation.initialize(f.target,validate)}finally{await activation.release()}
 assert.equal(record.version,3);assert.deepEqual(record.settlementIds,[id])
 const working=join(settlementLocation(f.directory,record,id,f.secret).directory,id+'.sqlite')
 const writer=openDb(working)
 try{withTx(writer,tx=>tx.run("UPDATE runs SET status='paused' WHERE run_id='r'"))}finally{writer.raw.close()}
 const status=db=>db.raw.prepare("SELECT status FROM runs WHERE run_id='r'").get().status
 assert.equal(withLegacyTaskLedger(f.directory,id,record,master,status),'paused')
 const restart=await prepareProfileCutover(f.input)
 try{assert.deepEqual(await restart.initialize(f.target,validate),record)}finally{await restart.release()}
 assert.equal(withLegacyTaskLedger(f.directory,id,record,master,status),'paused')
 assert.deepEqual(readFileSync(file),before)
 const tampered=openDb(working)
 try{withTx(tampered,tx=>tx.run("UPDATE service_meta SET value='wrong' WHERE key='local_settlement_generation'"))}finally{tampered.raw.close()}
 assert.throws(()=>withLegacyTaskLedger(f.directory,id,record,master,status),/不属于本次升级/)
})
test('an unknown persisted run state cannot be resumed as authorized historical work',async t=>{
 const f=fixture(t);f.legacy('a',tx=>insertOldRun(tx,'future-state'))
 const cutover=await prepareProfileCutover(f.input)
 try{await assert.rejects(()=>cutover.initialize(f.target,validate),e=>e.details?.blockers.some(b=>b.code==='UNKNOWN_RUN_STATUS'))}
 finally{await cutover.release()}
 assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined)
})
test('one terminal receipt can be delivered on a migrated ledger with a second live run',async t=>{
 const f=fixture(t),id=f.origin('a').identity
 const file=f.legacy('a',tx=>{
  insertOldRun(tx,'running')
  tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('done','t','succeeded',?,?)",[now,now])
  for(const run of ['r','done']){
   tx.run("INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES(?,?,'{}','{}','{}','hash',?,?)",[run,human,run,now])
   tx.run('INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES(?,?,?,?)',[run,'t',run,now])
   tx.run("INSERT INTO chat_task_receipts(message_key,request_key,input_hash,plan_id) VALUES(?,?,'hash',?)",[run,run,run])
  }
 })
 const original=readFileSync(file),cutover=await prepareProfileCutover(f.input)
 try{
  const record=await cutover.initialize(f.target,validate)
  const copy=openDb(join(settlementLocation(f.directory,record,id,f.secret).directory,id+'.sqlite'))
  try{
   assert.deepEqual(pendingChatReports(copy,human,id,0,16,true).map(r=>r.run_id),['done'])
   assert.deepEqual(pendingChatReports(copy,human,f.origin('b').identity,0,16,true),[])
   reportChatRun(copy,human,id,'done','delivered:terminal:succeeded')
   assert.deepEqual(pendingChatReports(copy,human,id,0,16,true),[])
   assert.deepEqual(pendingChatReports(copy,human,id,0,16).map(r=>r.run_id),['r'])
   assert.equal(copy.raw.prepare("SELECT status FROM runs WHERE run_id='r'").get().status,'running')
  }finally{copy.raw.close()}
  assert.deepEqual(readFileSync(file),original)
 }finally{await cutover.release()}
})
test('activation and publication import commit together with verified backup, original files unchanged, restart does not import again',async t=>{
 const f=fixture(t),a=f.legacy('a',tx=>publication(tx,'flow')),original=readFileSync(a); const p=await prepareProfileCutover(f.input);
 assert.equal(f.held.size,2);const active=await p.initialize(f.target,validate);assert.equal(active.backups.length,1);assert.ok(existsSync(join(f.directory,active.directory,active.backups[0].ledger_id+'.sqlite')));assert.equal(f.target.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,1);assert.deepEqual(readFileSync(a),original);await p.release();assert.equal(f.held.size,0);
 const restart=await prepareProfileCutover(f.input);assert.deepEqual(await restart.initialize(f.target,()=>assert.fail('duplicate import')),active);await restart.release();
 assert.throws(()=>f.target.raw.exec("DELETE FROM service_meta WHERE key='local_profile_cutover_v2'"),/immutable/)
})
test('failed definition validation leaves activation and directory absent; retry can commit',async t=>{
 const f=fixture(t);f.legacy('a',tx=>{publication(tx,'flow');tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('active','active','reserved',?,?)",[now,now])});let p=await prepareProfileCutover(f.input);
 await assert.rejects(()=>p.initialize(f.target,()=>{throw Error('bad definition')}),/bad definition/);assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined);assert.equal(f.target.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,0);await p.release();
 p=await prepareProfileCutover(f.input);await p.initialize(f.target,validate);await p.release();
})
test('post-cutover legacy epoch change or new ledger cannot start shared writer again',async t=>{
 const f=fixture(t),a=f.legacy('a',tx=>publication(tx,'flow'));let p=await prepareProfileCutover(f.input);await p.initialize(f.target,validate);await p.release();
 const db=openDb(a);withTx(db,tx=>tx.run("INSERT INTO service_meta(key,value,updated_at) VALUES('instance_epoch','1','2026-11-28T00:00:00Z') ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1"));db.raw.close();p=await prepareProfileCutover(f.input);await assert.rejects(()=>p.initialize(f.target,validate),/切换后被写入/);await p.release();
})
test('unknown configuration blocks before activation and writer locks are releasable',async t=>{
 const f=fixture(t);f.legacy('a',tx=>tx.run('INSERT INTO service_meta VALUES(?,?,?)',['unknown-setting','{}',now]));const p=await prepareProfileCutover(f.input);await assert.rejects(()=>p.initialize(f.target,validate),/尚未确认迁移语义/);await p.release();assert.equal(f.held.size,0);assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined)
})
test('model routing settings are retained and validated in the activation transaction',async t=>{
 const f=fixture(t),mapping=JSON.stringify({routine:'trusted/routine',standard:null,complex:null});f.legacy('a',tx=>{
  tx.run('INSERT INTO model_routing_settings(id,revision,mapping_json,extended_mapping_json,model_notes_json,preferences_json,updated_by,updated_at) VALUES(1,2,?,?,?,?,?,?)',[mapping,'{"advanced":null,"expert":null}','[]','{}',human,now])
 });let checked=false;const p=await prepareProfileCutover({...f.input,validateSettings:tx=>{checked=true;assert.equal(JSON.parse(tx.get('SELECT mapping_json FROM model_routing_settings').mapping_json).routine,'trusted/routine');throw Error('settings invalid')}});
 await assert.rejects(()=>p.initialize(f.target,validate),/settings invalid/);assert.ok(checked);assert.equal(f.target.raw.prepare('SELECT 1 FROM model_routing_settings').get(),undefined);assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined);await p.release();
 const retry=await prepareProfileCutover(f.input);await retry.initialize(f.target,validate);assert.equal(JSON.parse(f.target.raw.prepare('SELECT mapping_json FROM model_routing_settings').get().mapping_json).routine,'trusted/routine');await retry.release()
})

test('empty or bootstrapping profile file is invisible until signed activation',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'orch-cutover-read-')),authority=localProfileAuthority(join(directory,'profile'),human);
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const file=join(directory,localProfileLedgerName(authority));assert.equal(profileActivationPresent(directory,authority,master),false);
 const db=openDb(file);try{assert.equal(profileActivationPresent(directory,authority,master),false);withTx(db,tx=>claimLocalProfileLedgerStartup(tx,authority,deriveLedgerSecret(master,authority.identity)));assert.equal(profileActivationPresent(directory,authority,master),false);applySteps(db,steps);assert.equal(profileActivationPresent(directory,authority,master),false)}finally{db.raw.close()}
})

// Emulate the Windows FlushFileBuffers access requirement on the actual
// production open/sync/close path, including on Linux where read-only fsync
// happens to succeed. Keep the real SQLite backup and real file I/O.
function interceptBackupFlush(t,{failWrite=false}={}){
 const originalOpen=fsPromises.open,calls=[]
 const spy=t.mock.method(fsPromises,'open',async(path,flags,...rest)=>{
  const handle=await originalOpen(path,flags,...rest)
  if(typeof path!=='string'||!path.endsWith('.sqlite')||!basename(dirname(path)).startsWith('engine-v2-backup-'))return handle
  const record={path,flags,synced:0,closed:0};calls.push(record)
  const sync=handle.sync.bind(handle),close=handle.close.bind(handle)
  t.mock.method(handle,'sync',async()=>{
   record.synced++
   if(flags!=='r+'||failWrite)throw Object.assign(new Error(flags!=='r+'?'simulated Windows: fsync requires a writable handle':'injected writable fsync failure'),{code:'EPERM',syscall:'fsync'})
   await sync()
  })
  t.mock.method(handle,'close',async()=>{record.closed++;await close()})
  return handle
 })
 syncBuiltinESMExports()
 return {calls,restore(){spy.mock.restore();syncBuiltinESMExports()}}
}
test('cutover flush uses an existing writable backup handle without modifying the source',async t=>{
 const f=fixture(t),originalPath=f.legacy('a',tx=>publication(tx,'flow')),original=readFileSync(originalPath)
 const p=await prepareProfileCutover(f.input),probe=interceptBackupFlush(t)
 try{
  const active=await p.initialize(f.target,validate)
  assert.equal(probe.calls.length,1)
  assert.deepEqual(probe.calls.map(({flags,synced,closed})=>({flags,synced,closed})),[{flags:'r+',synced:1,closed:1}])
  assert.equal(probe.calls[0].path,join(f.directory,active.directory,active.backups[0].ledger_id+'.sqlite'))
  assert.equal(sha256Hex(readFileSync(probe.calls[0].path)),active.backups[0].sha256)
  assert.deepEqual(readFileSync(originalPath),original)
 }finally{probe.restore();await p.release()}
 assert.equal(f.held.size,0)
})
test('failed writable backup flush cannot activate or import and a clean retry succeeds',async t=>{
 const f=fixture(t),originalPath=f.legacy('a',tx=>publication(tx,'flow')),original=readFileSync(originalPath)
 const p=await prepareProfileCutover(f.input),probe=interceptBackupFlush(t,{failWrite:true})
 try{
  await assert.rejects(()=>p.initialize(f.target,validate),{code:'EPERM',message:'injected writable fsync failure'})
  assert.deepEqual(probe.calls.map(({flags,synced,closed})=>({flags,synced,closed})),[{flags:'r+',synced:1,closed:1}])
  assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined)
  assert.equal(f.target.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,0)
  assert.deepEqual(readFileSync(originalPath),original)
 }finally{probe.restore();await p.release()}
 assert.equal(f.held.size,0)
 const retry=await prepareProfileCutover(f.input)
 try{const active=await retry.initialize(f.target,validate);assert.equal(active.backups.length,1);assert.equal(f.target.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,1)}finally{await retry.release()}
 assert.equal(f.held.size,0)
 assert.deepEqual(readFileSync(originalPath),original)
})

function dormant(tx,id){
 const input={goal:'goal-'+id,requirements:[{id:'R1',text:'keep source'}],workflow_id:'flow',workflow_version:'1',materials:[{token:'must-not-expose'}]}
 tx.run("INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES(?,?,?,'{}','{}','h',?,?)",[id,human,JSON.stringify(input),'op-'+id,now])
}
const archive=(f,input={})=>readLegacyArchive(f.directory,f.authority,master,f.input.registry,input)
const count=(db,table)=>db.raw.prepare('SELECT COUNT(*) n FROM '+table).get().n
const idFor=file=>basename(file,'.sqlite')
test('R11b blockers: dormant drafts, equivalent publications, and inaccessible quiescent ledgers preserve history without blocking activation',async t=>{
 const f=fixture(t),foreign={id:'removed',path:'C:/removed',sessionIds:['c']}
 const files=[f.legacy('a',tx=>{publication(tx,'flow');dormant(tx,'p1');dormant(tx,'p2')}),f.legacy('b',tx=>{publication(tx,'flow');dormant(tx,'p3')}),f.legacy('c',tx=>publication(tx,'private-history'),{workspace:foreign}),f.legacy('d',tx=>dormant(tx,'p4'),{ownerless:true})]
 const originals=files.map(file=>readFileSync(file));const p=await prepareProfileCutover(f.input)
 try{
  const active=await p.initialize(f.target,validate)
  assert.equal(active.backups.length,4);assert.equal(count(f.target,'workflows'),1);assert.equal(count(f.target,'workflow_versions'),1);assert.equal(count(f.target,'task_plans'),0);assert.equal(count(f.target,'tasks'),0)
  assert.equal(active.archives.filter(n=>n.code==='UNSTARTED_PLAN').reduce((n,x)=>n+x.count,0),3);assert.equal(active.archives.filter(n=>n.code==='SOURCE_UNAUTHORIZED').length,2);assert.equal(active.archives.filter(n=>n.code==='WORKFLOW_DUPLICATE').length,1)
  assert.deepEqual(resolveSemanticWorkflow(f.target,{name:'flow',version:'1'},f.origin('b').identity),{workflow_id:'flow',workflow_version:'1'})
  assert.equal(archive(f).items.length,2);assert.equal(archive(f).unavailable,2)
  const ledgerId=idFor(files[0]);assert.equal(archive(f,{ledgerId,kind:'plan'}).items.length,2)
  const detail=archive(f,{ledgerId,kind:'plan',id:'p1'});assert.match(detail.content,/goal-p1/);assert.match(detail.content,/keep source/);assert.doesNotMatch(detail.content,/must-not-expose/)
  assert.throws(()=>archive(f,{ledgerId:idFor(files[2]),kind:'publication'}),/授权/)
  assert.throws(()=>archive(f,{ledgerId:idFor(files[3]),kind:'plan'}),/归属证明/)
  f.input.registry.list=()=>[f.w,foreign];assert.equal(archive(f).unavailable,1);assert.equal(archive(f,{ledgerId:idFor(files[2]),kind:'publication'}).items.length,1);assert.equal(count(f.target,'workflows'),1)
  assert.deepEqual(files.map(file=>readFileSync(file)),originals)
 }finally{await p.release()}
 const retry=await prepareProfileCutover(f.input);try{assert.equal((await retry.initialize(f.target,()=>assert.fail('duplicate import'))).backups.length,4)}finally{await retry.release()}
})
test('divergent workflow IDs and dependent pins stay read only; unrelated flow imports; old names cannot silently resolve to another publication',async t=>{
 const f=fixture(t),a=f.legacy('a',tx=>{publication(tx,'flow',{name:'Shared'});publication(tx,'parent',{nodes:[{node_id:'sub',type:'subworkflow',subworkflow:{workflow_id:'flow',pinned_version:1}}]});publication(tx,'safe',{name:'Shared'})}),b=f.legacy('b',tx=>publication(tx,'flow',{name:'Shared',nodes:[{node_id:'different',type:'agent'}]}))
 const before=[a,b].map(file=>readFileSync(file)),p=await prepareProfileCutover(f.input)
 try{const active=await p.initialize(f.target,validate);assert.equal(count(f.target,'workflows'),1);assert.equal(active.archives.filter(n=>n.code==='WORKFLOW_ID_COLLISION').length,2);assert.equal(active.archives.filter(n=>n.code==='WORKFLOW_DEPENDENCY_ARCHIVED').length,1)
  assert.throws(()=>resolveSemanticWorkflow(f.target,{name:'Shared'},f.origin('b').identity),/历史流程/);assert.throws(()=>resolveSemanticWorkflow(f.target,{name:'flow'},f.origin('b').identity),/历史流程/)
  assert.throws(()=>assertArchivedWorkflowIdAvailable(makeTx(f.target.raw),'flow'),/历史流程/);assert.throws(()=>assertArchivedWorkflowIdAvailable(makeTx(f.target.raw),'parent'),/历史流程/)
  assert.deepEqual(resolveSemanticWorkflow(f.target,{name:'safe'},f.origin('a').identity),{workflow_id:'safe',workflow_version:'1'})
  assert.match(archive(f,{ledgerId:idFor(b),kind:'publication',id:'flow',version:'1'}).content,/different/);assert.deepEqual([a,b].map(file=>readFileSync(file)),before)
 }finally{await p.release()}
})
test('unauthorized source is not an exception to live run, uncertain command, or invalid owner proof checks',async t=>{
 for(const kind of ['active','command','owner']){
  const f=fixture(t),foreign={id:'removed',path:'C:/removed',sessionIds:['c']};const file=f.legacy('c',tx=>{
   if(kind==='active'){tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('task','active','queued',?,?)",[now,now]);tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('run','task','queued',?,?)",[now,now])}
   if(kind==='command')tx.run("INSERT INTO inbox(kind,operation_id,request_hash,status,created_at) VALUES('test','op','hash','running',?)",[now])
  },{workspace:foreign,badSecret:kind==='owner'})
  const before=readFileSync(file),p=await prepareProfileCutover(f.input)
  try{await assert.rejects(()=>p.initialize(f.target,validate),e=>{assert.ok(e.details?.blockers?.some(b=>b.code===(kind==='active'?'ACTIVE_RUN':kind==='command'?'UNSETTLED_COMMAND':'OWNER_PROOF_INVALID')));return true});assert.equal(readProfileActivation(makeTx(f.target.raw),f.authority,f.secret),undefined);assert.equal(count(f.target,'workflows'),0);assert.deepEqual(readFileSync(file),before)}finally{await p.release()}
 }
})

const sourceFor=(workspace,sessionId)=>({identity:ledgerIdentity(workspace,sessionId,human),workspaceId:workspace.id,workspacePath:workspace.path,sessionId})
function threeWorkspaces(f){
 const second={id:'second',path:'C:/second',sessionIds:['c','d']},third={id:'third',path:'C:/third',sessionIds:['e']}
 f.input.registry.list=()=>[f.w,second,third];return {second,third}
}
function checkSharedPublication(f,second,third){
 const b=f.origin('b'),d=sourceFor(second,'d'),e=sourceFor(third,'e');
 withTx(f.target,tx=>{for(const source of [b,d,e])registerLocalExecutionSource(tx,source)})
 assert.equal(count(f.target,'local_equivalent_workflow_sources'),2)
 assert.equal(count(f.target,'workflows'),1)
 assert.equal(count(f.target,'workflow_versions'),1)
 for(const source of [b,d]){
  assert.deepEqual(resolveSemanticWorkflow(f.target,{name:'flow',version:'1'},source.identity),{workflow_id:'flow',workflow_version:'1'})
  assert.doesNotThrow(()=>assertLocalPublishedClosure(makeTx(f.target.raw),{workflowId:'flow',version:'1',sourceScope:source.identity}))
  assert.doesNotThrow(()=>assertLocalWorkflowAccess(makeTx(f.target.raw),'flow',source.identity))
  withTx(f.target,tx=>{const id='task-'+source.sessionId;tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,'reserved',?,?)",[id,id,now,now]);bindLocalTaskSource(tx,id,source.identity);tx.run("INSERT INTO runs(run_id,task_id,workflow_id,workflow_version,status,created_at,updated_at) VALUES(?,?,'flow','1','queued',?,?)",['run-'+source.sessionId,id,now,now])})
 }
 assert.throws(()=>resolveSemanticWorkflow(f.target,{name:'flow',version:'1'},e.identity),{code:'WORKFLOW_NOT_PUBLISHED'})
 assert.throws(()=>assertLocalWorkflowAccess(makeTx(f.target.raw),'flow',e.identity),{code:'WORKFLOW_NOT_FOUND'})
 assert.throws(()=>withTx(f.target,tx=>{tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('foreign','foreign','reserved',?,?)",[now,now]);bindLocalTaskSource(tx,'foreign',e.identity);tx.run("INSERT INTO runs(run_id,task_id,workflow_id,workflow_version,status,created_at,updated_at) VALUES('foreign','foreign','flow','1','queued',?,?)",[now,now])}),/publication workspace mismatch/)
 assert.throws(()=>assertEditableWorkflow(makeTx(f.target.raw),'flow'),{code:'WORKFLOW_VERSION_IMMUTABLE'})
 assert.throws(()=>f.target.raw.exec("UPDATE workflows SET status='disabled' WHERE workflow_id='flow'"),/immutable/)
 assert.throws(()=>f.target.raw.exec("DELETE FROM local_equivalent_workflow_sources WHERE workflow_id='flow'"),/immutable/)
}
test('R11d T02: identical frozen definitions in different workspaces are independently visible; original IDs, hashes, task source boundaries and immutable publication retained',async t=>{
 const f=fixture(t),{second,third}=threeWorkspaces(f);const a=f.legacy('a',tx=>publication(tx,'flow')),c=f.legacy('c',tx=>publication(tx,'flow'),{workspace:second});const originals=[a,c].map(readFileSyncSafe);
 const p=await prepareProfileCutover(f.input);try{const active=await p.initialize(f.target,validate);assert.equal(active.archives.filter(x=>x.code==='WORKFLOW_DUPLICATE').length,1);checkSharedPublication(f,second,third);assert.deepEqual([a,c].map(readFileSyncSafe),originals)}finally{await p.release()}
})
const readFileSyncSafe=file=>readFileSync(file)
// Write a genuine signed R11d-shaped activation with the exact historical
// collision notices and SQLite backup files, BEFORE installing migration 087.
// No mock of the production post-upgrade restoration path is used.
async function oldActivation(f,files){
 const name='engine-v2-backup-R11d00',dir=join(f.directory,name);mkdirSync(dir)
 const backups=[],archives=[]
 for(const file of [...files].sort()){
  const ledger_id=idFor(file),db=openDb(file,{readonly:true});const epoch=db.epoch,as_of_seq=db.raw.prepare('SELECT COALESCE(MAX(seq),0) seq FROM events').get().seq;db.raw.close()
  const copy=join(dir,ledger_id+'.sqlite');await backupSqliteFile(file,copy)
  backups.push({ledger_id,epoch,as_of_seq,sha256:sha256Hex(readFileSync(copy))})
  archives.push({ledger_id,code:'WORKFLOW_ID_COLLISION',count:1,workflow_id:'flow',workflow_name:'flow'})
 }
 const record={version:2,authority:f.authority.identity,directory:name,backups,archives};const body=canonicalJson(record),value=JSON.stringify({body,mac:createHmac('sha256',f.secret).update('orchestra-engine-v2-cutover\0'+body).digest('hex')})
 withTx(f.target,tx=>tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',['local_profile_cutover_v2',value,now]));return {record,value,dir}
}
test('already activated R11d ledger: migration 087 restores only signed equivalent collisions; history and live state remain unchanged; restart is idempotent',async t=>{
 const f=fixture(t,steps.slice(0,86)),{second,third}=threeWorkspaces(f),a=f.legacy('a',tx=>publication(tx,'flow')),c=f.legacy('c',tx=>publication(tx,'flow'),{workspace:second});const originals=[a,c].map(readFileSyncSafe),{record,value,dir}=await oldActivation(f,[a,c]);const copies=record.backups.map(b=>join(dir,b.ledger_id+'.sqlite')).map(readFileSyncSafe)
 withTx(f.target,tx=>{registerLocalExecutionSource(tx,f.origin('b'));tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('existing','existing','reserved',?,?)",[now,now]);bindLocalTaskSource(tx,'existing',f.origin('b').identity)})
 applySteps(f.target,steps)
 let p=await prepareProfileCutover(f.input);try{assert.deepEqual(await p.initialize(f.target,validate),record);assert.equal(count(f.target,'tasks'),1);checkSharedPublication(f,second,third);assert.equal(f.target.raw.prepare("SELECT value FROM service_meta WHERE key='local_profile_cutover_v2'").get().value,value)}finally{await p.release()}
 assert.equal(archive(f).items.filter(item=>item.notices.some(n=>n.code==='WORKFLOW_DUPLICATE')).length,2)
 p=await prepareProfileCutover(f.input);try{assert.deepEqual(await p.initialize(f.target,()=>assert.fail('must not reimport')),record);assert.equal(count(f.target,'tasks'),3);assert.equal(count(f.target,'local_equivalent_workflow_sources'),2)}finally{await p.release()}
 assert.deepEqual([a,c].map(readFileSyncSafe),originals);assert.deepEqual(record.backups.map(b=>join(dir,b.ledger_id+'.sqlite')).map(readFileSyncSafe),copies)
})
test('different cross-workspace definitions, explicit flow settings, and unavailable source never become shared publication rights',async t=>{
 for(const reason of ['different','settings','revoked']){
  const f=fixture(t,steps.slice(0,86)),{second}=threeWorkspaces(f),a=f.legacy('a',tx=>{publication(tx,'flow');if(reason==='settings')tx.run('INSERT INTO service_meta VALUES(?,?,?)',['orchestra.workflow-concurrency.v1:'+JSON.stringify(['flow',null]),'{"revision":1,"values":{"run_limit":1}}',now])}),c=f.legacy('c',tx=>publication(tx,'flow',reason==='different'?{nodes:[{node_id:'different',type:'agent'}]}:{}),{workspace:second});
  const {record}=await oldActivation(f,[a,c]);applySteps(f.target,steps);if(reason==='revoked')f.input.registry.list=()=>[f.w]
  const p=await prepareProfileCutover(f.input);try{assert.deepEqual(await p.initialize(f.target,validate),record);assert.equal(count(f.target,'workflows'),0);assert.equal(count(f.target,'local_equivalent_workflow_sources'),0)}finally{await p.release()}
 }
})
