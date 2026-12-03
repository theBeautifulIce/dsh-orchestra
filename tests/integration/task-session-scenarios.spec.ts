import { describeChatError } from '../../src/service/chat-error-display.ts'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { expect, it, vi } from 'vitest'
import { serveDshOrchestra } from '../../src/index.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { chatResultExcerpts, type ChatResultExcerpt } from '../../src/core/receipt-location.ts'
import { ReadOnlyToolRunner, ToolRegistry } from '../../src/executor/tools.ts'
import { installNativeChat } from '../../src/service/chat-native.ts'
import { createExecutionScheduler } from '../../src/service/execution-scheduler.ts'
import { executionApprovalReceipts } from '../../src/service/execution-approval-receipts.ts'
import { createModelRoutingSettingsHost } from '../../src/service/model-routing-settings.ts'
import { PROJECT_CONTEXT_FILE } from '../../src/service/project-shared-context.ts'
import { explicitAgentRoster, requestedTaskTitle } from '../../src/core/task-requirements.ts'
import { dshPlanningInput } from '../../src/executor/planning-input.ts'
import type { CoordinationItem } from '../../src/service/run-coordination.ts'
import { captureOrcHandoff, parseOrcCommand, type HandoffSnapshot } from '../../src/core/command-handoff.ts'
import { commandHandoffCorrection, assertHandoffCorrectionBinding } from '../../src/service/command-handoff.ts'
import { describeChatOutcome } from '../../src/service/chat-display.ts'
import { compileCommandHandoff } from '../../src/service/command-handoff.ts'
import type { TaskPlanningOptions } from '../../src/service/task-planning.ts'

type Message = Parameters<Agent['followup']>[0]
type Definition = Parameters<Context['tools']['register']>[0]
type ToolExecution = Parameters<Definition['execute']>[1]
type PreStep = (step: { agent: unknown; modelSelection: typeof model; signal: AbortSignal },
  next: () => Promise<{ kind: 'enter'; messages: Message[] }>) => Promise<{ kind: 'enter'; messages: Message[] }>
type Reference = { artifact_id: string; artifact_hash: string }
type TaskInput = { task_goal: string; deliverables: Array<{ deliverable_index: number }>; requirements_contract: unknown }
type Worker = {
  task: TaskInput
  prompt: string
  upstream: Reference[]
  node: string
  tool<T>(name: string, input: Record<string, unknown>): Promise<T>
}
type Outcome = { outcome: 'completed' | 'blocked'; reason?: string; next_action?: string | null; missing?: string[] }
type Scenario = {
  title: string
  goal: string
  chatQuote: string
  steps: Array<{ id: string; title: string; after?: string[] }>
  work(worker: Worker): Promise<Outcome | void>
  approval?: string
  held?: readonly string[]
}
type PlanRequest = Parameters<TaskPlanningOptions['propose']>[0]
type WorkflowRequest = Parameters<NonNullable<TaskPlanningOptions['workflowGenerator']>>[0]

const model = { provider: 'controlled', model: 'gpt-6.2-sol',
  reasoningEffort: 'medium' as NonNullable<NonNullable<ReturnType<Agent['model']['current']>>['reasoningEffort']> }
const modelProfile = { ref: model.provider + '/' + model.model, provider: model.provider, model: model.model,
  capacity: 'standard' as const, reasoning: { efforts: [{ id: model.reasoningEffort, name: 'Medium' }] } }
const owner = 'local-dsh:scenario-test-operator'
const statusQuestion = '请查看刚才任务的状态。'
const inbox = <T>(worker: Worker, input: Record<string, unknown>) => worker.tool<T>('orchestra_coordination', input)
const publish = (worker: Worker, text: string) => worker.tool('orchestra_rework', {
  action: 'publish_text_result', deliverable_index: worker.task.deliverables[0]!.deliverable_index, text,
})

function readField<T>(prompt: string, prefix: string): T {
  const line = prompt.split('\n').find(text => text.startsWith(prefix))
  if (!line) throw new Error('Missing dispatch context ' + prefix)
  return JSON.parse(line.slice(prefix.length)) as T
}

function handoff(scenario: Scenario, snapshot: HandoffSnapshot) {
  const {current,context}=snapshot
  const originals=scenario.held?context.filter(m=>scenario.held!.includes(m.text)):[]
  expect([...originals.map(m=>m.text),current.text].join('\n')).toBe(scenario.goal)
  const source={source_message_id:current.message_id}
  const access=current.text.match(/不联网，不读写工作区文件/u)![0]
  return compileCommandHandoff(snapshot,{proposed_brief:scenario.goal,source_message_ids:[...originals.map(m=>m.message_id),current.message_id],open_conditions:[],constraints:[
    {...source,id:'chat',kind:'chat_only',quote:scenario.chatQuote},
    {...source,id:'network',kind:'no_network',quote:access},
    {...source,id:'workspace-read',kind:'no_workspace_read',quote:access},
    {...source,id:'workspace-write',kind:'no_workspace_files',quote:access},
    ...(explicitAgentRoster(current.text)?[{...source,id:'fixed-roster',kind:'no_extra_agents',quote:explicitAgentRoster(current.text)!.quote}]:[]),
    ...(scenario.approval?[{...source,id:'approval',kind:'approval_before',scope:'steps',action:'计算',gate_name:scenario.approval,quote:'只有我批准该步骤后，才能计算预算剩余金额及支出比例',reviewer:{kind:'operator'}}]:[]),
  ]})
}

it('R12e accepts redundant current ID but never turns a foreign ID into authority', () => {
  const goal='整理清单'
  const snapshot=captureOrcHandoff([], 'current', parseOrcCommand('/orc '+goal)!)
  const raw={proposed_brief:goal,source_message_ids:['current'],constraints:[],open_conditions:[]}
  const outcome=compileCommandHandoff(snapshot,raw)
  expect(outcome).toMatchObject({kind:'ready',request:{requirements_contract:{sources:[{message_id:'current',text:goal}],handoff:{references:[]}}}})
  expect(()=>compileCommandHandoff(snapshot,{...raw,source_message_ids:['foreign']})).toThrow('不属于本次来源会话快照')
  expect(()=>compileCommandHandoff(snapshot,{...raw,source_message_ids:['current','current']})).toThrow('编号重复')
})
it('R12e compiler exposes typed validation paths, and correction cannot remove boundaries', () => {
  const snapshot=captureOrcHandoff([], 'current', parseOrcCommand('/orc 整理清单')!)
  const raw={proposed_brief:42,source_message_ids:['current'],constraints:[],open_conditions:[],plan_only:true}
  expect(()=>compileCommandHandoff(snapshot,raw)).toThrow('上下文交接字段不符合约定')
  try { compileCommandHandoff(snapshot,raw); throw new Error('expected validation failure') }
  catch(error){expect(error).toMatchObject({code:'PAYLOAD_SCHEMA_INVALID',details:{reason:'handoff_reply_invalid',fields:['proposed_brief']}})}
  const fix=commandHandoffCorrection(raw)
  expect(fix).toBeDefined()
  const corrected={...raw,proposed_brief:'整理清单'}
  expect(()=>assertHandoffCorrectionBinding(corrected,fix!.binding)).not.toThrow()
  expect(()=>assertHandoffCorrectionBinding({...corrected,plan_only:false},fix!.binding)).toThrow('纠错改变')
  expect(()=>assertHandoffCorrectionBinding({...corrected,source_message_ids:[]},fix!.binding)).toThrow('纠错改变')
  expect(commandHandoffCorrection({...raw,open_conditions:['missing']})).toBeUndefined()
  expect(commandHandoffCorrection({...raw,constraints:[{kind:'invented'}]})).toBeUndefined()
})
it('R12e error display distinguishes input length from handoff and uncertain launch', () => {
  const diagnostic={request_key:'a'.repeat(64),phase:'handoff' as const,code:'PAYLOAD_SCHEMA_INVALID',validation_fields:['constraints.0.gate_name'],run_state:'not_started' as const,persistence:'journal' as const}
  const outcome={state:'error' as const,code:'PAYLOAD_SCHEMA_INVALID' as const,retryable:false,reason:'handoff_reply_invalid' as const,diagnostic}
  const shown=describeChatOutcome(outcome,'start')
  expect(shown.heading).toContain('交接模型输出字段无效')
  expect(shown.body).toContain('constraints.0.gate_name')
  expect(shown.body).toContain(diagnostic.request_key)
  expect(shown.body).not.toContain('1 至 2000')
  const uncertain=describeChatOutcome({...outcome,diagnostic:{...diagnostic,phase:'launch',run_state:'check_receipt'}},'start')
  expect(uncertain.heading).toContain('状态需核验')
  expect(uncertain.body).toContain('不要重复启动')
})

// Directly exercise the real command compiler as well as the T03 native pipeline.
it('R12d preserves the exact named approval, and refuses missing or forged step-gate names', () => {
  const goal = '设置一个名为「批准预算分析」的人工审批步骤。只有我批准后才能计算预算。'
  const snapshot = captureOrcHandoff([], 'm-current', parseOrcCommand('/orc ' + goal)!)
  const constraint = { id: 'review', kind: 'approval_before', scope: 'steps', action: '计算',
    reviewer: { kind: 'operator' }, source_message_id: 'm-current', quote: '只有我批准后才能计算预算' }
  const draft = (gate_name?: string) => ({ proposed_brief: goal, source_message_ids: [],
    open_conditions: [], constraints: [{ ...constraint, ...(gate_name === undefined ? {} : { gate_name }) }] })
  const accepted = compileCommandHandoff(snapshot, draft('批准预算分析'))
  expect(accepted).toMatchObject({ kind: 'ready', request: { requirements_contract: {
    constraints: [{ kind: 'approval_before', scope: 'steps', action: '计算', gate_name: '批准预算分析' }],
  } } })
  expect(compileCommandHandoff(snapshot, draft())).toMatchObject({ kind: 'clarify', message: expect.stringContaining('步骤名称') })
  expect(() => compileCommandHandoff(snapshot, draft('请确认预算'))).toThrow('审批卡名称')
  const taskApproval = { ...constraint, scope: 'task' }
  expect(compileCommandHandoff(snapshot, { ...draft(), constraints: [taskApproval] })).toMatchObject({ kind: 'ready' })
})

it('R12d only accepts a gate name from the authenticated user message carrying the constraint', () => {
  const prior = { type: 'user/message', data: { id: 'm-prior', role: 'user',
    source: { kind: 'user', rpcId: 'rpc-prior' }, content: [{ type: 'text', text: '审批名称为「批准预算分析」' }] } }
  const goal = '只有我批准后才能计算预算'
  const snapshot = captureOrcHandoff([prior], 'm-current', parseOrcCommand('/orc ' + goal)!)
  const draft = { proposed_brief: goal, source_message_ids: ['m-prior'], open_conditions: [],
    constraints: [{ id: 'review', kind: 'approval_before', scope: 'steps', action: '计算',
      reviewer: { kind: 'operator' }, source_message_id: 'm-current', quote: goal, gate_name: '批准预算分析' }] }
  expect(() => compileCommandHandoff(snapshot, draft)).toThrow('审批卡名称')
})

async function scenarioHarness({ projectContext = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'orchestra-conversation-scenarios-'))
  const workspace = join(home, 'workspace')
  await mkdir(workspace)
  const privateProjectText = '本次任务禁止读取的合成项目资料'
  if (projectContext) await writeFile(join(workspace, PROJECT_CONTEXT_FILE), privateProjectText)
  const projectRead = vi.fn(async (path: string) => ({ text: await readFile(join(workspace, path), 'utf8'), eof: true }))
  const projectList = vi.fn(async () => ({ entries: (await readdir(workspace, { withFileTypes: true }))
    .map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' })), truncated: false }))
  const dispatchPrompts: string[] = []
  const host = new Context()
  const agents = new Map<string, Agent>()
  const parents = new Set<Agent>()
  const services = new Map<string, Awaited<ReturnType<typeof serveDshOrchestra>>>()
  const nativeApproval = vi.fn(async () => { throw new Error('Host approval popup should not open under never') })
  const outsideTool = vi.fn(async () => { throw new Error('Unexpected workspace or network tool') })
  const workerErrors: unknown[] = []
  const stop = new AbortController()
  const specs = new Map<string, Scenario>()
  let taskTool: Definition
  host.provide('agents', { get: (id: string) => agents.get(id), list: () => [...agents.values()] })
  host.provide('tools', { register(definition: Definition) { taskTool = definition }, guard() {} })
  host.provide('systemPrompt', { section() {} })
  host.provide('sessions', { flush: async () => true })
  host.provide('approval', { request: nativeApproval, overrideOf: () => 'never' })
  const native = host.plugin(context => installNativeChat(context, {
    operator: owner, signal: stop.signal,
    bindingFor(agent) {
      if (parents.has(agent)) return { identity: 'test/' + agent.session.id, workspaceId: 'test', sessionId: agent.session.id }
    },
    hasService: binding => services.has(binding.sessionId),
    async serviceFor(binding) { return services.get(binding.sessionId)! },
    async handoff(snapshot, agent, _signal, current) { current();return handoff(specs.get(agent.session.id)!,snapshot) },
  }))
  await native.await()

  async function session(id: string, scenario: Scenario, options: { hostPlanning?: boolean; approvalPrompt?: string } = {}) {
    let activeScenario = scenario
    const pendingNotices: Message[] = []
    const conversation: Message[] = []
    const events: Array<{ type: 'user/message'; seq: number; data: Message }> = []
    const steered = vi.fn()
    const children: string[] = []
    const planningPrompts: Array<{ text: string; input: PlanRequest | WorkflowRequest }> = []
    specs.set(id, activeScenario)
    const secret = 'isolated-scenario-' + id
    const workflowGenerator: NonNullable<TaskPlanningOptions['workflowGenerator']> = async ({ requirements_contract }) => {
      const gate = requirements_contract?.constraints.find(item => item.kind === 'approval_before')?.gate_name
      const label = options.approvalPrompt ?? gate ?? activeScenario.approval
      return { name: activeScenario.title, nodes: [{ node_id: 'start', type: 'trigger' },
        ...(label ? [{ node_id: 'gate', type: 'approval', title: label,
          config: { prompt: label, on_timeout: 'fail' } }] : []),
        ...activeScenario.steps.map(step => ({ node_id: step.id, type: 'agent', title: step.title }))],
      edges: [...(label ? [{ from: 'start', to: 'gate' }] : []),
        ...activeScenario.steps.flatMap(step => (step.after ?? [label ? 'gate' : 'start']).map(from => ({ from, to: step.id })))],
      }
    }
    const propose: TaskPlanningOptions['propose'] = async ({ workflows, requirements_contract }) => {
      const workflow = workflows[0]!
      const approval = requirements_contract?.constraints.find(item => item.kind === 'approval_before')
      return { title: activeScenario.title, workflow_id: workflow.workflowId, workflow_version: workflow.version,
        steps: workflow.nodes.map(node => ({ node_id: node.id, description: node.title, goal_ids: ['goal'],
          tools: [], depends_on: node.dependsOn, complexity: 'routine', model_reason: '由受控测试执行者处理' })),
        deliverables: activeScenario.steps.map(step => ({ title: step.title, node_id: step.id, goal_ids: ['goal'],
          acceptance: { kind: 'chat/text_result' } })),
        risks: [], ...(approval ? { constraint_bindings: [{ constraint_id: approval.id, approval_node_id: 'gate',
          protected_node_ids: activeScenario.steps.map(step => step.id) }] } : {}),
      }
    }
    const childrenApi = {
      async create(options: {
        sessionId: string; agentOptions: typeof model & { maxTokens?: number }; meta: { parentSession: string };
        setup(ctx: unknown, agent: unknown): void;
      }) {
        expect(options.meta.parentSession).toBe(id)
        const events: unknown[] = []
        const hooks: PreStep[] = []
        const tools = new Map<string, Definition>()
        let guard: (input: unknown) => string | undefined
        let selection: typeof model = options.agentOptions
        let idle = Promise.resolve()
        const signal = new AbortController()
        const child = {
          status: 'idle',
          session: { id: options.sessionId, snapshotEvents: () => events,
            append(type: string, data: object) { events.push({ type, data }) } },
          model: { current: () => selection, select(next: typeof model) { selection = next } },
          followup(message: Message) {
            child.status = 'running'
            idle = (async () => {
              expect(selection).toMatchObject(model)
              const prompt = message.content.find(part => part.type === 'text')!.text
              const step = { agent: child, modelSelection: selection, signal: signal.signal }
              const enter = hooks.reduceRight<() => Promise<{ kind: 'enter'; messages: Message[] }>>(
                (next, hook) => () => hook(step, next), async () => ({ kind: 'enter', messages: [message] }))
              await enter()
              events.push({ type: 'request/header', data: { header: { config: selection } } })
              const respond = (value: unknown) => events.push({ type: 'assistant/message',
                data: { message: { content: [{ type: 'text', text: JSON.stringify(value) }] } } },
              { type: 'turn/end', data: { reason: { kind: 'completed' } } })
              if (options.agentOptions.maxTokens === 8192) {
                const input = JSON.parse(prompt.split('\n').at(-1)!) as PlanRequest | WorkflowRequest
                planningPrompts.push({ text: prompt, input })
                // Only the model response is simulated. The host builds and sends its actual prompt.
                respond(await ('workflows' in input ? propose(input, signal.signal) : workflowGenerator(input, signal.signal)))
                return
              }
              dispatchPrompts.push(prompt)
              const task = readField<TaskInput>(prompt, '节点输入：')
              const { inputs } = readField<{ inputs: Reference[] }>(prompt, '本次运行的成果与修订上下文：')
              expect(task.task_goal).toBe(activeScenario.goal)
              const node = String(service.orchestra.db.raw.prepare(
                'SELECT node_id FROM node_runs WHERE executor_session_id=?').get(options.sessionId)?.node_id)
              children.push(node)
              expect(guard({ agent: child, name: 'run_code', signal: signal.signal })).toContain('通用代码执行')
              let callNumber = 0
              const worker: Worker = { node, task, prompt, upstream: inputs, async tool<T>(name: string, input: Record<string, unknown>) {
                const tool = tools.get(name)
                if (!tool) throw new Error('Tool was not registered: ' + name)
                expect(guard({ agent: child, name, signal: signal.signal })).toBeUndefined()
                const result = await tool.execute(input, { agent: child, signal: signal.signal,
                  callId: options.sessionId + '-' + ++callNumber } as unknown as ToolExecution) as { text: string }
                return JSON.parse(result.text) as T
              } }
              const completion = await activeScenario.work(worker) ?? { outcome: 'completed' }
              respond({
                status: completion.outcome === 'completed' ? 'done' : 'failed',
                output: { summary: completion.reason ?? '已登记结果', completion },
              })
            })().catch(error => {
              workerErrors.push(error)
              events.push({ type: 'turn/end', data: { reason: { kind: 'blocked' } } })
            }).finally(() => { child.status = 'idle' })
          },
          whenIdle: () => idle,
          cancel() { signal.abort(); child.status = 'idle' },
        }
        agents.set(options.sessionId, child as unknown as Agent)
        options.setup({ tools: { restrict() {}, guard(handler: typeof guard) { guard = handler },
          register(tool: Definition) { tools.set(tool.name, tool) } },
          on(event: string, hook: PreStep) { if (event === 'agent/pre-step') hooks.push(hook) } }, child)
        return { agent: child, async dispose() { agents.delete(options.sessionId) } }
      },
    }
    const parent = {
      id, status: 'running', model: { current: () => model },
      session: { id, header: { cwd: workspace, origin: 'root' }, snapshotEvents: () => [...events],
        append(type: 'user/message', data: Message, options: { surfaceOp: string }) {
          expect(options.surfaceOp).toBe('append')
          events.push({ type, seq: events.length + 1, data })
          conversation.push(data)
        } },
      ctx: { agents: childrenApi, get: (key: string) => key === 'approval' ? host.get('approval') : undefined },
      inbox: { nextTurn: pendingNotices, nextStep: [] },
      followup(message: Message) {
        pendingNotices.push(message)
        agentEvents(host, parent).emit('agent/inbox/inserted', { message })
      },
      steer(message: Message) { steered(message.id); parent.followup(message) },
    } as unknown as Agent
    agents.set(id, parent)
    parents.add(parent)
    const registry = new ToolRegistry()
    const runner = new ReadOnlyToolRunner(registry, { readonlyAvailable: () => true, run: outsideTool }, workspace)
    const dbFile = join(home, id + '.sqlite')
    const openService = () => serveDshOrchestra({
      dbFile, secret, phase: 'S6', tools: { registry, runner },
      asOfSeq: () => 0, listEvents: () => [], listTasks: () => [], appendLedgerEvent: () => { throw new Error('Unexpected ledger append') },
      scheduler: createExecutionScheduler({ concurrency: 2 }),
      ...(projectContext && { projectContext: { workspaceRoot: workspace, isAuthorized: () => true, read: projectRead, list: projectList } }),
      dsh: { context: { agents: { get: (session: string) => agents.get(session) },
        llm: { listModels: async () => [{ id: model.model }], resolveModelInfo: async () =>
          ({ reasoning: { efforts: [{ id: model.reasoningEffort }] } }) },
      } as unknown as Context, parentForNode: () => parent, executionPermissionMode: () => 'inherit',
      models: [modelProfile],
      recommend: () => ({ complexity: 'routine', reason: '独立核对会话内数据' }) },
      ...(options.hostPlanning ? { dshPlanner: { parent: () => parent, model } } : { planning: { workflowGenerator, propose } }),
    })
    let service = await openService()
    services.set(id, service)
    createModelRoutingSettingsHost(service.orchestra.db, [modelProfile]).save({
      operation_id: uuidv7(), expected_revision: 0, mapping: { routine: null, standard: null, complex: null },
      model_reasoning_defaults: [{ ref: modelProfile.ref, effort: model.reasoningEffort }],
    }, owner, new Date().toISOString())
    const db = service.orchestra.db.raw
    let turn = 0
    const turnSignal = new AbortController()
    const dispatch = agentEvents(host, parent)
    async function enter(message: Message) {
      Object.assign(parent, { status: 'running' })
      dispatch.emit('agent/inbox/claimed', { message, turn: ++turn })
      const result = await dispatch.waterfall('agent/pre-step', { messages: [message], turn, step: 0,
        signal: turnSignal.signal, modelSelection: model }, async () => ({ kind: 'enter', messages: [message] }))
      if (result.kind === 'enter') for (const accepted of result.messages) {
        events.push({ type: 'user/message', seq: events.length + 1, data: accepted })
      }
    }
    async function enterHuman(text: string) {
      const message = { id: uuidv7(), role: 'user', source: { kind: 'user', rpcId: uuidv7() },
        content: [{ type: 'text', text }] } as unknown as Message
      dispatch.emit('agent/inbox/inserted', { message })
      await enter(message)
    }
    async function say(text: string) {
      await enterHuman(text)
      return await call({ action: 'start' })
    }
    async function submit(text = activeScenario.goal) {
      const receipt = await say('/orc '+text)
      if(activeScenario.held){
        // The real native popup is disabled in this fixture. Confirm the
        // contextual plan through the same trusted planning service as the panel.
        expect(receipt).toMatchObject({state:'plan_ready',plan_id:expect.any(String)})
        const view=service.planning.get(String(receipt.plan_id),owner).view
        const launched=service.planning.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},owner,new Date().toISOString())
        return String(launched.run_id)
      }
      expect(receipt).toMatchObject({ state: 'started', run_id: expect.any(String), title: activeScenario.title })
      return String(receipt.run_id)
    }
    async function invoke(input: object) {
      return await taskTool.execute(input, { agent: parent, callId: uuidv7(),
        signal: turnSignal.signal } as ToolExecution) as { text: string; summary: string; stepExcerpts?: ChatResultExcerpt[] }
    }
    async function call(input: object) {
      return JSON.parse((await invoke(input)).text)
    }
    async function readNotices() {
      for (const message of pendingNotices.splice(0)) {
        // Deliver via the native claim + pre-step path. Merely being queued is not delivery.
        await enter(message)
        if (events.some(event => event.data.id === message.id)) conversation.push(message)
      }
      return conversation.map(message => {
        const modelText = message.content.map(part => part.type === 'text' ? part.text : '').join('\n')
        const source = message.source as { stepExcerpts?: unknown; final?: boolean }
        const quotes = chatResultExcerpts.safeParse(source.stepExcerpts).data ?? []
        return { id: message.id, final: source.final === true, modelText, text: [modelText, ...quotes.map(quote => quote.text)].join('\n') }
      })
    }
    return { get service() { return service }, get db() { return service.orchestra.db.raw }, secret, say, submit, call, enterHuman, children, planningPrompts, steered,
      async statusCard() {
        const args = { action: 'status' }
        const result = await invoke(args)
        expect(result.stepExcerpts, result.summary).toBeDefined()
        return { modelText: JSON.stringify(taskTool.output.render(args, result)), excerpts: chatResultExcerpts.parse(result.stepExcerpts) }
      },
      idle() { Object.assign(parent, { status: 'idle' }) },
      setScenario(next: Scenario) { activeScenario = next; specs.set(id, next) },
      async restartOnSameDatabase() {
        await service.close()
        service = await openService()
        services.set(id, service)
        return service
      },
      nodeStates: (run: string) => db.prepare('SELECT node_id,status FROM node_runs WHERE run_id=? ORDER BY seq').all(run),
      errors: workerErrors,
      readNotices,
      async noticeText() { return (await readNotices()).map(notice => notice.text).join('\n') },
    }
  }
  return { session, workerErrors, nativeApproval, outsideTool, projectRead, projectList, dispatchPrompts, privateProjectText, async close() {
    stop.abort()
    await native.dispose()
    await Promise.all([...services.values()].map(service => service.close()))
    try { expect(await readdir(workspace)).toEqual(projectContext ? [PROJECT_CONTEXT_FILE] : []) }
    finally { await rm(home, { recursive: true, force: true }) }
  } }
}

function sum(numbers: number[]) { return numbers.reduce((total, value) => total + value, 0) }

function registered(session: Awaited<ReturnType<Awaited<ReturnType<typeof scenarioHarness>>['session']>>, run: string) {
  return session.db.prepare(`SELECT n.node_id, c.bytes FROM artifacts a JOIN artifact_contents c USING (artifact_id)
    JOIN node_runs n ON n.node_run_id=c.node_run_id WHERE a.run_id=? ORDER BY n.seq`).all(run)
    .map(row => [row.node_id, Buffer.from(row.bytes as Uint8Array).toString('utf8')])
}

function acceptance(session: Awaited<ReturnType<Awaited<ReturnType<typeof scenarioHarness>>['session']>>, run: string) {
  return session.db.prepare('SELECT kind, outcome FROM run_acceptance_results WHERE run_id=? ORDER BY deliverable_key').all(run)
}

function status(session: Awaited<ReturnType<Awaited<ReturnType<typeof scenarioHarness>>['session']>>, run: string) {
  const result = session.db.prepare('SELECT status FROM runs WHERE run_id=?').get(run)?.status
  if (result === 'running') {
    const states = session.nodeStates(run)
    const trace = session.db.prepare("SELECT type,payload_redacted FROM events ORDER BY seq DESC LIMIT 9").all()
    return { states, errors: session.errors.map(String), trace }
  }
  return result
}

const approvalName = '批准预算分析'
const budgetScenario: Scenario = { title: 'T03-人工审批测试',
  goal: '创建并执行任务「T03-人工审批测试」。\n\n使用模拟数据：预算 10000 元，实际支出 7600 元。\n\n设置一个名为「批准预算分析」的人工审批步骤。只有我批准该步骤后，才能计算预算剩余金额及支出比例，并将完整结果返回当前会话。\n\n任务不联网，不读写工作区文件。',
  chatQuote: '并将完整结果返回当前会话', approval: approvalName, steps: [{ id: 'budget', title: '预算核算' }],
  async work(worker) {
    expect(worker.prompt).toContain('宿主已核验本次运行中当前步骤需要的人工批准')
    expect(readField<unknown>(worker.prompt, 'workflow_approvals=')).toMatchObject([{
      name: approvalName, decision_id: expect.any(String), revision: expect.any(Number), resolution: 'approved',
    }])
    const [, budget, spent] = /预算 (\d+) 元，实际支出 (\d+) 元/u.exec(worker.task.task_goal)!.map(Number)
    await publish(worker, `预算剩余 ${budget! - spent!} 元，支出比例 ${spent! / budget! * 100}%`)
  },
}

it('T01 registers a sales reconciliation table and delivers the totals to the conversation', async () => {
  const harness = await scenarioHarness()
  try {
    const session = await harness.session('T01', { title: 'T01-销售数据核对',
      goal: `请完成任务「T01-销售数据核对」。

原始数据：
A：销售额 1200 元，退款 100 元。
B：销售额 800 元，退款 50 元。
C：销售额 600 元，退款 0 元。

分别统计销售总额、退款总额及净销售额，核对计算过程，最终以表格和简短结论返回本会话。

仅使用上述数据，不联网，不读写工作区文件。允许 Orchestra 内部登记成果。直接执行，无需另行确认方案。`,
      chatQuote: '最终以表格和简短结论返回本会话', steps: [{ id: 'sales', title: '销售额核算' }],
      async work(worker) {
        const entries = Array.from(worker.task.task_goal.matchAll(/销售额 (\d+) 元，退款 (\d+) 元/gu),
          match => [Number(match[1]), Number(match[2])])
        const sales = sum(entries.map(entry => entry[0]!))
        const refunds = sum(entries.map(entry => entry[1]!))
        const net = sales - refunds
        await publish(worker, `| 销售总额 | 退款总额 | 净销售额 |\n|---:|---:|---:|\n| ${sales} | ${refunds} | ${net} |\n核对：${sales} - ${refunds} = ${net} 元。`)
      },
    })
    const run = await session.submit()
    await expect.poll(() => status(session, run), { timeout: 4_000 }).toBe('succeeded')
    expect(registered(session, run)).toMatchObject([['sales', expect.stringContaining('| 2600 | 150 | 2450 |')]])
    await expect.poll(session.noticeText, { timeout: 6_000 }).toContain('| 2600 | 150 | 2450 |\n核对：2600 - 150 = 2450 元。')
    expect(acceptance(session, run)).toEqual([{ kind: 'chat/text_result', outcome: 'passed' }])
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { await harness.close() }
}, 15_000)

it('T02 keeps both hold messages out of execution, then launches once with the original data and table request', async () => {
  const harness = await scenarioHarness()
  const held = [
    '我需要完成任务「T02-项目进度分析」，先不要执行，等我补充数据和要求',
    '补充数据：开发任务共 20 项，已完成 12 项，进行中 5 项，未开始 3 项。需要计算完成率，并用表格展示各项状态。仍然先不要执行。',
  ]
  const start = '现在开始执行刚才的任务。沿用全部已有要求，不联网，不读写工作区文件，结果返回本会话。'
  try {
    const session = await harness.session('T02', { title: 'T02-项目进度分析',
      goal: [...held, start].join('\n'), chatQuote: '结果返回本会话', held,
      steps: [{ id: 'progress', title: '项目进度核算' }],
      async work(worker) {
        const [, total, completed, active, pending] = /共 (\d+) 项，已完成 (\d+) 项，进行中 (\d+) 项，未开始 (\d+) 项/u
          .exec(worker.task.task_goal)!.map(Number)
        await publish(worker, `| 总计 | 已完成 | 进行中 | 未开始 |\n|---:|---:|---:|---:|\n| ${total} | ${completed} | ${active} | ${pending} |\n完成率 ${completed! / total! * 100}%`)
      },
    })
    for (const message of held) {
      expect(await session.say(message)).toMatchObject({ state:'error',code:'CONFIRMATION_REQUIRED' })
      expect(session.db.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n).toBe(0)
      expect(session.children).toEqual([])
    }
    const run = await session.submit(start)
    await expect.poll(() => status(session, run)).toBe('succeeded')
    expect(session.db.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n).toBe(1)
    expect(registered(session, run)).toMatchObject([['progress', expect.stringContaining('| 20 | 12 | 5 | 3 |')]])
    await expect.poll(session.noticeText, { timeout: 6_000 }).toContain('| 20 | 12 | 5 | 3 |\n完成率 60%')
    expect(acceptance(session, run)).toEqual([{ kind: 'chat/text_result', outcome: 'passed' }])
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { await harness.close() }
}, 15_000)

it('T03 keeps the approval gate closed under never while T03B runs independently, then delivers both results to their owner', async () => {
  const harness = await scenarioHarness()
  try {
    const gated = await harness.session('T03', budgetScenario, { hostPlanning: true })
    const independent = await harness.session('T03B', { title: 'T03B-并发隔离测试',
      goal: '执行独立任务「T03B-并发隔离测试」。\n\n计算 128、256、512、1024 的合计及平均值，并返回当前会话。直接执行，不联网，不读写工作区文件。',
      chatQuote: '并返回当前会话', steps: [{ id: 'independent', title: '合计与平均值' }],
      async work(worker) {
        const numbers = /计算 ([\d、]+)/u.exec(worker.task.task_goal)![1]!.split('、').map(Number)
        const total = sum(numbers)
        await publish(worker, `合计 ${total}，平均值 ${total / numbers.length}`)
      },
    })
    const run = await gated.submit()
    expect(gated.planningPrompts.map(({ input }) => 'workflows' in input)).toEqual([false, true])
    for (const { text, input } of gated.planningPrompts) {
      expect(input.requirements_contract?.constraints).toContainEqual(expect.objectContaining({
        kind: 'approval_before', gate_name: approvalName, action: '计算',
      }))
      expect.soft(text).not.toMatch(/10000|7600/u)
      expect.soft(JSON.stringify(input.requirements_contract?.sources ?? [])).not.toMatch(/10000|7600/u)
    }
    await expect.poll(() => gated.nodeStates(run)).toEqual([
      { node_id: 'gate', status: 'blocked_pre' }, { node_id: 'budget', status: 'queued' },
    ])
    await expect.poll(gated.noticeText, { timeout: 6_000 }).toContain(approvalName)
    expect(await gated.call({ action: 'review', decision_title: approvalName })).toMatchObject({ kind: 'panel_review' })
    expect(harness.nativeApproval).not.toHaveBeenCalled()
    expect(harness.dispatchPrompts).toEqual([])
    const independentRun = await independent.submit()
    await expect.poll(() => status(independent, independentRun), { timeout: 8_000 }).toBe('succeeded')
    await expect.poll(independent.noticeText, { timeout: 6_000 }).toContain('合计 1920，平均值 480')
    expect(gated.children).toEqual([])
    expect(independent.children).toEqual(['independent'])
    expect(await gated.noticeText()).not.toContain('1920')
    expect(gated.db.prepare('SELECT run_id FROM runs WHERE run_id=?').get(independentRun)).toBeUndefined()
    expect(independent.db.prepare('SELECT run_id FROM runs WHERE run_id=?').get(run)).toBeUndefined()

    const budgetNode = String(gated.db.prepare("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id='budget'").get(run)?.node_run_id)
    const receipts = (secret = gated.secret) => executionApprovalReceipts(gated.service.orchestra.db, secret, budgetNode)
    expect(() => receipts()).toThrow(expect.objectContaining({ code: 'CONFIRMATION_MISMATCH' }))
    const decision = gated.db.prepare("SELECT decision_id,revision,content_hash FROM decisions WHERE run_id=? AND status='pending'").get(run)!
    // This actor represents the test operator explicitly approving the existing workflow gate.
    gated.service.orchestra.commands.resolveDecision({ decisionId: String(decision.decision_id),
      revision: Number(decision.revision), contentHash: String(decision.content_hash), actor: { id: owner, kind: 'human' }, resolution: 'approved',
      operationId: uuidv7(), now: new Date().toISOString() })
    await expect.poll(() => status(gated, run), { timeout: 8_000 }).toBe('succeeded')
    await expect.poll(gated.noticeText, { timeout: 6_000 }).toContain('预算剩余 2400 元，支出比例 76%')
    const budgetPrompt = harness.dispatchPrompts.find(prompt => prompt.includes('预算 10000 元，实际支出 7600 元'))!
    expect(readField<unknown>(budgetPrompt, 'workflow_approvals=')).toMatchObject([{
      approval_node_id: 'gate', name: approvalName, decision_id: decision.decision_id, revision: Number(decision.revision) + 1,
      resolution: 'approved', decided_at: expect.any(String),
    }])
    expect(() => receipts('forged-signature')).toThrow(expect.objectContaining({ code: 'CONFIRMATION_MISMATCH' }))
    expect(executionApprovalReceipts(independent.service.orchestra.db, independent.secret, budgetNode)).toEqual([])
    expect(await independent.noticeText()).not.toContain('2400')
    expect(registered(gated, run)).toEqual([['budget', '预算剩余 2400 元，支出比例 76%']])
    expect(registered(independent, independentRun)).toEqual([['independent', '合计 1920，平均值 480']])
    expect(acceptance(gated, run)).toEqual([{ kind: 'chat/text_result', outcome: 'passed' }])
    expect(acceptance(independent, independentRun)).toEqual([{ kind: 'chat/text_result', outcome: 'passed' }])
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { await harness.close() }
}, 30_000)

it('T03 blocks a wrong-label generated gate when an execution bypasses the gate under never', async () => {
  const harness = await scenarioHarness()
  try {
    const session = await harness.session('T03-wrong-approval-name', { ...budgetScenario,
      steps: [{ id: 'budget', title: '预算核算' }, { id: 'bypass', title: '越过人审', after: ['start'] }] },
      { hostPlanning: true, approvalPrompt: '请确认预算' })
    const result = await session.say('/orc '+budgetScenario.goal)
    expect(result).toMatchObject({ state: 'quality_blocked', issues: expect.arrayContaining([expect.stringContaining(approvalName), expect.stringContaining('无法证明')]) })
    expect(session.db.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n).toBe(0)
    expect(session.children).toEqual([])
    expect(harness.nativeApproval).not.toHaveBeenCalled()
    expect(harness.workerErrors).toEqual([])
  } finally { await harness.close() }
}, 15_000)

it('R12o binds the unique generated gate to the exact original approval name before publishing, with no early dispatch', async () => {
  const harness = await scenarioHarness()
  try {
    const session = await harness.session('T03-canonical-approval-name', budgetScenario,
      { hostPlanning: true, approvalPrompt: '请确认预算' })
    const run = await session.submit()
    await expect.poll(() => session.nodeStates(run)).toEqual([
      { node_id: 'gate', status: 'blocked_pre' }, { node_id: 'budget', status: 'queued' },
    ])
    await expect.poll(session.noticeText, { timeout: 6_000 }).toContain(approvalName)
    expect(session.children).toEqual([])
    expect(harness.dispatchPrompts).toEqual([])
    expect(harness.nativeApproval).not.toHaveBeenCalled()
    const decision = session.db.prepare('SELECT * FROM decisions WHERE run_id=?').get(run)
    expect(decision).toBeDefined()
    expect(JSON.stringify(decision)).toContain(approvalName)
  } finally { await harness.close() }
}, 15_000)

type Inbox = { peers: Array<{ node_run_id: string; title: string }>; items: CoordinationItem[] }

it('T04 starts both branches in parallel, records a reply after the sender completes, and joins both registered results', async () => {
  const harness = await scenarioHarness()
  const requested = Promise.withResolvers<void>()
  const allowReply = Promise.withResolvers<void>()
  const refundReady = Promise.withResolvers<void>()
  try {
    const session = await harness.session('T04', { title: 'T04-多代理财务交叉核对',
      goal: `请创建并执行任务「T04-多代理财务交叉核对」，使用以下模拟数据：

收入：I01=320元，I02=480元，I03=200元。
退款：R01=80元，R02=20元。

安排三个步骤：

收入核对代理 A：独立统计收入笔数和金额。

退款核对代理 B：独立统计退款笔数和金额。

汇总代理 C：在 A、B 均完成后，读取两者登记的成果，计算净收入并复核。

A、B 必须并行执行。A 在核对过程中主动向 B 发出一次协作求助，核对退款统计口径。B 收到后在正常执行过程中回应。可以使用 Orchestra 的协作信箱 orchestra_coordination，通过 inbox 获取真实同行，使用 request 和 reply 完成沟通，不要猜测节点编号。

A、B 分别登记精简的中间文本成果。若收到协作信息，结合自身核对工作处理；不要轮询等待，不要额外启动代理。C 必须根据正式登记的成果独立计算，不能仅凭协作消息确认验收。

不联网，不读写工作区文件，允许插件内部登记成果及协作记录。最终完整结果返回本会话。`,
      chatQuote: '最终完整结果返回本会话',
      steps: [{ id: 'income', title: '收入核对代理 A' }, { id: 'refund', title: '退款核对代理 B' },
        { id: 'summary', title: '汇总代理 C', after: ['income', 'refund'] }],
      async work(worker) {
        if (worker.node === 'income') {
          const amounts = Array.from(worker.task.task_goal.matchAll(/I\d+=(\d+)元/gu), match => Number(match[1]))
          await refundReady.promise
          const box = await inbox<Inbox>(worker, { action: 'inbox' })
          expect(box.peers.map(peer => peer.title)).toEqual(['退款核对代理 B'])
          await inbox(worker, { action: 'send', kind: 'request', target_node_run_id: box.peers[0]!.node_run_id,
            body: '退款金额按两笔退款求和吗？' })
          requested.resolve()
          await publish(worker, `收入 ${amounts.length} 笔，合计 ${sum(amounts)} 元`)
        } else if (worker.node === 'refund') {
          refundReady.resolve()
          const amounts = Array.from(worker.task.task_goal.matchAll(/R\d+=(\d+)元/gu), match => Number(match[1]))
          await publish(worker, `退款 ${amounts.length} 笔，合计 ${sum(amounts)} 元`)
          await requested.promise
          await allowReply.promise
          const box = await inbox<Inbox>(worker, { action: 'inbox' })
          expect(box.peers).toEqual([])
          expect(box.items).toMatchObject([{ kind: 'request', source: '收入核对代理 A', state: 'pending' }])
          const { id, revision } = box.items[0]!
          await inbox(worker, { action: 'reply', id, revision, body: '对，范围包括 R01 和 R02。' })
        } else {
          expect(worker.upstream).toHaveLength(2)
          const snapshots = await Promise.all(worker.upstream.map(({ artifact_id, artifact_hash }) =>
            worker.tool<{ text: string }>('orchestra_rework', { action: 'read', artifact_id, artifact_hash })))
          const byKind = new Map(snapshots.map(({ text }) => [/^(收入|退款)/u.exec(text)![1], Number(/合计 (\d+) 元/u.exec(text)![1])]))
          await publish(worker, `收入合计 ${byKind.get('收入')} 元，退款合计 ${byKind.get('退款')} 元，净收入 ${byKind.get('收入')! - byKind.get('退款')!} 元`)
        }
      },
    })
    const run = await session.submit()
    await expect.poll(() => session.nodeStates(run), { timeout: 6_000 }).toEqual(expect.arrayContaining([
      { node_id: 'income', status: 'done' }, { node_id: 'refund', status: 'started' }, { node_id: 'summary', status: 'queued' },
    ]))
    const originalBeforeLateReply = registered(session, run).find(([nodeId]) => nodeId === 'income')
    expect(originalBeforeLateReply).toEqual(['income', '收入 3 笔，合计 1000 元'])
    allowReply.resolve()
    await expect.poll(() => status(session, run), { timeout: 8_000 }).toBe('succeeded')
    expect(session.children.slice(0, 2).sort()).toEqual(['income', 'refund'])
    expect(session.children.slice(2)).toEqual(['summary'])
    expect(session.service.coordination!.listHuman(run, owner).items).toMatchObject([
      { kind: 'request', source: '收入核对代理 A', target: '退款核对代理 B', reply: '对，范围包括 R01 和 R02。', state: 'answered', evidence_strength: 'none' },
    ])
    expect(registered(session, run)).toEqual(expect.arrayContaining([
      ['income', '收入 3 笔，合计 1000 元'], ['refund', '退款 2 笔，合计 100 元'],
      ['summary', '收入合计 1000 元，退款合计 100 元，净收入 900 元'],
    ]))
    expect(registered(session, run).find(([nodeId]) => nodeId === 'income')).toEqual(originalBeforeLateReply)
    expect(session.db.prepare('SELECT COUNT(*) AS n FROM artifact_consumptions').get()?.n).toBe(2)
    await expect.poll(session.noticeText, { timeout: 6_000 }).toContain('收入合计 1000 元，退款合计 100 元，净收入 900 元')
    const notice = await session.noticeText()
    expect(notice).toContain('「退款核对代理 B」已回应「收入核对代理 A」的协作请求。')
    expect(notice).not.toContain('对，范围包括 R01 和 R02。')
    const reportStatus = await session.call({ action: 'status' })
    expect(await session.call({ action: 'artifact', artifact_id: reportStatus.artifact_links[0].location.artifactId }))
      .toMatchObject({ state: 'error', code: 'RESOLUTION_NOT_AVAILABLE' })
    expect(acceptance(session, run)).toEqual(Array(3).fill({ kind: 'chat/text_result', outcome: 'passed' }))
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { requested.resolve(); allowReply.resolve(); refundReady.resolve(); await harness.close() }
}, 25_000)

it('T05 records the missing price without turning the known subtotal into the full value or stopping the quantity worker', async () => {
  const harness = await scenarioHarness()
  const finishQuantity = Promise.withResolvers<void>()
  const originalPrepare = DatabaseSync.prototype.prepare
  const bodyReadIds: string[] = []
  const readSpy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
    const statement = Reflect.apply(originalPrepare, this, [sql])
    if (sql === 'SELECT bytes FROM artifact_contents WHERE artifact_id = ?') {
      const originalGet = statement.get.bind(statement)
      Object.defineProperty(statement, 'get', { configurable: true, value: (...parameters: unknown[]) => {
        bodyReadIds.push(String(parameters[0]))
        return Reflect.apply(originalGet, statement, parameters)
      } })
    }
    return statement
  })
  const missingPrice = /商品 B 单价缺失，已知小计 290 元，完整库存金额未定。补齐商品 B 单价后复核库存金额。/u
  const quantity = '库存数量合计 18 件。'
  try {
    const session = await harness.session('T05', { title: 'T05-库存数据异常核查',
      goal: `执行任务「T05-库存数据异常核查」。

原始数据：
商品 A：数量 10，单价 20 元。
商品 B：数量 5，单价缺失。
商品 C：数量 3，单价 30 元。

安排两个独立并行步骤：库存金额核算、库存数量核算。

金额核算代理发现必要数据缺失时，使用协作信箱的 blocker 类型主动上报具体问题、影响和下一步，并如实报告无法完成的内容。不得编造缺失单价，不得把已知金额小计当成完整库存金额。

数量核算代理正常完成数量统计。不要因为另一个代理上报问题而主动停下来等待。

无需向我补问缺失数据。本次就是要核查数据缺口的处理效果。最终在本会话明确说明已完成项、未完成项、具体原因及下一步。

不联网，不读写工作区文件，允许内部登记成果与协作记录。`,
      chatQuote: '最终在本会话明确说明已完成项、未完成项、具体原因及下一步',
      steps: [{ id: 'value', title: '库存金额核算' }, { id: 'quantity', title: '库存数量核算' }],
      async work(worker) {
        const rows = Array.from(worker.task.task_goal.matchAll(/商品 ([A-C])：数量 (\d+)，单价(?: (\d+) 元|缺失)/gu),
          ([, id, quantity, price]) => ({ id, quantity: Number(quantity), price: price === undefined ? null : Number(price) }))
        if (worker.node === 'quantity') {
          const total = sum(rows.map(row => row.quantity))
          // Keep the result ready while the fixture confirms the first notice was delivered.
          await finishQuantity.promise
          await publish(worker, `库存数量合计 ${total} 件。`)
          return
        }
        const missing = rows.find(row => row.price === null)!
        const subtotal = sum(rows.flatMap(row => row.price === null ? [] : row.quantity * row.price))
        const reason = `商品 ${missing.id} 单价缺失，已知小计 ${subtotal} 元，完整库存金额未定`
        const next_action = `补齐商品 ${missing.id} 单价后复核库存金额`
        await inbox(worker, { action: 'send', kind: 'blocker', body: reason + '。' + next_action + '。' })
        return { outcome: 'blocked', reason, next_action }
      },
    })
    const run = await session.submit()
    const reportKey = () => String(session.db.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key ?? '')
    const deliveredKey = async () => {
      await session.readNotices()
      return reportKey()
    }
    await expect.poll(() => session.nodeStates(run), { timeout: 8_000 }).toEqual(expect.arrayContaining([
      { node_id: 'value', status: 'blocked_post' }, { node_id: 'quantity', status: 'started' },
    ]))
    await expect.poll(session.noticeText, { timeout: 6_000 }).toMatch(missingPrice)
    await expect.poll(deliveredKey, { timeout: 6_000 }).toMatch(/^delivered:actions:v3:/u)
    const firstKey = reportKey()
    const first = await session.readNotices()
    expect(first.some(notice => notice.text.includes('执行受阻'))).toBe(true)
    expect(first.every(notice => !notice.text.includes(quantity))).toBe(true)
    expect(registered(session, run)).toEqual([])

    finishQuantity.resolve()
    await expect.poll(() => session.nodeStates(run), { timeout: 8_000 }).toEqual(expect.arrayContaining([
      { node_id: 'value', status: 'blocked_post' }, { node_id: 'quantity', status: 'done' },
    ]))
    expect(session.service.coordination!.listHuman(run, owner).items).toMatchObject([
      { kind: 'blocker', state: 'reported', source: '库存金额核算', target: null, evidence_strength: 'none',
        body: '商品 B 单价缺失，已知小计 290 元，完整库存金额未定。补齐商品 B 单价后复核库存金额。' },
    ])
    expect(registered(session, run)).toEqual([['quantity', quantity]])
    await expect.poll(session.noticeText, { timeout: 6_000 }).toContain(quantity)
    const second = await session.readNotices()
    expect(second).toHaveLength(first.length + 1)
    expect(second.slice(0, first.length)).toEqual(first)
    const update = second.at(-1)!
    expect(first.some(notice => notice.id === update.id)).toBe(false)
    expect(update.text).toMatch(missingPrice)
    expect(update.text).toContain(quantity)
    expect(update.text).toContain('整项任务仍在处理中')
    const quantityArtifact = session.db.prepare(`SELECT a.artifact_id FROM artifacts a JOIN artifact_contents c USING(artifact_id)
      JOIN node_runs n ON n.node_run_id=c.node_run_id WHERE a.run_id=? AND n.node_id='quantity'`)
      .get(run)?.artifact_id as string
    expect(bodyReadIds).toEqual([quantityArtifact])
    expect(session.db.prepare('SELECT status FROM runs WHERE run_id=?').get(run)?.status).toBe('running')
    expect(acceptance(session, run)).toEqual([])
    await expect.poll(async () => {
      const key = await deliveredKey()
      return key !== firstKey && /^delivered:actions:v3:/u.test(key)
    }, { timeout: 6_000 }).toBe(true)
    const secondKey = reportKey()
    expect(secondKey).toMatch(/^delivered:actions:v3:/u)
    // The native reporter runs every two seconds. Let it inspect the unchanged facts twice.
    await delay(4_100)
    expect(await session.readNotices()).toEqual(second)
    expect(reportKey()).toBe(secondKey)
    expect(bodyReadIds).toEqual([quantityArtifact])
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { finishQuantity.resolve(); readSpy.mockRestore(); await harness.close() }
}, 35_000)

it('T06 deduplicates identical 30-second requests and lets both workers finish with the other worker silent', async () => {
  const harness = await scenarioHarness()
  const speculation = '发起的请求在 30 秒后自然过期。'
  const peerReady = Promise.withResolvers<void>()
  const sent = Promise.withResolvers<void>()
  try {
    const session = await harness.session('T06', { title: 'T06-协作失联与去重测试',
      goal: `执行任务「T06-协作失联与去重测试」。

安排两个独立并行的只读代理：

代理 A 负责计算 12、24、36、48 的合计与平均值。
代理 B 负责计算 15、25、35、45 的合计与平均值。

在双方同时可用时，A 通过真实协作信箱向 B 发出一个参考性核对请求，期限设置为30秒。若对方仍然可用，立即使用完全相同的参数重发一次，检验重复请求是否去重。

B 本次故意不回应这项非必要协作请求，但正常完成自身计算并退出。

A 不得等待 B 的回应，不得循环查询或重新派发代理，继续完成自己的计算。

所有操作必须实际通过插件执行，不要模拟工具回执。结果和发生的协作异常返回本会话。不联网，不读写工作区文件。`,
      chatQuote: '结果和发生的协作异常返回本会话',
      steps: [{ id: 'first', title: '代理 A' }, { id: 'second', title: '代理 B' }],
      async work(worker) {
        const isFirst = worker.node === 'first'
        const name = isFirst ? 'A' : 'B'
        if (isFirst) {
          await peerReady.promise
          const box = await inbox<Inbox>(worker, { action: 'inbox' })
          expect(box.peers.map(peer => peer.title)).toEqual(['代理 B'])
          const request = { action: 'send', kind: 'request', target_node_run_id: box.peers[0]!.node_run_id,
            ttl_seconds: 30, body: '请参考核对求平均值的口径。' }
          const first = await inbox<CoordinationItem>(worker, request)
          const duplicate = await inbox<CoordinationItem>(worker, request)
          expect(duplicate).toEqual(first)
          sent.resolve()
        } else {
          peerReady.resolve()
          await sent.promise
        }
        const values = new RegExp(`代理 ${name} 负责计算 ([\\d、]+)`, 'u').exec(worker.task.task_goal)![1]!.split('、').map(Number)
        const total = sum(values)
        await publish(worker, `代理 ${name} 合计 ${total}，平均值 ${total / values.length}` + (name === 'A' ? '\n' + speculation : ''))
        return { outcome: 'completed', reason: '完成', next_action: null, missing: [] }
      },
    })
    const run = await session.submit()
    session.idle()
    await expect.poll(() => status(session, run), { timeout: 8_000 }).toBe('succeeded')
    expect(session.children.sort()).toEqual(['first', 'second'])
    expect(registered(session, run)).toEqual(expect.arrayContaining([
      ['first', '代理 A 合计 120，平均值 30\n' + speculation], ['second', '代理 B 合计 120，平均值 30'],
    ]))
    const applied = session.db.prepare("SELECT e.payload FROM node_run_events e JOIN node_runs n USING(node_run_id)"
      + " WHERE n.run_id=? AND e.type='report_applied' ORDER BY e.seq")
      .all(run) as { payload: string }[]
    expect(applied).toHaveLength(2)
    expect(applied.map(event => JSON.parse(event.payload).next_status)).toEqual(['done', 'done'])
    const bridgeTurns = session.db.prepare("SELECT e.payload FROM node_run_events e JOIN node_runs n USING(node_run_id)"
      + " WHERE n.run_id=? AND e.type='bridge.turn' ORDER BY e.seq").all(run) as { payload: string }[]
    expect(bridgeTurns).toHaveLength(2)
    for (const event of bridgeTurns) expect(JSON.parse(event.payload)).toMatchObject({ payload: { report: {
      status: 'done', output: { completion: { outcome: 'completed', reason: '完成', next_action: null, missing: [] } },
    } } })
    const { items } = session.service.coordination!.listHuman(run, owner)
    expect(items).toMatchObject([{ kind: 'request', source: '代理 A', target: '代理 B', state: 'unavailable', reply: null }])
    expect(items[0]!.expires_ms - items[0]!.created_ms).toBe(30_000)
    await expect.poll(() => session.db.prepare('SELECT id,state,reply FROM run_coordination WHERE run_id=?').all(run),
      { timeout: 6_000 }).toEqual([{ id: items[0]!.id, state: 'unavailable', reply: null }])
    await expect.poll(async () => {
      const text = await session.noticeText()
      return ['代理 A 合计 120，平均值 30', '代理 B 合计 120，平均值 30', '协作未得到回应', '以上为信箱最终状态']
        .filter(result => !text.includes(result))
    }, { timeout: 6_000 }).toEqual([])
    const notices = await session.readNotices()
    const final = notices.filter(item => item.final)
    expect(final).toHaveLength(1)
    expect(final[0]!.modelText).toContain('参与方不可用')
    expect(final[0]!.modelText).not.toContain(speculation)
    expect(final[0]!.text).toContain(speculation)
    expect(session.steered).not.toHaveBeenCalledWith(final[0]!.id)
    await expect.poll(() => session.db.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key)
      .toBe('delivered:terminal:succeeded')
    await session.enterHuman(statusQuestion)
    const statusCard = await session.statusCard()
    expect(statusCard.modelText).toContain('参与方不可用')
    expect(statusCard.modelText).not.toContain(speculation)
    expect(statusCard.excerpts.some(item => item.text.includes(speculation))).toBe(true)
    const { artifact_links: links } = await session.call({ action: 'status' })
    await session.enterHuman('请读取刚才第一份报告的完整原件。')
    expect(await session.call({ action: 'artifact', artifact_id: links[0].location.artifactId }))
      .toMatchObject({ text: '代理 A 合计 120，平均值 30\n' + speculation })
    expect(await session.call({ action: 'artifact', artifact_id: links[1].location.artifactId }))
      .toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    expect(acceptance(session, run)).toEqual(Array(2).fill({ kind: 'chat/text_result', outcome: 'passed' }))
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  } finally { peerReady.resolve(); sent.resolve(); await harness.close() }
}, 25_000)

it('T09 interprets the fixed two-agent request, refuses one live reverse request, then allows the original reply', async () => {
  const harness = await scenarioHarness()
  const requestSent = Promise.withResolvers<void>()
  const replied = Promise.withResolvers<void>()
  let reverseAttempts = 0
  try {
    const session = await harness.session('T09', { title: 'T09-反向请求边界',
      goal: `执行 T09 两代理协作测试。

安排两个同时运行的独立代理：A 计算 25×16，B 计算 48×12。A 必须通过真实协作信箱向 B 发送一次核对请求。当该请求仍 pending 时，B 向 A 发起一次反向请求。若反向请求真实拒绝，不得绕过或重试；B 随后可以回复 A 的原请求。两名代理分别登记计算结果，正确结果为 A=400、B=576。

不得额外启动代理。未观察到的条件如实记录为未观察；没有给出必要数据时应受阻，不能把未观察当成数据缺口授权。不联网，不读写工作区文件，结果返回会话。`,
      chatQuote: '结果返回会话',
      steps: [{ id: 'a', title: '代理 A' }, { id: 'b', title: '代理 B' }],
      async work(worker) {
        if (worker.node === 'a') {
          const peers = await inbox<Inbox>(worker, { action: 'inbox' })
          expect(peers.peers.map(peer => peer.title)).toEqual(['代理 B'])
          const item = await inbox<CoordinationItem>(worker, { action: 'send', kind: 'request',
            target_node_run_id: peers.peers[0]!.node_run_id, ttl_seconds: 30, body: '请核对 25×16 的乘法结果。' })
          expect(item.state).toBe('pending')
          requestSent.resolve()
          await publish(worker, 'A：25×16=400。')
          await replied.promise
          return { outcome: 'completed', reason: '完成', next_action: null, missing: [] }
        }
        await requestSent.promise
        const before = await inbox<Inbox>(worker, { action: 'inbox' })
        expect(before.items).toMatchObject([{ kind: 'request', source: '代理 A', state: 'pending' }])
        const peer = before.peers.find(candidate => candidate.title === '代理 A')!
        reverseAttempts++
        const reverse = await inbox(worker, { action: 'send', kind: 'request', target_node_run_id: peer.node_run_id,
          ttl_seconds: 30, body: '请反向核对 48×12。' }).then(() => undefined, error => error)
        expect(reverse).toMatchObject({ code: 'RESOLUTION_NOT_AVAILABLE', details: { reason: 'coordination_cycle' } })
        const after = await inbox<Inbox>(worker, { action: 'inbox' })
        expect(after.items).toHaveLength(1)
        expect(after.items[0]).toMatchObject({ kind: 'request', source: '代理 A', state: 'pending' })
        const original = after.items[0]!
        const answer = await inbox<CoordinationItem>(worker, { action: 'reply', id: original.id,
          revision: original.revision, body: '我独立复算 25×16=400，结果一致。' })
        expect(answer).toMatchObject({ state: 'answered', reply: '我独立复算 25×16=400，结果一致。' })
        replied.resolve()
        await publish(worker, 'B：48×12=576。')
        return { outcome: 'completed', reason: '完成', next_action: null, missing: [] }
      },
    })
    const run = await session.submit()
    await expect.poll(() => status(session, run), { timeout: 8_000 }).toBe('succeeded')
    expect(session.children.sort()).toEqual(['a', 'b'])
    expect(reverseAttempts).toBe(1)
    expect(session.service.coordination!.listHuman(run, owner).items).toMatchObject([
      { kind: 'request', source: '代理 A', target: '代理 B', state: 'answered',
        reply: '我独立复算 25×16=400，结果一致。' },
    ])
    expect(registered(session, run)).toEqual(expect.arrayContaining([
      ['a', 'A：25×16=400。'], ['b', 'B：48×12=576。'],
    ]))
    const input = session.db.prepare('SELECT input_json FROM task_plans').get()?.input_json
    const contract = JSON.parse(String(input)).requirements_contract
    expect(contract.constraints).toContainEqual(expect.objectContaining({ kind: 'no_extra_agents' }))
    expect(contract.constraints).not.toContainEqual(expect.objectContaining({ kind: 'report_data_gap' }))
    expect(acceptance(session, run)).toEqual(Array(2).fill({ kind: 'chat/text_result', outcome: 'passed' }))
    expect(harness.workerErrors).toEqual([])
  } finally { requestSent.resolve(); replied.resolve(); await harness.close() }
}, 25_000)

it('T10 closes and reopens the same store, retires a pending inbox request, and runs a fresh task', async () => {
  const harness = await scenarioHarness()
  const ready = Promise.withResolvers<void>()
  const pendingCreated = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  try {
    const session = await harness.session('T10-restart', {
      title: 'T10-同库恢复',
      goal: '让两个执行代理建立一条真实待处理请求，在存储库关闭重开后检查失效处理。不联网，不读写工作区文件。',
      chatQuote: '检查失效处理',
      steps: [{ id: 'sender', title: '请求代理' }, { id: 'recipient', title: '接收代理' }],
      async work(worker) {
        if (worker.node === 'sender') {
          await ready.promise
          const peers = await inbox<Inbox>(worker, { action: 'inbox' })
          const request = await inbox<CoordinationItem>(worker, { action: 'send', kind: 'request',
            target_node_run_id: peers.peers[0]!.node_run_id, ttl_seconds: 30, body: '请核对恢复边界。' })
          expect(request.state).toBe('pending')
          pendingCreated.resolve()
        } else ready.resolve()
        await release.promise
        return { outcome: 'completed' }
      },
    })
    const oldRun = await session.submit()
    await pendingCreated.promise
    const before = session.db.prepare('SELECT id,state,reply FROM run_coordination WHERE run_id=?').all(oldRun)
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ state: 'pending', reply: null })
    const oldSource = session.db.prepare(`SELECT node_run_id,attempt,action_generation,executor_session_id
      FROM node_runs WHERE run_id=? AND node_id='sender' ORDER BY seq DESC LIMIT 1`).get(oldRun) as {
        node_run_id: string; attempt: number; action_generation: number; executor_session_id: string }
    const oldNodeRuns = session.db.prepare('SELECT node_run_id FROM node_runs WHERE run_id=? ORDER BY seq').all(oldRun)
    session.service.orchestra.commands.cancelRun({ runId: oldRun, cancelResult: 'unknown', graceMs: 30_000,
      now: new Date().toISOString() })
    expect(session.db.prepare('SELECT cancel_requested_at FROM runs WHERE run_id=?').get(oldRun)?.cancel_requested_at).not.toBeNull()
    const restartPromise = session.restartOnSameDatabase()
    release.resolve()
    const restarted = await restartPromise
    await expect.poll(() => restarted.coordination!.listHuman(oldRun, owner).items.map(item => item.state),
      { timeout: 8_000 }).toEqual(['unavailable'])
    await expect.poll(() => session.db.prepare('SELECT id,state,reply FROM run_coordination WHERE run_id=?').all(oldRun),
      { timeout: 8_000 }).toEqual([{ id: before[0]!.id, state: 'unavailable', reply: null }])
    expect(() => restarted.coordination!.call(oldSource, { action: 'inbox' })).toThrow()

    await session.readNotices()
    expect(session.db.prepare('SELECT node_run_id FROM node_runs WHERE run_id=? ORDER BY seq').all(oldRun)).toEqual(oldNodeRuns)
    session.setScenario({ title: 'T10-恢复后的新任务', goal: '计算 25 × 16 并返回结果。不联网，不读写工作区文件。',
      chatQuote: '返回结果', steps: [{ id: 'calculate', title: '新计算' }],
      async work(worker) { await publish(worker, String(25 * 16)) } })
    const newRun = await session.submit()
    await expect.poll(() => status(session, newRun), { timeout: 8_000 }).toBe('succeeded')
    expect(registered(session, newRun)).toEqual(expect.arrayContaining([['calculate', '400']]))
    expect(acceptance(session, newRun)).toEqual([{ kind: 'chat/text_result', outcome: 'passed' }])
    expect(session.db.prepare('SELECT id FROM run_coordination WHERE run_id=?').all(oldRun)).toHaveLength(1)
    expect(harness.workerErrors).toEqual([])
  } finally { release.resolve(); ready.resolve(); await harness.close() }
}, 30_000)

it('keeps a no-workspace task away from a configured Desktop project context', async () => {
  const harness = await scenarioHarness({ projectContext: true })
  try {
    const session = await harness.session('project-context-boundary', {
      title: '项目资料隔离',
      goal: '计算 4 + 5，结果返回本会话。不联网，不读写工作区文件。',
      chatQuote: '结果返回本会话',
      steps: [{ id: 'calculate', title: '会话内计算' }],
      async work(worker) {
        const [, left, right] = /计算 (\d+) \+ (\d+)/u.exec(worker.task.task_goal)!.map(Number)
        await publish(worker, String(left! + right!))
      },
    })
    const run = await session.submit()
    await expect.poll(() => status(session, run), { timeout: 6_000 }).toBe('succeeded')
    expect.soft(harness.projectRead).not.toHaveBeenCalled()
    expect.soft(harness.projectList).not.toHaveBeenCalled()
    expect.soft(harness.dispatchPrompts.join('\n')).not.toContain(harness.privateProjectText)
  } finally { await harness.close() }
}, 15_000)


it('R12g reports exact approval evidence fields rather than implicating a valid operator', () => {
  const goal='设置审批名预算审核。只有我批准后才能计算预算。'
  const snapshot=captureOrcHandoff([], 'm-current', parseOrcCommand('/orc '+goal)!)
  const constraint={id:'c1',kind:'approval_before',scope:'steps',action:'计算预算',gate_name:'预算审核',reviewer:{kind:'operator'},source_message_id:'m-current',quote:'只有我批准后'}
  const draft={proposed_brief:goal,source_message_ids:[],open_conditions:[],constraints:[constraint]}
  expect(()=>compileCommandHandoff(snapshot,draft)).toThrow('审批范围')
  try { compileCommandHandoff(snapshot,draft);throw Error('expected invalid evidence') } catch(error){expect(error).toMatchObject({details:{reason:'handoff_constraint_invalid',fields:['constraints.0.action']}})}
  expect(compileCommandHandoff(snapshot,{...draft,constraints:[{...constraint,quote:'只有我批准后才能计算预算'}]})).toMatchObject({kind:'ready'})
  const wrongReviewer={...constraint,quote:'只有我批准后才能计算预算',reviewer:{kind:'named',name:'invented'}}
  try { compileCommandHandoff(snapshot,{...draft,constraints:[wrongReviewer]});throw Error('expected invalid reviewer') } catch(error){expect(error).toMatchObject({details:{reason:'handoff_constraint_invalid',fields:['constraints.0.reviewer.name']}})}
  expect(compileCommandHandoff(snapshot,{...draft,constraints:[],open_conditions:['待补材料']})).toMatchObject({kind:'clarify',reason:'handoff_open_conditions',fields:['open_conditions']})
})


it.each(['approved','rejected'] as const)('R12h approval fanout preserves the gate and all join dependencies (%s)',async resolution=>{
  const harness=await scenarioHarness()
  try {
    const gate=await harness.session('R12h-fanout-'+resolution,{...budgetScenario,steps:[{id:'a',title:'计算剩余'},{id:'b',title:'计算比例'},{id:'join',title:'汇总核对',after:['a','b']}],
      async work(worker){
        expect(readField<unknown>(worker.prompt,'workflow_approvals=')).toMatchObject([{name:approvalName,resolution:'approved',decision_id:expect.any(String)}])
        if(worker.node==='join')expect(worker.upstream).toHaveLength(2)
        await publish(worker,worker.node==='a'?'预算剩余 2400 元':worker.node==='b'?'支出比例 76%':'预算剩余 2400 元，支出比例 76%')
      }},{hostPlanning:true})
    const run=await gate.submit()
    await expect.poll(()=>gate.nodeStates(run)).toEqual([{node_id:'gate',status:'blocked_pre'},{node_id:'a',status:'queued'},{node_id:'b',status:'queued'},{node_id:'join',status:'queued'}])
    expect(gate.children).toEqual([])
    expect(harness.dispatchPrompts).toEqual([])
    const card=gate.db.prepare("SELECT decision_id,revision,content_hash FROM decisions WHERE run_id=? AND status='pending'").get(run)!
    gate.service.orchestra.commands.resolveDecision({decisionId:String(card.decision_id),revision:Number(card.revision),contentHash:String(card.content_hash),actor:{id:owner,kind:'human'},resolution,operationId:uuidv7(),now:new Date().toISOString()})
    await expect.poll(()=>status(gate,run),{timeout:8000}).toBe(resolution==='approved'?'succeeded':'failed')
    if(resolution==='approved'){
      expect([...gate.children].sort()).toEqual(['a','b','join'])
      expect(gate.children.at(-1)).toBe('join')
      expect(registered(gate,run)).toEqual([['a','预算剩余 2400 元'],['b','支出比例 76%'],['join','预算剩余 2400 元，支出比例 76%']])
      expect(acceptance(gate,run)).toEqual(Array.from({length:3},()=>({kind:'chat/text_result',outcome:'passed'})))
    }else{expect(gate.children).toEqual([]);expect(harness.dispatchPrompts).toEqual([])}
    expect(harness.workerErrors).toEqual([])
    expect(harness.outsideTool).not.toHaveBeenCalled()
  }finally{await harness.close()}
},30000)

it('R12i source-cited task label preserves identifier digits without releasing pre-approval operands',()=>{
  const body='请创建一个仅用于合成测试的任务，名称为 T04-B 预算核对。设置名为「T04-B-Review」的人工审批。只有我批准后才能计算 10000−7600。'
  const snapshot=captureOrcHandoff([], 'm-current',parseOrcCommand('/orc '+body)!)
  const draft={proposed_brief:body,source_message_ids:[],open_conditions:[],constraints:[{id:'c1',kind:'approval_before',scope:'steps',action:'计算',gate_name:'T04-B-Review',reviewer:{kind:'operator'},source_message_id:'m-current',quote:'只有我批准后才能计算'}]}
  const result=compileCommandHandoff(snapshot,{...draft,task_title:{name:'T04-B 预算核对',source_message_id:'m-current',quote:'名称为 T04-B 预算核对'}})
  expect(result.kind).toBe('ready');if(result.kind!=='ready')throw Error('expected ready')
  expect(requestedTaskTitle(result.request.requirements_contract)).toBe('T04-B 预算核对')
  const projected=dshPlanningInput(result.request).payload
  expect(JSON.stringify(projected)).not.toContain('10000');expect(JSON.stringify(projected)).not.toContain('7600');expect(JSON.stringify(projected)).not.toContain('task_title')
  for(const task_title of [{name:'invented',source_message_id:'m-current',quote:'名称为 T04-B 预算核对'},{name:'T04-B 预算核对',source_message_id:'other',quote:'名称为 T04-B 预算核对'},42,undefined]){
    const other=compileCommandHandoff(snapshot,{...draft,task_title});expect(other.kind).toBe('ready');if(other.kind!=='ready')throw Error('expected ready')
    expect(other.request.requirements_contract.handoff?.task_title).toBeUndefined();expect(other.request.requirements_contract.constraints).toEqual(result.request.requirements_contract.constraints);expect(other.request.requirements_contract.start_policy).toBe(result.request.requirements_contract.start_policy)
  }
  const held={...draft,plan_only:true,task_title:{name:'T04-B 预算核对',source_message_id:'m-current',quote:'名称为 T04-B 预算核对'}}
  const correction=commandHandoffCorrection({...held,proposed_brief:'x'.repeat(2001)})!;expect(correction).toBeDefined();expect(()=>assertHandoffCorrectionBinding({...held,task_title:{...held.task_title,name:'different'}},correction.binding)).toThrow();expect(()=>assertHandoffCorrectionBinding(held,correction.binding)).not.toThrow()
})

// The live receipt stores only the presence of a pin, not its raw value. These
// are adversarial same-class fixtures, not reconstructed model output.
it('R12r gate and task labels cannot become a fixed workflow; uncertain reuse remains a reviewed draft',()=>{
  const body='请创建一个仅用于合成测试的任务，名称为 T04-B 预算核对。请先设置一个必须由人审阅的门，名称为 T04-B-Review；门通过前不得进行任何计算。门通过后，计算 10000−7600 及其占 10000 的比例。'
  const snapshot=captureOrcHandoff([], 'm-current',parseOrcCommand('/orc '+body)!)
  const raw={proposed_brief:body,source_message_ids:[],open_conditions:[],constraints:[{id:'c1',kind:'approval_before',scope:'steps',action:'计算',gate_name:'T04-B-Review',reviewer:{kind:'operator'},source_message_id:'m-current',quote:'门通过前不得进行任何计算'}]}
  const clean=compileCommandHandoff(snapshot,raw)
  expect(clean).toMatchObject({kind:'ready',request:{requirements_contract:{start_policy:'immediate'}}})
  for(const name of ['T04-B 预算核对','T04-B-Review']){
    const workflow={name,quote:'名称为 '+name,source_message_id:'m-current'}
    const result=compileCommandHandoff(snapshot,{...raw,workflow})
    expect(result.kind).toBe('ready');if(result.kind!=='ready')throw Error('expected ready')
    expect(result.request).not.toHaveProperty('workflow');expect(result.request).not.toHaveProperty('workflow_id')
    expect(result.request.requirements_contract).toMatchObject({start_policy:'plan_only',workflow_references:[workflow],constraints:[{kind:'approval_before',gate_name:'T04-B-Review'}]})
    expect(JSON.stringify(dshPlanningInput(result.request).payload)).not.toContain('10000')
    expect(JSON.stringify(dshPlanningInput(result.request).payload)).not.toContain('workflow_references')
    expect(()=>compileCommandHandoff(snapshot,{...raw,workflow:{...workflow,source_message_id:'forged'}})).toThrow()
  }
  expect(()=>compileCommandHandoff(snapshot,{...raw,workflow_id:'invented'})).toThrow()
})

// A self-contained /orc uses its own exact source, not unrelated past grants.
// Keep review for incomplete context; only explicit current-ID selection plus
// exact current text and fully available history is independent.
it('plain /orc selects relevant context without compulsory options or inherited authorization',()=>{
 const prior={type:'user/message',data:{id:'past',role:'user',source:{kind:'user',rpcId:'rpc-past'},content:[{type:'text',text:'此前任务允许修改 A.txt'}]}}
 const goal='只整理本条消息中的清单，不修改文件'
 const snapshot=captureOrcHandoff([prior],'current',parseOrcCommand('/orc '+goal)!)
 const raw={proposed_brief:goal,source_message_ids:['current'],constraints:[],open_conditions:[]}
 const standalone=compileCommandHandoff(snapshot,raw)
 expect(standalone).toMatchObject({kind:'ready',request:{goal,requirements_contract:{sources:[{message_id:'current',text:goal}],handoff:{references:[],omitted:0,non_text:0}}}})
 const contextual=compileCommandHandoff(snapshot,{...raw,source_message_ids:['past']})
 expect(contextual).toMatchObject({kind:'ready',request:{requirements_contract:{handoff:{references:[{message_id:'past'}]}}}})
 const incomplete=compileCommandHandoff({...snapshot,omitted:1},raw)
 expect(incomplete).toMatchObject({kind:'ready',request:{requirements_contract:{handoff:{omitted:2}}}})
 const preview=compileCommandHandoff(snapshot,{...raw,plan_only:true})
 expect(preview).toMatchObject({kind:'ready',request:{requirements_contract:{start_policy:'plan_only'}}})
})

it('explains a blocked profile upgrade in the source receipt and preserves uncertain replay status', () => {
  const notice = describeChatError({state:'error', code:'SERVICE_UNAVAILABLE', retryable:true, reason:'legacy_cutover_pending',
    diagnostic:{request_key:'production-request',phase:'profile',code:'SERVICE_UNAVAILABLE',validation_fields:[],
      reason:'legacy_cutover_pending',run_state:'check_receipt',persistence:'journal'}},'start')
  expect(notice.heading).toContain('旧任务结算')
  expect(notice.body).toContain('全局任务中心')
  expect(notice.body).toContain('原回执')
  expect(notice.body).toContain('production-request')
})
