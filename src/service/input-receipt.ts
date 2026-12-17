import { OrchError } from '../core/errors.ts'
import { appendEvent, appendNodeRunEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ReworkBinding } from './rework-coordinator.ts'
import { verifiedReceipts } from './queries/verified-receipts.ts'
import { assertReworkExecutionAllowed } from './rework-guards.ts'

export const inputEvent = 'artifact.input_served'
export const inputChunk = 8192
type Slice = { artifact_id:string; artifact_hash:string; offset:number; end:number; length:number; upstream:string }

/** Validate again under the write lock. A request already on the bridge may be stale. */
export function assertInputReader(tx:Tx, binding:ReworkBinding, run:string, now:string, secret?:string) {
  const row=tx.get<{lease_id:string|null; lease_expires_at:string|null}>(`SELECT lease_id,lease_expires_at FROM node_runs
    WHERE run_id=? AND node_run_id=? AND attempt=? AND action_generation=? AND status IN ('started','verifying')
    AND replacement_node_run_id IS NULL AND cancel_requested_at IS NULL`,
    [run,binding.node_run_id,binding.attempt,binding.action_generation])
  if (!row || ((secret!==undefined || row.lease_id || row.lease_expires_at) &&
    !(row.lease_id && row.lease_expires_at && Date.parse(row.lease_expires_at)>Date.parse(now))))
    throw new OrchError('STALE_GENERATION','当前执行已失效，无法读取原件')
  // Production readers are dispatched on a signed, nonempty chain. Check even
  // duplicate requests and EOF before opening the bytes or advancing its head.
  if(secret!==undefined && (!secret || !verifiedReceipts(tx,secret)(binding.node_run_id).length))
    throw new OrchError('FORBIDDEN','缺少当前执行的签名记录，无法读取原件')
  assertReworkExecutionAllowed(tx,binding.node_run_id)
}

/** Persist only canonical pages; one nonstandard sample per artifact is sufficient to
 * indicate partial delivery. A request at EOF is not evidence of any content. */
export function recordInputSlice(tx:Tx, secret:string, run:string, binding:ReworkBinding, slice:Slice) {
  if(slice.length && slice.end===slice.offset)return
  const {node_run_id,attempt,action_generation}=binding
  const part=slice.offset%inputChunk===0 ? slice.offset/inputChunk : -1
  const rows=tx.get<{n:number; duplicate:number; seen:number}>(`SELECT count(*) AS n,
    max(CASE WHEN json_extract(payload,'$.part')=? AND json_extract(payload,'$.artifact_id')=?
      AND json_extract(payload,'$.attempt')=? AND json_extract(payload,'$.action_generation')=? THEN 1 ELSE 0 END) AS duplicate,
    max(CASE WHEN json_extract(payload,'$.artifact_id')=? AND json_extract(payload,'$.attempt')=?
      AND json_extract(payload,'$.action_generation')=? THEN 1 ELSE 0 END) AS seen
    FROM node_run_events WHERE node_run_id=? AND type=?`,
    [part,slice.artifact_id,attempt,action_generation,slice.artifact_id,attempt,action_generation,node_run_id,inputEvent])
  if(rows && (rows.duplicate || rows.n>=512))return
  appendNodeRunEvent(tx,secret,node_run_id,inputEvent,{v:1,run,attempt,action_generation,part,...slice})
  if(!rows?.seen)appendEvent(tx,{type:inputEvent,runId:run,nodeRunId:node_run_id,payload:{attempt}})
}
