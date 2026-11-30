import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, withTx, makeTx } from '../../src/infra/sqlite/driver.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { canonicalJson, sha256Hex } from '../../src/core/canonical.ts'
import { ledgerIdentity, deriveLedgerSecret, ledgerOwnerRecord, OWNER_KEY } from '../../src/service/local-task-ownership.ts'
import { registerLocalExecutionSource, bindLocalTaskSource, adoptProvenLocalLegacyAuthority } from '../../src/service/local-task-authority.ts'
import { bindLocalWorkflowSource, localWorkflowWorkspace, assertWorkflowWorkspace, localWorkflowAccess, assertLocalWorkflowAccess, assertLocalPublishedClosure } from '../../src/service/local-workflow-directory.ts'
import { resolveSemanticWorkflow } from '../../src/service/semantic-workflow.ts'
import { stageLegacyPublicationDirectory } from '../../src/service/engine-v2-directory-import.ts'
const now='2026-11-28T00:00:00Z',human='local-dsh:test',master='d'.repeat(64),steps=loadSteps(defaultMigrationsDir())
const w1={id:'w1',path:'C:/test',sessionIds:['A','B']},w2={id:'w2',path:'C:/elsewhere',sessionIds:['C']}
const origin=(w,s)=>({identity:ledgerIdentity(w,s,human),workspaceId:w.id,workspacePath:w.path,sessionId:s})
const A=origin(w1,'A'),B=origin(w1,'B'),C=origin(w2,'C')
const registry={list:()=>[w1,w2],archivedSessionIds:[]}
function db(t){const d=openDb(':memory:');applySteps(d,steps);t.after(()=>d.raw.close());return d}
function workflow(tx,id,source,opts={}){
 const {name='Review',status='active',scope='reusable',owner=null,versions=['1'],nodes=[{node_id:'a',type:'agent'}],current=versions.at(-1)}=opts
 tx.run('INSERT INTO workflows(workflow_id,name,status,current_version,created_by,updated_by,created_at,updated_at,scope,owner_task_id) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,name,status,current,human,human,now,now,scope,owner]);
 if(source)bindLocalWorkflowSource(tx,id,source.identity);
 for(const version of versions){const def={workflow_id:id,workflow_version:version,nodes,edges:[]},body=canonicalJson(def),hash=sha256Hex(body);
  tx.run('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at,published_by) VALUES(?,?,?,?,?,?)',[id,version,hash,body,now,human]);}
}
function setup(d){withTx(d,tx=>[A,B,C].forEach(s=>registerLocalExecutionSource(tx,s)))}
const pin=(name='Review',version)=>({name,quote:name,source_message_id:'m1',...(version&&{version})})
const is=code=>e=>e?.code===code
function file(t){const directory=mkdtempSync(join(tmpdir(),'orch-r11-dir-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));return directory}
function legacy(directory,source,fill=()=>{}){
 const filename=join(directory,source.identity+'.sqlite'),d=openDb(filename);
 try{applySteps(d,steps.slice(0,81));withTx(d,tx=>{tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[OWNER_KEY,ledgerOwnerRecord(source,deriveLedgerSecret(master,source.identity)),now]);fill(tx)});d.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')}finally{d.raw.close()}
 return filename
}
function stage(target,directory,ids,extra={}){return stageLegacyPublicationDirectory(target,{directory,ledgerIds:ids.map(s=>s.identity),registry,human,master,validateDefinition:def=>assert.ok(Array.isArray(def.nodes)&&def.nodes.length),...extra})}
test('shared directory resolves fixed versions in another session of same workspace, not same-name foreign workflow',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{workflow(tx,'review-a',A,{versions:['1','2']});workflow(tx,'review-c',C);workflow(tx,'disabled',B,{status:'disabled'});});
 assert.deepEqual(resolveSemanticWorkflow(d,pin('Review','1'),B.identity),{workflow_id:'review-a',workflow_version:'1'});
 assert.deepEqual(resolveSemanticWorkflow(d,pin(),A.identity),{workflow_id:'review-a',workflow_version:'2'});
 assert.deepEqual(resolveSemanticWorkflow(d,pin(),C.identity),{workflow_id:'review-c',workflow_version:'1'});
 assert.throws(()=>resolveSemanticWorkflow(d,pin('review-c'),B.identity),is('WORKFLOW_NOT_PUBLISHED'));
 assert.throws(()=>resolveSemanticWorkflow(d,pin(),undefined),is('FORBIDDEN'));
 assert.throws(()=>resolveSemanticWorkflow(d,pin(),'wrong'),is('FORBIDDEN'));
 withTx(d,tx=>workflow(tx,'another',B));assert.throws(()=>resolveSemanticWorkflow(d,pin(),A.identity),is('RESOLUTION_NOT_AVAILABLE'));
})
test('task-local workflow must bind the real task owner and never enters reusable lookup',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('a','a','reserved',?,?)",[now,now]);bindLocalTaskSource(tx,'a',A.identity);workflow(tx,'local',A,{scope:'task_local',owner:'a'});});
 assert.throws(()=>withTx(d,tx=>workflow(tx,'wrong',B,{scope:'task_local',owner:'a'})),/workflow task owner source mismatch/);
 assert.throws(()=>resolveSemanticWorkflow(d,pin('local'),A.identity),is('WORKFLOW_NOT_PUBLISHED'));
 assert.throws(()=>d.raw.exec("UPDATE workflows SET scope='reusable',owner_task_id=NULL WHERE workflow_id='local'"),/immutable/);
 assert.throws(()=>assertWorkflowWorkspace(makeTx(d.raw),'local',localWorkflowWorkspace(makeTx(d.raw),C.identity)),is('FORBIDDEN'));
})
test('legacy adoption backfills workflows and assigns subsequent publication in the insert transaction',t=>{
 const d=db(t);withTx(d,tx=>{tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[OWNER_KEY,ledgerOwnerRecord(A,deriveLedgerSecret(master,A.identity)),now]);workflow(tx,'old',null);adoptProvenLocalLegacyAuthority(tx,A,deriveLedgerSecret(master,A.identity));workflow(tx,'new',null,{name:'New'})});
 assert.deepEqual(resolveSemanticWorkflow(d,pin('old')),{workflow_id:'old',workflow_version:'1'});
 assert.deepEqual(resolveSemanticWorkflow(d,pin('new')),{workflow_id:'new',workflow_version:'1'});
 assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM local_workflow_sources').get().n,2);
})
test('staging copies only authenticated reusable published versions and preserves definitions, original bytes and provenance',t=>{
 const dir=file(t),a=legacy(dir,A,tx=>{workflow(tx,'parent',null,{versions:['1','2'],nodes:[{node_id:'sub',type:'subworkflow',subworkflow:{workflow_id:'child',pinned_version:1}}]});workflow(tx,'private',null,{scope:'task_local',owner:'old-task'});}),b=legacy(dir,B,tx=>workflow(tx,'child',null,{name:'Child'}));
 const before=[readFileSync(a),readFileSync(b)],d=db(t);const r=stage(d,dir,[A,B]);assert.equal(r.workflows,2);assert.equal(r.versions,3);
 assert.deepEqual(resolveSemanticWorkflow(d,pin('parent','1'),B.identity),{workflow_id:'parent',workflow_version:'1'});
 assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM local_imported_workflow_versions').get().n,3);assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM tasks').get().n,0);
 assert.equal(d.raw.prepare("SELECT 1 FROM workflows WHERE workflow_id='private'").get(),undefined);
 assert.throws(()=>stage(d,dir,[A,B]),/全新暂存账本/);assert.deepEqual([readFileSync(a),readFileSync(b)],before);
})
test('missing or cross-workspace child, invalid hash and duplicate workflow identities block staging without partial rows',t=>{
 for(const kind of ['missing','foreign','duplicate','hash']){
  const dir=file(t),d=db(t);let sources=[A];legacy(dir,A,tx=>workflow(tx,'parent',null,{nodes:kind==='duplicate'||kind==='hash'?[{node_id:'a',type:'agent'}]:[{node_id:'sub',type:'subworkflow',subworkflow:{workflow_id:'child',pinned_version:1}}]}));
  if(kind==='foreign'){legacy(dir,C,tx=>workflow(tx,'child',null));sources.push(C)}
  if(kind==='duplicate'){legacy(dir,B,tx=>workflow(tx,'parent',null));sources.push(B)}
  if(kind==='hash'){const bad=openDb(join(dir,A.identity+'.sqlite'));try{bad.raw.exec('DROP TRIGGER workflow_versions_no_update');bad.raw.exec("UPDATE workflow_versions SET content_hash='bad'")}finally{bad.raw.close()}}
  assert.throws(()=>stage(d,dir,sources));assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,0);assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM local_execution_sources').get().n,0);
 }
})
test('staging refuses an unstarted plan, bad credential, or actual directory validator rejection',t=>{
 const dir=file(t),d=db(t);legacy(dir,A,tx=>{workflow(tx,'a',null);tx.run("INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at) VALUES('p',?,'{}','{}','{}','h','op',?)",[human,now])});
 assert.throws(()=>stage(d,dir,[A]),/迁移阻断项/);assert.throws(()=>stage(d,dir,[A],{master:'e'.repeat(64)}),is('FORBIDDEN'));
 const other=file(t);legacy(other,A,tx=>workflow(tx,'a',null));assert.throws(()=>stage(d,other,[A],{validateDefinition(){throw Error('actual validation failure')}}),/actual validation failure/);
 assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,0);
})

test('staging cannot silently skip a legacy ledger or ignore a new ledger appearing during validation',t=>{
 const dir=file(t),d=db(t);legacy(dir,A,tx=>workflow(tx,'a',null));legacy(dir,B,tx=>workflow(tx,'b',null));
 assert.throws(()=>stage(d,dir,[A]),is('STALE_GENERATION'));
 let added=false;assert.throws(()=>stage(d,dir,[A,B],{validateDefinition(){if(!added){added=true;legacy(dir,C,tx=>workflow(tx,'c',null))}}}),is('STALE_GENERATION'));
 assert.equal(d.raw.prepare('SELECT COUNT(*) n FROM workflows').get().n,0);
})

const sub=(id,version=1)=>[{node_id:'sub',type:'subworkflow',subworkflow:{workflow_id:id,pinned_version:version}}]
const closure=(d,id,scope,version=1,ownerTaskId)=>assertLocalPublishedClosure(makeTx(d.raw),{workflowId:id,version,sourceScope:scope.identity,ownerTaskId})
function reserve(tx,id,scope){tx.run('INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?)',[id,id,'reserved',now,now]);bindLocalTaskSource(tx,id,scope.identity)}
test('management list filters before pagination and private workflow is not exposed to a different session',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{reserve(tx,'task-a',A);workflow(tx,'0-foreign',C);workflow(tx,'1-local',A,{scope:'task_local',owner:'task-a'});workflow(tx,'2-shared',A);workflow(tx,'3-shared',B)});
 const tx=makeTx(d.raw),access=localWorkflowAccess(tx,B.identity)
 assert.deepEqual(tx.all('SELECT w.workflow_id FROM workflows w WHERE 1=1'+access.sql+' ORDER BY w.workflow_id LIMIT 1',access.params).map(r=>r.workflow_id),['2-shared']);
 assert.doesNotThrow(()=>assertLocalWorkflowAccess(tx,'1-local',A.identity));assert.doesNotThrow(()=>assertLocalWorkflowAccess(tx,'2-shared',B.identity));
 assert.throws(()=>assertLocalWorkflowAccess(tx,'1-local',B.identity),is('WORKFLOW_NOT_FOUND'));assert.throws(()=>assertLocalWorkflowAccess(tx,'0-foreign',A.identity),is('WORKFLOW_NOT_FOUND'));
 assert.throws(()=>localWorkflowAccess(tx),is('FORBIDDEN'));
})
test('runtime closure uses fixed immutable version without requiring editor document',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{workflow(tx,'parent',A,{nodes:sub('child',1)});workflow(tx,'child',B,{versions:['1','2'],nodes:sub('leaf')});workflow(tx,'leaf',A)});
 assert.doesNotThrow(()=>closure(d,'parent',B));
 assert.throws(()=>closure(d,'parent',C),is('FORBIDDEN'));
 assert.throws(()=>closure(d,'parent',A,2),is('WORKFLOW_NOT_PUBLISHED'));
})
test('authorized root cannot indirectly access a different workspace',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{workflow(tx,'parent',A,{nodes:sub('child')});workflow(tx,'child',B,{nodes:sub('foreign')});workflow(tx,'foreign',C)});
 assert.throws(()=>closure(d,'parent',A),is('FORBIDDEN'));
})
test('task-local children must belong to the parent task; reusable root cannot pin private child',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{reserve(tx,'task-a',A);reserve(tx,'task-b',A);workflow(tx,'private',A,{scope:'task_local',owner:'task-a'});workflow(tx,'allowed',A,{scope:'task_local',owner:'task-a',nodes:sub('private')});workflow(tx,'wrong-owner',A,{scope:'task_local',owner:'task-b',nodes:sub('private')});workflow(tx,'public',A,{nodes:sub('private')})});
 assert.doesNotThrow(()=>closure(d,'allowed',A,1,'task-a'));
 assert.throws(()=>closure(d,'allowed',B,1,'task-a'),is('FORBIDDEN'));
 assert.throws(()=>closure(d,'wrong-owner',A,1,'task-b'),is('FORBIDDEN'));
 assert.throws(()=>closure(d,'public',A,1,'task-a'),is('FORBIDDEN'));
})
test('runtime closure rejects missing publication, invalid hash, cycles and depth overflow',t=>{
 const d=db(t);setup(d);withTx(d,tx=>{workflow(tx,'parent',A,{nodes:sub('child',2)});workflow(tx,'child',B);workflow(tx,'self',A,{nodes:sub('self')});workflow(tx,'d0',A,{nodes:sub('d1')});workflow(tx,'d1',A,{nodes:sub('d2')});workflow(tx,'d2',B,{nodes:sub('d3')});workflow(tx,'d3',B);workflow(tx,'hash',A)});
 assert.throws(()=>closure(d,'parent',A),is('WORKFLOW_NOT_PUBLISHED'));
 assert.throws(()=>closure(d,'self',A),is('SUBWORKFLOW_CYCLE'));
 assert.throws(()=>closure(d,'d0',A),is('SUBWORKFLOW_DEPTH_EXCEEDED'));
 d.raw.exec('DROP TRIGGER workflow_versions_no_update');d.raw.exec("UPDATE workflow_versions SET content_hash='bad' WHERE workflow_id='hash'");
 assert.throws(()=>closure(d,'hash',A),is('WORKFLOW_VERSION_IMMUTABLE'));
})
