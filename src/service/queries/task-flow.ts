import type { FlowStep, TaskFlowSummary } from '../../core/task-flow-summary.ts'
import { readFlowStepProjector } from './nodes.ts'
import type { ReadCtx } from './read-tx.ts'

export const FLOW_PAGE_LIMIT = 20
export const FLOW_STEP_LIMIT = 200

type Root = { task_id: string; current_run_id: string | null; lane?: string }
type Row = Record<string, unknown> & {
  task_id: string; node_run_id: string; run_id: string; node_id: string; status: string;
  parent_node_run_id: string | null; branch_skipped: number; total_steps: number
}

/** The task page, tree ownership and latest attempts are evaluated in the same read transaction.
 * Prioritize live/abnormal/queued nodes over history; explicitly report truncation, never invent completion.
 */
export function readTaskFlowSummaries(ctx: ReadCtx, items: readonly Root[], now: number,
  isWaiting?: (nodeRunId: string) => boolean): Map<string, TaskFlowSummary> {
  const roots = items.filter(item => item.current_run_id)
  const result = new Map<string, TaskFlowSummary>()
  if (!roots.length) return result
  const validRoots = ctx.tx.all<{task_id: string; run_id: string; workflow_id:string|null; workflow_version:string|number|null; workflow_name:unknown; started_at:string|null}>(`SELECT t.task_id,r.run_id,r.workflow_id,r.workflow_version,r.started_at,
    CASE WHEN json_valid(w.doc_json) THEN json_extract(w.doc_json,'$.name') END AS workflow_name
    FROM tasks t JOIN runs r ON r.run_id=t.current_run_id AND r.task_id=t.task_id
    LEFT JOIN workflow_versions w ON w.workflow_id=r.workflow_id AND w.version=r.workflow_version
      AND w.content_hash=r.workflow_definition_hash
    WHERE t.task_id IN (${roots.map(() => '?').join(',')})`, roots.map(item => item.task_id))
  for (const item of validRoots) result.set(item.task_id, {
    run_id: item.run_id, as_of_seq: ctx.as_of_seq, captured_at: new Date(now).toISOString(), steps: [], total: 0, omitted: 0,
    ...(item.workflow_id?{workflow_id:item.workflow_id}:{}),
    ...(item.workflow_version!=null?{workflow_version:String(item.workflow_version)}:{}),
    ...(typeof item.workflow_name==='string'&&item.workflow_name.trim()?{workflow_name:item.workflow_name}:{}),
    ...(item.started_at?{started_at:item.started_at}:{}),
  })
  const rows = ctx.tx.all<Row>(`WITH RECURSIVE roots(task_id,run_id) AS (
    SELECT t.task_id,t.current_run_id FROM tasks t
      JOIN runs r ON r.run_id=t.current_run_id AND r.task_id=t.task_id
      WHERE t.task_id IN (${roots.map(() => '?').join(',')})
    UNION SELECT p.task_id,c.run_id FROM roots p CROSS JOIN runs c
      ON c.parent_run_id=p.run_id AND c.task_id=p.task_id
      JOIN node_runs pn ON pn.node_run_id=c.parent_node_run_id AND pn.run_id=p.run_id
      WHERE pn.replacement_node_run_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM node_runs newer WHERE newer.run_id=pn.run_id AND newer.node_id=pn.node_id AND newer.replacement_node_run_id IS NULL
          AND (newer.attempt,newer.seq,newer.node_run_id)>(pn.attempt,pn.seq,pn.node_run_id))
  ), current_attempts AS (
    SELECT p.task_id,n.*,r.parent_node_run_id AS flow_parent,
      CASE WHEN n.status='superseded' THEN EXISTS(SELECT 1 FROM node_run_events e
        WHERE e.node_run_id=n.node_run_id AND e.type='branch.skipped') ELSE 0 END AS branch_skipped
    FROM roots p CROSS JOIN node_runs n ON n.run_id=p.run_id JOIN runs r ON r.run_id=p.run_id
    WHERE n.replacement_node_run_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM node_runs m WHERE m.run_id=n.run_id AND m.node_id=n.node_id AND m.replacement_node_run_id IS NULL
        AND (m.attempt,m.seq,m.node_run_id)>(n.attempt,n.seq,n.node_run_id))
  ), ranked AS (
    SELECT *,COUNT(*) OVER(PARTITION BY task_id) AS total_steps,
      ROW_NUMBER() OVER(PARTITION BY task_id ORDER BY CASE WHEN status IN ('done','superseded') THEN 2
        WHEN status='queued' THEN 1 ELSE 0 END,run_id,seq,node_run_id) AS flow_rank
    FROM current_attempts
  ) SELECT * FROM ranked WHERE flow_rank<=?
    ORDER BY task_id,run_id,seq,attempt,node_run_id`, [...roots.map(item => item.task_id), FLOW_STEP_LIMIT])
  const projectors = new Map<string, ReturnType<typeof readFlowStepProjector>>()
  for (const row of rows) {
    const summary = result.get(row.task_id)
    if (!summary) continue
    let project = projectors.get(row.run_id)
    if (!project) {
      project = readFlowStepProjector(ctx.tx, row.run_id, isWaiting)
      projectors.set(row.run_id, project)
    }
    // node_runs also has a parent_node_run_id for parallel membership. Use the RUN parent, not that column.
    const step: FlowStep = project({ ...row, parent_node_run_id: (row.flow_parent as string | null) ?? null })
    summary.steps.push(step)
    summary.total = Number(row.total_steps)
    summary.omitted = summary.total - summary.steps.length
  }
  return result
}
