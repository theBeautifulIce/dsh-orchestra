import type { OperationRow } from './types.ts'
import type { DecisionCommandKind, DecisionResolveResult } from './decision-commands.ts'
import { ApiError } from './client.ts'

export type DecisionReceiptKey = {
  operationId: string
  decisionId: string
  revision: number
  kind: DecisionCommandKind
}

export function unknownDecisionReceipt(error: unknown, decisionId: string, revision: number): DecisionReceiptKey | undefined {
  if (!(error instanceof ApiError) || error.code !== 'OPERATION_OUTCOME_UNKNOWN') return
  const detail = error.details as { operation_id?: unknown; kind?: unknown } | undefined
  if (typeof detail?.operation_id !== 'string' || !detail.operation_id
    || (detail.kind !== 'decision.acknowledge' && detail.kind !== 'decision.resolve')) return
  return { decisionId, revision, operationId: detail.operation_id, kind: detail.kind }
}

// Both the automatic lookup and the operator's later check must verify the
// original command, target and resulting revision. Neither path reissues a POST.
export function verifiedDecisionResult(row: OperationRow | null, key: DecisionReceiptKey): DecisionResolveResult | undefined {
  if (!row || row.operation_id !== key.operationId || row.kind !== key.kind
    || row.status !== 'applied' || !row.receipt_json) return
  try {
    const receipt = JSON.parse(row.receipt_json)
    if (receipt?.operation_id !== key.operationId || receipt.kind !== key.kind) return
    const value = receipt.result
    if (value?.decisionId === key.decisionId && value.revision === key.revision + 1) return value
  } catch { /* A malformed receipt leaves the outcome unconfirmed. */ }
}
