import type { AttemptUsageDetails, InputCategory, InputComposition, ModelCallMetrics, UsageTokens } from '../core/role-metrics.ts'
import { TOKEN_KEYS, metricCount as count, emptyUsageTokens as emptyTokens } from '../core/role-metrics.ts'

export type MeteringEvent = { type: string; seq: number; time?: number; data: unknown; surfaceOp?: unknown }
export type ObservedRequest = { provider: string; model: string; started_at: string }
export type MeteringContext = { segments?: readonly { category: 'role' | 'workflow'; text: string }[]; inputs?: ReadonlyMap<string, InputComposition | null>;
  requests?: ReadonlyMap<string, ObservedRequest>; auxiliary?: readonly ModelCallMetrics[] }
type Sample = Record<string, unknown>
type Settlement = { turn?: number; step?: number; usage?: Sample; stream?: readonly { type: string; chunk?: { type: string; usage?: Sample } }[]; interrupted?: true }
export const MAX_METERED_CALLS = 256
const MAX_CALL_DETAIL_BYTES = 192 * 1024
const sum = (...values: (number | null)[]) => values.some(v => v === null) ? null : count(values.reduce<number>((a, b) => a + b!, 0))
const timestamp = (time: unknown) => { const n = count(time); return n !== null && n <= 8.64e15 ? new Date(n).toISOString() : null }

/** Provider-reported totals take precedence; partial cache counters never imply zero. */
export function usageTokens(sample?: Sample): UsageTokens {
  const uncached = count(sample?.inputTokens), output = count(sample?.outputTokens)
  const read = count(sample?.cacheReadTokens), write = count(sample?.cacheWriteTokens)
  const reportedTotal = count(sample?.totalTokens)
  const total = reportedTotal !== null && (output === null || reportedTotal >= output) ? reportedTotal : sum(uncached, read, write, output)
  const aggregateInput = total !== null && output !== null ? count(total - output) : sum(uncached, read, write)
  const input = aggregateInput !== null && (uncached === null || aggregateInput >= uncached)
    && (read === null || aggregateInput >= read) && (write === null || aggregateInput >= write)
    && aggregateInput >= [uncached, read, write].reduce<number>((a, b) => a + (b ?? 0), 0)
    && (sum(uncached, read, write) === null || sum(uncached, read, write) === aggregateInput) ? aggregateInput : null
  const reasoning = count(sample?.reasoningTokens)
  const validReasoning = reasoning !== null && (output === null || reasoning <= output) ? reasoning : null
  return { input_tokens: input, uncached_input_tokens: uncached, cache_read_tokens: read, cache_write_tokens: write,
    output_tokens: output, reasoning_output_tokens: validReasoning,
    non_reasoning_output_tokens: output !== null && validReasoning !== null ? output - validReasoning : null,
    total_tokens: input !== null && output !== null ? sum(input, output)
      : output === null && reportedTotal !== null && reportedTotal >= [uncached, read, write].reduce<number>((a, b) => a + (b ?? 0), 0) ? reportedTotal : null }
}

type RequestInput = {
  messages: readonly { role: string; content: readonly unknown[]; source?: unknown; toolCallId?: unknown }[]
  tools?: readonly unknown[]
  system?: string
  toolHistory?: unknown
}
/** Observe the actual llm/stream request. Persist sizes only, never raw text or provider replay state. */
export function measureDshRequestInput(request: RequestInput, context: MeteringContext): InputComposition | null {
  try {
    const bytes = new Map<InputCategory, number>()
    let complete = request.toolHistory === undefined
    const add = (category: InputCategory, text: string) => bytes.set(category, (bytes.get(category) ?? 0) + Buffer.byteLength(text, 'utf8'))
    const calls = new Map<string, { name: string; arguments: string }>()
    for (const message of request.messages) for (const value of message.content) {
      const block = value as { type?: string; id?: string; name?: string; arguments?: string }
      if (block?.type === 'tool-call' && typeof block.id === 'string' && typeof block.name === 'string' && typeof block.arguments === 'string') calls.set(block.id, { name: block.name, arguments: block.arguments })
    }
    if (request.tools) add('tool_schemas', JSON.stringify(request.tools))
    if (request.system) add('system', request.system)
    for (const message of request.messages) {
      let category: InputCategory = message.role === 'system' ? 'system' : 'history'
      if (message.role === 'tool') {
        const call = typeof message.toolCallId === 'string' ? calls.get(message.toolCallId) : undefined
        category = call?.name === 'orchestra_project_memory' ? 'memory' : 'tool_results'
        if (call?.name === 'orchestra_rework') {
          try { if (['read_material', 'read'].includes(JSON.parse(call.arguments).action)) category = 'files' } catch { /* remains tool result */ }
        }
      }
      if (message.role === 'user' && (message.source as { form?: string } | undefined)?.form === 'instructions') category = 'files'
      for (const value of message.content) {
        const block = value as { type?: string; text?: unknown; name?: unknown; arguments?: unknown }
        if (!block || block.type !== 'text' && block.type !== 'tool-call') { complete = false; continue }
        if (block.type === 'text' && typeof block.text !== 'string') { complete = false; continue }
        let text = block.type === 'text' ? block.text as string : JSON.stringify({ name: block.name, arguments: block.arguments })
        let part: InputCategory = category
        // Only match host-created exact sections, not semantic keywords supplied by a model.
        if (message.role === 'user') for (const segment of context.segments ?? []) {
          if (!segment.text || !text.includes(segment.text)) continue
          text = text.replace(segment.text, '')
          add(segment.category, segment.text)
          part = 'other'
        }
        add(part, text)
      }
    }
    return { method: 'utf8_bytes_div_4', complete,
      parts: [...bytes].map(([category, utf8_bytes]) => ({ category, utf8_bytes, estimated_tokens: Math.ceil(utf8_bytes / 4) })) }
  } catch { return null }
}

/** Exact step/retry identity at the provider hook; never guess from header counts. */
export function meteringInputKey(events: readonly MeteringEvent[]): string | null {
  const step = events.findLast(e => e.type === 'step/start')
  const data = step?.data as Settlement | undefined
  if (!data || count(data.turn) === null || count(data.step) === null) return null
  const retry = events.filter(e => e.type === 'llm/retry-started' && (e.data as Settlement)?.turn === data.turn && (e.data as Settlement)?.step === data.step).length
  return `${data.turn}:${data.step}:${retry}`
}

/** Observe an auxiliary stream without changing, buffering or swallowing its chunks/errors. */
export async function* observeAuxiliaryStream<T extends { type: string; usage?: unknown; reason?: { kind: string } }>(
  request: RequestInput & { provider: string; model: string; purpose: string; signal?: AbortSignal },
  next: () => AsyncIterable<T>, calls: ModelCallMetrics[], events: readonly MeteringEvent[], context: MeteringContext,
): AsyncGenerator<T> {
  const turn = count((events.findLast(e => e.type === 'turn/start')?.data as Settlement | undefined)?.turn) ?? 0
  const step = events.findLast(e => e.type === 'step/start')?.data as Settlement | undefined
  const started = Date.now(), monotonic = performance.now()
  const call: ModelCallMetrics = { call_id: 'aux:' + calls.length, kind: request.purpose === 'compaction' ? 'compaction' : 'other',
    purpose: request.purpose.slice(0, 128), turn, step: step?.turn === turn ? count(step.step) ?? 0 : 0, retry: 0,
    provider: request.provider.slice(0, 128), model: request.model.slice(0, 256), started_at: timestamp(started), ended_at: null,
    elapsed_ms: null, timing: 'dispatch_to_stream_settlement', status: 'unknown', tokens: emptyTokens(),
    input_composition: calls.length < MAX_METERED_CALLS ? measureDshRequestInput(request, context) : null }
  calls.push(call)
  let exhausted = false
  try {
    for await (const chunk of next()) {
      if (chunk.type === 'usage') call.tokens = usageTokens(chunk.usage as Sample | undefined)
      if (chunk.type === 'finish') call.status = chunk.reason?.kind === 'aborted' ? 'interrupted' : chunk.reason?.kind === 'error' ? 'failed'
        : ['stop', 'tool-calls', 'max-tokens'].includes(chunk.reason?.kind ?? '') ? 'completed' : 'unknown'
      yield chunk
    }
    exhausted = true
  } catch (error) { call.status = request.signal?.aborted ? 'interrupted' : 'failed'; throw error }
  finally {
    if (!exhausted && call.status !== 'failed') call.status = 'interrupted'
    call.ended_at = timestamp(Date.now())
    call.elapsed_ms = count(Math.round(performance.now() - monotonic))
  }
}

/** A config header is not a model call. Settlements/retry boundaries define calls. */
export function readDshCallMetering(events: readonly MeteringEvent[], context: MeteringContext = {}): AttemptUsageDetails {
  const calls: ModelCallMetrics[] = []
  const values: UsageTokens[] = []
  const settled = new Set<string>()
  let callCount = 0, detailBytes = 0, unsettled = 0
  let current: { turn: number; step: number; sample?: Sample; event: MeteringEvent; index: number; start?: number; retry: number; route?: { provider?: unknown; model?: unknown } } | undefined
  let route: { provider?: unknown; model?: unknown } | undefined
  const starts = new Map<string, number | undefined>()
  const retries = new Map<string, number>()
  const finish = () => {
    if (!current) return
    const { event, turn, step, start, retry, sample } = current
    const key = `${turn}:${step}:${retry}`
    settled.add(key)
    const request = context.requests?.get(key)
    const data = event.data as Settlement
    const tokens = usageTokens(sample)
    values.push(tokens)
    callCount++
    const started_at = request?.started_at ?? timestamp(start), ended_at = timestamp(event.time)
    const elapsed_ms = started_at && ended_at ? count(Date.parse(ended_at) - Date.parse(started_at)) : null
    if (calls.length < MAX_METERED_CALLS) { const call: ModelCallMetrics = {
      call_id: `${turn}:${step}:${retry}:${event.seq}`, kind: 'execution', turn, step, retry,
      provider: request?.provider ?? (typeof current.route?.provider === 'string' ? current.route.provider.slice(0, 128) : null),
      model: request?.model ?? (typeof current.route?.model === 'string' ? current.route.model.slice(0, 256) : null),
      started_at, ended_at, elapsed_ms, timing: elapsed_ms === null ? 'unknown' : request ? 'dispatch_to_stream_settlement' : 'session_step_to_settlement',
      status: data.interrupted ? 'interrupted' : event.type === 'assistant/message' ? 'completed' : event.type === 'assistant/attempt' ? 'failed' : 'unknown',
      tokens, input_composition: context.inputs?.get(`${turn}:${step}:${retry}`) ?? null,
    }; const size = Buffer.byteLength(JSON.stringify(call), 'utf8'); if (detailBytes + size <= MAX_CALL_DETAIL_BYTES) { calls.push(call); detailBytes += size } }
    current = undefined
  }
  for (const [index, event] of events.entries()) {
    const data = (event.data ?? {}) as Settlement
    const key = `${data.turn}:${data.step}`
    if (event.type === 'request/header') { route = (event.data as { header?: { config?: typeof route } })?.header?.config; continue }
    if (event.type === 'step/start') { starts.set(key, event.time); continue }
    if (!['assistant/message', 'assistant/attempt', 'llm/retry-started'].includes(event.type)) continue
    if (count(data.turn) === null || count(data.step) === null) continue
    const same = current?.turn === data.turn && current?.step === data.step
    if (event.type === 'llm/retry-started') {
      if (!same) { finish(); current = { turn: data.turn!, step: data.step!, event, index, start: starts.get(key), retry: retries.get(key) ?? 0, route } }
      finish()
      starts.set(key, event.time)
      retries.set(key, (retries.get(key) ?? 0) + 1)
      continue
    }
    if (!same) finish()
    const stream = Array.isArray(data.stream) ? data.stream : undefined
    const sample = data.usage ?? stream?.findLast(r => r?.type === 'chunk' && r.chunk?.type === 'usage')?.chunk?.usage
    current = { turn: data.turn!, step: data.step!, event, index, sample: sample ?? (same ? current?.sample : undefined),
      start: starts.get(key), retry: retries.get(key) ?? 0, route }
  }
  finish()
  for (const [key, request] of context.requests ?? []) {
    if (settled.has(key)) continue
    const [turn, step, retry] = key.split(':').map(Number)
    if (count(turn) === null || count(step) === null || count(retry) === null) continue
    const tokens = emptyTokens()
    values.push(tokens); callCount++; unsettled++
    const call: ModelCallMetrics = { call_id: 'pending:' + key, kind: 'execution', turn: turn!, step: step!, retry: retry!,
      provider: request.provider, model: request.model, started_at: request.started_at, ended_at: null, elapsed_ms: null, timing: 'unknown', status: 'unknown',
      tokens, input_composition: context.inputs?.get(key) ?? null }
    const size = Buffer.byteLength(JSON.stringify(call), 'utf8')
    if (calls.length < MAX_METERED_CALLS && detailBytes + size <= MAX_CALL_DETAIL_BYTES) { calls.push(call); detailBytes += size }
  }
  for (const call of context.auxiliary ?? []) {
    callCount++
    if (call.status === 'unknown' || call.ended_at === null) unsettled++
    values.push(call.tokens)
    const size = Buffer.byteLength(JSON.stringify(call), 'utf8')
    if (calls.length < MAX_METERED_CALLS && detailBytes + size <= MAX_CALL_DETAIL_BYTES) { calls.push(call); detailBytes += size }
  }
  calls.sort((a, b) => (a.started_at ?? a.ended_at ?? '').localeCompare(b.started_at ?? b.ended_at ?? ''))
  const tokens = emptyTokens(), missing = {} as AttemptUsageDetails['missing']
  for (const key of TOKEN_KEYS) {
    const observed = values.map(v => v[key]).filter((v): v is number => v !== null)
    tokens[key] = observed.length ? count(observed.reduce((a, b) => a + b, 0)) : null
    missing[key] = values.length - observed.length
  }
  const start = events.find(e => e.type === 'turn/start')?.time
  const lastStart = events.findLast(e => e.type === 'turn/start')
  const lastEnd = events.findLast(e => e.type === 'turn/end')
  const end = lastEnd && (!lastStart || lastEnd.seq > lastStart.seq) ? lastEnd.time : undefined
  return { version: 1, started_at: timestamp(start), ended_at: timestamp(end), elapsed_ms: start !== undefined && end !== undefined ? count(end - start) : null,
    tokens, call_count: callCount, calls, omitted_calls: Math.max(0, callCount - calls.length), unsettled_calls: unsettled,
    auxiliary_call_count: context.auxiliary?.length ?? 0, missing }
}
