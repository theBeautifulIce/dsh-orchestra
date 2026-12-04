// Read-only inputs from an evidence directory; migration runs exclusively on temporary copies.
// No master credential supplied, so this cannot establish ownership or adopt existing receipts.
import { mkdtempSync, cpSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { openDb } from '../../src/infra/sqlite/driver.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const evidence=process.argv[2];if(!evidence)throw new Error('Usage: node --experimental-strip-types r11-legacy-copy-check.mjs <evidence-ledger-dir>')
const files=readdirSync(evidence).filter(f=>/^[a-f0-9]{64}\.sqlite(?:-wal|-shm)?$/u.test(f));const original=Object.fromEntries(files.map(f=>[f,digest(join(evidence,f))]));const dir=mkdtempSync(join(tmpdir(),'orch-r11-legacy-copy-'));const results=[]
try{
 for(const f of files)cpSync(join(evidence,f),join(dir,f))
 for(const f of files.filter(f=>f.endsWith('.sqlite'))){
  const db=openDb(join(dir,f));try{
   const existing=db.raw.prepare('SELECT * FROM chat_task_receipts ORDER BY message_key').all();const plans=db.raw.prepare('SELECT plan_id,content_hash FROM task_plans ORDER BY plan_id').all();const chain=db.raw.prepare('SELECT node_run_id,seq,hash FROM node_run_events ORDER BY node_run_id,seq').all();
   const meta=db.raw.prepare('SELECT key,value FROM service_meta ORDER BY key').all();const integrity=db.raw.prepare('PRAGMA quick_check').get();assert.equal(integrity.quick_check,'ok');
   const sourceScope=f.slice(0,-7);const scopes=db.raw.prepare('SELECT DISTINCT scope FROM chat_planning_progress').all();assert.ok(scopes.every(r=>r.scope===sourceScope));
   const applied=applySteps(db,loadSteps(defaultMigrationsDir()));assert.deepEqual(applied,[82,83,84,85,86,87,88,89]);assert.deepEqual(applySteps(db,loadSteps(defaultMigrationsDir())),[]);
   const after=db.raw.prepare('SELECT * FROM chat_task_receipts ORDER BY message_key').all();assert.ok(after.every(r=>r.source_scope===null));assert.deepEqual(after.map(({source_scope,...r})=>r),existing.map(r=>({...r})));
   assert.deepEqual(db.raw.prepare('SELECT plan_id,content_hash FROM task_plans ORDER BY plan_id').all(),plans);assert.deepEqual(db.raw.prepare('SELECT node_run_id,seq,hash FROM node_run_events ORDER BY node_run_id,seq').all(),chain);assert.deepEqual(db.raw.prepare('SELECT key,value FROM service_meta ORDER BY key').all(),meta);assert.equal(db.raw.prepare('PRAGMA quick_check').get().quick_check,'ok');
   results.push({ledger_id:sourceScope,applied,receipts:existing.length,plans:plans.length,chain_entries:chain.length,progress_scope_count:scopes.length,legacy_receipt_adoption:'NOT_RUN: host credential not provided'});
  }finally{db.raw.close()}
 }
 for(const f of files)assert.equal(digest(join(evidence,f)),original[f]);
 console.log(JSON.stringify({scope:'migration on isolated copies; originals unchanged, no ownership or cutover claim',results},null,2))
}finally{rmSync(dir,{recursive:true,force:true})}
