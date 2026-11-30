import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,symlinkSync,lstatSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,loadSteps,defaultMigrationsDir} from '../../src/infra/db/migrate.ts'
import {appendNodeRunEvent} from '../../src/infra/db/ledger.ts'
import {sha256Hex,canonicalJson} from '../../src/core/canonical.ts'
import {ledgerIdentity,deriveLedgerSecret,ledgerOwnerRecord,OWNER_KEY} from '../../src/service/local-task-ownership.ts'
import {inspectLegacySnapshot,inventoryLegacyLedgers,scanLegacyCutover} from '../../src/service/engine-v2-legacy-inventory.ts'
import {withReadTxOnReader} from '../../src/service/queries/read-tx.ts'
const human='local-dsh:fixture',master='a'.repeat(64),now='2026-11-28T00:00:00Z'
const workspace={id:'workspace-one',path:'C:/test/repository',sessionIds:['A','B']}
const registry=(workspaces=[workspace],archivedSessionIds=[])=>({list:()=>workspaces,archivedSessionIds})
const steps=loadSteps(defaultMigrationsDir())
function root(t){const d=mkdtempSync(join(tmpdir(),'orch-v2-legacy-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d}
function make(d,s,change=()=>{},w=workspace){
 const id=ledgerIdentity(w,s,human),file=join(d,id+'.sqlite'),db=openDb(file)
 const origin={identity:id,workspaceId:w.id,workspacePath:w.path,sessionId:s},secret=deriveLedgerSecret(master,id)
 try{applySteps(db,steps);db.raw.prepare('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)').run(OWNER_KEY,ledgerOwnerRecord(origin,secret),now);change(db,secret);db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')}finally{db.raw.close()}
 return {id,file,origin,secret}
}
function published(db,id='shared',name='Shared',extra=''){
 const def={workflow_id:id,workflow_version:'1',nodes:[{node_id:'a',type:'agent',...(extra?{role:extra}:{})}],edges:[]}
 const hash=sha256Hex(canonicalJson(def))
 db.raw.prepare("INSERT INTO workflows(workflow_id,name,current_version,created_by,updated_by,created_at,updated_at) VALUES(?,?,'1',?,?,?,?)").run(id,name,human,human,now,now)
 db.raw.prepare('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at,published_by) VALUES(?,?,?,?,?,?)').run(id,'1',hash,JSON.stringify(def),now,human)
}
function nodeFixture(db,status='queued'){
 db.raw.prepare("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('task-a','fixture','queued',?,?)").run(now,now)
 db.raw.prepare("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('run-a','task-a','queued',?,?)").run(now,now)
 db.raw.prepare("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,created_at,updated_at,side_effect_policy) VALUES('node-a','run-a','a',1,'agent',?,?,?,'pure')").run(status,now,now)
}
const codes=x=>x.blockers.map(b=>b.code)
test('two authorized legacy ledgers are inventoried without startup, writes or merging',t=>{
 const d=root(t),a=make(d,'A',db=>published(db)),b=make(d,'B')
 const oldA=readFileSync(a.file),oldB=readFileSync(b.file)
 const result=inventoryLegacyLedgers(d,registry(),human,master)
 assert.equal(result.kind,'read_only_preflight');assert.equal(result.eligible_for_next_preflight_step,true)
 assert.equal(result.inventories.length,2);assert.equal(result.inventories.find(x=>x.ledger_id===a.id).versions.length,1)
 assert.deepEqual(readFileSync(a.file),oldA);assert.deepEqual(readFileSync(b.file),oldB)
 assert.equal(result.inventory_digest,inventoryLegacyLedgers(d,registry(),human,master).inventory_digest)
})
test('incorrect credential, moved workspace and forged owner cannot be promoted',t=>{
 const d=root(t);make(d,'A',db=>published(db))
 for(const x of [inventoryLegacyLedgers(d,registry(),human,'b'.repeat(64)),inventoryLegacyLedgers(d,registry([{...workspace,path:'C:/other'}]),human,master)]){
  assert.equal(x.inventories.length,0);assert.equal(x.eligible_for_next_preflight_step,false);assert.ok(codes(x).includes('UNREADABLE_OR_UNAUTHORIZED_LEDGER'))
 }
})
test('archived source is retained in inventory but not reactivated',t=>{
 const d=root(t);make(d,'A',db=>published(db))
 const x=inventoryLegacyLedgers(d,registry([{...workspace,sessionIds:['B']}],['A']),human,master)
 assert.equal(x.inventories[0].source_state,'archived');assert.equal(x.inventories[0].versions.length,1)
})
test('active run and node, unsettled command and unstarted plan prevent cutover',t=>{
 const d=root(t);make(d,'A',db=>{
  nodeFixture(db)
  db.raw.prepare("INSERT INTO inbox(kind,operation_id,request_hash,status,created_at) VALUES('test','op','hash','running',?)").run(now)
  db.raw.prepare("INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES('plan',?,'{}','{}','{}','hash','start-op',?)").run(human,now)
 })
 const x=inventoryLegacyLedgers(d,registry(),human,master)
 assert.equal(x.eligible_for_next_preflight_step,false)
 for(const code of ['ACTIVE_RUN','ACTIVE_NODE','UNSETTLED_COMMAND','UNSTARTED_PLAN'])assert.ok(codes(x).includes(code),code)
})
test('same workflow id and divergent pinned definitions are explicit conflicts, not overwritten',t=>{
 const d=root(t);make(d,'A',db=>published(db,'shared','A'));make(d,'B',db=>published(db,'shared','B','different'))
 const x=inventoryLegacyLedgers(d,registry(),human,master)
 assert.equal(x.eligible_for_next_preflight_step,false)
 assert.ok(codes(x).includes('WORKFLOW_ID_COLLISION'));assert.ok(codes(x).includes('WORKFLOW_VERSION_COLLISION'))
})
test('a valid HMAC owner does not waive the full node-chain check',t=>{
 const d=root(t);make(d,'A',db=>{nodeFixture(db,'started');withTx(db,tx=>appendNodeRunEvent(tx,'wrong-key','node-a','status_changed',{to:'started'}))})
 const x=inventoryLegacyLedgers(d,registry(),human,master)
 assert.equal(x.inventories.length,1);assert.ok(codes(x).includes('HASH_CHAIN_INVALID'));assert.equal(x.eligible_for_next_preflight_step,false)
})
test('schema digest mismatch is fail closed, no normalizing migration is attempted',t=>{
 const d=root(t);make(d,'A',db=>db.raw.exec("UPDATE schema_migrations SET checksum='bad' WHERE version=81"))
 const x=inventoryLegacyLedgers(d,registry(),human,master)
 assert.ok(codes(x).includes('SCHEMA_OR_CHECKSUM_UNSUPPORTED'));assert.equal(x.eligible_for_next_preflight_step,false)
})
// Both audit and activation use the same inventory guard. Match its exact
// error, not a fixture failure or a later authorization/SQLite failure.
function assertNonregularLedgerRejected(d,a){
 const before=readFileSync(a.file)
 for(const scan of [inventoryLegacyLedgers,scanLegacyCutover]){
  assert.throws(()=>scan(d,registry(),human,master),{code:'FORBIDDEN',message:'旧账本不是普通文件'})
 }
 assert.deepEqual(readFileSync(a.file),before)
}
test('known ledger-looking directory is rejected by audit and cutover (no link privilege needed)',t=>{
 const d=root(t),a=make(d,'A'),other=join(d,ledgerIdentity(workspace,'B',human)+'.sqlite')
 mkdirSync(other)
 assertNonregularLedgerRejected(d,a)
})
// Windows file symlinks may require elevation or Developer Mode. Prefer a
// real directory junction there (no elevation normally needed). Keep the
// native file-link assertion on other platforms and Windows when permitted.
// Only fixture creation may be unavailable; scanner assertions must never
// be caught, ignored, or turned into skips.
for(const kind of ['directory link','file symlink'])test(`known ledger-looking ${kind} is rejected by audit and cutover`,t=>{
 const d=root(t),a=make(d,'A'),other=join(d,ledgerIdentity(workspace,'B',human)+'.sqlite')
 const directoryLink=kind==='directory link',target=directoryLink?join(d,'link-target'):a.file
 if(directoryLink)mkdirSync(target)
 try{symlinkSync(target,other,directoryLink?(process.platform==='win32'?'junction':'dir'):'file')}
 catch(error){
  if(process.platform==='win32'&&['EPERM','EACCES'].includes(error?.code)){
   // The separate directory test still exercises real rejection on every host.
   t.skip(`Windows fixture link creation denied (${error.code}); no production assertion was executed`);return
  }
  throw error
 }
 assert.ok(lstatSync(other).isSymbolicLink(),'expected an actual filesystem link')
 assertNonregularLedgerRejected(d,a)
})
test('actual ledger inspection remains structural only without host credential',t=>{
 const d=root(t),a=make(d,'A',db=>published(db))
 const db=openDb(a.file,{readonly:true})
 try{const x=withReadTxOnReader(db,ctx=>inspectLegacySnapshot(ctx,a.id));assert.equal(x.versions.length,1);assert.ok(!('eligible_for_next_preflight_step' in x));assert.throws(()=>db.raw.exec('DELETE FROM workflows'))}finally{db.raw.close()}
})

test('82 preflight cannot adopt a mixed-source database as a single legacy authority',t=>{
 const d=root(t);make(d,'A',db=>{db.raw.prepare("INSERT INTO chat_planning_progress(request_key,actor,scope,input_hash,stage,updated_ms) VALUES('request',?,'wrong-source','hash','planning',1)").run(human)})
 const result=inventoryLegacyLedgers(d,registry(),human,master)
 assert.equal(result.eligible_for_next_preflight_step,false);assert.ok(codes(result).includes('CHAT_SOURCE_SCOPE_MISMATCH'))
})
