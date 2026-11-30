import type { Db } from '../../infra/sqlite/driver.ts'
import type { StopDecisionSummary } from '../../core/stop-decision-summary.ts'

/** Read-only supplementary projection after source/run authorization. */
export function readStopDecisionSummary(db: Db, runId: string): StopDecisionSummary | null {
  try {
    const row=db.raw.prepare(`SELECT COUNT(CASE WHEN status='resolved' AND closed_reason='cancelled' THEN 1 END) AS cancelled,
      COUNT(CASE WHEN status IN ('pending','acknowledged','blocked_for_human') THEN 1 END) AS pending
      FROM decisions WHERE run_id=?`).get(runId) as StopDecisionSummary | undefined
    return row ? {cancelled:row.cancelled,pending:row.pending} : null
  } catch { return null }
}
