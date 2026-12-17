import { onLedgerCommit, withTx, type Db } from '../../src/infra/sqlite/driver.ts'
import { openDecision, resolveDecision } from '../../src/service/commands/decisions.ts'

/**
 * Reproduce a ledger with an already closed human finding, before a modern
 * recovery sweep can open a different, attempt-bound decision. Never reuse
 * a live recovery card or fabricate a host stop receipt.
 */
export async function seedHistoricalStartupFinding(db: Db, secret: string, runId: string, nodeRunId: string) {
  const state = db.raw.prepare('SELECT status FROM node_runs WHERE run_id=? AND node_run_id=? AND attempt=1')
  const unknown = Promise.withResolvers<void>()
  const unsubscribe = onLedgerCommit(db, () => {
    if (state.get(runId, nodeRunId)?.status === 'startup_unknown') unknown.resolve()
  })
  try {
    // Resume after COMMIT and outside its listener, without waiting for an HTTP poll.
    await unknown.promise
  } finally {
    unsubscribe()
  }

  const now = new Date().toISOString()
  const decisionId = 'd-fixture-original'
  withTx(db, tx => {
    openDecision(tx, { decisionId, kind: 'startup_unknown', nodeRunId, runId, approver: 'human', createdAt: now })
    resolveDecision(tx, secret, { decisionId, revision: 1, now, resolution: 'confirm_not_started',
      actor: { kind: 'human', id: 'test:operator' }, confirm: true })
    // As in the historical report-conflict fixtures, only close our own signed finding.
    tx.run("UPDATE decisions SET status='resolved',closed_reason='approved',decided_at=? WHERE decision_id=? AND revision=2",
      [now, decisionId])
  })
  return decisionId
}
