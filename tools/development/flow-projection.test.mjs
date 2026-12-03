import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
// Execute the actual read-side SQL from the TypeScript module against a small SQLite fixture.
// This is an offline SQL smoke test, not a substitute for the full migrated-ledger integration test.
const source=readFileSync(new URL('../../src/service/queries/task-flow.ts',import.meta.url),'utf8')
const query=source.match(/ctx\.tx\.all<Row>\(`(WITH RECURSIVE[\s\S]+?)`, \[\.\.\.roots\.map/)[1]
const sql=query.replace("${roots.map(() => '?').join(',')}", '?,?')
test('batch projection selects current attempts, current child tree and live steps before capped history',()=>{
  const db=new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE tasks(task_id TEXT PRIMARY KEY,current_run_id TEXT);
      CREATE TABLE runs(run_id TEXT PRIMARY KEY,task_id TEXT,parent_run_id TEXT,parent_node_run_id TEXT);
      CREATE TABLE node_runs(node_run_id TEXT PRIMARY KEY,run_id TEXT,node_id TEXT,seq INTEGER,attempt INTEGER,status TEXT,replacement_node_run_id TEXT,parent_node_run_id TEXT);
      CREATE TABLE node_run_events(node_run_id TEXT,type TEXT);
      INSERT INTO tasks VALUES ('a','ra'),('b','rb'),('other','ro');
      INSERT INTO runs VALUES ('ra','a',NULL,NULL),('rb','b',NULL,NULL),('rc','a','ra','parent'),('bad','other','ra','parent'),('ro','other',NULL,NULL),('history','a',NULL,NULL),('oldchild','a','ra','old');
      INSERT INTO node_runs VALUES ('old','ra','same',1,1,'failed','latest',NULL),('latest','ra','same',1,2,'started',NULL,NULL),('dup','ra','same',1,1,'done',NULL,NULL),('parent','ra','parent',2,1,'started',NULL,NULL),('child','rc','child',1,1,'blocked_pre',NULL,NULL),('other','bad','other',1,1,'started',NULL,NULL),('historical','history','historical',1,1,'started',NULL,NULL),('b','rb','b',1,1,'failed',NULL,NULL),('old-child-node','oldchild','old-child-node',1,1,'started',NULL,NULL);`)
    const put=db.prepare('INSERT INTO node_runs VALUES (?,?,?,?,?,?,NULL,NULL)')
    for(let i=0;i<220;i++)put.run('history-'+i,'ra','h'+i,3+i,1,'done')
    const result=db.prepare(sql).all('a','b',200)
    const ids=result.map(r=>r.node_run_id)
    assert.equal(result.filter(r=>r.task_id==='a').length,200)
    assert.equal(result.find(r=>r.task_id==='a').total_steps,223)
    assert.equal(result.find(r=>r.node_run_id==='child').flow_parent,'parent')
    for(const id of ['latest','child','parent','b'])assert.ok(ids.includes(id))
    for(const id of ['old','dup','other','historical','old-child-node'])assert.ok(!ids.includes(id))
  } finally {db.close()}
})

test('flow header binds the current run pinned version and refuses a mismatched name',()=>{
 const q=source.match(/const validRoots = ctx\.tx\.all<[^>]+>\(`([\s\S]+?)`, roots\.map/)[1].replace("${roots.map(() => '?').join(',')}",'?,?')
 const db=new DatabaseSync(':memory:')
 try{
 db.exec(`CREATE TABLE tasks(task_id TEXT,current_run_id TEXT); CREATE TABLE runs(run_id TEXT,task_id TEXT,workflow_id TEXT,workflow_version INTEGER,started_at TEXT,workflow_definition_hash TEXT); CREATE TABLE workflow_versions(workflow_id TEXT,version TEXT,doc_json TEXT,content_hash TEXT); INSERT INTO tasks VALUES ('a','r1'),('b','r2'); INSERT INTO runs VALUES ('r1','a','wf',1,'2026-11-27T00:00:00Z','h1'),('r2','b','wf',2,NULL,'other'); INSERT INTO workflow_versions VALUES ('wf','1','{"name":"固定旧版"}','h1'),('wf','2','{"name":"不可冒用"}','h2');`)
 const result=db.prepare(q).all('a','b');assert.equal(result.find(x=>x.task_id==='a').workflow_name,'固定旧版');assert.equal(result.find(x=>x.task_id==='b').workflow_name,null)
 }finally{db.close()}
})

test('terminal transition timestamps are bound to the current attempt and retain older block reason',()=>{
 const source=readFileSync(new URL('../../src/service/queries/nodes.ts',import.meta.url),'utf8')
 const q=source.match(/`(WITH candidates AS \([\s\S]+? FROM latest WHERE rn=1 ORDER BY node_run_id,seq DESC)`,\[runId\]\)/)?.[1]
 assert.ok(q,'flow event projection query must be exercised')
 const db=new DatabaseSync(':memory:')
 try{
 db.exec(`CREATE TABLE node_runs(node_run_id TEXT,run_id TEXT,status TEXT,replacement_node_run_id TEXT,attempt INTEGER,action_generation INTEGER); CREATE TABLE node_run_events(node_run_id TEXT,type TEXT,payload TEXT,seq INTEGER,created_at TEXT); INSERT INTO node_runs VALUES ('n','r','done',NULL,2,3);`)
 const put=db.prepare('INSERT INTO node_run_events VALUES (?,?,?,?,?)');const add=(seq,body)=>put.run('n','status_changed',JSON.stringify(body),seq,'2026-11-27T00:00:0'+seq+'Z')
 add(1,{attempt:1,to:'done'});add(2,{attempt:2,action_generation:2,to:'done'});add(3,{attempt:2,action_generation:3,to:'blocked_post',verify_human:{reason:'test'}});add(4,{attempt:2,action_generation:3,to:'done'});add(5,{attempt:2,action_generation:3,to:'started'})
 const rows=db.prepare(q).all('r')
 assert.deepEqual(rows.map(r=>[r.seq,JSON.parse(r.payload).to]),[[5,'started'],[4,'done'],[3,'blocked_post']])
 assert.equal(rows[0].timing_bound,1);assert.equal(rows[1].terminal,1);assert.equal(rows[1].created_at,'2026-11-27T00:00:04Z');assert.equal(rows[2].terminal,0)
 }finally{db.close()}
})
