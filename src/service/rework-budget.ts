import type { ReworkAllowance } from '../core/rework-register.ts'
import type { ReadTx } from './queries/read-tx.ts'

// The original request grants three work units. A new request, model, attempt or
// run of the same task step must not mint a second allowance for its revisions.
const limit=3
export function repairAllowance(tx:ReadTx,run:string,target:string,remaining=limit):ReworkAllowance {
  const {used}=tx.get<{used:number}>(`SELECT COALESCE(SUM(max(0,?-q.budget_remaining,
    (SELECT COUNT(*) FROM rework_attempts a WHERE a.request_id=q.request_id))),0) AS used
    FROM rework_requests q JOIN node_runs n ON n.node_run_id=q.target_node_run_id AND n.run_id=q.run_id
    JOIN runs r ON r.run_id=q.run_id JOIN runs current ON current.task_id=r.task_id
    JOIN node_runs t ON t.node_run_id=? AND t.run_id=current.run_id AND t.node_id=n.node_id
    WHERE current.run_id=?`,[limit,target,run])!
  return {used,limit,left:Math.max(0,Math.min(limit-used,remaining))}
}
