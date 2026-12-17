import { measurement, type BrainAction } from '../core/brain-usage.ts'
import { planningMeasurement } from '../core/planning-evidence.ts'
import { localBoundSource } from './local-task-authority.ts'
import type { ReadTx } from './queries/read-tx.ts'

const key = (id:string) => 'plan-observation:' + id

/** The launch operation identifies the one run which paid for planning.
 * Manual revisions carry its original attribution and time, never a new call. */
function observation(tx:ReadTx, id:string, hash:string) {
  const event = tx.get<{ payload_redacted:string }>(
    "SELECT payload_redacted FROM events WHERE idempotency_key=? AND type IN ('task_plan.proposed','task_plan.assignment_updated')",
    [key(id)])
  if (!event) return
  let row
  try { row = JSON.parse(event.payload_redacted) } catch { return }
  const p = row?.planning
  if (row?.plan_id !== id || row.content_hash !== hash || !p || !Number.isSafeInteger(p.calls) || p.calls < 1 ||
      typeof p.at !== 'string' || !Number.isFinite(Date.parse(p.at))) return
  return { ...measurement(p), calls:p.calls as number, at:p.at as string }
}

export function newPlanObservation(id:string, scope:string | undefined) {
  const result = scope && planningMeasurement(scope)
  return { idempotencyKey:key(id), planning:result ? { ...result,at:new Date().toISOString() } : undefined }
}

export function carryPlanObservation(tx:ReadTx,id:string,base:{plan_id:string;content_hash:string}) {
  return { idempotencyKey:key(id),planning:observation(tx,base.plan_id,base.content_hash) }
}

export function planActivity(tx:ReadTx,task:string,run:string):BrainAction | undefined {
  const plan = tx.get<{plan_id:string;content_hash:string}>(
    `SELECT p.plan_id,p.content_hash FROM start_run_operations o JOIN task_plans p ON p.launch_operation_id=o.operation_id
      WHERE o.run_id=? AND o.task_id=?`, [run,task])
  if (!plan) return
  const source = localBoundSource(tx,'task',task)
  if (!source || localBoundSource(tx,'plan',plan.plan_id) !== source) return
  const item = observation(tx,plan.plan_id,plan.content_hash)
  if (!item) return
  return { ...measurement(item), at:item.at,kind:'plan',summary:'完成任务规划',
    basis:'本次启动所用计划的规划请求，共 ' + item.calls + ' 次模型处理。后续手动调整不重复计入。' }
}
