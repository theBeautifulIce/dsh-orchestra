import { metricCount } from './role-metrics.ts'

export type BrainMeasurement = { tokens: number | null; elapsed: number | null; partial: boolean }
export type BrainAction = BrainMeasurement & {
  at: string; kind: 'plan' | 'advice' | 'tool' | 'progress' | 'inspection' | 'repair'; summary: string; basis: string
  policy?:boolean; actor?: string; tool?: string; step?: string; number?: number; attempt?: number
  node_run_id?: string; usage_id?: string; model?: string; escalation?: boolean; resolution?: 'approved' | 'rejected'
}
export type BrainJournal = BrainMeasurement & {
  count: number; page: number; items: BrainAction[]; planned: boolean
}
export const brainPageSize = 4
export function measurement(value: unknown): BrainMeasurement {
  const row = value as Partial<BrainMeasurement> | null
  const tokens = metricCount(row?.tokens), elapsed = metricCount(row?.elapsed)
  return { tokens, elapsed, partial: tokens === null || elapsed === null || row?.partial !== false }
}

function total(rows: (number | null)[]) {
  return rows.some(v => v !== null) ? metricCount(rows.reduce<number>((sum,v) => sum + (v ?? 0),0)) : null
}

export function combineMeasurements(rows: BrainMeasurement[]): BrainMeasurement {
  return measurement({ tokens: total(rows.map(r => r.tokens)), elapsed: total(rows.map(r => r.elapsed)),
    partial: !rows.length || rows.some(r => r.partial) })
}

type Fields = Record<string,unknown>
const tokens = (v: unknown) => metricCount((v as Fields | undefined)?.totalTokens)

/** One provider response per direct call. For a child session only final assistant
 * messages count. Attempt and abort snapshots are not additional invoices. */
export function planningMeter() {
  const calls = new Map<string,BrainMeasurement>()
  const unknown = measurement(null)
  let truncated = false
  function observe(event: string, data: Fields) {
    const { kind, call_id: id } = data
    if (typeof id !== 'string' || (kind !== 'planner_child' && kind !== 'direct_model')) return
    if (event === 'call_started') {
      if (calls.size < 256) calls.set(id,unknown)
      else truncated = true
      return
    }
    const current = calls.get(id)
    if (!current) return
    if (kind === 'planner_child' && event === 'child_snapshot' && Array.isArray(data.records)) {
      const seen = new Set<number>()
      const amounts: (number | null)[] = []
      let incomplete = !!data.records_truncated
      for (const record of data.records as Fields[]) {
        if (record.type === 'assistant/attempt' || record.type === 'llm/retry-started') incomplete = true
        if (record.type !== 'assistant/message') continue
        const seq = metricCount(record.seq)
        if (seq === null || seen.has(seq)) { incomplete = true; continue }
        seen.add(seq)
        amounts.push(tokens(record.usage))
      }
      calls.set(id,{ tokens:total(amounts),elapsed:null,partial:incomplete || amounts.includes(null) })
    }
    if (event === 'call_settled') {
      const result = kind === 'direct_model' ? {tokens:tokens(data.usage), partial:false} : current
      calls.set(id,measurement({ ...result,elapsed:data.elapsed_ms,partial:result.partial || data.caller_aborted || data.outcome !== 'returned' }))
    }
  }
  return { observe, snapshot() {
    if (!calls.size) return
    const value = combineMeasurements([...calls.values()])
    return { ...value, partial:value.partial || truncated, calls:calls.size }
  } }
}
