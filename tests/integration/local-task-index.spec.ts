import { mkdtempSync, rmSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect,it } from 'vitest'
import { freshLedger } from '../fixtures/ledger.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { createRun } from '../../src/service/runs.ts'
import { createLocalTaskIndex } from '../../src/service/local-task-index.ts'
import { ledgerIdentity, deriveLedgerSecret, ledgerOwnerRecord, OWNER_KEY, getAuthorizedLedger } from '../../src/service/local-task-ownership.ts'
import { localTaskRead } from '../../src/service/local-task-reads.ts'
import { openDb } from '../../src/infra/sqlite/driver.ts'
const human='local-dsh:test',master='a'.repeat(64),now='2026-11-27T00:00:00.000Z'
it('discovers all authorized ledgers without serving sessions, pages and routes exact tasks, preserves archived history',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'orch-center-'))
 let workspaces=[{id:'w1',path:join(dir,'w1'),sessionIds:['A']},{id:'w2',path:join(dir,'w2'),sessionIds:['B']}],archived:string[]=[]
 const registry={list:()=>workspaces,get archivedSessionIds(){return archived}}
 const refs:{identity:string;task_id:string;run_id:string}[]=[]
 try {
  for(const w of workspaces){const s=w.sessionIds[0]!,identity=ledgerIdentity(w,s,human),secret=deriveLedgerSecret(master,identity),{db,file}=freshLedger(dir)
   try{const catalog=new WorkflowCatalog('S2',db);catalog.load({workflow_id:'wf-index',workflow_version:'1',pass_conditions:[{path:'evidence.exitCode',op:'eq',value:0}],nodes:[{node_id:'n1',type:'agent'}]});const r=createRun(db,catalog,{taskTitle:'任务 '+s,workflowId:'wf-index',workflowVersion:'1',now});refs.push({identity,task_id:r.task_id,run_id:r.run_id});db.raw.prepare('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)').run(OWNER_KEY,ledgerOwnerRecord({identity,workspaceId:w.id,workspacePath:w.path,sessionId:s},secret),now)}finally{db.raw.close()}
   renameSync(file,join(dir,identity+'.sqlite'))
  }
  const index=createLocalTaskIndex(dir,registry,human)
  const first=await index.page(master,{limit:1});expect(first.total).toBe(2);expect(first.ledger_count).toBe(2);expect(first.items).toHaveLength(1);expect(first.next_cursor).not.toBeNull()
  // SQLite reader-created sidecars and unrelated metadata writes must not
  // change task membership. This exercises the full production page hydration.
  const physical=openDb(join(dir,refs[0]!.identity+'.sqlite'))
  try{physical.raw.prepare('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)').run('r8_test_unrelated','1',now);physical.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')}finally{physical.raw.close()}
  const second=await index.page(master,{limit:1,cursor:first.next_cursor!});expect(second.items).toHaveLength(1);expect(second.items[0]?.task_id).not.toBe(first.items[0]?.task_id);expect(second.next_cursor).toBeNull()
  const all=await index.page(master,{});expect(all.items.map(r=>r.task.title).sort()).toEqual(['任务 A','任务 B']);expect(all.items.every(r=>r.task.flow?.steps.length===1)).toBe(true)
  const approvals=await index.page(master,{view:'decisions'});expect(approvals.items).toEqual([]);expect(approvals.next_cursor).toBeNull();expect(approvals.total).toBe(2)
  const beforeRename=await index.page(master,{limit:1})
  const writer=openDb(join(dir,refs[0]!.identity+'.sqlite'));try{writer.raw.prepare('UPDATE tasks SET title=? WHERE task_id=?').run('任务 A 更新',refs[0]!.task_id)}finally{writer.raw.close()}
  await expect(index.page(master,{limit:1,cursor:beforeRename.next_cursor!})).rejects.toMatchObject({code:'CURSOR_EXPIRED'})
  const a=refs[0]!;const detail=getAuthorizedLedger(dir,a.identity,master,registry,human,(db,_origin,_state,secret)=>localTaskRead(db,new URL('http://local/v1/tasks/get?task_id='+a.task_id),human,secret));expect(detail.data).toMatchObject({task_id:a.task_id})
  archived=['A'];workspaces=[{...workspaces[0]!,sessionIds:[]},workspaces[1]!];const history=await index.page(master,{workspace:'w1'});expect(history.items[0]?.origin.source_state).toBe('archived');expect(history.total).toBe(1)
  workspaces=[workspaces[1]!];const revoked=await index.page(master,{});expect(revoked.total).toBe(1);expect(revoked.unavailable_ledgers).toBe(1)
  expect(()=>getAuthorizedLedger(dir,a.identity,master,registry,human,()=>true)).toThrow()
 } finally {rmSync(dir,{recursive:true,force:true})}
})
