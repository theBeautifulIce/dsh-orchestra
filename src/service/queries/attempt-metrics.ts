import { verifiedBranchSkip } from '../branch-evidence.ts'
import { isTerminal } from '../../core/state-machine.ts'
import type { RoleAttemptMetrics, UsageTokens } from '../../core/role-metrics.ts'
import { OrchError } from '../../core/errors.ts'
import { chainIsIntact, readChainHead } from '../../infra/db/ledger.ts'
import type { ChainRow } from '../../core/hash-chain.ts'
import { readModelUse } from '../../executor/model-routing.ts'
import { metricCount as count, emptyUsageTokens as emptyTokens, TOKEN_KEYS } from '../../core/role-metrics.ts'
import type { ReadTx } from './read-tx.ts'

const MAX_CHAIN_EVENTS = 10000
const MAX_READ_BYTES = 64 * 1024 * 1024
type NodeRow = Pick<RoleAttemptMetrics, 'node_run_id' | 'run_id' | 'node_id' | 'attempt' | 'status' | 'started_at'> & { origin_node_run_id: string | null }
export type Receipt = ChainRow & { created_at: string }
export type Attempt = RoleAttemptMetrics & { complete: Record<keyof UsageTokens, boolean>; incomplete: boolean; detail: boolean }
export const flags = (value: boolean) => Object.fromEntries(TOKEN_KEYS.map(k => [k, value])) as Record<keyof UsageTokens, boolean>
export const validTime = (s: string | null | undefined) => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? s : null
export const elapsed = (start: string | null, end: string | null) => start && end ? count(Date.parse(end) - Date.parse(start)) : null


/** Union, rather than sum, preserves elapsed time when role nodes run in parallel. */
export function intervalUnion(intervals: readonly [number, number][]): number | null {
  if (!intervals.length) return null
  const sorted = intervals.filter(([s, e]) => count(s) !== null && count(e) !== null && e >= s).sort((a, b) => a[0] - b[0])
  if (!sorted.length) return null
  let [start, end] = sorted[0]!, result = 0
  for (const [s, e] of sorted.slice(1)) { if (s > end) { result += end - start; start = s }; end = Math.max(end, e) }
  return count(result + end - start)
}

function attemptsFor(node: NodeRow, version: number | null, events: Receipt[], verifiedSkip: boolean) {
  const attempts = new Map<number, Attempt>()
  const get = (number: number) => {
    let item = attempts.get(number)
    if (!item) {
      item = { run_id: node.run_id, node_run_id: node.node_run_id, node_id: node.node_id, attempt: number, action_generation: null,
        role_version: version, status: number === node.attempt ? node.status : 'unknown', started_at: null, ended_at: null, elapsed_ms: null,
        tokens: emptyTokens(), usage_state: 'historical_gap', call_count: null, omitted_calls: 0, calls: [], complete: flags(false), incomplete: false, detail: false }
      attempts.set(number, item)
    }
    return item
  }
  for (const event of events) {
    if (!['status_changed', 'executor.model_selected', 'executor.model_used'].includes(event.type)) continue
    let payload: Record<string, unknown>
    try { payload = JSON.parse(event.payload) as Record<string, unknown> } catch { continue }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue
    const number = count(payload.attempt)
    if (number === null || number < 1 || number > node.attempt || (node.origin_node_run_id && number !== node.attempt)) continue
    const item = get(number)
    const generation = count(payload.action_generation ?? payload.observed_action_generation)
    if (generation !== null) item.action_generation = generation
    if (event.type === 'status_changed') {
      if (payload.to === 'started' && !item.started_at) item.started_at = validTime(event.created_at)
      if (typeof payload.to === 'string') item.status = payload.to
      if ((payload.to === 'verifying' || typeof payload.to === 'string' && isTerminal(payload.to)) && item.started_at && !item.ended_at) item.ended_at = validTime(event.created_at)
    }
    if (event.type !== 'executor.model_used') continue
    const usage = readModelUse(payload.usage)
    if (!usage?.metering) continue
    // One signed receipt per execution attempt. A duplicate must not charge twice.
    const metering = usage.metering, details = metering.details
    item.incomplete = metering.settlement_incomplete === true
    item.usage_state = item.incomplete ? 'partial' : 'reported'
    if (details) {
      item.detail = true
      item.tokens = details.tokens
      item.call_count = details.call_count > 0 ? details.call_count : null
      item.calls = details.calls
      item.omitted_calls = details.omitted_calls
      for (const key of TOKEN_KEYS) item.complete[key] = details.call_count > 0 && details.tokens[key] !== null && details.missing[key] === 0 && !item.incomplete && !(details.unsettled_calls ?? 0)
      if (details.started_at) item.started_at = details.started_at
      if (details.ended_at) item.ended_at = details.ended_at
      if (details.elapsed_ms !== null) item.elapsed_ms = details.elapsed_ms
    } else {
      const t = metering.tokens
      item.tokens = { ...emptyTokens(), ...t }
      const buckets = [t.uncached_input_tokens, t.cache_read_tokens, t.cache_write_tokens]
      if (buckets.every(v => v !== null)) item.tokens.input_tokens = count(buckets.reduce<number>((a, b) => a + b!, 0))
      if (item.tokens.input_tokens !== null && t.output_tokens !== null) item.tokens.total_tokens = count(item.tokens.input_tokens + t.output_tokens)
      // Older receipts cover the execution model only. Auxiliary/compaction cost
      // was not captured, so these are retained as known subtotals, never full totals.
      for (const key of TOKEN_KEYS) item.complete[key] = false
    }
  }
  // Only legacy in-place retries need gaps filled. Successors have a separate signed predecessor.
  if (!node.origin_node_run_id && node.attempt > 1) for (let i = 1; i < Math.min(node.attempt, MAX_CHAIN_EVENTS); i++) get(i)
  // A terminal cancellation or branch skip may have a signed status transition without any dispatch.
  const current = attempts.get(node.attempt)
  const neverRan = !node.started_at && !current?.started_at &&
    !events.some(e => e.type === 'executor.model_used')
  const inactive = !neverRan ? undefined
    : node.status === 'queued' || node.status === 'leased' ? 'queued' as const
    : node.status !== 'superseded' ? undefined
    : events.some(e => e.type === 'cancel_before_dispatch') ? 'cancelled' as const
    : verifiedSkip ? 'skipped' as const : undefined
  if (inactive) attempts.delete(node.attempt)
  else get(node.attempt)
  for (const item of attempts.values()) {
    if (!item.started_at && item.attempt === node.attempt) item.started_at = validTime(node.started_at)
    if (item.elapsed_ms === null) item.elapsed_ms = elapsed(item.started_at, item.ended_at)
    if (item.usage_state === 'reported' && TOKEN_KEYS.some(k => !item.complete[k])) item.usage_state = 'partial'
  }
  return { attempts: [...attempts.values()].sort((a, b) => a.attempt - b.attempt), inactive }
}

/** Each projection owns its own budget. Verify complete chains before decoding any usage. */
export function verifiedAttempts(tx: ReadTx, secret: string) {
  let readBytes = 0
  return (node: NodeRow, version: number | null, observe?: (events: readonly Receipt[]) => void) => {
    readBytes += tx.get<{ bytes: number }>('SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))),0) AS bytes FROM node_run_events WHERE node_run_id=?', [node.node_run_id])?.bytes ?? 0
    if (readBytes > MAX_READ_BYTES) throw new OrchError('RANGE_TOO_LARGE', '统计记录超过单次读取上限，请缩小项目范围或查看单项任务')
    const events = tx.all<Receipt>('SELECT node_run_id,seq,type,prev_hash,hash,payload,created_at FROM node_run_events WHERE node_run_id=? ORDER BY seq LIMIT ?', [node.node_run_id, MAX_CHAIN_EVENTS + 1])
    if (events.length > MAX_CHAIN_EVENTS) throw new OrchError('SERVICE_UNAVAILABLE', '单个节点的历史记录超过统计读取上限')
    if (!chainIsIntact(secret, events, readChainHead(tx, node.node_run_id))) throw new OrchError('CONFIRMATION_MISMATCH', '统计的执行记录签名无法核验')
    observe?.(events)
    const skipped = events.some(event => event.type === 'branch.skipped') && verifiedBranchSkip(tx, secret, node.run_id, node.node_run_id)
    return attemptsFor(node, version, events, skipped)
  }
}
