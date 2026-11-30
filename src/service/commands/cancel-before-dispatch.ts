import type { Tx } from '../../infra/sqlite/driver.ts'
import type { CancelResult } from './cancel.ts'

// Called within the same write transaction BEFORE mutating status/decision.
// A positive proof is intentionally narrow; uncertainty is never converted
// into a stop acknowledgement merely because the resulting run is terminal.
const undispatched = `n.status IN ('queued','leased','blocked_pre') AND n.attempt=1 AND n.action_generation=0
 AND n.started_at IS NULL AND n.executor_session_id IS NULL AND n.executor_agent_id IS NULL
 AND n.tool_start_at IS NULL AND n.origin_node_run_id IS NULL AND n.replacement_node_run_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM tool_executions t WHERE t.node_run_id=n.node_run_id)
 AND NOT EXISTS(SELECT 1 FROM artifacts a WHERE a.run_id=n.run_id)
 AND NOT EXISTS(SELECT 1 FROM runs child WHERE child.parent_run_id=n.run_id)`
export function nodeCancellationResult(tx: Pick<Tx,'get'>, nodeRunId: string, observed: CancelResult): CancelResult {
  if (observed!=='unknown') return observed
  return tx.get(`SELECT 1 FROM node_runs n WHERE n.node_run_id=? AND ${undispatched}`, [nodeRunId]) ? 'already_stopped' : observed
}
export function runCancellationResult(tx: Pick<Tx,'get'>, runId: string, observed: CancelResult): CancelResult {
  if (observed!=='unknown') return observed
  return tx.get(`SELECT 1 FROM runs r WHERE r.run_id=?
    AND EXISTS(SELECT 1 FROM node_runs n WHERE n.run_id=r.run_id)
    AND NOT EXISTS(SELECT 1 FROM node_runs n WHERE n.run_id=r.run_id AND NOT (${undispatched}))`,[runId]) ? 'already_stopped' : observed
}
