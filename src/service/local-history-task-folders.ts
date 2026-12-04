import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import { makeTx, withTx } from '../infra/sqlite/driver.ts'
import { hasTaskControls } from './queries/tasks.ts'
import { taskIndexSelect } from './local-management-queries.ts'
import { UUID_V7_RE } from './commands/idempotency.ts'
import { requireProfileActivation } from './engine-v2-cutover.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import type { ReadTx } from './queries/read-tx.ts'

export type HistoryTaskFolder = { task_id:string; folder:0|1|2; revision:number; changed_at:string }
export const historyFilingInput = z.strictObject({
  task_id:z.string().min(1).max(256), folder:z.union([z.literal(0),z.literal(1),z.literal(2)]),
  expected_revision:z.number().int().nonnegative(), operation_id:z.string().regex(UUID_V7_RE),
})

export function historyFolderRevision(tx:ReadTx,workspace:string) {
  return tx.get<{n:number}>('SELECT COALESCE(MAX(revision),0) n FROM local_history_task_folders'+(workspace?' WHERE workspace_id=?':''),workspace?[workspace]:[])!.n
}

export function readHistoryFolders(tx:ReadTx,workspace:string) {
  const folders = new Map<string,Map<string,HistoryTaskFolder>>()
  const supported = Boolean(tx.get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='local_history_task_folders'"))
  let revision = 0
  if (supported) for (const {ledger_id,...row} of tx.all<HistoryTaskFolder & {ledger_id:string}>(
    'SELECT ledger_id,task_id,folder,revision,changed_at FROM local_history_task_folders'+(workspace?' WHERE workspace_id=?':'')+' ORDER BY ledger_id,task_id',workspace?[workspace]:[])) {
    let group=folders.get(ledger_id)
    if (!group) folders.set(ledger_id,group=new Map())
    group.set(row.task_id,row)
    revision=Math.max(revision,row.revision)
  }
  return {folders,supported,revision}
}

// The caller authenticates the local operator and re-resolves the ledger from the live workspace registry.
export function fileHistoryTask(profile:Db, authority:LocalProfileAuthority, secret:string, history:Db, ledgerId:string, workspace:string,
  input:z.infer<typeof historyFilingInput>, now:string) {
  return withTx(profile,tx=>{
    const activation=requireProfileActivation(tx,authority,secret)
    const stamp=activation.backups.find(b=>b.ledger_id===ledgerId)
    if (!stamp || activation.settlementIds?.includes(ledgerId) || activation.archives?.some(a=>a.ledger_id===ledgerId && a.code==='SOURCE_UNAUTHORIZED')
      || !history.readonly || history.epoch!==stamp.epoch || history.raw.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM events').get()?.seq!==stamp.as_of_seq) {
      throw new OrchError('FORBIDDEN','无法核对这份封存账本')
    }
    const source=makeTx(history.raw)
    const original=source.get<{archived:number}>('SELECT archived FROM ('+taskIndexSelect(hasTaskControls(source))+') WHERE task_id=?',[input.task_id])
    if(!original)throw new OrchError('NOT_FOUND','在此来源没有找到这项任务')
    const last=tx.get<HistoryTaskFolder & {operation_id:string}>(
      'SELECT * FROM local_history_task_folders WHERE ledger_id=? AND task_id=?',[ledgerId,input.task_id])
    if(last?.operation_id===input.operation_id && last.folder===input.folder) return {revision:last.revision}
    if((last?.revision??0)!==input.expected_revision) throw new OrchError('STALE_GENERATION','任务分组已变化，请刷新后重试')
    const previous=last?.folder??Number(original.archived)
    if(previous===input.folder || (previous===2 && input.folder!==1))throw new OrchError('RESOLUTION_NOT_AVAILABLE','这项任务不能这样移动')
    const result=tx.get<{revision:number}>(`INSERT OR REPLACE INTO local_history_task_folders(workspace_id,ledger_id,task_id,folder,changed_at,operation_id)
      VALUES(?,?,?,?,?,?) RETURNING revision`,[workspace,ledgerId,input.task_id,input.folder,now,input.operation_id])
    return {revision:result!.revision}
  })
}
