import { expect, it } from 'vitest'
import { readDshCallMetering, measureDshRequestInput, meteringInputKey, observeAuxiliaryStream, usageTokens } from '../../src/executor/dsh-call-metering.ts'
import { readUsageDetails } from '../../src/core/role-metrics-contract.ts'
import { intervalUnion } from '../../src/service/queries/role-metrics.ts'
import type { ModelCallMetrics } from '../../src/core/role-metrics.ts'
import { readModelUse } from '../../src/executor/model-routing.ts'
import { createDshExecutor } from '../../src/executor/dsh-host.ts'
import type { Context } from '@deepseek-ai/cordis'

const usage = { inputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 9, reasoningTokens: 6, totalTokens: 25 }
const event = (seq: number, type: string, data: unknown, time = 1000 + seq * 10) => ({ seq, type, data, time })
const request = { provider: 'fixture', model: 'model', purpose: 'compaction', messages: [{ role: 'user', content: [{ type: 'text', text: 'source' }] }] }

it('keeps disjoint input/cache counters and reported reasoning, rejecting contradictory aggregates', () => {
  expect(usageTokens(usage)).toMatchObject({ input_tokens: 16, total_tokens: 25, output_tokens: 9, reasoning_output_tokens: 6, non_reasoning_output_tokens: 3 })
  expect(usageTokens({ inputTokens: 10, outputTokens: 2 })).toMatchObject({ input_tokens: null, total_tokens: null, cache_read_tokens: null, reasoning_output_tokens: null })
  expect(usageTokens({ inputTokens: 10, outputTokens: 2, totalTokens: 12 })).toMatchObject({ input_tokens: 10, total_tokens: 12, cache_read_tokens: null })
  expect(usageTokens({ ...usage, totalTokens: 20 })).toMatchObject({ input_tokens: null, total_tokens: null })
  expect(usageTokens({ ...usage, reasoningTokens: 10 })).toMatchObject({ reasoning_output_tokens: null, non_reasoning_output_tokens: null })
  expect(usageTokens({ ...usage, outputTokens: -1 })).toMatchObject({ output_tokens: null })
})

it('separates failed retries, correction turns and auxiliary usage without treating headers as calls', async () => {
  const events = [event(0, 'turn/start', { turn: 1 }), event(1, 'step/start', { turn: 1, step: 1 }),
    event(2, 'request/header', { header: { config: { provider: 'one', model: 'first' } } }),
    event(3, 'assistant/attempt', { turn: 1, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage } }] }),
    event(4, 'llm/retry-started', { turn: 1, step: 1 }),
    event(5, 'assistant/attempt', { turn: 1, step: 1, stream: [] }),
    event(6, 'assistant/message', { turn: 1, step: 1, usage }),
    event(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    event(8, 'turn/start', { turn: 2 }), event(9, 'step/start', { turn: 2, step: 1 }),
    event(10, 'request/header', { header: { config: { provider: 'two', model: 'second' } } }),
    event(11, 'assistant/message', { turn: 2, step: 1, usage }), event(12, 'turn/end', { turn: 2 })]
  const auxiliary: ModelCallMetrics[] = []
  for await (const _chunk of observeAuxiliaryStream(request, async function* () { yield { type: 'usage', usage }; yield { type: 'finish', reason: { kind: 'stop' } } }, auxiliary, events, {})) { }
  const result = readDshCallMetering(events, { auxiliary })
  expect(result).toMatchObject({ call_count: 4, elapsed_ms: 120, omitted_calls: 0, tokens: { total_tokens: 100, input_tokens: 64, output_tokens: 36 } })
  expect(result.calls.filter(c => c.kind === 'execution').map(c => [c.retry, c.provider, c.elapsed_ms, c.status])).toEqual([
    [0, 'one', 20, 'failed'], [1, 'one', 20, 'completed'], [0, 'two', 20, 'completed'],
  ])
  expect(result.calls.filter(c => c.kind === 'compaction')).toHaveLength(1)
  expect(readUsageDetails(result)).toEqual(result)
})

it('uses only exact request snapshots for source estimates and never invents historical input detail', () => {
  const input = measureDshRequestInput({ messages: [
    { role: 'system', content: [{ type: 'text', text: 'system' }], source: { secret: 'do not count' } },
    { role: 'user', content: [{ type: 'text', text: 'do work\nrole rules' }] },
    { role: 'assistant', content: [{ type: 'tool-call', id: 'mem', name: 'orchestra_project_memory', arguments: '{}' }] },
    { role: 'tool', toolCallId: 'mem', content: [{ type: 'text', text: 'memory' }] },
    { role: 'assistant', content: [{ type: 'tool-call', id: 'file', name: 'orchestra_rework', arguments: '{"action":"read_material"}' }] },
    { role: 'tool', toolCallId: 'file', content: [{ type: 'text', text: 'document' }] },
    { role: 'user', content: [{ type: 'image', attachment: 'huge binary is not text' }] },
  ], tools: [{ name: 'test', parameters: {} }] }, { segments: [{ category: 'workflow', text: 'do work' }, { category: 'role', text: 'role rules' }] })
  expect(input).toMatchObject({ complete: false, method: 'utf8_bytes_div_4', parts: expect.arrayContaining([
    { category: 'system', utf8_bytes: 6, estimated_tokens: 2 }, { category: 'workflow', utf8_bytes: 7, estimated_tokens: 2 },
    { category: 'role', utf8_bytes: 10, estimated_tokens: 3 }, { category: 'memory', utf8_bytes: 6, estimated_tokens: 2 },
    { category: 'files', utf8_bytes: 8, estimated_tokens: 2 },
  ]) })
  expect(JSON.stringify(input)).not.toMatch(/secret|binary|role rules|document/u)
  const events = [event(0, 'step/start', { turn: 2, step: 1 }), event(1, 'assistant/message', { turn: 2, step: 1, usage })]
  expect(readDshCallMetering(events).calls[0]?.input_composition).toBeNull()
  expect(meteringInputKey(events)).toBe('2:1:0')
  expect(meteringInputKey([...events, event(2, 'llm/retry-started', { turn: 2, step: 1 })])).toBe('2:1:1')
  const inputs = new Map([['2:1:0', input]])
  expect(readDshCallMetering(events, { inputs }).calls[0]?.input_composition).toEqual(input)
})

it('preserves auxiliary chunk identity, thrown errors, consumer cancellation and missing usage', async () => {
  const calls: ModelCallMetrics[] = [], chunk = { type: 'text', text: 'opaque' }, failure = new Error('provider failure')
  let disposed = 0
  const next = async function* () { try { yield chunk; throw failure } finally { disposed++ } }
  const observed = observeAuxiliaryStream(request, next, calls, [], {})
  expect((await observed.next()).value).toBe(chunk)
  await expect(observed.next()).rejects.toBe(failure)
  expect(disposed).toBe(1)
  expect(calls[0]).toMatchObject({ status: 'failed', tokens: { input_tokens: null, output_tokens: null }, elapsed_ms: expect.any(Number) })
  const cancelled = observeAuxiliaryStream(request, next, calls, [], {})
  expect((await cancelled.next()).value).toBe(chunk)
  await cancelled.return(undefined)
  expect(disposed).toBe(2)
  expect(calls[1]?.status).toBe('interrupted')
  const result = readDshCallMetering([], { auxiliary: calls })
  expect(result).toMatchObject({ call_count: 2, tokens: { input_tokens: null }, missing: { input_tokens: 2 } })
})

it('retains full aggregates beyond bounded call detail, with explicit omissions and safe overflow', () => {
  const events = Array.from({ length: 300 }, (_, i) => event(i, 'assistant/message', { turn: 1, step: i, usage }))
  const result = readDshCallMetering(events)
  expect(result.call_count).toBe(300)
  expect(result.calls.length).toBeLessThanOrEqual(256)
  expect(result.omitted_calls).toBe(300 - result.calls.length)
  expect(result.tokens.total_tokens).toBe(7500)
  expect(readUsageDetails(result)).toEqual(result)
  expect(readUsageDetails({ ...result, omitted_calls: 0 })).toBeUndefined()
  expect(readDshCallMetering([event(0, 'assistant/message', { turn: 1, step: 0, usage: { inputTokens: Number.MAX_SAFE_INTEGER } }),
    event(1, 'assistant/message', { turn: 1, step: 1, usage: { inputTokens: 1 } })]).tokens.uncached_input_tokens).toBeNull()
})

it('does not add parallel execution time twice or invent a duration for an open turn', () => {
  expect(intervalUnion([[0, 10], [5, 20], [30, 40]])).toBe(30)
  expect(intervalUnion([])).toBeNull()
  expect(readDshCallMetering([event(0, 'turn/start', { turn: 1 }), event(1, 'turn/end', { turn: 1 }), event(2, 'turn/start', { turn: 2 })]).elapsed_ms).toBeNull()
  const pending = readDshCallMetering([], { requests: new Map([['1:1:0', { provider: 'fixture', model: 'model', started_at: new Date(1000).toISOString() }]]) })
  expect(pending).toMatchObject({ call_count: 1, missing: { input_tokens: 1 }, tokens: { input_tokens: null }, calls: [{ status: 'unknown', elapsed_ms: null }] })
})

it('requires the strict auxiliary-only receipt variant before allowing zero execution headers', async () => {
  const auxiliary: ModelCallMetrics[] = []
  const failure = new Error('compaction failed before primary request')
  const stream = observeAuxiliaryStream(request, async function* () { yield { type: 'usage', usage }; throw failure }, auxiliary, [], {})
  await expect(async () => { for await (const _chunk of stream) { } }).rejects.toBe(failure)
  const details = readDshCallMetering([], { auxiliary })
  const receipt = { provider: 'selected', model: 'never-dispatched', observed_request_headers: 0, execution_started: false,
    auxiliary_request_count: 1, metering: { tokens: {}, context_compactions: null, details } }
  expect(readModelUse(receipt)).toMatchObject({ execution_started: false, observed_request_headers: 0,
    metering: { details: { call_count: 1, tokens: { total_tokens: 25 }, calls: [{ kind: 'compaction', provider: 'fixture', status: 'failed' }] } } })
  expect(readModelUse({ ...receipt, execution_started: undefined })).toBeUndefined()
  expect(readModelUse({ ...receipt, auxiliary_request_count: 2 })).toBeUndefined()
  expect(readModelUse({ ...receipt, observed_request_headers: 1 })).toBeUndefined()
  expect(readModelUse({ ...receipt, metering: { ...receipt.metering, tokens: { output_tokens: 5 } } })).toBeUndefined()
  expect(readModelUse({ provider: 'selected', model: 'never-dispatched', observed_request_headers: 0 })).toBeUndefined()
  expect(readModelUse({ ...receipt, metering: { ...receipt.metering, details: { ...details, calls: [] } } })).toBeUndefined()
  expect(readModelUse({ ...receipt, metering: { ...receipt.metering, details: { ...details, tokens: { ...details.tokens, total_tokens: 999 } } } })).toBeUndefined()
})

it('unregisters its passive model observer when the executor closes', async () => {
  let stopped = false, registered = false
  const context = { on: (name: string) => { registered = name === 'llm/stream'; return () => { stopped = true } } } as unknown as Context
  const host = createDshExecutor({ context, parentForNode: () => undefined, models: [{ ref: 'fixture', capacity: 'routine', provider: 'fixture', model: 'model' }], recommend: () => ({ complexity: 'routine', reason: 'fixture' }) })
  expect(registered).toBe(true)
  await host.close()
  expect(stopped).toBe(true)
})
