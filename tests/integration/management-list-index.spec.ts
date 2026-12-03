import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { freshLedger } from '../fixtures/ledger.ts'
import { openDb } from '../../src/infra/sqlite/driver.ts'
import { createLegacyQueryCache } from '../../src/service/local-legacy-query-cache.ts'
import { withReadTxOnReader } from '../../src/service/queries/read-tx.ts'
import { collectLedgerPage, type ReadPlan } from '../../src/service/local-management-queries.ts'

const origin = {ledger_id:'ledger',workspace_id:'workspace',session_id:'session',source_state:'available' as const}
const plan:ReadPlan = {query:'',archived:false,limit:3,overview:false,tasks:true,decisions:false,effects:false}

it('maintains exact page totals, literal Unicode search and independent revisions across writes and rollback',()=>{
  const {db}=freshLedger()
  const reader=openDb(db.file,{readonly:true})
  const page=(query:string)=>withReadTxOnReader(reader,ctx=>collectLedgerPage(reader,ctx,origin,undefined,{...plan,query}))
  try{
    const insert=db.raw.prepare("INSERT INTO tasks(task_id,title,status,revision,created_at,updated_at) VALUES (?,?,'reserved',0,'2026-01-01','2026-01-01')")
    for(const [id,title] of [['1','采购_100%📋'],['2','ÄREA'],['3','普通']])insert.run(id!,title!)
    expect(page('采购_100%📋').tasks.map(t=>t.task_id)).toEqual(['1'])
    const before=page('ärea')
    expect(before.tasks.map(t=>t.task_id)).toEqual(['2'])
    db.raw.prepare("UPDATE tasks SET title='ÄREA二' WHERE task_id='2'").run()
    expect(page('ärea').taskRevision).not.toBe(before.taskRevision)
    const after=page('ärea')
    db.raw.exec("BEGIN; UPDATE tasks SET title='暂存' WHERE task_id='2'; ROLLBACK")
    expect(page('ärea').taskRevision).toBe(after.taskRevision)
    db.raw.prepare("UPDATE tasks SET title='替换' WHERE task_id='1'").run()
    expect(page('采购').tasks).toEqual([])
    expect(page('ärea').taskRevision).toBe(after.taskRevision)
    db.raw.prepare("DELETE FROM tasks WHERE task_id='3'").run()
    expect(Object.values(page('').counts).reduce((a,b)=>a+b,0)).toBe(2)
  } finally {reader.raw.close();db.raw.close()}
})

it('reuses legacy counts only across the same SQLite version and retries reads racing a writer',()=>{
  const directory=mkdtempSync(join(tmpdir(),'orchestra-read-version-'))
  const file=join(directory,'large.sqlite'),db=openDb(file),cache=createLegacyQueryCache()
  try{
    db.raw.exec('CREATE TABLE large(n INTEGER, payload BLOB);INSERT INTO large VALUES(1,zeroblob(9000000));PRAGMA wal_checkpoint(TRUNCATE)')
    let scans=0
    const value=()=>{scans++;return (db.raw.prepare('SELECT n FROM large').get() as {n:number}).n}
    const changed=():never=>{throw Error('unexpected file replacement')}
    const read=()=>cache.read(file,memo=>memo?memo('count',value):value(),changed)
    expect(read()).toBe(1)
    expect(read()).toBe(1)
    expect(scans).toBe(1)
    db.raw.exec('UPDATE large SET n=2')
    expect(read()).toBe(2)
    const result=cache.read(file,memo=>{
      if(!memo)return value()
      const prior=memo('count',value)
      db.raw.exec('UPDATE large SET n=3')
      return prior
    },changed)
    expect(result).toBe(3)
  }finally{cache.close();db.raw.close();rmSync(directory,{recursive:true,force:true})}
})
