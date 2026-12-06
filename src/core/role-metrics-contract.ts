import { z } from 'zod'
import { TOKEN_KEYS, metricCount, type AttemptUsageDetails } from './role-metrics.ts'

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const value = count.nullable()
const time = z.iso.datetime().nullable()
const tokens = z.object({ input_tokens: value, uncached_input_tokens: value, cache_read_tokens: value, cache_write_tokens: value,
  output_tokens: value, reasoning_output_tokens: value, non_reasoning_output_tokens: value, total_tokens: value })
const missing = z.object({ input_tokens: count, uncached_input_tokens: count, cache_read_tokens: count, cache_write_tokens: count,
  output_tokens: count, reasoning_output_tokens: count, non_reasoning_output_tokens: count, total_tokens: count })
const composition = z.object({ method: z.literal('utf8_bytes_div_4'), complete: z.boolean(), parts: z.array(z.object({
  category: z.enum(['system', 'role', 'workflow', 'history', 'tool_schemas', 'tool_results', 'memory', 'files', 'other']),
  utf8_bytes: count, estimated_tokens: count,
}).refine(p => p.estimated_tokens === Math.ceil(p.utf8_bytes / 4))).max(9) }).nullable()
const timing = { started_at: time, ended_at: time, elapsed_ms: value }
const call = z.object({ call_id: z.string().min(1).max(100), turn: count, step: count, retry: count,
  kind: z.enum(['execution', 'compaction', 'other']).optional(), purpose: z.string().min(1).max(128).optional(),
  provider: z.string().min(1).max(128).nullable(), model: z.string().min(1).max(256).nullable(), ...timing,
  timing: z.enum(['session_step_to_settlement', 'dispatch_to_stream_settlement', 'unknown']), status: z.enum(['completed', 'failed', 'interrupted', 'unknown']),
  tokens, input_composition: composition,
})
const details = z.object({ version: z.literal(1), ...timing, tokens, call_count: count,
  calls: z.array(call).max(256), omitted_calls: count, unsettled_calls: count.optional(), auxiliary_call_count: count.optional(), missing,
}).refine(v => v.calls.length + v.omitted_calls === v.call_count && Object.values(v.missing).every(n => n <= v.call_count)
  && (v.unsettled_calls ?? 0) <= v.call_count && new Set(v.calls.map(c => c.call_id)).size === v.calls.length
  && (v.auxiliary_call_count === undefined || v.auxiliary_call_count <= v.call_count && v.calls.filter(c => c.kind === 'compaction' || c.kind === 'other').length <= v.auxiliary_call_count
    && (v.omitted_calls > 0 || v.calls.filter(c => c.kind === 'compaction' || c.kind === 'other').length === v.auxiliary_call_count))
  && (v.omitted_calls > 0 || TOKEN_KEYS.every(key => {
    const values = v.calls.map(c => c.tokens[key]).filter((n): n is number => n !== null)
    return v.missing[key] === v.calls.length - values.length && v.tokens[key] === (values.length ? metricCount(values.reduce((a, b) => a + b, 0)) : null)
  })))

/** Strip arbitrary provider/plugin fields at the signed-receipt boundary. */
export function readUsageDetails(value: unknown): AttemptUsageDetails | undefined {
  const parsed = details.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
