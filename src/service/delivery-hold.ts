import type { ReadTx } from './queries/read-tx.ts'

export function hasDeliveryReviewHold(tx: ReadTx, runId: string): boolean {
  // A previous approval cannot approve a later attempt of the same logical node.
  return Boolean(tx.get(`SELECT 1 FROM delivery_review_holds h JOIN node_runs n
    ON n.run_id=h.run_id AND n.node_id=h.node_id AND n.replacement_node_run_id IS NULL
    WHERE h.run_id=? AND (h.status='held' OR h.node_run_id<>n.node_run_id)
    AND n.status IN ('done','queued','started','verifying','dispatched') LIMIT 1`, [runId]))
}
