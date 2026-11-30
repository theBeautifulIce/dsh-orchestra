import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDb, observeSqlite } from '../../src/infra/sqlite/driver.ts'
import { ledgerIdentity, deriveLedgerSecret, ledgerOwnerRecord, OWNER_KEY, withLocalLedger, authorizeLedger, publicOrigin } from '../../src/service/local-task-ownership.ts'
import { withReadTxOnReader } from '../../src/service/queries/read-tx.ts'
import { scanLocalTaskProjection, assertIndexedTaskRows } from '../../src/service/local-task-projection.ts'

const human='local-dsh:pagination', master='a'.repeat(64), now='2026-11-27T00:00:00.000Z'
function fixture(t, n=3) {
  const directory=mkdtempSync(join(tmpdir(),'orchestra-r8-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  let workspaces=Array.from({length:n},(_,i)=>({id:'w'+i,path:join(directory,'w'+i),sessionIds:['s'+i]}))
  let archived=[]
  const registry={list:()=>workspaces,get archivedSessionIds(){return archived}}
  const refs=workspaces.map((w,i)=>{
    const sessionId=w.sessionIds[0],identity=ledgerIdentity(w,sessionId,human),file=join(directory,identity+'.sqlite')
    const origin={identity,workspaceId:w.id,workspacePath:w.path,sessionId},secret=deriveLedgerSecret(master,identity)
    const db=openDb(file)
    try {
      // Real SQLite and the production index SQL; this is a minimal read-projection
      // fixture, not a full DSH ledger or proof of real Desktop behavior.
      db.raw.exec(`CREATE TABLE service_meta(key TEXT PRIMARY KEY,value TEXT,updated_at TEXT);
        CREATE TABLE events(seq INTEGER PRIMARY KEY);
        CREATE TABLE tasks(task_id TEXT PRIMARY KEY,title TEXT,current_run_id TEXT);
        CREATE TABLE task_attention_order(task_id TEXT PRIMARY KEY,lane TEXT,archived INTEGER,sort_at TEXT,sort_weight INTEGER);
        CREATE TABLE runs(run_id TEXT PRIMARY KEY,task_id TEXT);
        CREATE TABLE node_runs(node_run_id TEXT PRIMARY KEY,run_id TEXT,node_type TEXT);
        CREATE TABLE decisions(decision_id TEXT PRIMARY KEY,run_id TEXT,kind TEXT,status TEXT,created_at TEXT,payload_json TEXT,expires_at TEXT,confirm_required INTEGER,priority TEXT,node_run_id TEXT,approver TEXT);
        CREATE VIEW human_decision_inbox AS SELECT decision_id FROM decisions WHERE status='pending';`)
      db.raw.prepare('INSERT INTO service_meta VALUES(?,?,?)').run(OWNER_KEY,ledgerOwnerRecord(origin,secret),now)
      db.raw.prepare('INSERT INTO service_meta VALUES(?,?,?)').run('instance_epoch','7',now)
      db.raw.prepare('INSERT INTO tasks VALUES(?,?,?)').run('same-task','任务 '+i,'r')
      db.raw.prepare('INSERT INTO task_attention_order VALUES(?,?,?,?,?)').run('same-task','running',0,now,2)
      db.raw.prepare('INSERT INTO runs VALUES(?,?)').run('r','same-task')
      db.raw.prepare('INSERT INTO node_runs VALUES(?,?,?)').run('nr','r','approval')
      db.raw.prepare('INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('d','r','pre_execution','pending',now,JSON.stringify({node_type:'approval',target_summary:'核对采购明细后批准',internal_token:'never project'}),null,1,'high','nr','human')
    }finally{db.raw.close()}
    return {file,identity,origin}
  })
  const page=(params={},signal)=>scanLocalTaskProjection(directory,registry,human,master,{limit:1,...params},signal)
  const update=(i,sql)=>{const db=openDb(refs[i].file);try{db.raw.exec(sql)}finally{db.raw.close()}}
  return {directory,registry,refs,page,update,revoke:i=>{workspaces=workspaces.filter(w=>w.id!=='w'+i)},archive:i=>{archived.push('s'+i);workspaces=workspaces.map(w=>w.id==='w'+i?{...w,sessionIds:[]}:w)}}
}
const code=(c)=>e=>e?.code===c
const keys=p=>p.page.map(t=>JSON.stringify([t.origin.ledger_id,t.task_id]))

test('real WAL/SHM creation and physical checkpoint do not expire task or decision cursors',async t=>{
  const f=fixture(t)
  const observers=f.refs.map(r=>observeSqlite(r.file));t.after(()=>observers.forEach(o=>o.stop()))
  const first=await f.page();assert.equal(first.total,3);assert.equal(first.pending_decisions,3)
  // A real unrelated event write and checkpoint change the database metadata
  // without changing either business projection.
  f.update(0,'INSERT INTO events VALUES(1); PRAGMA wal_checkpoint(TRUNCATE)')
  const second=await f.page({cursor:first.next_cursor,decisionCursor:first.decision_next_cursor})
  const third=await f.page({cursor:second.next_cursor,decisionCursor:second.decision_next_cursor})
  assert.equal(new Set([...keys(first),...keys(second),...keys(third)]).size,3)
  assert.equal(third.next_cursor,null);assert.equal(third.decision_next_cursor,null)
  assert.equal(new Set([first,second,third].map(p=>p.decisions[0].origin.ledger_id)).size,3)
  for(const r of f.refs)withLocalLedger(f.directory,r.identity,db=>assert.equal(db.epoch,7))
  for(const o of observers)assert.deepEqual(o.snapshot(),{readConnections:0,writeConnections:0,activeStatements:0})
})
test('task and approval revisions are independent; real relevant changes invalidate only their cursor',async t=>{
  const f=fixture(t), first=await f.page()
  f.update(0,"UPDATE decisions SET status='resolved'")
  assert.equal((await f.page({cursor:first.next_cursor})).total,3)
  await assert.rejects(f.page({decisionCursor:first.decision_next_cursor}),code('CURSOR_EXPIRED'))
  const next=await f.page()
  f.update(0,"UPDATE task_attention_order SET sort_at='2026-11-27T01:00:00.000Z',sort_weight=3,lane='attention'")
  assert.equal((await f.page({decisionCursor:next.decision_next_cursor})).pending_decisions,2)
  await assert.rejects(f.page({cursor:next.next_cursor}),code('CURSOR_EXPIRED'))
})
test('normalized filters, strict cursor kind/limit, TTL and malformed input',async t=>{
  const f=fixture(t), first=await f.page({query:'任务 '})
  assert.equal((await f.page({query:' 任务',cursor:first.next_cursor})).total,3)
  await assert.rejects(f.page({query:'other',cursor:first.next_cursor}),code('CURSOR_FILTER_MISMATCH'))
  await assert.rejects(f.page({query:'任务',limit:2,cursor:first.next_cursor}),code('CURSOR_FILTER_MISMATCH'))
  await assert.rejects(f.page({query:'任务',decisionCursor:first.next_cursor}),code('CURSOR_FILTER_MISMATCH'))
  const stale=JSON.parse(Buffer.from(first.next_cursor,'base64url').toString());stale[5]-=11*60*1000
  await assert.rejects(f.page({query:'任务',cursor:Buffer.from(JSON.stringify(stale)).toString('base64url')}),code('CURSOR_EXPIRED'))
  await assert.rejects(f.page({cursor:'not valid'}),code('CURSOR_EXPIRED'))
  await assert.rejects(f.page({limit:0}),code('PAYLOAD_SCHEMA_INVALID'))
})
test('archive, changed membership, tampered owner and revoked workspace never reuse stale projection',async t=>{
  const f=fixture(t), first=await f.page()
  f.archive(0)
  await assert.rejects(f.page({cursor:first.next_cursor}),code('CURSOR_EXPIRED'))
  const history=await f.page({workspace:'w0'});assert.equal(history.page[0].origin.source_state,'archived')
  const before=await f.page();f.revoke(1)
  await assert.rejects(f.page({cursor:before.next_cursor}),code('CURSOR_EXPIRED'))
  const after=await f.page({limit:20});assert.equal(after.total,2);assert.equal(after.unavailable_ledgers,1)
  f.update(2,`UPDATE service_meta SET value='invalid' WHERE key='${OWNER_KEY}'`)
  const tampered=await f.page({limit:20});assert.equal(tampered.total,1);assert.equal(tampered.unavailable_ledgers,2)
  assert.equal(tampered.page[0].origin.workspace_id,'w0')
})
test('hydration rejects changed or removed page row instead of advancing a short page',async t=>{
  const f=fixture(t), p=await f.page(), row=p.page[0], i=f.refs.findIndex(r=>r.identity===row.origin.ledger_id)
  f.update(i,"UPDATE tasks SET title='changed' WHERE task_id='same-task'")
  const read=()=>withLocalLedger(f.directory,row.origin.ledger_id,db=>withReadTxOnReader(db,ctx=>{
    const {origin,state}=authorizeLedger(db,row.origin.ledger_id,master,f.registry,human)
    return assertIndexedTaskRows(ctx,[row],publicOrigin(origin,state),{cursor:'continuation'})
  }))
  assert.throws(read,code('CURSOR_EXPIRED'))
  f.update(i,"DELETE FROM task_attention_order WHERE task_id='same-task'")
  assert.throws(read,code('CURSOR_EXPIRED'))
})
test('cancelled scan, unavailable sidecar, and decision archive filter',async t=>{
  const f=fixture(t),abort=new AbortController();abort.abort()
  await assert.rejects(f.page({},abort.signal),e=>e?.name==='AbortError')
  f.update(0,"UPDATE task_attention_order SET archived=1")
  const p=await f.page({archived:true});assert.equal(p.total,1);assert.equal(p.pending_decisions,3)
  // An attachment directory is invalid even when a ledger's filename is valid.
  const wal=f.refs[1].file+'-wal';rmSync(wal,{force:true});writeFileSync(join(f.directory,'not-a-ledger'),'x')
  // On Windows symlink creation may require additional privilege. A directory
  // exercises the same production nonregular-file rejection portably.
  mkdirSync(wal)
  const after=await f.page({limit:20});assert.equal(after.unavailable_ledgers,1)
  assert.ok(after.page.every(row=>row.origin.workspace_id!=='w1'))
})

test('revocation during yielded scan cannot publish already-read origins',async t=>{
  const f=fixture(t,17),pending=f.page({limit:20})
  // The scanner yields before its 16th ledger. Revoke every workspace while
  // it is suspended; already-read rows cannot escape in a partial page.
  // Schedule registry change as a microtask so it runs before the setImmediate.
  await Promise.resolve();for(let i=0;i<17;i++)f.revoke(i)
  await assert.rejects(pending,code('SERVICE_UNAVAILABLE'))
  const empty=await f.page({limit:20});assert.equal(empty.total,0);assert.equal(empty.unavailable_ledgers,17)
})

// Explicit scale probe, not a mandatory pre-install gate. Real minimal SQLite
// files, not just 1000 hashed IDs or a measurement of full Desktop hydration.
if(process.env.ORCHESTRA_R8_SCALE==='1') test('optional 1000 physical ledger projection scale',async t=>{
  const f=fixture(t,1000),start=performance.now(),first=await f.page({limit:20}),cold=performance.now()-start
  const again=performance.now(),second=await f.page({limit:20,cursor:first.next_cursor}),next=performance.now()-again
  assert.equal(first.total,1000);assert.equal(first.ledger_count,1000);assert.equal(first.unavailable_ledgers,0)
  assert.equal(second.page.length,20);assert.equal(new Set([...keys(first),...keys(second)]).size,40)
  t.diagnostic(JSON.stringify({physical_ledgers:1000,projection_first_ms:Math.round(cold),projection_next_ms:Math.round(next),rss_bytes:process.memoryUsage().rss,fixture:'minimal SQLite projection, no Desktop hydration'}))
})

test('approval index exposes real bounded subject and confirmation facts, not raw payload, and corrupt JSON stays readable',async t=>{
 const f=fixture(t), first=await f.page(); const row=first.decisions[0]
 assert.equal(row.target_summary,'核对采购明细后批准');assert.equal(row.workflow_approval,true);assert.equal(row.confirm_required,true);assert.equal(row.priority,'high');assert.equal(row.summary_truncated,false);assert.ok(!JSON.stringify(row).includes('never project'))
 f.update(0,"UPDATE decisions SET payload_json='invalid json'")
 assert.equal((await f.page({cursor:first.next_cursor})).total,3)
 await assert.rejects(f.page({decisionCursor:first.decision_next_cursor}),code('CURSOR_EXPIRED'))
 const after=await f.page({limit:20});assert.equal(after.unavailable_ledgers,0);assert.equal(after.decisions.find(d=>d.origin.workspace_id==='w0').target_summary,null)
 f.update(0,`UPDATE decisions SET payload_json=json_object('node_type','approval','target_summary','${'核'.repeat(520)}')`)
 const long=(await f.page({limit:20})).decisions.find(d=>d.origin.workspace_id==='w0');assert.equal(long.target_summary.length,500);assert.equal(long.summary_truncated,true)
})


test('approval index does not classify an agent payload as a workflow gate without a real node binding',async t=>{
 const f=fixture(t);assert.equal((await f.page()).decisions[0].workflow_approval,true)
 f.update(0,"UPDATE node_runs SET node_type='agent'")
 const row=(await f.page({workspace:'w0'})).decisions[0];assert.equal(row.workflow_approval,false);assert.equal(row.target_summary,'核对采购明细后批准')
})
