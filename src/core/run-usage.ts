import type { RoleAttemptMetrics } from './role-metrics.ts'

export const usageSort = {
  sequence: '任务顺序', tokens: 'Token 从高到低', elapsed: '耗时从长到短',
  tokens_asc: 'Token 从低到高', elapsed_asc: '耗时从短到长', calls: '调用次数从多到少',
} as const
export type UsageQuery = {
  size?: 4 | 8 | 12
  run_id: string
  group: 'steps' | 'roles'
  order: keyof typeof usageSort
  page: number
  role?: string
  detail?: string
  attempt?: number
  call_page?: number
  operation?: 'execution'|'compaction'|'other'|'tools'
  brain_page?: number
}
export const usagePageSize = 5
export const usageCallPage = 7

export type UsageValues = {
  tokens: number | null
  token_partial: boolean
  elapsed: number | null
  elapsed_partial: boolean
  calls: number | null
  calls_partial: boolean
  attempts: number
}
export type UsageRow = UsageValues & {
  id: string
  node_id: string
  sequence: number
  title: string
  actor: string
  step_count: number
  state: 'measured' | 'queued' | 'pending' | 'unreported' | 'system' | 'skipped' | 'cancelled'
}
export type RunUsage = {
  size?: number
  overview?: Pick<UsageRow,'sequence'|'title'|'tokens'|'elapsed'|'calls'>[]
  brain?: import('./brain-usage.ts').BrainJournal
  task_id: string
  run_id: string
  group: UsageQuery['group']
  order: UsageQuery['order']
  page: number
  count: number
  role_name?: string
  total: UsageValues
  peak_tokens: number
  peak_elapsed: number
  peak_calls: number
  highlights: Partial<Record<'tokens' | 'elapsed' | 'calls', { title: string; page: number; index: number; value: number }>>
  items: UsageRow[]
  detail?: {
    id: string
    attempt: RoleAttemptMetrics
    operation?: UsageQuery['operation']
    indices?: number[]
    attempts?: (Pick<RoleAttemptMetrics,'attempt'|'status'|'elapsed_ms'> & {total:number|null})[]
    available_calls: number
    previous?: number
    next?: number
    call_page: number
  }
}
