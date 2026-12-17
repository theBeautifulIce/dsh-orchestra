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

/** Follow only manual successors of this actor's launched draft. Replanning, restarts
 * and unrelated runs do not inherit a model bill from a different decision. */
export function adviceActivity(tx:ReadTx,task:string,run:string):BrainAction[] {
  const source=localBoundSource(tx,'task',task)
  if(!source)return []
  const rows=tx.all<{id:string;hash:string;at:string;payload:string}>(`
    WITH RECURSIVE lineage(id,owner) AS (
      SELECT p.plan_id,p.created_by FROM start_run_operations o JOIN task_plans p ON p.launch_operation_id=o.operation_id
        JOIN local_plan_sources s ON s.plan_id=p.plan_id WHERE o.run_id=? AND o.task_id=? AND s.source_scope=?
      UNION
      SELECT p.plan_id,p.created_by FROM lineage l JOIN task_plan_draft_end r ON r.successor_id=l.id
        JOIN task_plans p ON p.plan_id=r.plan_id AND p.created_by=l.owner
        JOIN local_plan_sources s ON s.plan_id=p.plan_id AND s.source_scope=?
        JOIN events v ON v.idempotency_key='plan-observation:'||l.id
        WHERE v.type='task_plan.assignment_updated' OR (v.type='task_plan.proposed'
          AND json_type(CASE WHEN json_valid(v.payload_redacted) THEN v.payload_redacted END,'$.materials_count')='integer')
    )
    SELECT p.plan_id id,p.content_hash hash,e.occurred_at at,e.payload_redacted payload
      FROM lineage l JOIN task_plans p ON p.plan_id=l.id JOIN events e
      ON e.idempotency_key>='assignment-advice:'||l.id||':' AND e.idempotency_key<'assignment-advice:'||l.id||';'
      WHERE e.type='task_plan.advice_returned' ORDER BY e.seq`,[run,task,source,source])
  return rows.flatMap(row=>{
    let item
    try{item=JSON.parse(row.payload)}catch{return []}
    if(item?.plan_id!==row.id || item.content_hash!==row.hash || !item.meter)return []
    return [{...measurement(item.meter),at:row.at,kind:'advice' as const,
      summary:item.accepted?'已生成分工建议':'分工建议未采用',
      basis:'只计入这份草稿的分工建议调用。实际执行角色以启动前确认的计划为准。'}]
  })
}
