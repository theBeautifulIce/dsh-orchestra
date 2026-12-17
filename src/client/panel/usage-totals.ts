import { metricCount } from '../../core/role-metrics.ts'
import type { RunUsage } from '../../core/run-usage.ts'

export type RecordedUsage = { tokens: number | null; brain: number | null; partial: boolean }

function sum(values: (number | null)[]) {
  if (!values.some(v => v !== null)) return null
  return metricCount(values.reduce<number>((total, n) => total + (n ?? 0), 0))
}

/** The two totals belong to the same run snapshot. Never add visible rows, tool estimates or durations. */
export function recordedUsage({ total, brain }: Pick<RunUsage, 'total' | 'brain'>): RecordedUsage {
  const steps = metricCount(total.tokens)
  const supervisor = brain?.count ? metricCount(brain.tokens) : null
  const tokens = sum([steps, supervisor])
  return {
    tokens, brain: supervisor,
    partial: tokens === null || total.token_partial || steps === null || supervisor === null ||
      !brain?.planned || brain.partial,
  }
}

export function pageUsage(rows: RecordedUsage[]): RecordedUsage {
  const tokens = sum(rows.map(r => r.tokens))
  return { tokens, brain: sum(rows.map(r => r.brain)), partial: tokens === null || rows.some(r => r.partial) }
}
