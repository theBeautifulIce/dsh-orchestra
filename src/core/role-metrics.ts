import type { TaskLedgerOrigin } from './local-task-center.ts'

/** SDK counters are disjoint: cache read/write are input, never added to output. */
export type UsageTokens = {
  input_tokens: number | null
  uncached_input_tokens: number | null
  cache_read_tokens: number | null
  cache_write_tokens: number | null
  output_tokens: number | null
  reasoning_output_tokens: number | null
  /** Output excluding reasoning; includes tool arguments, not just prose. */
  non_reasoning_output_tokens: number | null
  total_tokens: number | null
}
export const TOKEN_KEYS = ['input_tokens', 'uncached_input_tokens', 'cache_read_tokens', 'cache_write_tokens', 'output_tokens', 'reasoning_output_tokens', 'non_reasoning_output_tokens', 'total_tokens'] as const
export const metricCount = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null
export const emptyUsageTokens = (): UsageTokens => Object.fromEntries(TOKEN_KEYS.map(k => [k, null])) as UsageTokens
export type InputCategory = 'system' | 'role' | 'workflow' | 'history' | 'tool_schemas' | 'tool_results' | 'memory' | 'files' | 'other'
export type InputComposition = {
  /** Structural accounting of the model-visible surface, before provider serialization. */
  method: 'utf8_bytes_div_4'
  complete: boolean
  parts: { category: InputCategory; utf8_bytes: number; estimated_tokens: number }[]
}
export type ModelCallMetrics = {
  call_id: string
  kind?: 'execution' | 'compaction' | 'other'
  purpose?: string
  turn: number
  step: number
  retry: number
  provider: string | null
  model: string | null
  started_at: string | null
  ended_at: string | null
  elapsed_ms: number | null
  /** Session step/retry start to model settlement; tools are excluded, dispatch preparation is included. */
  timing: 'session_step_to_settlement' | 'dispatch_to_stream_settlement' | 'unknown'
  status: 'completed' | 'failed' | 'interrupted' | 'unknown'
  tokens: UsageTokens
  input_composition: InputComposition | null
}
/** Versioned optional extension of the existing signed executor.model_used receipt. */
export type AttemptUsageDetails = {
  version: 1
  started_at: string | null
  ended_at: string | null
  elapsed_ms: number | null
  tokens: UsageTokens
  call_count: number
  calls: ModelCallMetrics[]
  omitted_calls: number
  unsettled_calls?: number
  auxiliary_call_count?: number
  /** Calls lacking a reported counter, including failed/retried calls. */
  missing: Record<keyof UsageTokens, number>
}
export type RoleMetricCounter = {
  /** Sum of available measurements. Null when no measurement exists. */
  total: number | null
  /** Mean over measured task/attempt samples, never over a fabricated zero. */
  mean: number | null
  measured: number
  samples: number
  complete: boolean
}
export type RoleMetricSummary = {
  tasks: number
  completed_tasks: number
  attempts: number
  calls: number | null
  calls_complete?: boolean
  attempts_with_usage: number
  attempts_with_call_detail: number
  /** Per-task elapsed is the union of this role's attempt intervals; parallel work is counted once. */
  active_ms: RoleMetricCounter
  /** Total task lifecycle elapsed, including waits and other roles; only closed tasks have a value. */
  task_wall_ms: RoleMetricCounter
  /** Sum/mean of individual role attempt times; may exceed task wall time. */
  attempt_ms: RoleMetricCounter
  tokens: Record<keyof UsageTokens, RoleMetricCounter>
}
export type RoleAttemptMetrics = {
  run_id: string
  node_run_id: string
  node_id: string
  attempt: number
  action_generation: number | null
  role_version: number | null
  status: string
  started_at: string | null
  ended_at: string | null
  elapsed_ms: number | null
  tokens: UsageTokens
  usage_state: 'reported' | 'partial' | 'historical_gap'
  call_count: number | null
  omitted_calls: number
  calls: ModelCallMetrics[]
}
export type RoleTaskMetrics = {
  task_id: string
  title: string
  status: string
  origin: TaskLedgerOrigin
  project: string
  role_versions: number[]
  started_at: string | null
  ended_at: string | null
  wall_ms: number | null
  active_ms: number | null
  active_complete?: boolean
  attempts_count: number
  attempts_with_usage: number
  calls_count: number | null
  calls_complete?: boolean
  tokens: UsageTokens
  /** True only when every attempt has this particular counter. */
  token_complete: Record<keyof UsageTokens, boolean>
  /** Included for the requested task only. */
  attempts?: RoleAttemptMetrics[]
}
export type RoleMetricsResponse = {
  role_id: string
  as_of_seq: number
  project: string | null
  summary: RoleMetricSummary
  tasks: RoleTaskMetrics[]
  page: { offset: number; limit: number; total: number; has_more: boolean }
  coverage: {
    scope: 'authorized_sources'
    historical_gaps: number
    incomplete_attempts: number
    omitted_calls: number
    /** Very large ledgers are bounded explicitly; summary then covers the newest scan only. */
    truncated: boolean
    scanned_nodes: number
  }
}
