import type { Context } from '@deepseek-ai/cordis'
import { rmSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { OrchError } from '../../src/core/errors.ts'
import { createDshPlanningCallback } from '../../src/executor/dsh-host.ts'
import { callPlanningStage, createTaskPlanningHost } from '../../src/service/task-planning.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { freshLedger } from '../fixtures/ledger.ts'
import { createPlanningSettingsHost, planningTimeoutDefaults, withPlanningBudget } from '../../src/service/planning-settings.ts'
import { uuidv7 } from '../../src/core/ids.ts'

const messages = { timeout: '生成超时', failure: '模型暂时不可用' }

afterEach(() => vi.useRealTimers())

it('uses the captured requirements deadline without a second idle timer over the adapter', async () => {
  const { db, dir } = freshLedger()
  try {
    vi.useFakeTimers()
    let signal!: AbortSignal
    const propose = vi.fn(async () => ({}))
    const planning = createTaskPlanningHost(db, new WorkflowCatalog('S5', db), undefined, {
      timeoutMs: 75_000, propose,
      interpret: (_input, incoming, _previous, budget) => {
        signal = incoming
        expect(budget?.task).toBe(75_000)
        return new Promise<never>(() => {})
      },
    })
    const request = planning.propose({goal:'整理双语发布资料', requirements:[]}, 'user', '2026-11-20T00:00:00Z')
    const result = expect(request).rejects.toMatchObject({ code:'OPERATION_TIMEOUT',
      details:{boundary:'maximum', planning_stage:'requirements_preparation'} })
    await vi.advanceTimersByTimeAsync(74_999)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(signal.aborted).toBe(true)
    expect(propose).not.toHaveBeenCalled()
  } finally {
    db.raw.close()
    rmSync(dir, {recursive:true, force:true})
  }
})

it('honors a non-streaming extension timeout above the streaming idle limit without supplying a progress callback', async () => {
  const { db, dir } = freshLedger()
  try {
    vi.useFakeTimers()
    let signal!: AbortSignal
    const generate = vi.fn((_input, incoming) => {
      signal = incoming
      return new Promise<never>(() => {})
    })
    const planning = createTaskPlanningHost(db, new WorkflowCatalog('S5', db), undefined, {
      timeoutMs: 75_000, propose: async () => {}, workflowGenerator: generate,
    })
    const pending = planning.propose({ goal: '生成流程', requirements: [] }, 'user', '2026-11-20T00:00:00Z')
    const result = expect(pending).rejects.toMatchObject({ code: 'OPERATION_TIMEOUT', details: { boundary: 'maximum', planning_stage: 'workflow_generation' } })
    await vi.advanceTimersByTimeAsync(74_999)
    expect(signal.aborted).toBe(false)
    expect(generate.mock.calls[0]).toHaveLength(2)
    expect(planning.requestTimeoutMs).toBe(225_000)
    await vi.advanceTimersByTimeAsync(1)
    await result
    expect(signal.aborted).toBe(true)
  } finally {
    db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('keeps an active DSH reasoning stream past 120 seconds when the captured stage budget allows it', async () => {
  vi.useFakeTimers()
  let stream!: (event: unknown) => void
  let finish!: () => void
  const cancel = vi.fn()
  const dispose = vi.fn(async () => {})
  const route = { provider: 'fixture', model: 'reasoner' }
  const agent = {
    model: { select() {} }, followup() {}, cancel,
    whenIdle: () => new Promise<void>((resolve) => { finish = resolve }),
    session: { snapshotEvents: () => [
      { type: 'request/header', data: { header: { config: route } } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '{"name":"valid workflow"}' }] } } },
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    ] },
  }
  const child = {
    tools: { restrict() {} },
    on(name: string, handler: (event: unknown) => void) { if (name === 'agent/assistant-stream') stream = handler },
  }
  const parent = {
    session: { id: 'dsh-parent', header: { cwd: process.cwd() } },
    ctx: { agents: { async create(options: { setup(ctx: unknown, agent: unknown): void }) {
      options.setup(child, agent)
      return { agent, dispose }
    } } },
  }
  const context = { agents: { get: () => parent }, llm: { listModels: async () => [{ id: route.model }] } } as unknown as Context
  const generate = createDshPlanningCallback({ context, parent: () => parent as never, model: route }, 'workflow')
  const pending = callPlanningStage((signal, progress) => generate({ goal: '计划' }, signal, progress), undefined, messages, 175_000)
  const settled = expect(pending).resolves.toEqual({ name: 'valid workflow' })
  for (let index = 0; index < 7; index++) {
    await vi.advanceTimersByTimeAsync(20_000)
    stream({ agent, frame: { type: 'chunk', chunk: { type: 'reasoning-delta', index, text: 'reasoning' } } })
  }
  stream({ agent, frame: { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: '{' } } })
  await vi.advanceTimersByTimeAsync(12_000)
  finish()
  await settled
  expect(cancel).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})

it('snapshots old and new non-streaming requests independently and bounds an interrupted multi-stage request', async () => {
  const { db, dir } = freshLedger()
  try {
    vi.useFakeTimers()
    const settings = createPlanningSettingsHost(db, { task: 'fixed', automatic_workflow: 'fixed', standalone_workflow: 'fixed' })
    const signals: AbortSignal[] = []
    const planning = createTaskPlanningHost(db, new WorkflowCatalog('S5', db), undefined, {
      propose: async () => {}, workflowGenerator: (_input, signal) => {
        signals.push(signal)
        return new Promise(() => {})
      },
    }, undefined, settings.snapshot)
    const brief = { goal: '规划测试', requirements: [] }
    const at = '2026-11-20T00:00:00Z'
    const old = expect(planning.propose(brief, 'user', at)).rejects.toMatchObject({ code: 'OPERATION_TIMEOUT' })
    settings.save({ operation_id: uuidv7(), expected_revision: 0, values: {
      ...planningTimeoutDefaults, task_seconds: 160, stage_seconds: 190, request_seconds: 210,
    } }, 'user', at)
    const newer = expect(planning.propose(brief, 'user', at)).rejects.toMatchObject({ code: 'OPERATION_TIMEOUT', details: { boundary: 'maximum' } })
    await vi.advanceTimersByTimeAsync(30_000)
    await old
    expect(signals[0]?.aborted).toBe(true)
    expect(signals[1]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(129_999)
    expect(signals[1]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await newer

    const budget = settings.snapshot()
    let stages = 0
    const entire = expect(withPlanningBudget(budget.request, undefined, async (signal) => {
      for (let index = 0; index < 3; index++) {
        stages++
        await callPlanningStage(() => new Promise((resolve) => setTimeout(resolve, 100_000)), signal, messages, budget.stage, null)
      }
    })).rejects.toMatchObject({ code: 'OPERATION_TIMEOUT', details: { boundary: 'request' } })
    await vi.advanceTimersByTimeAsync(210_000)
    await entire
    expect(stages).toBe(3)
    const caller = new AbortController()
    const disconnected = expect(withPlanningBudget(budget.request, caller.signal, async () => new Promise(() => {}))).rejects.toBe('closed')
    caller.abort('closed')
    await disconnected
  } finally {
    db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('keeps an idle and hard ceiling and passes caller cancellation through to the planner', async () => {
  vi.useFakeTimers()
  const waiting = () => new Promise<never>(() => {})
  const idle = expect(callPlanningStage(waiting, undefined, { ...messages, stage: 'plan_generation' })).rejects.toMatchObject({ code: 'OPERATION_TIMEOUT', details: { boundary: 'inactivity', planning_stage: 'plan_generation' } })
  await vi.advanceTimersByTimeAsync(30_000)
  await idle

  let progress!: () => void
  const maximum = expect(callPlanningStage((_signal, notify) => { progress = notify!; return waiting() }, undefined, messages))
    .rejects.toMatchObject({ code: 'OPERATION_TIMEOUT', details: { boundary: 'maximum' } })
  for (let elapsed = 0; elapsed < 100_000; elapsed += 20_000) {
    await vi.advanceTimersByTimeAsync(20_000)
    progress()
  }
  await vi.advanceTimersByTimeAsync(20_000)
  await maximum

  const caller = new AbortController()
  const expected = new OrchError('SERVICE_UNAVAILABLE', 'request disconnected')
  let usedSignal!: AbortSignal
  const cancelled = expect(callPlanningStage((signal) => { usedSignal = signal; return waiting() }, caller.signal, messages)).rejects.toBe(expected)
  caller.abort(expected)
  await cancelled
  expect(usedSignal.reason).toBe(expected)
})

it('keeps typed access and validation errors distinct and hides opaque provider errors', async () => {
  for (const code of ['FORBIDDEN', 'PAYLOAD_SCHEMA_INVALID', 'PROTOCOL_VERSION_MISMATCH'] as const) {
    const error = new OrchError(code, 'typed diagnostic')
    await expect(callPlanningStage(async () => { throw error }, undefined, messages)).rejects.toBe(error)
  }
  await expect(callPlanningStage(async () => { throw new Error('raw wire details') }, undefined, messages))
    .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: messages.failure })
})

it('交接和规划共享整次请求时限，关闭预算后不影响人工确认', async () => {
  vi.useFakeTimers()
  const { openPlanningBudget } = await import('../../src/service/planning-settings.ts')
  const controller = new AbortController()
  const budget = openPlanningBudget(1000, controller.signal)
  try {
    expect(await budget.run(async()=> 'handoff')).toBe('handoff')
    await vi.advanceTimersByTimeAsync(800)
    const work=budget.run(async()=>new Promise<never>(()=>{}))
    const checked=expect(work).rejects.toMatchObject({code:'OPERATION_TIMEOUT',details:{boundary:'request'}})
    await vi.advanceTimersByTimeAsync(200)
    await checked
  } finally { budget.close() }
  const successful=openPlanningBudget(1000,controller.signal)
  await successful.run(async()=>true)
  successful.close()
  await vi.advanceTimersByTimeAsync(10000)
  expect(successful.signal.aborted).toBe(false)
  controller.abort()
  expect(successful.signal.aborted).toBe(true)
})
