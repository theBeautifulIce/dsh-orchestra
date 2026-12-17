import { OrchError } from '../../core/errors.ts'
import { chainIsIntact, readChainHead } from '../../infra/db/ledger.ts'
import type { ChainRow } from '../../core/hash-chain.ts'
import type { ReadTx } from './read-tx.ts'
export const MAX_CHAIN_EVENTS = 10000
const MAX_READ_BYTES = 64 * 1024 * 1024
export type Receipt = ChainRow & { created_at: string }

/** The budget belongs to one snapshot, including all selected steps. */
export function verifiedReceipts(tx: ReadTx, secret: string) {
  let readBytes = 0
  return (id: string) => {
    readBytes += tx.get<{ bytes: number }>('SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))),0) AS bytes FROM node_run_events WHERE node_run_id=?', [id])?.bytes ?? 0
    if (readBytes > MAX_READ_BYTES) throw new OrchError('RANGE_TOO_LARGE', '统计记录超过单次读取上限，请缩小项目范围或查看单项任务')
    const events = tx.all<Receipt>('SELECT node_run_id,seq,type,prev_hash,hash,payload,created_at FROM node_run_events WHERE node_run_id=? ORDER BY seq LIMIT ?', [id, MAX_CHAIN_EVENTS + 1])
    if (events.length > MAX_CHAIN_EVENTS) throw new OrchError('SERVICE_UNAVAILABLE', '单个节点的历史记录超过统计读取上限')
    if (!chainIsIntact(secret, events, readChainHead(tx, id))) throw new OrchError('CONFIRMATION_MISMATCH', '统计的执行记录签名无法核验')
    return events
  }
}

/** A queued node may have no history. A completed execution never can. */
export function requireExecutionReceipts(tx: ReadTx, secret: string, id: string) {
  if (!secret || !verifiedReceipts(tx,secret)(id).length)
    throw new OrchError('FORBIDDEN','缺少当前执行的签名记录，需人工核账')
}
