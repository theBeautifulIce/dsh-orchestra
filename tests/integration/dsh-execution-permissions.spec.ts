import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecution, ToolExecutionResult, PreToolDecision } from '@deepseek-ai/dsh-tools'
import { rmSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createDshExecutor } from '../../src/executor/dsh-host.ts'
import { dshCapabilitySnapshot, nativeToolConstraint } from '../../src/executor/dsh-execution-capabilities.ts'
import { PUBLIC_READ_TOOL } from '../../src/executor/public-read.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import type { BoundRole } from '../../src/executor/fixed-role-runtime.ts'
import type { ExecutionPermissionMode } from '../../src/core/execution-permissions.ts'
import type { RequirementsContract } from '../../src/core/task-requirements.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { registerRunArtifact } from '../../src/service/artifact-store.ts'
import { callDshRework } from '../../src/service/dsh-rework.ts'
import { createReworkHost } from '../../src/service/rework-coordinator.ts'
import { snapshotArtifactInputs } from '../../src/service/rework-runtime.ts'
import { freshLedger, TEST_SECRET } from '../fixtures/ledger.ts'

type Options = Parameters<typeof createDshExecutor>[0]
type Definition = Parameters<Context['tools']['register']>[0]
type Agent = NonNullable<ReturnType<Options['parentForNode']>>
type Pre = (exec: ToolExecution, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>
type Around = (exec: ToolExecution, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>

function fixture(mode: ExecutionPermissionMode, review: unknown = { decision: 'allow', effect: 'read', reason: '任务要求读取公开资讯。' },
  requirementsContract?: RequirementsContract, rework?: Options['rework'],
  publicationTargets?: NonNullable<Options['publicationTargets']>,
  reviewOptions?: Pick<Options, 'resolveNativeReviewModel' | 'onNativeReview' | 'onToolScope' | 'loadModelCatalog' | 'isCurrentRoleAttempt'> & Partial<Pick<Options, 'models'>>, role?:BoundRole) {
  const route = { provider: 'p', model: 'm' }
  const live = new Map<string, unknown>()
  const presetWrites: string[] = []
  const events: Array<{ type: string; data: any }> = []
  const prompts: string[] = []
  const tools = new Set(['skill', 'bili_hot', 'read', 'write', 'pwsh', 'memory_write'])
  const definitions = new Map([...tools].map(name => [name, { name }]))
  const local = new Map<string, Definition>()
  const registrations = new Map<string, Definition[]>()
  const sessionEventListeners = new Set<(session: { id: string }, event: any) => void>()
  const pending = vi.fn(() => vi.fn())
  const nativeReviews = vi.fn<NonNullable<Options['onNativeReview']>>()
  const reviewRoutes: unknown[] = []
  let idle = Promise.withResolvers<void>()
  let markIdle = () => {}
  let stream: ((event:unknown)=>void) | undefined
  let publicSkill = false
  const listSkills = vi.fn(async () => publicSkill
    ? [{ name: 'aihot', description: '读取公开资讯', invocation: { modelInvocable: true } }] : [])
  let authorized = true
  let childSession: { id: string } | undefined
  let agent!: Agent
  let observe: ((step:object,next:()=>Promise<{kind:string}>)=>Promise<{kind:string}>)|undefined
  let pre!: Pre
  let around!: Around
  let resultEvent!: (exec: ToolExecution, result: ToolExecutionResult) => void
  let guard!: (exec: ToolExecution) => string | undefined
  const restrict = vi.fn()
  const concludeTurn=vi.fn()
  const preset = { names: ['danger-full-access', 'workspace-write'], current: () => 'workspace-write',
    set: (_session: unknown, name: string) => { presetWrites.push(name) } }
  const get = (name: string): unknown => name === 'tools' ? toolRegistry : name === 'permissionPresets' ? preset
    : name === 'sandboxPolicy' ? { overrideOf: () => 'workspace-write' }
      : name === 'approval' ? { overrideOf: () => 'ask', config: { policy: 'ask' } }
        : name === 'skills' ? { list: listSkills } : undefined
  const toolRegistry = { get: (name: string) => local.get(name) ?? (tools.has(name) ? definitions.get(name) : undefined),
    schemas: () => {
      const current = new Map([...tools].map(name => [name, { name, description: name }]))
      for (const [name, definition] of local) current.set(name, definition)
      return [...current.values()].map(definition => ({ ...definition }))
    },
    restrict, register(definition: Definition) {
      const stack = registrations.get(definition.name) ?? []
      stack.push(definition)
      registrations.set(definition.name, stack)
      local.set(definition.name, definition)
      return () => {
        const index = stack.lastIndexOf(definition)
        if (index >= 0) stack.splice(index, 1)
        if (stack.length > 0) local.set(definition.name, stack.at(-1)!)
        else { registrations.delete(definition.name); local.delete(definition.name) }
      }
    }, guard: (fn: typeof guard) => { guard = fn } }
  const parent = { session: { id: 'source', header: { cwd: process.cwd() } }, model: { current: () => route },
    ctx: { get, tools: toolRegistry, agents: { async create(options: { sessionId: string; setup: (ctx: unknown, child: Agent) => void }) {
      const session = { id: options.sessionId, header: { cwd: process.cwd() }, snapshotEvents: () => events,
        append: (type: string, data: unknown) => appendSessionEvent(session, type, data) }
      childSession = session
      const ctx = { get, tools: toolRegistry, on(name: string, fn: any) {
        if (name === 'agent/assistant-stream') stream = fn
        if (name === 'agent/pre-step' && reviewOptions?.onToolScope) observe = fn
        if (name === 'tools/pre-execute') pre = fn
        if (name === 'tools/execute') around = fn
        if (name === 'tools/result') resultEvent = fn
        if (name === 'session/event') {
          sessionEventListeners.add(fn)
          return () => sessionEventListeners.delete(fn)
        }
      } }
      const child = { session,
      ctx, status: 'idle', model: { current: () => route, select() {} },
      followup(message: { content: Array<{ text: string }> }) {
        prompts.push(message.content[0]!.text)
        idle = Promise.withResolvers<void>()
        child.status = 'running'
        events.push({ type: 'request/header', data: { header: { config: route } } })
      },
      whenIdle: () => idle.promise, cancel() { child.status = 'idle'; idle.resolve() },
      }
      markIdle = () => { child.status = 'idle' }
      agent = child as unknown as Agent
      options.setup(ctx, agent)
      live.set(options.sessionId, agent)
      return { agent, async dispose() { live.delete(options.sessionId); child.cancel() } }
    } } } }
  live.set('source', parent)
  const context = { agents: { get: (id: string) => live.get(id) }, llm: {
    listModels: async () => [{ id: 'm' }],
    prepareCall: async (config: unknown) => { reviewRoutes.push(config); return { config, async *stream() {
      yield { type: 'usage', usage:{ inputTokens:40, outputTokens:11, totalTokens:51 } }
      yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(review) } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } } },
  } } as unknown as Context
  const host = createDshExecutor({ context, parentForNode: () => authorized ? parent as unknown as Agent : undefined,
    models: [{ ...route, ref: 'p/m', capacity: 'routine' }], recommend: () => ({ complexity: 'routine', reason: 'test' }),
    executionPermissionMode: () => mode, onNativeApprovalPending: pending, rework, publicationTargets,
    onNativeReview: nativeReviews, ...reviewOptions,
    nativeToolPolicyForNode: () => ({ sideEffectPolicy: 'pure', role, ...(requirementsContract ? { requirementsContract } : {}) }),
  })
  let childSessionId = ''
  function appendSessionEvent(session: { id: string }, type: string, data: any) {
    const event = { type, data, seq: events.length + 1 }
    if (session === childSession) events.push({ type, data })
    for (const listener of sessionEventListeners) listener(session, event)
    return event
  }
  async function start(actionGeneration: number | undefined = 1) {
    const spawned = await host.bridge.spawn({ nodeRunId: 'node', attempt: 1,
      ...(actionGeneration === undefined ? {} : { actionGeneration }), input: {},
      outputSchema: {}, toolPolicy: { allow: [] }, inheritHistory: false, modelRef: 'p/m' })
    childSessionId = spawned.sessionId
    await host.bridge.send({ executorAgentId: spawned.agentId, attempt: 1, attemptId: 'node:1', instruction: '查找公开AI资讯。' })
    return spawned
  }
  const call = (name: string, id = name): ToolExecution => ({ agent, name, arguments: {}, callId: id, rootCallId: id,
    token: Symbol(id), signal: new AbortController().signal }) as unknown as ToolExecution
  function finishText(text: string) {
    appendSessionEvent(childSession!, 'assistant/message', { message: { content: [{ type: 'text', text }] } })
    finishTurn()
  }
  function finishTurn() {
    appendSessionEvent(childSession!, 'turn/end', { turn:1, reason: { kind: 'completed' } })
    markIdle()
    idle.resolve()
  }
  return { host, start, tools, pending,
    useModernList: () => {
      const getAll = vi.fn(toolRegistry.schemas)
      Object.assign(toolRegistry, { getAll, schemas: () => { throw Error('retired registry access') } })
      return getAll
    },
    step: () => observe!({agent,signal:new AbortController().signal},async()=>({kind:'enter'})), nativeReviews, reviewRoutes, presetWrites, restrict, events, prompts, call, listSkills,concludeTurn,
    enablePublicSkill: () => { publicSkill = true },
    hasLocalTool: (name: string) => local.has(name),
    schemas: () => toolRegistry.schemas(),
    definition: (name: string) => local.get(name),
    sessionEvent(type: string, data: any, sessionId = childSessionId) {
      return appendSessionEvent(sessionId === childSessionId ? childSession! : { id: sessionId }, type, data)
    },
    toolCall(callId: string, input: object, step=1) {
      return appendSessionEvent(childSession!, 'tool/call', { turn: 1, step, callId,
        name: 'orchestra_rework', arguments: JSON.stringify(input) })
    },
    toolResult(callId: string, text: string, options: { isError?: boolean; sessionId?: string;step?:number } = {}) {
      const { isError, sessionId = childSessionId } = options
      return appendSessionEvent(sessionId === childSessionId ? childSession! : { id: sessionId }, 'tool/result', { turn: 1, step: options.step??1, message: {
        role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
        ...(isError ? { isError: true } : {}), content: [{ type: 'text', text }],
      } })
    },
    stepEnd(step=1) { appendSessionEvent(childSession!, 'step/end', { turn: 1, step }) },
    delta: (text:string,foreign=false) => stream?.({agent:foreign?{}:agent,frame:{type:'chunk',chunk:{type:'text-delta',text}}}),
    revokeSource: () => { authorized = false },
    replaceSource: () => { live.set('source', {}) },
    parent: parent as unknown as Agent,
    pre: (exec: ToolExecution, next: PreToolDecision = { kind: 'allow' }) => pre(exec, async () => next),
    guard: (exec: ToolExecution) => guard(exec),
    run: (exec: ToolExecution, next: () => Promise<ToolExecutionResult>) => around(exec, next),
    async executeLocal(name: string, input: object, id: string) {
      const execution = { ...call(name, id), arguments: input }
      const decision = await pre(execution, async () => ({ kind: 'allow' }))
      expect(decision).toEqual({ kind: 'allow' })
      expect(guard(execution)).toBeUndefined()
      const result = await around(execution, async () => {
        const value = await local.get(name)!.execute(input, { ...execution, deferContext() {}, concludeTurn })
        if (typeof value !== 'object' || value === null || !('text' in value) || typeof value.text !== 'string') {
          throw new Error('Expected an internal tool text receipt')
        }
        return { content: [], isError: false, value: { text: value.text } }
      })
      return JSON.parse((result.value as { text: string }).text)
    },
    finishCall: (exec: ToolExecution, result: ToolExecutionResult = { content: [], isError: false, value: {} }) => resultEvent(exec, result),
    finishText,
    finishTurn,
    finish(report: unknown = { status: 'done', output: { summary: '已核对公开资讯。', completion: { outcome: 'completed' } } }) {
      finishText(JSON.stringify(report))
    },
  }
}

it('全权限执行继承真实读取能力，并保留来源撤权、节点只读限制与宿主拒绝', async () => {
  const f = fixture('full')
  try {
    const spawned = await f.start()
    expect(f.presetWrites).toEqual(['danger-full-access'])
    expect(f.restrict).not.toHaveBeenCalledWith({ allow: [] })
    const read = f.call('bili_hot')
    expect(await f.pre(read)).toEqual({ kind: 'allow' })
    expect(f.guard(read)).toBeUndefined()
    expect(await f.pre(read, { kind: 'deny', reason: 'host denied' })).toEqual({ kind: 'deny', reason: 'host denied' })
    expect((await f.pre(f.call('write'))).kind).toBe('deny')
    expect((await f.pre(f.call('pwsh'))).kind).toBe('deny')
    expect((await f.pre(f.call('memory_write'))).kind).toBe('deny')
    const run = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'headline' }], isError: false as const, value: { text: 'headline' } }))
    f.finishCall(read, await f.run(read, run))
    expect(run).toHaveBeenCalledOnce()
    expect((await f.host.bridge.state({ executorAgentId: spawned.agentId })).hasToolCall).toBe(true)
    f.tools.delete('bili_hot')
    expect(f.guard(read)).toContain('来源会话当前不能访问')
    f.finish()
    await f.host.bridge.whenIdle({ executorAgentId: spawned.agentId, timeoutMs: 1000 })
    const page = await f.host.bridge.fetchPage({ executorAgentId: spawned.agentId, attempt: 1, fromSeq: 0, pageSize: 10 })
    expect(page.events.map(event => event.type)).toEqual(['tool.start', 'tool.result', 'turn'])
    expect(page.events.at(-1)?.payload).toMatchObject({ report: { output: { native_tool_trace: [{ tool: 'bili_hot', succeeded: true }] } } })
    expect(JSON.stringify(page.events.slice(0, 2))).not.toContain('headline')
  } finally { await f.host.close() }
})

it('普通工作流和固定角色共用逐次用量，只记录当前子会话的数值', async () => {
  const f = fixture('full')
  try {
    const spawned = await f.start()
    const message = { content: [{ type: 'text', text: '不应进入计量的样本文字' }] }
    f.sessionEvent('assistant/message', { turn: 1, step: 1, usage: { totalTokens: 9999 }, message }, 'other-session')
    f.sessionEvent('assistant/message', { turn: 1, step: 1, usage: { inputTokens: 21, outputTokens: 10, totalTokens: 31 }, message })
    f.sessionEvent('assistant/message', { turn: 1, step: 2, usage: { inputTokens: 22, outputTokens: 10, totalTokens: 32 }, message })
    f.finish()
    await f.host.bridge.whenIdle({ executorAgentId: spawned.agentId, timeoutMs: 1000 })
    const page = await f.host.bridge.fetchPage({ executorAgentId: spawned.agentId, attempt: 1, fromSeq: 0, pageSize: 10 })
    const receipt = page.events.at(-1)?.payload
    expect(receipt).toMatchObject({ model_use: { metering: { details: {
      call_count: 2, tokens: { total_tokens: 63 }, calls: [
        { step: 1, tokens: { total_tokens: 31 } }, { step: 2, tokens: { total_tokens: 32 } },
      ],
    } } } })
    expect(JSON.stringify(receipt)).not.toContain('不应进入计量的样本文字')
  } finally { await f.host.close() }
})

it('来源工作区撤权或来源Agent被重建后，原生预审、guard与审批后的派发都拒绝旧授权', async () => {
  for (const revoke of ['revokeSource', 'replaceSource'] as const) {
    const f = fixture('user')
    try {
      await f.start()
      const call = f.call('read')
      expect((await f.pre(call)).kind).toBe('ask')
      f[revoke]()
      expect((await f.pre(call)).kind).toBe('deny')
      expect(f.guard(call)).toMatch(/来源会话.*撤回|主脑会话未在线/)
      const execute = vi.fn()
      await expect(f.run(call, execute)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(execute).not.toHaveBeenCalled()
    } finally { await f.host.close() }
  }
})

it('并行审批逐项结束等待，批准后仍在执行的慢工具不再占人工时间', async () => {
  const f=fixture('user')
  try {
    const bridge=f.host.bridge
    const {agentId,sessionId}=await bridge.spawn({nodeRunId:'node',attempt:1,actionGeneration:1,input:{},outputSchema:{},
      toolPolicy:{allow:[]},inheritHistory:false,modelRef:'p/m'})
    const binding={nodeRunId:'node',attempt:1,actionGeneration:1,executorAgentId:agentId,executorSessionId:sessionId}
    const detach=bridge.installAttemptMonitor({binding,budget:()=>30000,actionTimeoutMs:1000},()=>true,new AbortController().signal)
    await bridge.send({executorAgentId:agentId,attempt:1,attemptId:'node:1',instruction:'查找公开AI资讯。'})
    const waiting=()=>f.host.bridge.liveAttempt({...binding,rearmGeneration:0})?.waitingApproval
    const a=f.call('read','a'),b=f.call('read','b')
    for(const call of [a,b])expect((await f.pre(call)).kind).toBe('ask')
    expect(waiting()).toBe(true)
    await f.run(a,async()=>{
      expect(waiting()).toBe(true)
      await f.run(b,async()=>{
        expect(waiting()).toBe(false)
        return {content:[],isError:false,value:{}}
      })
      f.finishCall(b)
      return {content:[],isError:false,value:{}}
    })
    f.finishCall(a)
    for(const entry of f.pending.mock.results)expect(entry.value).toHaveBeenCalledOnce()
    detach?.()
  } finally {await f.host.close()}
})

it('跟随模式复制权限快照，用户模式逐调用审批并在结算和关闭时清除等待', async () => {
  const inherited = fixture('inherit')
  try {
    await inherited.start()
    expect(inherited.presetWrites).toEqual(['workspace-write'])
    expect(inherited.events).toContainEqual({ type: 'approval/policy', data: { policy: 'ask', source: 'delegation' } })
    expect((await inherited.pre(inherited.call('read'))).kind).toBe('allow')
  } finally { await inherited.host.close() }
  const user = fixture('user')
  try {
    await user.start()
    const call = user.call('skill')
    expect((await user.pre(call)).kind).toBe('ask')
    expect((await user.pre(call)).kind).toBe('ask')
    expect(user.pending).toHaveBeenCalledTimes(1)
    expect(user.pending).toHaveBeenCalledWith(expect.objectContaining({ nodeRunId: 'node', callId: 'skill', mode: 'user' }))
    user.finishCall(call)
    expect(user.pending.mock.results[0]!.value).toHaveBeenCalledTimes(1)
    await user.pre(user.call('read'))
  } finally { await user.host.close() }
  expect(user.pending.mock.results[1]!.value).toHaveBeenCalledTimes(1)
})

it('主脑只批准明确读取；不明确的裁定升级用户，宿主ask仍必须保留', async () => {
  for (const verdict of [
    { decision: 'allow', effect: 'read', reason: '任务要求读取公开资讯。' },
    { decision: 'ask_user', effect: 'unknown', reason: '范围待确认。' },
    { decision: 'allow', effect: 'external_write', reason: '模型错误分类。' },
    { decision: 'deny', effect: 'read', reason: '不在任务范围内。' },
  ]) {
    const f = fixture('brain', verdict)
    try {
      await f.start()
      expect((await f.pre(f.call('bili_hot'))).kind).toBe(verdict.decision === 'deny' ? 'deny' : verdict.effect === 'read' ? 'allow' : 'ask')
      expect(await f.pre(f.call('read'), { kind: 'ask', reason: 'host asks' })).toEqual({ kind: 'ask', reason: 'host asks' })
    } finally { await f.host.close() }
  }
})

it('主脑使用配置路由并在实际工具派发前登记，重复调用与参数替换不获授权', async () => {
  const selected = {provider:'review-provider',model:'review-model',reasoningEffort:'high'}
  const f=fixture('brain',undefined,undefined,undefined,undefined,{resolveNativeReviewModel:()=>selected})
  try {
    await f.start()
    const c=f.call('read','review-once')
    expect(await f.pre(c)).toEqual({kind:'allow'})
    expect(f.reviewRoutes).toEqual([expect.objectContaining(selected)])
    expect(f.nativeReviews).toHaveBeenCalledWith(expect.objectContaining({tool:'read',call_id:'review-once',actor:'brain',decision:'allow',model:{provider:selected.provider,model:selected.model,reasoning_effort:'high',completed:true,meter:{tokens:51,partial:false,elapsed:expect.any(Number)}}}))
    const body=vi.fn(async (): Promise<ToolExecutionResult> => ({content:[],isError:false,value:{}}))
    await expect(f.run(c,body)).resolves.toMatchObject({isError:false})
    await expect(f.run(c,body)).rejects.toMatchObject({code:'FORBIDDEN'})
    const changed=f.call('read','changed');expect((await f.pre(changed)).kind).toBe('allow')
    await expect(f.run({...changed,arguments:{path:'different'}},body)).rejects.toMatchObject({code:'FORBIDDEN'})
    expect(body).toHaveBeenCalledOnce()
  }finally{await f.host.close()}
})

it('主脑缺失路由不得回退，宿主要求人工与通用代码只产生待人工回执',async()=>{
  const f=fixture('brain',undefined,undefined,undefined,undefined,{resolveNativeReviewModel:()=>undefined})
  try{
    await f.start()
    expect((await f.pre(f.call('read','no-model'))).kind).toBe('ask')
    expect(f.reviewRoutes).toHaveLength(0)
    expect(await f.pre(f.call('read','host-ask'),{kind:'ask',reason:'host asks'})).toEqual({kind:'ask',reason:'host asks'})
    expect((await f.pre(f.call('run_code','opaque'))).kind).toBe('ask')
    expect(f.nativeReviews.mock.calls.map(([r])=>[r.reason_code,r.decision])).toEqual([['brain_unavailable','ask'],['host_requires_human','ask'],['opaque_code_human','ask']])
    expect(f.pending).toHaveBeenCalledTimes(3)
    for (const [notice] of f.pending.mock.calls as unknown as Array<[{ mode: string; requiresHuman?: boolean }]>) {
      expect(notice).toMatchObject({ mode: 'brain', requiresHuman: true })
    }
  }finally{await f.host.close()}
})

it('主脑审核未结束不产生人工待办；实际升级ASK后标明人工介入且关闭时结清', async () => {
  const entered = Promise.withResolvers<void>()
  const route = Promise.withResolvers<{ provider: string; model: string }>()
  const f = fixture('brain', { decision: 'ask_user', effect: 'unknown', reason: '需要用户核对范围。' }, undefined, undefined, undefined,
    { resolveNativeReviewModel: () => { entered.resolve(); return route.promise } })
  try {
    await f.start()
    const checking = f.pre(f.call('read', 'pending-review'))
    await entered.promise
    expect(f.pending).not.toHaveBeenCalled()
    expect(f.nativeReviews).not.toHaveBeenCalled()
    route.resolve({ provider: 'p', model: 'm' })
    expect((await checking).kind).toBe('ask')
    expect(f.pending).toHaveBeenCalledOnce()
    expect(f.pending).toHaveBeenCalledWith(expect.objectContaining({ mode: 'brain', requiresHuman: true, callId: 'pending-review' }))
    const settle = f.pending.mock.results[0]!.value
    expect(settle).not.toHaveBeenCalled()
    await f.host.close()
    expect(settle).toHaveBeenCalledOnce()
  } finally { route.resolve({ provider: 'p', model: 'm' }); await f.host.close() }
})

it('账本登记失败不能将主脑批准转成执行，来源撤权阻止已登记调用',async()=>{
  const missing=fixture('brain',undefined,undefined,undefined,undefined,{onNativeReview:()=>{throw Error('ledger failure')}})
  try{await missing.start();const c=missing.call('read');expect((await missing.pre(c)).kind).toBe('deny');const body=vi.fn();await expect(missing.run(c,body)).rejects.toMatchObject({code:'FORBIDDEN'});expect(body).not.toHaveBeenCalled()}finally{await missing.host.close()}
  const live=fixture('brain');try{await live.start();const c=live.call('read');expect((await live.pre(c)).kind).toBe('allow');live.revokeSource();const body=vi.fn();await expect(live.run(c,body)).rejects.toMatchObject({code:'FORBIDDEN'});expect(body).not.toHaveBeenCalled()}finally{await live.host.close()}
})

it.each(['continue','invalid'])('进度复查只统计本次执行，复用主脑路由并拒绝已撤权的来源 · %s',async decision=>{
  const selected={provider:'planner',model:'observer'}
  const f=fixture('full',{decision,reason:'producing'},undefined,undefined,undefined,{resolveNativeReviewModel:()=>selected})
  try {
    const bridge=f.host.bridge
    const spawned=await bridge.spawn({nodeRunId:'node',attempt:1,actionGeneration:1,input:{},outputSchema:{},
      toolPolicy:{allow:[]},inheritHistory:false,modelRef:'p/m'})
    const binding={nodeRunId:'node',attempt:1,actionGeneration:1,executorAgentId:spawned.agentId,executorSessionId:spawned.sessionId}
    const signal=new AbortController().signal
    const detach=bridge.installAttemptMonitor({binding,budget:()=>30000,actionTimeoutMs:1000},()=>true,signal)
    await bridge.send({executorAgentId:spawned.agentId,attempt:1,attemptId:'node:1',instruction:'读取公开资讯。'})
    f.delta('另一个执行',true)
    f.delta('')
    f.delta('不传给判断模型的内容')
    const observation=bridge.liveAttempt({...binding,rearmGeneration:0})
    expect(observation?.progress).toEqual({chunks:1,completed:0,failed:0,repeated:0,in_flight:0})
    const facts={...observation!.progress!,round:1,window_ms:120000,waiting_approval:false}
    await expect(bridge.progressReviewer!(binding,facts,signal)).resolves.toMatchObject({...selected,
      decision:decision==='invalid'?'unavailable':'continue',meter:{tokens:51,partial:decision==='invalid'}})
    expect(f.reviewRoutes).toEqual([expect.objectContaining(selected)])
    f.revokeSource()
    await expect(bridge.progressReviewer!(binding,facts,signal)).rejects.toMatchObject({code:'STALE_GENERATION'})
    expect(f.reviewRoutes).toHaveLength(1)
    detach?.()
  }finally{await f.host.close()}
})

it('取消围栏覆盖原生工具与子会话转授权，已关闭的尝试不能启动新读取', async () => {
  const f = fixture('full')
  try {
    // fence must be installed before send, as the production runner does.
    const spawned = await f.host.bridge.spawn({ nodeRunId: 'node', attempt: 1, actionGeneration: 1, input: {}, outputSchema: {},
      toolPolicy: { allow: [] }, inheritHistory: false, modelRef: 'p/m' })
    const stop = new AbortController()
    expect(f.host.bridge.installAttemptMonitor({ binding: { nodeRunId: 'node', attempt: 1, actionGeneration: 1,
      executorAgentId: spawned.agentId, executorSessionId: spawned.sessionId }, budget: () => 1000, actionTimeoutMs: 1000 },
    () => !stop.signal.aborted, stop.signal)).toBeTypeOf('function')
    await f.host.bridge.send({ executorAgentId: spawned.agentId, attempt: 1, attemptId: 'node:1', instruction: '读取公开资讯。' })
    const call = f.call('read')
    expect(f.guard({ ...call, agent: {} as Agent })).toContain('不能将当前工具授权转交')
    stop.abort()
    expect(f.guard(call)).toContain('工具授权已结束')
    await expect(f.run(call, vi.fn())).rejects.toMatchObject({ code: 'FORBIDDEN' })
  } finally { await f.host.close() }
})

it.each(['blocked', 'failed', 'completed'] as const)('授权结束后保留%s回报，不能把被拒调用当作完成', async (outcome) => {
  const f = fixture('full')
  try {
    const spawned = await f.host.bridge.spawn({ nodeRunId: 'node', attempt: 1, actionGeneration: 1, input: {}, outputSchema: {},
      toolPolicy: { allow: [] }, inheritHistory: false, modelRef: 'p/m' })
    const stop = new AbortController()
    f.host.bridge.installAttemptMonitor({ binding: { nodeRunId: 'node', attempt: 1, actionGeneration: 1,
      executorAgentId: spawned.agentId, executorSessionId: spawned.sessionId }, budget: () => 1000, actionTimeoutMs: 1000 },
    () => !stop.signal.aborted, stop.signal)
    await f.host.bridge.send({ executorAgentId: spawned.agentId, attempt: 1, attemptId: 'node:1', instruction: '读取公开资料。' })
    stop.abort()
    const call = f.call('read')
    expect(f.guard(call)).toContain('不要重试或切换工具')
    const execute = vi.fn()
    await expect(f.run(call, execute)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(execute).not.toHaveBeenCalled()
    f.finish({ status: outcome === 'completed' ? 'done' : 'failed', output: { completion: outcome === 'completed' ? { outcome }
      : { outcome, reason: '执行时限已到，剩余资料未读取。', next_action: '增加本步时限后重试。', missing: ['剩余资料'] } } })
    await f.host.bridge.whenIdle({ executorAgentId: spawned.agentId, timeoutMs: 1000 })
    const events = f.host.bridge.listen({ executorAgentId: spawned.agentId, attempt: 1, fromSeq: 0 }, new AbortController().signal)
      [Symbol.asyncIterator]()
    try {
      if (outcome === 'completed') await expect(events.next()).rejects.toMatchObject({ code: 'VERDICT_POLICY_UNMET' })
      else await expect(events.next()).resolves.toMatchObject({ value: { type: 'turn', payload: { report: {
        status: 'failed', output: { completion: { outcome, missing: ['剩余资料'] } },
      } } } })
    } finally { await events.return?.() }
  } finally { await f.host.close() }
})

function reworkReceipt(input: unknown) {
  const request = input as { action: string; deliverable_index?: number; file_name?: string }
  const target = request.action === 'publish_text_result' ? request.deliverable_index : request.file_name
  return {
    publication_status: 'registered', artifact_id: `artifact-${String(target)}`, sha256: 'a'.repeat(64), size_bytes: 24,
    ...(typeof target === 'number' ? { deliverable_index: target } : { file_name: target }),
  }
}

function reworkSchema(f: ReturnType<typeof fixture>) {
  return f.schemas().find((schema: any) => schema.name === 'orchestra_rework') as any
}

function schemaActions(f: ReturnType<typeof fixture>) {
  return reworkSchema(f).parameters.properties.action.enum as string[]
}

it('只在同一子会话提交成功回执后，于step/end收窄下一轮的发布目标', async () => {
  const targets = { texts: [
    { index: 2, title: 'title-2.txt', fileName: 'internal-2.md' },
    { index: 3, title: 'title-3.txt', fileName: 'internal-3.md' },
    { index: 4, title: 'title-4.txt', fileName: 'internal-4.md' },
  ], files: ['physical.csv'] }
  const publicationTargets = vi.fn<NonNullable<Options['publicationTargets']>>(() => targets)
  const feedback = vi.fn<NonNullable<Options['rework']>>((_binding, input) => reworkReceipt(input))
  const f = fixture('full', undefined, undefined, feedback, publicationTargets)
  try {
    await f.start()
    const initial = reworkSchema(f)
    expect(schemaActions(f)).toEqual(['publish', 'publish_text_result','read','read_material','inbox','get','request','accept','request_changes','escalate'])
    expect(initial.parameters.properties.deliverable_index).not.toHaveProperty('enum')
    expect(initial.parameters.properties.file_name).not.toHaveProperty('enum')

    const attempt = async (id: string, input: object, delivery: 'forged' | 'failed' | 'undelivered' | 'other-session') => {
      f.toolCall(id, input)
      const receipt = await f.executeLocal('orchestra_rework', input, id)
      const raw = JSON.stringify(receipt)
      if (delivery === 'forged') f.toolResult(id, JSON.stringify({ ...receipt, artifact_id: 'forged-artifact' }))
      if (delivery === 'failed') f.toolResult(id, raw, { isError: true })
      if (delivery === 'other-session') f.toolResult(id, raw, { sessionId: 'another-session' })
      f.stepEnd()
      expect(schemaActions(f)).toContain('publish')
      expect(schemaActions(f)).toContain('publish_text_result')
      expect(publicationTargets).not.toHaveBeenCalled()
      return receipt
    }
    const textInput = { action: 'publish_text_result', deliverable_index: 2, text: '可核验的正文。' }
    await attempt('forged-result', textInput, 'forged')
    await attempt('failed-result', textInput, 'failed')
    await attempt('other-session-result', textInput, 'other-session')
    await attempt('undelivered-result', textInput, 'undelivered')

    const realText = { action: 'publish_text_result', deliverable_index: 2, text: '真实登记正文。' }
    f.toolCall('real-text', realText)
    const textReceipt = await f.executeLocal('orchestra_rework', realText, 'real-text')
    f.toolResult('real-text', JSON.stringify(textReceipt))
    expect(schemaActions(f)).toContain('publish')
    expect(schemaActions(f)).toContain('publish_text_result')
    expect(publicationTargets).not.toHaveBeenCalled()
    f.stepEnd()
    expect(publicationTargets).toHaveBeenCalledOnce()
    expect(publicationTargets).toHaveBeenCalledWith(expect.objectContaining({ node_run_id: 'node', attempt: 1,
      action_generation: 1 }))
    expect(reworkSchema(f).parameters.properties.deliverable_index.enum).toEqual([3, 4])
    expect(reworkSchema(f).parameters.properties.file_name.enum).toEqual([
      'physical.csv', 'title-3.txt', 'internal-3.md', 'title-4.txt', 'internal-4.md',
    ])
    expect(schemaActions(f)).toContain('read')
    expect(schemaActions(f)).toContain('read_material')

    const beforeInvalidFile = feedback.mock.calls.length
    const invalidPhysical = { action: 'publish', file_name: 'title-3.txt', text: '不能把正文别名冒充文件。' }
    f.toolCall('wrong-physical-file', invalidPhysical)
    await expect(f.executeLocal('orchestra_rework', invalidPhysical, 'wrong-physical-file'))
      .rejects.toMatchObject({ code: 'CONFIRMATION_MISMATCH' })
    expect(feedback).toHaveBeenCalledTimes(beforeInvalidFile)

    const fileInput = { action: 'publish', file_name: 'physical.csv', text: '文件原件。' }
    f.toolCall('real-file', fileInput)
    const fileReceipt = await f.executeLocal('orchestra_rework', fileInput, 'real-file')
    f.toolResult('real-file', JSON.stringify(fileReceipt))
    f.stepEnd()
    expect(schemaActions(f)).not.toContain('publish')
    expect(schemaActions(f)).toContain('publish_text_result')
    expect(reworkSchema(f).parameters.properties.deliverable_index.enum).toEqual([3, 4])
    expect(reworkSchema(f).parameters.properties.file_name.enum).toEqual([
      'title-3.txt', 'internal-3.md', 'title-4.txt', 'internal-4.md',
    ])

    const titleAlias = { action: 'publish_text_result', deliverable_index: 3,
      file_name: 'title-3.txt', text: '用正式标题登记正文。' }
    f.toolCall('title-alias', titleAlias)
    const titleReceipt = await f.executeLocal('orchestra_rework', titleAlias, 'title-alias')
    expect(titleReceipt).toMatchObject({ publication_status: 'registered', deliverable_index: 3 })
    f.toolResult('title-alias', JSON.stringify(titleReceipt))
    f.stepEnd()
    expect(schemaActions(f)).toEqual(['publish_text_result','read','read_material','inbox','get','request','accept','request_changes','escalate'])
    expect(reworkSchema(f).parameters.properties.deliverable_index.enum).toEqual([4])
    expect(reworkSchema(f).parameters.properties.file_name.enum).toEqual(['title-4.txt', 'internal-4.md'])

    const internalAlias = { action: 'publish_text_result', deliverable_index: 4,
      file_name: 'internal-4.md', text: '用内部文件名登记正文。' }
    f.toolCall('internal-alias', internalAlias)
    const internalReceipt = await f.executeLocal('orchestra_rework', internalAlias, 'internal-alias')
    expect(internalReceipt).toMatchObject({ publication_status: 'registered', deliverable_index: 4 })
    f.toolResult('internal-alias', JSON.stringify(internalReceipt))
    f.stepEnd()
    expect(schemaActions(f)).toEqual(['read','read_material','inbox','get','request','accept','request_changes','escalate'])
    expect(reworkSchema(f).parameters.properties).not.toHaveProperty('text')
    expect(reworkSchema(f).parameters.properties).not.toHaveProperty('file_name')
    expect(reworkSchema(f).parameters.properties).not.toHaveProperty('deliverable_index')
    expect(feedback).toHaveBeenCalledTimes(8)
  } finally { await f.host.close() }
})

it('同批次两个已登记发布都可确认，显式operation_id保留，隐式ID对同目标重试稳定', async () => {
  const targets = { texts: [
    { index: 0, title: 'title-0.md', fileName: 'internal-0.md' },
    { index: 1, title: 'title-1.md', fileName: 'internal-1.md' },
  ], files: ['one.md', 'two.md'] }
  const publicationTargets = vi.fn<NonNullable<Options['publicationTargets']>>(() => targets)
  const feedback = vi.fn<NonNullable<Options['rework']>>((_binding, input) => reworkReceipt(input))
  const f = fixture('full', undefined, undefined, feedback, publicationTargets)
  try {
    await f.start()
    const first = { action: 'publish_text_result', deliverable_index: 0, text: '正文0。' }
    const second = { action: 'publish', file_name: 'one.md', text: '文件1。' }
    f.toolCall('batch-text', first)
    f.toolCall('batch-file', second)
    const firstReceipt = await f.executeLocal('orchestra_rework', first, 'batch-text')
    const secondReceipt = await f.executeLocal('orchestra_rework', second, 'batch-file')
    expect(firstReceipt).toMatchObject({ publication_status: 'registered', deliverable_index: 0 })
    expect(secondReceipt).toMatchObject({ publication_status: 'registered', file_name: 'one.md' })
    f.toolResult('batch-text', JSON.stringify(firstReceipt))
    f.toolResult('batch-file', JSON.stringify(secondReceipt))
    f.stepEnd()
    expect(reworkSchema(f).parameters.properties.deliverable_index.enum).toEqual([1])
    expect(reworkSchema(f).parameters.properties.file_name.enum).toEqual(['two.md', 'title-1.md', 'internal-1.md'])

    const implicit = { action: 'publish_text_result', deliverable_index: 1, text: '重试正文。' }
    const explicit = { action: 'publish', file_name: 'two.md', text: '显式ID文件。', operation_id: 'explicit-operation-id' }
    const implicit1 = await f.executeLocal('orchestra_rework', implicit, 'implicit-1')
    const implicit2 = await f.executeLocal('orchestra_rework', implicit, 'implicit-2')
    await f.executeLocal('orchestra_rework', explicit, 'explicit')
    const calls = feedback.mock.calls.map(([, input]) => input as Record<string, unknown>)
    expect(calls.slice(-3, -1).map(call => call.operation_id)).toEqual([expect.any(String), expect.any(String)])
    expect(calls.at(-2)?.operation_id).toBe(calls.at(-3)?.operation_id)
    expect(calls.at(-1)?.operation_id).toBe('explicit-operation-id')
    expect(implicit1).toMatchObject({ publication_status: 'registered', deliverable_index: 1 })
    expect(implicit2).toMatchObject({ publication_status: 'registered', deliverable_index: 1 })
  } finally { await f.host.close() }
})

it('未送达的计划外附件回执可原样重放，Y确认后X仍保留到幂等核对完成', async () => {
  const targets = { texts: [], files: ['Y.csv'] }
  const publicationTargets = vi.fn<NonNullable<Options['publicationTargets']>>(() => targets)
  const feedback = vi.fn<NonNullable<Options['rework']>>((_binding, input) => reworkReceipt(input))
  const f = fixture('full', undefined, undefined, feedback, publicationTargets)
  try {
    await f.start()
    const x = { action: 'publish', operation_id: 'x-exact-retry', file_name: 'X.csv', text: '稳定附件正文。' }
    f.toolCall('x-first', x)
    const firstReceipt = await f.executeLocal('orchestra_rework', x, 'x-first')
    expect(firstReceipt).toMatchObject({ publication_status: 'registered', file_name: 'X.csv' })
    // The host stored X, but the model-facing tool/result event was lost.
    f.stepEnd()
    expect(publicationTargets).not.toHaveBeenCalled()

    const y = { action: 'publish', operation_id: 'y-first', file_name: 'Y.csv', text: '计划附件正文。' }
    f.toolCall('y-first', y)
    const yReceipt = await f.executeLocal('orchestra_rework', y, 'y-first')
    f.toolResult('y-first', JSON.stringify(yReceipt))
    f.stepEnd()
    expect(publicationTargets).toHaveBeenCalledOnce()
    expect(reworkSchema(f).parameters.properties.file_name.enum).toEqual(['X.csv'])
    expect(schemaActions(f)).toContain('publish')

    f.toolCall('x-retry', x)
    const retryReceipt = await f.executeLocal('orchestra_rework', x, 'x-retry')
    expect(retryReceipt).toEqual(firstReceipt)
    expect(feedback).toHaveBeenNthCalledWith(3, expect.anything(), x)
    f.toolResult('x-retry', JSON.stringify(retryReceipt))
    f.stepEnd()
    expect(schemaActions(f)).not.toContain('publish')
    expect(reworkSchema(f).parameters.properties).not.toHaveProperty('file_name')
  } finally { await f.host.close() }
})

it('无计划和新子会话保留首次发布工具，不继承旧子会话的收窄状态', async () => {
  const feedback = vi.fn<NonNullable<Options['rework']>>((_binding, input) => reworkReceipt(input))
  const unplanned = fixture('full', undefined, undefined, feedback, () => null)
  const fresh = fixture('full', undefined, undefined, feedback, () => ({ texts: [
    { index: 0, title: 'first-title.md', fileName: 'first-internal.md' },
  ], files: ['first.md'] }))
  try {
    await unplanned.start()
    expect(schemaActions(unplanned)).toContain('publish')
    expect(schemaActions(unplanned)).toContain('publish_text_result')
    const first = { action: 'publish_text_result', deliverable_index: 0, text: '无计划也能首次交付。' }
    unplanned.toolCall('unplanned-first', first)
    const receipt = await unplanned.executeLocal('orchestra_rework', first, 'unplanned-first')
    expect(receipt).toMatchObject({ publication_status: 'registered', deliverable_index: 0 })
    unplanned.toolResult('unplanned-first', JSON.stringify(receipt))
    unplanned.stepEnd()
    expect(schemaActions(unplanned)).toContain('publish_text_result')

    await fresh.start()
    expect(schemaActions(fresh)).toContain('publish')
    expect(schemaActions(fresh)).toContain('publish_text_result')
    expect(reworkSchema(fresh).parameters.properties.deliverable_index).not.toHaveProperty('enum')
    expect(reworkSchema(fresh).parameters.properties.file_name).not.toHaveProperty('enum')
  } finally { await Promise.all([unplanned.host.close(), fresh.host.close()]) }
})

it.each(['valid', 'repair', 'still malformed', 'expired'] as const)(
'成果读取范围和一次无工具补报在真实执行宿主保持有效（%s）', async scenario => {
  const { db, dir } = freshLedger()
  const host = createReworkHost(db, TEST_SECRET)
  const rework = vi.fn<NonNullable<Options['rework']>>((binding, input) => callDshRework(db, host, binding, input))
  const source = { message_id: 'm', text: '不联网，不读写工作区文件' }
  const f = fixture('inherit', undefined, { version: 1, start_policy: 'immediate', sources: [source], constraints: [
    { id: 'net', kind: 'no_network', source_message_id: source.message_id, quote: '不联网' },
    { id: 'read', kind: 'no_workspace_read', source_message_id: source.message_id, quote: '不读写工作区文件' },
    { id: 'write', kind: 'no_workspace_files', source_message_id: source.message_id, quote: '不读写工作区文件' },
  ] }, rework)
  try {
    const now = new Date().toISOString()
    withTx(db, tx => {
      tx.run("INSERT INTO tasks (task_id,title,status,created_at,updated_at) VALUES ('task','核算','running',?,?)", [now, now])
      tx.run("INSERT INTO runs (run_id,task_id,status,created_at,updated_at) VALUES ('run','task','running',?,?)", [now, now])
      tx.run(`INSERT INTO node_runs (node_run_id,run_id,node_id,seq,node_type,status,attempt,action_generation,side_effect_policy,created_at,updated_at)
        VALUES ('upstream','run','upstream',1,'agent','done',1,1,'pure',?,?),('node','run','review',2,'agent','started',1,1,'pure',?,?)`,
      [now, now, now, now])
    })
    const upstream = registerRunArtifact(db, { artifactId: 'approved-input', nodeRunId: 'upstream',
      runId: 'run', fileName: 'input.md', bytes: Buffer.from('已登记上游结果') }, now)
    withTx(db, tx => snapshotArtifactInputs(tx, 'node', ['upstream'], now))
    const spawned = await f.host.bridge.spawn({ nodeRunId: 'node', attempt: 1, actionGeneration: 1, input: {},
      outputSchema: {}, toolPolicy: { allow: [] }, inheritHistory: false, modelRef: 'p/m' })
    const fence = new AbortController()
    expect(f.host.bridge.installAttemptMonitor({ binding: { nodeRunId: 'node', attempt: 1, actionGeneration: 1,
      executorAgentId: spawned.agentId, executorSessionId: spawned.sessionId }, budget: () => 1000, actionTimeoutMs: 1000 },
    () => !fence.signal.aborted, fence.signal)).toBeTypeOf('function')
    await f.host.bridge.send({ executorAgentId: spawned.agentId, attempt: 1, attemptId: 'node:1', instruction: '核对已登记的内部成果。' })
    expect(f.prompts).toHaveLength(1)
    expect(f.prompts[0]).toContain('orchestra_rework({action:"read",artifact_id,artifact_hash})')
    expect(f.prompts[0]).toContain('publish_text_result 的成功回执已证明登记，无须再读自己的交付')
    const tool = 'orchestra_rework'
    const published = await f.executeLocal(tool, { action: 'publish', file_name: 'result.md', text: '退款 2 笔，合计 100 元。' }, 'publish')
    expect(published).toMatchObject({ artifact_id: expect.any(String), sha256: expect.any(String),
      publication_status: 'registered', file_name: 'result.md', next_action: expect.stringContaining('无需重发或回读') })
    expect(published).not.toHaveProperty('text')
    await expect(f.executeLocal(tool, { action: 'read', run_id: 'run' }, 'invalid-read'))
      .rejects.toMatchObject({ issues: expect.arrayContaining([
        expect.objectContaining({ path: ['artifact_id'] }), expect.objectContaining({ path: ['artifact_hash'] }),
      ]) })
    await expect(f.executeLocal(tool, { action: 'read', artifact_id: published.artifact_id,
      artifact_hash: published.sha256 }, 'own-read')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(f.executeLocal(tool, { action: 'read', artifact_id: upstream.artifact_id,
      artifact_hash: upstream.sha256 }, 'bound-read')).resolves.toMatchObject({ text: '已登记上游结果' })
    expect(f.guard(f.call('read'))).toBeTruthy()
    expect(f.guard(f.call('bili_hot'))).toBeTruthy()
    const report = { status: 'done', output: { summary: '退款核对完成。', completion: { outcome: 'completed' },
      facts: { refund_count: 2, refund_total_yuan: 100 } } }
    if (scenario === 'valid') f.finish(report)
    else {
      if (scenario === 'expired') fence.abort()
      f.finishText('## 已完成\n退款 2 笔，共 100 元。')
      if (scenario !== 'expired') {
        await expect.poll(() => f.prompts.length, { timeout: 1_000 }).toBe(2)
        expect(f.prompts[1]).toContain('JSON')
        expect(f.restrict).toHaveBeenCalledWith({ allow: [] })
        for (const toolName of ['orchestra_rework', 'read', 'bili_hot', 'run_code']) {
          const call = f.call(toolName, 'repair-attempt-' + toolName)
          expect(f.guard(call)).toBeTruthy()
          expect((await f.pre(call)).kind).toBe('deny')
          const execute = vi.fn()
          await expect(f.run(call, execute)).rejects.toThrow()
          expect(execute).not.toHaveBeenCalled()
        }
        if (scenario === 'repair') f.finish(report)
        else f.finishText('## 我仍然只返回 Markdown')
      }
    }
    await f.host.bridge.whenIdle({ executorAgentId: spawned.agentId, timeoutMs: 1000 })
    const events = f.host.bridge.listen({ executorAgentId: spawned.agentId, attempt: 1, fromSeq: 0 }, new AbortController().signal)
      [Symbol.asyncIterator]()
    try {
      if (scenario === 'valid' || scenario === 'repair') {
        await expect(events.next()).resolves.toMatchObject({ value: { type: 'turn', attempt: 1, executorAgentId: spawned.agentId,
          payload: { report } } })
      } else await expect(events.next()).rejects.toThrow()
    } finally { await events.return?.() }
    expect(f.prompts).toHaveLength(scenario === 'repair' || scenario === 'still malformed' ? 2 : 1)
    expect(rework).toHaveBeenCalledTimes(4)
    expect(db.raw.prepare('SELECT node_run_id FROM artifact_contents WHERE artifact_id=?').get(published.artifact_id))
      .toMatchObject({ node_run_id: 'node' })
  } finally {
    await f.host.close()
    db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('规划快照单独提供实际只读工具，未知命令不伪装成可用能力', async () => {
  const f = fixture('inherit')
  const snapshot = await dshCapabilitySnapshot(f.parent, 'inherit', new AbortController().signal)
  expect(snapshot.native_tools.map(tool => tool.name)).toEqual(['skill', 'bili_hot', 'read'])
  expect(snapshot.excluded_non_read_tools).toBe(2)
  expect(snapshot.truncated).toBe(false)
  expect(nativeToolConstraint('read', 'read', { sideEffectPolicy: 'pure' })).toBeUndefined()
  expect(nativeToolConstraint('unknown', 'unknown', { sideEffectPolicy: 'pure' })).toContain('副作用未获节点授权')
  await f.host.close()
})

it('禁止工作区读取时派发不发现目录技能，普通任务仍可用已授权的公开读取工具', async () => {
  const source = { message_id: 'm', text: '查询公开资讯，不读取工作区文件' }
  const restricted = fixture('inherit', undefined, { version: 1, start_policy: 'immediate', sources: [source], constraints: [
    { id: 'read', kind: 'no_workspace_read', source_message_id: source.message_id, quote: '不读取工作区文件' },
  ] })
  const normal = fixture('inherit')
  restricted.enablePublicSkill()
  normal.enablePublicSkill()
  try {
    await restricted.start()
    expect(restricted.listSkills).not.toHaveBeenCalled()
    expect(restricted.hasLocalTool(PUBLIC_READ_TOOL)).toBe(false)
    expect(restricted.guard(restricted.call('read'))).toContain('禁止读取工作区')
    await normal.start()
    expect(normal.listSkills).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: process.cwd() }))
    expect(normal.hasLocalTool(PUBLIC_READ_TOOL)).toBe(true)
    expect(normal.guard(normal.call(PUBLIC_READ_TOOL))).toBeUndefined()
    expect(await normal.pre(normal.call(PUBLIC_READ_TOOL))).toEqual({ kind: 'allow' })
  } finally {
    await Promise.all([restricted.host.close(), normal.host.close()])
  }
})

describe('固定角色冷启动', () => {
  const role = { ...defaultRole, name: '内容编辑', role_id: 'r', version: 1, project: 'p',
    digest: 'a'.repeat(64), task_id: 't', run_id: 'run', model: 'p/m' }
  const models = { profiles: [{ provider: 'p', model: 'm', ref: 'p/m', capacity: 'routine' as const }] }
  function cold(loadModelCatalog: NonNullable<Options['loadModelCatalog']>, isCurrentRoleAttempt?: Options['isCurrentRoleAttempt']) {
    const f = fixture('inherit', undefined, undefined, undefined, undefined, { models: [], loadModelCatalog, isCurrentRoleAttempt }, role)
    const admit = (signal?: AbortSignal) => f.host.roleExecution!({
      role, node_run_id: 'node', attempt: 2, action_generation: 3,
    }, [], signal)
    return { ...f, admit }
  }

  it('不打开设置即可恢复，并发准入共享读取，命中后不重复读取', async () => {
    const load = vi.fn(async () => models)
    const f = cold(load)
    try {
      await Promise.all([f.admit(), f.admit()])
      await f.admit()
      expect(load).toHaveBeenCalledTimes(1)
    } finally { await f.host.close() }
  })

  it('读取失败或缺少指定模型均保持等待，恢复后只接受原模型', async () => {
    const load = vi.fn(async () => models).mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ profiles: [{ ...models.profiles[0]!, ref: 'p/other', model: 'other' }] })
    const f = cold(load)
    try {
      await expect(f.admit()).rejects.toMatchObject({ details: { reason: 'fixed_role_wait' } })
      await expect(f.admit()).rejects.toThrow('角色默认模型当前不可用')
      await f.admit()
      expect(load).toHaveBeenCalledTimes(3)
    } finally { await f.host.close() }
  })

  it('读取期间撤销来源授权，停止准入', async () => {
    const f = cold(async () => { f.revokeSource(); return models })
    try {
      await expect(f.admit()).rejects.toThrow('角色来源会话或执行尝试已变更')
    } finally { await f.host.close() }
  })

  it('读取期间执行代次失效，禁止旧尝试继续', async () => {
    let current = true
    const f = cold(async () => { current = false; return models }, () => current)
    try {
      await expect(f.admit()).rejects.toThrow('角色来源会话或执行尝试已变更')
    } finally { await f.host.close() }
  })

  it('单次取消不放行该次执行，也不打断共享读取', async () => {
    const cancel = new AbortController()
    const f = cold(async () => { cancel.abort(new Error('cancelled')); return models })
    try {
      await Promise.all([expect(f.admit(cancel.signal)).rejects.toThrow('cancelled'), f.admit()])
    } finally { await f.host.close() }
  })
})

it('禁止工作区读取时，固定角色的 AI HOT 派发前检查也不能扫描原目录技能', async () => {
  const role={...defaultRole,name:'调查员',role_id:'r',version:1,project:'p',digest:'a'.repeat(64),task_id:'t',run_id:'run',tools:[PUBLIC_READ_TOOL]}
  const f=fixture('inherit', undefined, {version:1,start_policy:'immediate',sources:[{message_id:'m',text:'不读取工作区'}],
    constraints:[{id:'read',kind:'no_workspace_read',source_message_id:'m',quote:'不读取工作区'}]},undefined,undefined,undefined,role)
  try {
    await expect(f.host.roleExecution!({role,node_run_id:'node',attempt:1,action_generation:1},[])).rejects.toThrow('不允许查找')
    expect(f.listSkills).not.toHaveBeenCalled()
  } finally { await f.host.close() }
})

it.each(['full', 'inherit', 'user', 'brain'] as const)('offline/read boundary also blocks the actual native execution hook in %s mode', async mode => {
  const source = { message_id: 'm', text: '不联网，不读写工作区文件' }
  const f = fixture(mode, undefined, { version: 1, start_policy: 'immediate', sources: [source], constraints: [
    { id: 'net', kind: 'no_network', source_message_id: 'm', quote: '不联网' },
    { id: 'read', kind: 'no_workspace_read', source_message_id: 'm', quote: '不读写工作区文件' },
    { id: 'write', kind: 'no_workspace_files', source_message_id: 'm', quote: '不读写工作区文件' },
  ] })
  try {
    await f.start()
    for (const name of ['bili_hot', 'read', 'write', 'pwsh', 'run_code']) {
      const next = vi.fn(async () => ({ content: [], isError: false as const, value: {} }))
      expect(f.guard(f.call(name))).toBeTruthy()
      expect((await f.pre(f.call(name))).kind).toBe('deny')
      await expect(f.run(f.call(name), next)).rejects.toThrow()
      expect(next).not.toHaveBeenCalled()
    }
  } finally { await f.host.close() }
})


it('最后一项成果的显式完成报告与已提交回执相符时停止工具并避免重复补报', async()=>{
  const targets={texts:[{index:2,title:'report',fileName:'report.md'}],files:[]}
  const feedback=vi.fn<NonNullable<Options['rework']>>((_binding,input)=>reworkReceipt(input))
  const f=fixture('full',undefined,undefined,feedback,()=>targets)
  try {
    const spawned=await f.start()
    const report={status:'done',output:{completion:{outcome:'completed'},summary:'已完成全部工作'}}
    const input={action:'publish_text_result',deliverable_index:2,text:'结果正文',final_report:report}
    expect(reworkSchema(f).parameters.properties).toHaveProperty('final_report')
    f.sessionEvent('assistant/message',{turn:1,step:1,message:{content:[{type:'tool-call',id:'final-publication',name:'orchestra_rework',arguments:JSON.stringify(input)}]}})
    f.toolCall('final-publication',input)
    const receipt=await f.executeLocal('orchestra_rework',input,'final-publication')
    f.toolResult('final-publication',JSON.stringify(receipt));f.stepEnd()
    expect(f.concludeTurn).toHaveBeenCalledOnce()
    expect(f.restrict).toHaveBeenCalledWith({allow:[]})
    expect(f.hasLocalTool('orchestra_rework')).toBe(false)
    expect(f.guard(f.call('read'))).toBeTruthy()
    f.finishTurn()
    await f.host.bridge.whenIdle({executorAgentId:spawned.agentId,timeoutMs:1000})
    const iter=f.host.bridge.listen({executorAgentId:spawned.agentId,attempt:1,fromSeq:0},new AbortController().signal)[Symbol.asyncIterator]()
    try {await expect(iter.next()).resolves.toMatchObject({value:{type:'turn',payload:{report}}})}finally{await iter.return?.()}
    expect(f.prompts).toHaveLength(1)
    expect(feedback).toHaveBeenCalledTimes(1)
    expect(feedback.mock.calls[0]?.[1]).not.toHaveProperty('final_report')
  }finally{await f.host.close()}
})

it.each(['missing','error'] as const)('最终登记%s回执：保持工具并允许同目标幂等重试',async lost=>{
  const targets={texts:[{index:2,title:'report',fileName:'report.md'}],files:[]}
  const feedback=vi.fn<NonNullable<Options['rework']>>((_binding,input)=>reworkReceipt(input))
  const f=fixture('full',undefined,undefined,feedback,()=>targets)
  try{
    const spawned=await f.start()
    const report={status:'done',output:{completion:{outcome:'completed'},summary:'已核对完成'}}
    const input={action:'publish_text_result',deliverable_index:2,text:'完整正文',final_report:report}
    for(const [step,id] of [[1,'lost'],[2,'retry']] as const){
      f.sessionEvent('assistant/message',{turn:1,step,message:{content:[{type:'tool-call',id,name:'orchestra_rework',arguments:JSON.stringify(input)}]}})
      f.toolCall(id,input,step)
      const receipt=await f.executeLocal('orchestra_rework',input,id)
      if(step===2||lost==='error')f.toolResult(id,JSON.stringify(receipt),{step,...(step===1?{isError:true}:{})})
      f.stepEnd(step)
      expect(f.hasLocalTool('orchestra_rework')).toBe(step===1)
    }
    expect(feedback.mock.calls[0]?.[1]).toMatchObject({operation_id:(feedback.mock.calls[1]?.[1] as {operation_id:string}).operation_id})
    f.finishTurn()
    await f.host.bridge.whenIdle({executorAgentId:spawned.agentId,timeoutMs:1000})
    expect(f.prompts).toHaveLength(1)
  }finally{await f.host.close()}
})

it('同批有后续工具时，最终报告不提前收口且普通JSON完成仍可使用',async()=>{
  const feedback=vi.fn<NonNullable<Options['rework']>>((_binding,input)=>reworkReceipt(input))
  const f=fixture('full',undefined,undefined,feedback,()=>({texts:[{index:2,title:'report',fileName:'report.md'}],files:[]}))
  try{
    const spawned=await f.start()
    const input={action:'publish_text_result',deliverable_index:2,text:'正文',final_report:{status:'done',output:{completion:{outcome:'completed'},summary:'登记'}}}
    f.sessionEvent('assistant/message',{turn:1,step:1,message:{content:[
      {type:'tool-call',id:'publication',name:'orchestra_rework',arguments:JSON.stringify(input)},
      {type:'tool-call',id:'later-read',name:'read',arguments:'{}'},
    ]}})
    f.toolCall('publication',input)
    const receipt=await f.executeLocal('orchestra_rework',input,'publication')
    f.toolResult('publication',JSON.stringify(receipt));f.stepEnd()
    expect(f.concludeTurn).not.toHaveBeenCalled()
    expect(f.hasLocalTool('orchestra_rework')).toBe(true)
    expect(f.guard(f.call('read'))).toBeUndefined()
    f.finish()
    await f.host.bridge.whenIdle({executorAgentId:spawned.agentId,timeoutMs:1000})
    expect(f.prompts).toHaveLength(1)
  }finally{await f.host.close()}
})

it.each(['0.2', '0.3'])('records the effective child tool list once per change without reviving a revoked grant on DSH %s', async version=>{
  const record=vi.fn<NonNullable<Options['onToolScope']>>()
  const f=fixture('brain',undefined,undefined,undefined,undefined,{onToolScope:record})
  const getAll = version === '0.3' ? f.useModernList() : undefined
  try{
    await f.start()
    if (getAll) expect(getAll).toHaveBeenCalledWith(f.parent)
    record.mockImplementationOnce(()=>{throw Error('observation unavailable')})
    expect(await f.step()).toEqual({kind:'enter'})
    await f.step(); await f.step()
    expect(record).toHaveBeenCalledTimes(2)
    expect(record.mock.calls[1]![0]).toMatchObject({mode:'brain',node_run_id:'node',attempt:1,tools:expect.arrayContaining(['read'])})
    const names=record.mock.calls[1]![0].tools
    expect(names).not.toContain('orchestra_development')
    f.tools.delete('read')
    await f.step()
    expect(record.mock.calls.at(-1)![0].tools).not.toContain('read')
    f.revokeSource()
    const count=record.mock.calls.length
    await f.step()
    expect(record).toHaveBeenCalledTimes(count)
  }finally{await f.host.close()}
})
