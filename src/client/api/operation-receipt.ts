import { ApiError, type ApiClient } from './client.ts'
import type { OperationRow } from './types.ts'

// 结果不可确认的错误：只能查回执，不能重发。
const AMBIGUOUS_CODES = new Set(['OPERATION_TIMEOUT', 'OPERATION_OUTCOME_UNKNOWN', 'SERVICE_UNAVAILABLE'])

export function isAmbiguous(error: unknown): error is ApiError {
  return error instanceof ApiError && AMBIGUOUS_CODES.has(error.code)
}

function receiptResult(row: OperationRow): unknown {
  if (!row.receipt_json) return null
  try {
    const parsed: unknown = JSON.parse(row.receipt_json)
    if (parsed && typeof parsed === 'object' && 'result' in parsed) {
      return (parsed as { result: unknown }).result
    }
    return parsed
  } catch {
    return null
  }
}

export async function fetchReceipt(client: ApiClient, operationId: string): Promise<OperationRow | null> {
  try {
    const row = await client.get<OperationRow>('/v1/operations/get', { operation_id: operationId })
    return row.data
  } catch {
    return null
  }
}

/** 仅查询原操作。其他状态、损坏的回执和读取失败都不能证明操作已完成。 */
export async function recoverResult(client: ApiClient, operationId: string): Promise<unknown | null> {
  const receipt = await fetchReceipt(client, operationId)
  return receipt?.status === 'applied' ? receiptResult(receipt) : null
}
