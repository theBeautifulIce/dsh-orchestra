import type { Tx } from '../../infra/sqlite/driver.ts'
import { UUID_V7_RE } from './idempotency.ts'

export const TIMEOUT_RECEIPT = JSON.stringify({ error: { code: 'OPERATION_TIMEOUT', message: '命令在途超时，未执行' } })

type Rejected = { operation_id: string; request_hash: string; kind: string; created_at: string; completed_at: string | null
  receipt_expired_at: string | null; receipt_json: string | null; unknown_outcome: number }

function validInstant(value: string | null): value is string {
  return value !== null && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

/** Supported legacy releases had one rejected-inbox writer. Expiry removed the body but kept its closed interval.
 * This establishes finality only; it cannot authorize replay or settle an external effect. */
function settledLegacyRejection(row: Rejected, now: number) {
  if (!UUID_V7_RE.test(row.operation_id) || !/^[a-f0-9]{64}$/.test(row.request_hash) || !row.kind.trim()
    || !validInstant(row.created_at) || !validInstant(row.completed_at) || !validInstant(row.receipt_expired_at)
    || row.created_at > row.completed_at || row.completed_at >= row.receipt_expired_at || row.unknown_outcome) return false
  return row.receipt_json === TIMEOUT_RECEIPT || (row.receipt_json === null && Date.parse(row.receipt_expired_at) <= now)
}

export function countUnsettledCommands(tx: Pick<Tx,'get'|'all'>) {
  let count = tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM inbox WHERE status NOT IN ('applied','rejected')")!.n
  let cursor = 0
  const now = Date.now()
  while (true) {
    const rows = tx.all<Rejected & { inbox_id: number }>(`SELECT i.*, EXISTS(
      SELECT 1 FROM events e WHERE e.idempotency_key='command.unverified_rejection:' || i.operation_id
        AND e.type='command.unverified_rejection') AS unknown_outcome
      FROM inbox i WHERE i.status='rejected' AND i.inbox_id>? ORDER BY i.inbox_id LIMIT 256`, [cursor])
    for (const row of rows) if (!settledLegacyRejection(row, now)) count++
    if (rows.length < 256) return count
    cursor = rows[rows.length - 1]!.inbox_id
  }
}
