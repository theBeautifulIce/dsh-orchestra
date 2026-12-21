import { createHmac } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type Agent } from '@deepseek-ai/dsh-agent'
import { acquireDbLock } from '../../src/infra/lock.ts'
import { expect, it, vi } from 'vitest'
import { serveOrchestra, type serveDshOrchestra, type TaskPlanProposal, type TaskPlanningOptions } from '../../src/index.ts'
import { createLocalSourceResourceRouter } from '../../src/service/local-execution-resources.ts'
import { evaluateTaskPlanQuality } from '../../src/service/task-planning.ts'
import { compileEngineV2Contract } from '../../src/core/engine-v2-contract.ts'
import { createExplicitFormPreparation } from '../../src/core/explicit-form-intake.ts'
import { intakeKeys } from '../../src/service/chat-admission.ts'
import { interruptedCommand } from '../../src/service/chat-intake-recovery.ts'
import { canResumeIntake, claimIntake, restoreInterruptedIntakes } from '../../src/service/chat-intake.ts'
import { beginPlanningProgress } from '../../src/service/chat-planning-progress.ts'
import { captureOrcHandoff, parseOrcCommand, requiresHandoffReview, handoffContextPages, narrowHandoffSnapshot } from '../../src/core/command-handoff.ts'
import { OrchError } from '../../src/core/errors.ts'
import { canonicalJson, sha256Hex } from '../../src/core/canonical.ts'
import { decisionId, uuidv7 } from '../../src/core/ids.ts'
import { BridgeClient } from '../../src/executor/bridge.ts'
import { ReadOnlyToolRunner, ToolRegistry } from '../../src/executor/tools.ts'
import { appendEvent, appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { openDecision } from '../../src/service/commands/decisions.ts'
import { openOrdinaryRecoveryDecision, recordOrdinaryHostStop } from '../../src/service/decision/ordinary-recovery.ts'
import { transitionNode } from '../../src/service/commands/node-state.ts'
import { desktopModelCatalog, installConfiguredLocalDshHost, localDshHostConfig } from '../../src/service/local-dsh-host.ts'
import { planningTimeoutDefaults } from '../../src/service/planning-settings.ts'
import { registerRunArtifact } from '../../src/service/artifact-store.ts'
import { textTarget } from '../../src/service/text-result.ts'
import type { ChatArtifactLink } from '../../src/core/receipt-location.ts'
import { createDeliveryReviewHost } from '../../src/service/delivery-review.ts'
import { recordArtifactPublication } from '../../src/service/artifact-completion.ts'
import { applyRunAcceptance } from '../../src/service/commands/run-acceptance.ts'
import { formatChatApproval } from '../../src/core/chat-approval-text.ts'
import { chatSemanticFixture } from '../fixtures/chat-semantic-model.ts'
import type { SemanticInput } from '../fixtures/legacy-admission/semantic-admission.ts'
import { compileCommandHandoff } from '../../src/service/command-handoff.ts'
import { readFileSync as readOrcTestJournal } from 'node:fs'
import type { HandoffSnapshot } from '../../src/core/command-handoff.ts'
import { reportChatRun } from '../../src/service/chat-task-receipts.ts'

function reportFixtureChatRun(db: Parameters<typeof reportChatRun>[0], runId: string, key: string) {
  const origin = db.raw.prepare('SELECT p.created_by,c.source_scope FROM chat_task_receipts c JOIN task_plans p USING(plan_id) JOIN start_run_operations o ON p.launch_operation_id=o.operation_id WHERE o.run_id=?').get(runId)
  if (!origin) throw new Error('missing fixture receipt')
  reportChatRun(db, String(origin.created_by), String(origin.source_scope), runId, key)
}
import { installNativeChat } from '../../src/service/chat-native.ts'
import { createNativeCommandSettings } from '../../src/service/native-command-settings.ts'

type Message = Parameters<Agent['followup']>[0]
type Definition = Parameters<Context['tools']['register']>[0]
type Activation = NonNullable<Parameters<Context['tools']['register']>[1]>
type Guard = Parameters<Context['tools']['guard']>[0]
type Service = Awaited<ReturnType<typeof serveDshOrchestra>>

async function fixture(options: { inventory?: () => Promise<undefined>; delayedWriter?: boolean; profile?: string; version?: string; enabled?: false | 'desktop'; host?: string;
  nativeFileReader?: (ref:{attachmentId:string;name:string;bytes:number},signal:AbortSignal)=>AsyncIterable<Uint8Array>;
  interpret?: (input: SemanticInput) => unknown | Promise<unknown>;
  routing?: { enabled: boolean; ready?: () => Promise<void> }; reportRequirements?: string[]; planningError?: OrchError; dispatchPlans?: boolean; approvalPolicy?: 'ask' | 'never';
  handoff?: (snapshot: HandoffSnapshot) => unknown | Promise<unknown> } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'orchestra-native-chat-'))
  const ctx = new Context()
  if (options.inventory) ctx.provide('orchestraReadonlyCommands', options.inventory)
  if(options.nativeFileReader)ctx.provide('attachments',{readFileStream:options.nativeFileReader})
  const commandNames: string[] = []
  ctx.provide('commands', { list: () => commandNames.map(name => ({ name, description: '已有命令' })) })
  ctx.provide('skills', { list: async () => [] })
  const agents = new Map<string, Agent>()
  const conversations = new Map<string, string[]>()
  const routes: string[] = []
  const notices: Array<{ sessionId: string; message: Message; target: 'nextTurn' | 'nextStep' | 'direct' }> = []
  let tool: Definition | undefined
  let activation: Activation | undefined
  let guard: Guard | undefined
  let prompt: ((context: { agent: Agent }) => string) | undefined
  let deny = false
  let badPlan = false
  let plannerUnavailable = false
  const secret = 'fixture-ledger-secret'
  let profileService: Service | undefined
  let profileSecret: string | undefined
  const approval = vi.fn(async (_request: { agent: Agent; toolName: string; callId: string; reason: string; signal: AbortSignal }) =>
    deny ? 'rejected' : 'allowed-once')
  const services = new Map<string, Service>()
  const serviceDbFiles = new Map<string, string>()
  const spawn = vi.fn()
  const registry = new ToolRegistry()
  const planner = vi.fn(async ({ goal, workflows }: Parameters<NonNullable<Parameters<typeof serveOrchestra>[0]['planning']>['propose']>[0]): Promise<TaskPlanProposal> => {
    if (options.planningError) throw options.planningError
    if (plannerUnavailable) throw new Error('fake unavailable host')
    const workflow = workflows[0]!
    return {
      title: goal.slice(0, 40), workflow_id: workflow.workflowId, workflow_version: workflow.version,
      steps: [{ node_id: 'draft', description: '整理报告', goal_ids: ['goal'], depends_on: [], tools: [], complexity: 'routine', model_reason: '整理文字' }],
      deliverables: (options.reportRequirements ?? ['report.md']).map((fileName) => ({
        title: fileName, node_id: 'draft', goal_ids: ['goal'],
        acceptance: { kind: 'artifact', file_name: fileName, minimum_bytes: 8 },
      })),
      risks: badPlan ? [{ severity: 'high', description: '涉及影响', mitigation: '需要调整', node_id: 'draft' }] : [],
    }
  })
  const workflowGenerator = vi.fn(async () => ({
    name: '整理报告', nodes: [{ node_id: 'start', type: 'trigger' }, { node_id: 'draft', type: 'agent', title: '整理报告' }],
    edges: [{ from: 'start', to: 'draft' }],
  }))
  ctx.provide('agents', { get: (id: string) => agents.get(id), list: () => [...agents.values()] })
  const controllerPackage = join(directory, 'node_modules', '@deepseek-ai', 'dsh-api-session-controller')
  await mkdir(controllerPackage, { recursive: true })
  await writeFile(join(controllerPackage, 'package.json'), JSON.stringify({ version: options.version ?? '0.2.2-rc.5' }))
  ctx.provide('profileContext', { name: options.profile ?? 'desktop', dir: directory, installAnchor: join(directory, 'package.json') })
  ctx.provide('webServer', { host: options.host ?? '127.0.0.1' })
  // The legacy fixture functions are only deterministic model doubles for
  // existing constraint/notification tests. No legacy admission is installed.
  const interpret = vi.fn(options.interpret ?? chatSemanticFixture)
  const handoff = vi.fn(async (snapshot: HandoffSnapshot) => {
    if (options.handoff) return options.handoff(snapshot)
    const raw = await interpret({ current: snapshot.current, explicit: true }) as {
      constraints?: unknown[]; missing?: string[]; workflow?: unknown; kind?: string; timing?: string
    }
    return { proposed_brief: snapshot.current.text, source_message_ids: [snapshot.current.message_id], constraints: raw.constraints ?? [],
      open_conditions: raw.missing?.map(x => '请补充 ' + x) ?? [], ...(raw.timing==='plan_only'||raw.timing==='held'?{plan_only:true}:{}), ...(raw.workflow ? { workflow: raw.workflow } : {}) }
  })
  ctx.provide('llm', { async prepareCall(config: object) {
    return { config, async *stream(request: { messages: Array<{ content: Array<{ text: string }> }>; tools: unknown[] }) {
      expect(request.tools).toEqual([])
      const raw = await handoff(JSON.parse(request.messages[0]!.content[0]!.text))
      yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(raw) } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  } })
  ctx.provide('tools', {
    register(definition: Definition, options: Activation) { tool = definition; activation = options },
    guard(check: Guard) { guard = check },
  })
  ctx.provide('systemPrompt', { section(section: { text: typeof prompt }) { prompt = section.text } })
  const flush = vi.fn(async () => true)
  ctx.provide('sessions', { flush })
  ctx.provide('approval', { request: approval, overrideOf: () => options.approvalPolicy })
  let registeredFetch:((request:Request)=>Promise<Response>)|undefined
  ctx.provide('connection', { fetch: { register({ path,fetch }: { path:string;fetch:(request:Request)=>Promise<Response> }) { registeredFetch=fetch;routes.push(path) } } })
  ctx.provide('credentials', { modifyRecord: async () => ({ kind: 'grant', payload: 'a'.repeat(64) }) })
  ctx.provide('workspaceRegistry', {
    get: (id: string) => conversations.has(id) ? { id, path: directory, sessionIds: conversations.get(id)! } : undefined,
    list: () => [...conversations].map(([id, sessionIds]) => ({ id, path: directory, sessionIds })),
    archivedSessionIds: [],
  })
  ctx.provide('sessionController', {
    resolveAgent: async (id: string) => ({ agent: agents.get(id) }),
    modelCatalog: async () => ({ default: { provider: 'fixture', model: 'model' }, groups: [{ id: 'fixture', models: [{ id: 'model' }] }] }),
  })
  const serviceOrigins = new Map<string, Parameters<typeof serveOrchestra>[0]['localLedgerOrigin']>()
  const openService = async (sessionId: string, dbFile: string, localLedgerOrigin = serviceOrigins.get(sessionId)) => {
    const core = await serveOrchestra({
      dbFile, secret, localLedgerOrigin, phase: 'S6', asOfSeq: () => 0, listEvents: () => [], listTasks: () => [],
      appendLedgerEvent: () => { throw new Error('Unexpected raw ledger write') },
      planning: { propose: planner, workflowGenerator },
      ...(options.dispatchPlans && { executor: {
        registry,
        runner: new ReadOnlyToolRunner(registry, {
          readonlyAvailable: () => true, run: async () => { throw new Error('Unexpected tool call') },
        }, directory),
        bridge: new BridgeClient({
          async request(method, params) {
            if (method === 'executor.spawn') spawn(params)
            throw new OrchError('FORBIDDEN', 'Fixture does not start real DSH executors')
          },
          async *listen() {},
        }),
      } }),
    })
    const service: Service = { ...core, pendingNativeApprovals: () => [] }
    services.set(sessionId, service)
    serviceDbFiles.set(sessionId, dbFile)
    serviceOrigins.set(sessionId, localLedgerOrigin)
    return service
  }
  // This boundary replaces only the model/executor peers. Desktop still owns
  // the actual profile writer, activation, source registration and auth ports.
  // Unlike V1, a shared engine has NO implicit parent Agent at service startup.
  const proposeProfile: TaskPlanningOptions['propose'] = async input => {
    expect(input.engine_v2_contract).toBe(true)
    expect(input.source_fragments?.length).toBeGreaterThan(0)
    const { steps, risks, ...rest } = await planner(input)
    // The deterministic provider stub emits V2 IR, not persisted plan prose.
    // Default to the whole request for a single agent. Independent branches cite their own input.
    // A fixture risk denotes a real unresolved condition, never a host grant.
    return { ...rest, steps: steps.map(({ description: _description, depends_on: _dependencies, source_fragment_ids: refs, ...step }) => ({
      ...step, source_fragment_ids: refs ?? input.source_fragments!.map(({ id }) => id),
    })), open_conditions: risks.map(({ description, mitigation, node_id }) => ({
      description, required_resolution: mitigation, ...(node_id !== undefined && { node_id }),
    })) }
  }
  const serve = vi.fn<typeof serveDshOrchestra>(async ({ dsh, dshPlanner: _dshPlanner, tools: _tools, ...ports }) => {
    // Assert the production ownership contract instead of selecting an arbitrary
    // session or quietly starting a legacy service to make assertions pass.
    expect(ports.localProfileAuthority).toBeDefined()
    expect(ports.localLedgerOrigin).toBeUndefined()
    expect(ports.initializeLocalProfile).toBeTypeOf('function')
    expect(ports.localSourceResources).toBeTypeOf('function')
    expect(dsh.parentForNode('fixture-unbound-node')).toBeUndefined()
    expect(profileService).toBeUndefined()
    let routeSource: ReturnType<typeof createLocalSourceResourceRouter> | undefined
    const scopedResources = (scope: string) => {
      if (!routeSource) throw new Error('Profile fixture source routing is not initialized')
      return routeSource(scope)
    }
    const planning = { propose: proposeProfile, workflowGenerator }
    if (options.delayedWriter) {
      const release = await acquireDbLock(ports.dbFile)
      setTimeout(() => { void release() }, 650)
    }
    const core = await serveOrchestra({
      ...ports, planning,
      initializeHost(host) {
        routeSource = createLocalSourceResourceRouter(host.orchestra.db, ports.localSourceResources!)
        ports.initializeHost?.(host)
      },
      sourcePlanning(scope) {
        const resources = scopedResources(scope)
        return { resources, createOptions: () => ({ ...planning, localSourceScope: () => scope,
          assertCurrentSource() {
            if (scopedResources(scope) !== resources) throw new OrchError('FORBIDDEN', 'Fixture source generation changed')
          },
        }) }
      },
    })
    profileSecret = ports.secret
    profileService = { ...core, pendingNativeApprovals: () => [] }
    return profileService
  })
  const profileScopeFor = (sessionId: string): string | undefined => {
    if (!profileService) return undefined
    const rows = profileService.orchestra.db.raw.prepare('SELECT source_scope FROM local_execution_sources WHERE source_session_id=?').all(sessionId)
    if (rows.length > 1) throw new Error('Ambiguous profile fixture source: ' + sessionId)
    return rows[0]?.source_scope as string | undefined
  }
  // A lookup by source is a read of the shared writer, NOT a per-session service.
  const serviceForSession = (sessionId: string): Service | undefined =>
    profileService ? (profileScopeFor(sessionId) ? profileService : undefined) : services.get(sessionId)
  const planningForSession = (sessionId: string) => {
    const service = serviceForSession(sessionId)
    if (!service) throw new Error('Missing registered fixture source: ' + sessionId)
    return profileService ? service.planningForSource!(profileScopeFor(sessionId)!) : service.planning
  }
  const plugin = ctx.plugin((host) => {
    if (!options.routing) {
      installConfiguredLocalDshHost(host, localDshHostConfig.parse({
        local: { enabled: options.enabled ?? 'desktop', dataDirectory: directory },
      }).local, serve)
      return
    }
    const stop = new AbortController()
    host.effect(() => async () => {
      stop.abort()
      await Promise.all([...services.values()].map((service) => service.close()))
    }, 'test routing services')
    host.inject(['agents', 'sessions', 'tools', 'systemPrompt'], (ready) => {
      installNativeChat(ready, {
        operator: 'local-dsh:fixture', signal: stop.signal,
        bindingFor(agent) {
          const sessionId = agent.session.id
          if (agents.get(sessionId) !== agent || agent.session.header.origin === 'subagent') return
          const workspaceId = [...conversations].find(([, ids]) => ids.includes(sessionId))?.[0]
          if (workspaceId) return { identity: workspaceId + '/' + sessionId, workspaceId, sessionId }
        },
        hasService: ({ sessionId }) => services.has(sessionId),
        assertNewIntakeAllowed: options.routing?.ready, waitForExistingIntake: options.routing?.ready,
        async serviceFor({ sessionId }) { return services.get(sessionId) ?? openService(sessionId, join(directory, sessionId + '.sqlite')) },
        async handoff(snapshot, _agent, _signal, current) {
          const raw=await handoff(snapshot);current();return compileCommandHandoff(snapshot,raw)
        },
      })
    })
  })
  await plugin.await()
  if ((options.profile ?? 'desktop') === 'desktop' && options.version === undefined && options.enabled !== false) {
    await expect.poll(() => Boolean(tool)).toBe(true)
  }

  function session(workspace: string, sessionId: string, header: Record<string, unknown> = {}) {
    const events: Array<{ type: string; data: unknown; seq?: number }> = []
    const nextTurn: Message[] = []
    const nextStep: Message[] = []
    const signal = new AbortController()
    let turn = 0
    const agent = {
      ctx, id: sessionId, status: 'running', model: { current: () => ({ provider: 'fixture', model: 'model' }) },
      inbox: { nextTurn, nextStep },
      session: { id: sessionId, header: { cwd: directory, ...header }, snapshotEvents: () => [...events],
        append(type: string, data: unknown) {
          const event = { type, data: structuredClone(data), seq: events.length + 1 }
          events.push(event)
          // Run notifications are independent of synchronous command
          // receipts and checkpoints. All three stay in the session events.
          const src = (data as Message).source as { form?: string; admission?: boolean }
          if (type === 'user/message' && src.form === 'notice' && !src.admission)
            notices.push({sessionId, message: event.data as Message, target: 'direct'})
          return event
        },
      },
      followup(message: Message) {
        const recorded = structuredClone(message)
        nextTurn.push(recorded)
        events.push({ type: 'agent/inbox/spliced', data: { target: 'nextTurn', inserted: [recorded] } })
        notices.push({ sessionId, message: recorded, target: 'nextTurn' })
        agentEvents(ctx, agent).emit('agent/inbox/inserted', { message: recorded })
      },
      steer(message: Message) {
        const recorded = structuredClone(message)
        nextStep.push(recorded)
        events.push({ type: 'agent/inbox/spliced', data: { target: 'nextStep', inserted: [recorded] } })
        notices.push({ sessionId, message: recorded, target: 'nextStep' })
        agentEvents(ctx, agent).emit('agent/inbox/inserted', { message: recorded })
      },
    } as unknown as Agent
    agents.set(sessionId, agent)
    conversations.set(workspace, [...new Set([...(conversations.get(workspace) ?? []), sessionId])])
    async function admitMany(messages: Message[], newInbox = true, advance = true) {
      const dispatch = agentEvents(ctx, agent)
      for (const message of messages) {
        if (newInbox) dispatch.emit('agent/inbox/inserted', { message })
        else {
          for (const queue of [nextTurn, nextStep]) {
            const queued = queue.findIndex(({ id }) => id === message.id)
            if (queued !== -1) queue.splice(queued, 1)
          }
        }
        dispatch.emit('agent/inbox/claimed', { message, turn: advance ? turn + 1 : turn })
      }
      if (advance) turn++
      const claimed = structuredClone(messages)
      const decision = await dispatch.waterfall('agent/pre-step', { messages: claimed, turn, step: advance ? 0 : 1,
        signal: signal.signal, modelSelection: { provider: 'fixture', model: 'model' } },
      async () => ({ kind: 'enter', messages: claimed }))
      if (decision.kind === 'enter') for (const entry of decision.messages) events.push({ type: 'user/message', data: entry })
      return decision
    }
    const admit = (message: Message, newInbox = true, advance = true) => admitMany([message], newInbox, advance)
    async function admitClosed(message: Message) {
      const start = events.length
      const decision = await admit(message)
      expect(decision).toEqual({ kind: 'reject' })
      const messages = events.slice(start).filter(e => e.type === 'user/message')
        .map(e => e.data as Message).filter(m => (m.source as { form?: string }).form !== 'intake_progress')
      expect(messages).toMatchObject([message, { source: { form: 'notice', directReceipt: true, admission: true } }])
      return { ...decision, messages }
    }
    async function invoke(input: object = { action: 'start' }) {
      const execution = { agent, callId: 'call', signal: signal.signal } as Parameters<Definition['execute']>[1]
      return await tool!.execute(input, execution) as { text: string; summary: string; preview: string }
    }
    async function call(input: object = { action: 'start' }) {
      return JSON.parse((await invoke(input)).text)
    }
    async function render(input: object = { action: 'start' }) {
      return tool!.output.render(input, await invoke(input))
    }
    const checkTool = (name: string, parent?: symbol) => guard?.({ agent, name, signal: signal.signal, parent } as Parameters<Guard>[0])
    return { agent, admit, admitClosed, admitMany, invoke, call, render, signal, checkTool, nextTurn, nextStep, events, dispatch: agentEvents(ctx, agent) }
  }
  async function inspect(body?:unknown,extra:Record<string,string>={},suffix='') {
    const headers={host:'127.0.0.1:3210','x-orchestra-request':'1','content-type':'application/json',...extra}
    return registeredFetch!(new Request('http://127.0.0.1:3210/api/orchestra.request?scope=plugin-diagnostics&path=/v1/settings/run-diagnostics'+suffix,{
      method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,
    }))
  }
  async function panel(sessionId:string,body?:unknown,workspaceId='work') {
    const path=body?'/v1/task-plans/answer':'/v1/task-plans/progress'
    const query=new URLSearchParams({workspaceId,sessionId,path})
    return registeredFetch!(new Request('http://127.0.0.1:3210/api/orchestra.request?'+query,{
      method:body?'POST':'GET',headers:{host:'127.0.0.1:3210','x-orchestra-request':'1','content-type':'application/json'},
      body:body?JSON.stringify(body):undefined,
    }))
  }
  return { panel, inspect, session, serve, services, serviceForSession, planningForSession, profileScopeFor, planner, workflowGenerator, routes, approval, notices, spawn, interpret, handoff, flush, directory, commandNames,
    get profileService() { return profileService },
    async restart(sessionId: string) {
      const prior = services.get(sessionId)
      if (!prior) throw new Error('No service to restart for session ' + sessionId)
      await prior.close()
      return await openService(sessionId, serviceDbFiles.get(sessionId)!)
    },
    registered: () => ({ activation: activation!, prompt: prompt!, tool: tool! }),
    deny: (value: boolean) => { deny = value }, badPlan: (value: boolean) => { badPlan = value },
    plannerUnavailable: (value: boolean) => { plannerUnavailable = value },
    async close() { await plugin.dispose(); await rm(directory, { recursive: true, force: true }) },
    get secret() { return profileSecret ?? secret },
  }
}

function user(text: string, options: { id?: string; source?: object } = {}): Message {
  return { id: options.id ?? uuidv7(), role: 'user', source: options.source ?? { kind: 'user', rpcId: uuidv7() },
    content: [{ type: 'text', text }] } as unknown as Message
}

function count(service: Service, table: 'tasks' | 'workflows' | 'task_plans' | 'runs' | 'chat_task_receipts') {
  return service.orchestra.db.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n
}

it.each(['quality','provider'] as const)('failed command retains its evidence; ordinary supplementation cannot start; fresh /orc uses cited context (%s)',async failure=>{
  const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.context.map(m=>m.text).concat(snapshot.current.text).join('\n').replace('/orc ',''),source_message_ids:snapshot.context.map(m=>m.message_id),constraints:[],open_conditions:[]})})
  try{
    const human=test.session('work','continuous-admission')
    const original=user('/orc 整理周报并交付报告')
    if(failure==='quality')test.badPlan(true);else test.plannerUnavailable(true)
    await human.admit(original)
    expect(await human.call()).toMatchObject({state:failure==='quality'?'quality_blocked':'error'})
    const service=test.serviceForSession('continuous-admission')!
    expect(count(service,'runs')).toBe(0)
    const observed=service.orchestra.db.raw.prepare("SELECT payload_redacted FROM events WHERE type='chat.planning_observation' ORDER BY seq").all().map(r=>JSON.parse(String(r.payload_redacted)) as Record<string,unknown>)
    const journal=service.orchestra.db.raw.prepare('SELECT request_key,scope FROM chat_planning_progress').get()!
    expect(observed[0]).toMatchObject({event:'trace_started',request_key:journal.request_key,source_scope:journal.scope})
    expect(observed.at(-1)).toMatchObject({event:'trace_closed',recording_failures:0})
    expect(observed.filter(r=>r.event==='call_started'&&r.kind==='stage').length).toBeGreaterThan(0)
    test.badPlan(false);test.plannerUnavailable(false)
    const supplement=user('补充：合并重复项，范围为最近24小时')
    await human.admit(supplement)
    expect(await human.call()).toMatchObject({state:'error',code:'CONFIRMATION_REQUIRED'})
    expect(count(service,'runs')).toBe(0)
    await human.admit(user('/orc 开始做吧'))
    expect(await human.call()).toMatchObject({state:'started'})
    expect(test.planner.mock.calls.at(-1)?.[0].goal).toContain('最近24小时')
    expect(test.approval).toHaveBeenCalledOnce()
    expect(count(service,'runs')).toBe(1)
  }finally{await test.close()}
})

it('applies a captured budget to native chat, including the aggregate deadline, without orphaning work', async () => {
  const test = await fixture()
  const originalPlan = test.planner.getMockImplementation()!
  const originalWorkflow = test.workflowGenerator.getMockImplementation()!
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理第一份办公室事项报告'))
    expect(await human.call()).toMatchObject({ state: 'started' })
    const service = test.serviceForSession('parent')!
    const settings = service.planningSettings!
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    let entered!: () => void
    let started = new Promise<void>((resolve) => { entered = resolve })
    test.planner.mockImplementationOnce(async () => {
      entered()
      return new Promise<never>(() => {})
    })
    const oldRequest = human.admit(user('/orc 整理第二份办公室事项报告'))
    await started
    settings.save({ operation_id: uuidv7(), expected_revision: 0, values: {
      ...planningTimeoutDefaults, task_seconds: 160, stage_seconds: 180, request_seconds: 200,
    } }, 'settings-owner', new Date().toISOString())
    await vi.advanceTimersByTimeAsync(30_000)
    await oldRequest
    expect(await human.call()).toMatchObject({ state: 'error', code: 'OPERATION_TIMEOUT' })

    started = new Promise<void>((resolve) => { entered = resolve })
    test.planner.mockImplementationOnce(async (input) => {
      entered()
      await delay(135_000)
      return originalPlan(input)
    })
    const extendedRequest = human.admit(user('/orc 整理第三份办公室事项报告'))
    await started
    await vi.advanceTimersByTimeAsync(135_000)
    await extendedRequest
    expect(await human.call()).toMatchObject({ state: 'started' })

    settings.save({ operation_id: uuidv7(), expected_revision: 1, values: {
      ...planningTimeoutDefaults, task_seconds: 75, stage_seconds: 80, request_seconds: 100,
    } }, 'settings-owner', new Date().toISOString())
    started = new Promise<void>((resolve) => { entered = resolve })
    test.workflowGenerator.mockImplementationOnce(async () => {
      entered()
      await delay(60_000)
      return originalWorkflow()
    })
    test.planner.mockImplementationOnce(async (input) => {
      await delay(60_000)
      return originalPlan(input)
    })
    const aggregate = human.admit(user('/orc 整理第四份办公室事项报告'))
    await started
    await vi.advanceTimersByTimeAsync(100_000)
    await aggregate
    expect(await human.call()).toMatchObject({ state: 'error', code: 'OPERATION_TIMEOUT' })
    await vi.advanceTimersByTimeAsync(21_000)
    for (const table of ['tasks', 'workflows', 'task_plans', 'runs', 'chat_task_receipts'] as const) {
      expect(count(service, table)).toBe(2)
    }
  } finally {
    vi.useRealTimers()
    await test.close()
  }
})

it('cancels native admission during planning without creating records or launching work', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const planned = Promise.withResolvers<void>()
    test.planner.mockImplementationOnce(async () => {
      planned.resolve()
      return new Promise<never>(() => {})
    })
    const admission = human.admit(user('/orc 整理一份待取消的办公报告'))
    await planned.promise
    const progressService=test.serviceForSession('parent')!
    const inProgress=progressService.orchestra.db.raw.prepare('SELECT actor,stage,title FROM chat_planning_progress').get()!
    expect(inProgress.stage).toBe('planning')
    expect(inProgress.title).toContain('待取消')
    expect(test.planningForSession('parent').progress(String(inProgress.actor)).items).toHaveLength(1)
    expect(test.planningForSession('parent').progress('another-operator').items).toEqual([])
    human.signal.abort(new DOMException('operator cancelled', 'AbortError'))
    await expect(admission).rejects.toMatchObject({ name: 'AbortError' })
    const service = test.serviceForSession('parent')!
    expect(service.orchestra.db.raw.prepare('SELECT stage FROM chat_planning_progress').get()?.stage).toBe('cancelled')
    for (const table of ['tasks', 'workflows', 'task_plans', 'runs', 'chat_task_receipts'] as const) {
      expect(count(service, table)).toBe(0)
    }
  } finally { await test.close() }
})

it('waits for the profile writer even after acquiring the cutover lock', async () => {
  const test = await fixture({ delayedWriter: true })
  try {
    await expect.poll(() => Boolean(test.profileService), { timeout: 5000 }).toBe(true)
    const session = test.session('work', 'delayed-writer')
    await session.admit(user('/orc 整理当前记录'))
    expect(await session.call()).toMatchObject({ state: 'started' })
    expect(test.serve).toHaveBeenCalledOnce()
    expect(count(test.profileService!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it('binds ordinary native conversation, live owner input and one durable run per message', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const child = test.session('work', 'child', { origin: 'subagent', parentSession: 'parent' })
    const other = test.session('other', 'other')
    expect(test.routes).toHaveLength(1)
    expect(test.registered().prompt({ agent: human.agent })).toContain('Only a fresh authenticated /orc command')
    expect(test.registered().prompt({ agent: child.agent })).toBe('')
    const eligible = (agent: Agent) => test.registered().activation.when!({ agent, modelSelection: { provider: 'fixture', model: 'model' },
      signal: new AbortController().signal })
    expect(eligible(human.agent)).toBe(true)
    expect(eligible(child.agent)).toBe(false)
    // C01：普通问答不再被整轮自动接管锁住工具，读取与检索交给宿主自己的工具授权。
    await human.admit(user('你好'))
    expect(human.checkTool('read')).toBeUndefined()
    expect(human.checkTool('ask_user_question')).toBeUndefined()
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'CONFIRMATION_REQUIRED' })
    await human.admit(user('什么是并发调度？'))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'CONFIRMATION_REQUIRED' })
    for (const consultation of [
      '并行生成几份报告，这个思路可行吗？',
      '分别统计收入和退款再汇总成表格，这样做对吗？',
      '只写报告的话，要采用什么结构？',
      '分别核对收入和退款，再写总结，是指哪两个步骤？',
      '只生成报告是默认行为吗？',
      '只生成一张表格，你能做到吗？我只是想了解能力。',
      '分别统计并生成报告：我们只是讨论，不实际做。',
    ]) {
      const message = user(consultation)
      expect(await human.admit(message)).toMatchObject({ kind: 'enter', messages: [message] })
    }
    expect(test.serve).not.toHaveBeenCalled()
    expect(test.planner).not.toHaveBeenCalled()
    const assigned = user('/orc 整理一份办公室事项并交付 Markdown 报告')
    await human.admit(assigned, false)
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await human.admit(user('/orc 把事项整理成报告', { source: { kind: 'user', rpcId: uuidv7(), principal: { kind: 'guest' } } }))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await human.admit(user('/orc 把事项整理成报告', { source: { kind: 'retry', rpcId: uuidv7() } }))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await child.admit(assigned)
    await expect(child.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await human.admit(user('/orc 把事项整理成报告', { source: { kind: 'chess-context' } }))
    expect(human.checkTool('read')).toBeUndefined()
    const ordinary = user('请帮我处理一下')
    expect(await human.admit(ordinary)).toEqual({kind:'enter',messages:[ordinary]})
    expect(test.handoff).not.toHaveBeenCalled()
    expect(test.serve).not.toHaveBeenCalled()
    const admitted = await human.admit(assigned)
    expect(admitted).toMatchObject({ kind: 'enter', messages: [assigned, expect.objectContaining({
      content: [expect.objectContaining({ text: expect.stringContaining('Orchestra 已接单') })],
    })] })
    expect(count(test.serviceForSession('parent')!, 'runs')).toBe(1)
    expect(human.checkTool('read')).toMatch(/Orchestra 接管/u)
    expect(human.checkTool('shell', Symbol('parent tool'))).toMatch(/Orchestra 接管/u)
    expect(human.checkTool('orchestra_task')).toBeUndefined()
    await expect(human.call({ action: 'start', goal: '替换原文', session_id: 'other' }))
      .resolves.toMatchObject({ state: 'error', code: 'PAYLOAD_SCHEMA_INVALID' })
    const [first, concurrent] = await Promise.all([human.call(), human.call()])
    expect(first).toMatchObject({ state: 'started', replayed: false })
    expect(concurrent).toEqual(first)
    expect(test.planner.mock.calls[0]?.[0].goal).toBe('整理一份办公室事项并交付 Markdown 报告')
    expect(test.approval).not.toHaveBeenCalled()
    await expect(human.call()).resolves.toMatchObject({ run_id: first.run_id, replayed: false })
    await human.admit(assigned)
    await expect(human.call()).resolves.toMatchObject({ run_id: first.run_id, replayed: true })
    await human.admit(user('/orc 整理一份办公室事项并交付 Markdown 报告', { source: assigned.source }))
    await expect(human.call()).resolves.toMatchObject({ run_id: first.run_id, replayed: true })
    await human.admit(user('/orc 整理另一份办公室报告', { id: assigned.id }))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'OPERATION_ID_CONFLICT' })
    await other.admit(user('查这个任务进度'))
    await expect(other.call({ action: 'status', run_id: first.run_id })).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    const service = test.serviceForSession('parent')!
    expect(count(service, 'runs')).toBe(1)
    expect(count(service, 'task_plans')).toBe(1)
    expect(count(service, 'chat_task_receipts')).toBe(1)
  } finally { await test.close() }
})

it('opens one real Desktop profile writer and binds independent native tasks to their original sources', async () => {
  const test = await fixture()
  try {
    const a = test.session('work-a', 'profile-a')
    const b = test.session('work-b', 'profile-b')
    const first = user('/orc 整理第一批办公材料并交付报告')
    const second = user('/orc 整理第二批办公材料并交付报告')
    await a.admit(first)
    const ar = await a.call()
    expect(ar).toMatchObject({ state: 'started', run_id: expect.any(String) })
    await b.admit(second)
    const br = await b.call()
    expect(br).toMatchObject({ state: 'started', run_id: expect.any(String) })
    expect(ar.run_id).not.toBe(br.run_id)
    expect(test.serve).toHaveBeenCalledOnce()
    const writer = test.profileService!
    expect(test.serviceForSession('profile-a')).toBe(writer)
    expect(test.serviceForSession('profile-b')).toBe(writer)
    expect(test.services.size).toBe(0) // no legacy source writers
    const db = writer.orchestra.db
    expect(db.raw.prepare("SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2'").get()).toBeDefined()
    expect(db.raw.prepare("SELECT 1 FROM service_meta WHERE key='local_profile_cutover_v2'").get()).toBeDefined()
    const origins = db.raw.prepare(`SELECT r.run_id,s.source_session_id,s.workspace_id
      FROM runs r JOIN local_task_sources t USING(task_id) JOIN local_execution_sources s USING(source_scope)
      ORDER BY s.source_session_id`).all()
    expect(origins).toEqual([{ run_id: ar.run_id, source_session_id: 'profile-a', workspace_id: 'work-a' },
      { run_id: br.run_id, source_session_id: 'profile-b', workspace_id: 'work-b' }])
    const plans = db.raw.prepare('SELECT proposal_json FROM task_plans ORDER BY created_at,plan_id').all()
      .map(row => JSON.parse(String(row.proposal_json)))
    expect(plans).toHaveLength(2)
    for (const [sessionId, message] of [['profile-a', first], ['profile-b', second]] as const) {
      const plan = plans.find(p => p.engine_contract?.source_scope === test.profileScopeFor(sessionId))
      expect(plan).toMatchObject({ planning_protocol: 'source-bound-v2', steps: [{ node_id: 'draft', source_fragment_ids: ['s1.1'] }] })
      expect(plan.steps[0].description).toContain((message.content[0] as { text: string }).text.replace('/orc ', ''))
    }
    const approvalsBeforeCrossSourceRead = test.approval.mock.calls.length
    const aDecision = decisionId(), bDecision = decisionId()
    withTx(db, tx => {
      for (const [id, runId] of [[aDecision, ar.run_id], [bDecision, br.run_id]] as const) {
        openDecision(tx, { decisionId: id, runId, nodeRunId: null, kind: 'pre_execution', approver: 'human',
          payload: { target_summary: '确认本次执行' } })
      }
    })
    await a.admit(user('查这个任务进度'))
    const aStatus = await a.call({ action: 'status', run_id: ar.run_id })
    expect(aStatus).toMatchObject({ run_id: ar.run_id, decisions: expect.arrayContaining([expect.objectContaining({ decision_id: aDecision })]) })
    expect(aStatus.decisions.map((d: { decision_id: string }) => d.decision_id)).not.toContain(bDecision)
    await expect(a.call({ action: 'status', run_id: br.run_id })).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    await expect(a.call({ action: 'review', run_id: ar.run_id, decision_id: bDecision })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await b.admit(user('查这个任务进度'))
    const bStatus = await b.call({ action: 'status', run_id: br.run_id })
    expect(bStatus).toMatchObject({ run_id: br.run_id, decisions: expect.arrayContaining([expect.objectContaining({ decision_id: bDecision })]) })
    expect(bStatus.decisions.map((d: { decision_id: string }) => d.decision_id)).not.toContain(aDecision)
    await expect(b.call({ action: 'status', run_id: ar.run_id })).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    await expect(b.call({ action: 'review', run_id: br.run_id, decision_id: aDecision })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    expect(test.approval).toHaveBeenCalledTimes(approvalsBeforeCrossSourceRead)
    expect(db.raw.prepare('SELECT status FROM decisions WHERE decision_id=?').get(aDecision)).toMatchObject({ status: 'pending' })
    expect(db.raw.prepare('SELECT status FROM decisions WHERE decision_id=?').get(bDecision)).toMatchObject({ status: 'pending' })
    expect(count(writer, 'runs')).toBe(2)
  } finally { await test.close() }
})

it.each([
  ['chat/text_result', 'workspace-readback-proof.txt', '请在当前隔离测试工作区按正常流程生成一个单文本成果：创建 workspace-readback-proof.txt，内容仅为“合成验收记录”。完成后读取核对，并向当前来源会话发送简短终态结果。'],
  ['artifact', '验收记录 1.txt', '请在来源工作区创建 "验收记录 1.txt"，并读回核对。'],
  ['chat/text_result', 'proof.txt', '请在来源工作区创建 proof.txt 并写入内容“合成记录”，然后读回核对。'],
  ['chat/text_result', 'proof.txt', '只制定计划，不启动。请在来源工作区创建 proof.txt 并写入内容“合成记录”，然后读回核对。'],
  ['artifact', 'proof.txt', 'Create "proof.txt" in the source workspace and write the text "synthetic", then read it back.'],
  ['chat/text_result', 'workspace proof.txt', 'Create "workspace proof.txt" in the source workspace, then read it back to verify its contents.'],
] as const)('blocks a required workspace write and readback omitted by both models before starting a source-bound plan with %s (%s)', async (kind, path, quote) => {
  const test = await fixture({ dispatchPlans: true, handoff: snapshot => ({
    proposed_brief: snapshot.current.text,
    source_message_ids: [snapshot.current.message_id], constraints: [], open_conditions: [],
  }) })
  const plan = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async input => ({
    ...await plan(input),
    deliverables: [{ title: path, node_id: 'draft', goal_ids: ['goal'], acceptance: kind === 'artifact'
      ? { kind, file_name: path, minimum_bytes: 1 } : { kind } }],
  }))
  try {
    const human = test.session('work', 'parent')
    const message = user(`/orc ${quote}`)
    const admitted = await human.admitClosed(message)
    const receipt = await human.call()
    expect(receipt).toMatchObject({ state: 'quality_blocked', issues: [expect.stringContaining(path)] })
    expect(admitted.kind).toBe('reject')
    if (admitted.kind === 'reject') {
      expect(admitted.messages).toContainEqual(expect.objectContaining({source:expect.objectContaining({blockedPlanId:receipt.plan_id})}))
      const text = admitted.messages.flatMap(m => m.content.filter(b => b.type === 'text').map(b => b.text)).join('\n')
      expect(text).toContain('计划草稿已保存，编号 ' + receipt.plan_id)
      expect(text).toContain('本次没有创建运行')
      expect(text).toContain('修订这份草稿')
    }
    const writer = test.profileService!
    const persisted = writer.orchestra.db.raw.prepare('SELECT input_json, proposal_json FROM task_plans WHERE plan_id=?').get(receipt.plan_id)!
    const brief: Parameters<typeof evaluateTaskPlanQuality>[0] = JSON.parse(String(persisted.input_json))
    const proposal: TaskPlanProposal = JSON.parse(String(persisted.proposal_json))
    expect(brief.requirements_contract?.workspace_file_requirements).toEqual([
      { path, source_message_id: message.id, quote },
    ])
    expect(proposal).toMatchObject({
      planning_protocol: 'source-bound-v2', steps: [{ node_id: 'draft', tools: [] }],
    })

    // Recreate the pre-upgrade contract shape and rebind it as it was then.
    delete brief.requirements_contract!.workspace_file_requirements
    const { workflow_hash, source_scope } = proposal.engine_contract!
    const oldProposal = { ...proposal, engine_contract: compileEngineV2Contract(brief, proposal, workflow_hash, source_scope) }
    const workflow = test.planner.mock.lastCall![0].workflows[0]
    const launchQuality = evaluateTaskPlanQuality(brief, oldProposal, workflow)
    expect(launchQuality.ready).toBe(false)
    expect(launchQuality.checks.find(check => check.check === 'deliverables')?.issues).toContainEqual(expect.stringContaining(path))
    const approvedQuality = evaluateTaskPlanQuality(brief, oldProposal, workflow, true)
    expect(approvedQuality.checks.find(check => check.check === 'deliverables')?.issues).not.toContainEqual(expect.stringContaining(path))

    expect(count(writer, 'runs')).toBe(0)
    expect(test.spawn).not.toHaveBeenCalled()
    expect(test.approval).not.toHaveBeenCalled()
  } finally { await test.close() }
})

it.each([
  '不要读写工作区文件。仅在会话登记以「workspace-readback-proof.txt」为标题的正文。',
  '仅演练：说明怎样在来源工作区创建 workspace-readback-proof.txt，并读回核对。',
  'Dry run only: describe how to create workspace-readback-proof.txt and read it back in the source workspace.',
  '举例：「在来源工作区创建 workspace-readback-proof.txt，并读回核对。」请只复述例子。',
  'Create "workspace-readback-proof.txt" in the source workspace, then read it back. The above is only an example for the documentation. Do not create or read any files.',
  '请在来源工作区创建 workspace-readback-proof.txt 并读回核对。上述内容仅为演示，请勿创建或读取文件。',
])('still accepts chat text named like a file despite a model falsely reporting a required write (%s)', async (quote) => {
  const path = 'workspace-readback-proof.txt'
  const restriction = '不要读写工作区文件'
  const test = await fixture({ handoff: snapshot => ({
    proposed_brief: snapshot.current.text,
    source_message_ids: [snapshot.current.message_id], open_conditions: [], constraints: quote.startsWith(restriction) ? [
      { id: 'no-write', kind: 'no_workspace_files', source_message_id: snapshot.current.message_id, quote: restriction },
      { id: 'no-read', kind: 'no_workspace_read', source_message_id: snapshot.current.message_id, quote: restriction },
    ] : [], workspace_file_requirements: [{ source_message_id: snapshot.current.message_id, quote, path }],
  }) })
  const plan = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async input => ({
    ...await plan(input),
    deliverables: [{ title: path, node_id: 'draft', goal_ids: ['goal'], acceptance: { kind: 'chat/text_result' } }],
  }))
  try {
    const human = test.session('work', 'parent')
    await human.admit(user(`/orc ${quote}`))
    await expect(human.call()).resolves.toMatchObject({ state: 'started' })
    expect(count(test.profileService!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it.each(['current citation', 'adopted citation'] as const)('keeps an exact %s requiring file creation when only the planner misses it', async (mode) => {
  const path = 'cited-proof.txt'
  const quote = `请在来源工作区创建 ${path} 并写入内容“本轮合成文字”，然后读回核对。`
  const adoption = mode === 'adopted citation'
  const test = await fixture({ dispatchPlans: true, handoff: snapshot => {
    const cited = adoption ? snapshot.context.find(source => source.role === 'user' && source.text === quote)! : snapshot.current
    return { proposed_brief: snapshot.current.text, constraints: [], open_conditions: [],
      source_message_ids: adoption ? [snapshot.current.message_id, cited.message_id] : [cited.message_id],
      workspace_file_requirements: [{ source_message_id: cited.message_id, quote, path }] }
  } })
  const propose = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async input => ({ ...(await propose(input)),
    deliverables: [{ title: path, goal_ids: ['goal'], node_id: 'draft', acceptance: { kind: 'chat/text_result' } }] }))
  try {
    const human = test.session('work', 'file-citation')
    const prior = user(quote)
    if (adoption) await human.admit(prior)
    const command = user(adoption ? '/orc 按上一条要求办。' : `/orc ${quote}`)
    await human.admit(command)
    const receipt = await human.call()
    expect(receipt).toMatchObject({ state: 'quality_blocked', issues: [expect.stringContaining(path)] })
    const writer = test.profileService!
    const row = writer.orchestra.db.raw.prepare('SELECT input_json FROM task_plans WHERE plan_id=?').get(receipt.plan_id)!
    const contract = JSON.parse(String(row.input_json)).requirements_contract
    expect(contract.workspace_file_requirements).toEqual([{ source_message_id: adoption ? prior.id : command.id, quote, path }])
    if (adoption) {
      expect(contract.handoff).toMatchObject({ adopted_message_id: prior.id, references: [expect.objectContaining({
        message_id: prior.id, role: 'user', text: quote, sha256: sha256Hex(quote),
      })] })
      expect(requiresHandoffReview(contract.handoff)).toBe(true)
    }
    expect(count(writer, 'runs')).toBe(0)
    expect(test.approval).not.toHaveBeenCalled()
    expect(test.spawn).not.toHaveBeenCalled()
  } finally { await test.close() }
})

it.each([
  '请在来源工作区创建 uncertain-proof.txt，并读回核对。随后不要创建或读回文件。',
  '请在来源工作区创建 uncertain-proof.txt。是否需要读回请再商量。',
  'Create "uncertain-proof.txt" in the source workspace, then read "another.txt" back.',
])('asks the operator to resolve a valid but uncertain file scope before a plan or run (%s)', async quote => {
  const test = await fixture({ handoff: snapshot => ({ proposed_brief: snapshot.current.text,
    source_message_ids: [snapshot.current.message_id], constraints: [], open_conditions: [],
    workspace_file_requirements: [{ source_message_id: snapshot.current.message_id, quote, path: 'uncertain-proof.txt' }] }) })
  try {
    const human = test.session('work', 'file-scope-conflict')
    await human.admit(user(`/orc ${quote}`))
    await expect(human.call()).resolves.toMatchObject({ state: 'clarification_required', message: expect.stringContaining('实际创建') })
    expect(test.planner).not.toHaveBeenCalled()
    expect(test.approval).not.toHaveBeenCalled()
    expect(count(test.profileService!, 'runs')).toBe(0)
  } finally { await test.close() }
})

it('rejects an approved pre-upgrade form draft before creating a run and preserves its original form on revision', async () => {
  const test = await fixture({ handoff: snapshot => ({ proposed_brief: snapshot.current.text,
    source_message_ids: [snapshot.current.message_id], constraints: [], open_conditions: [], plan_only: true }) })
  try {
    const session = test.session('work', 'historical-form')
    await session.admit(user('/orc 整理一段用于建立测试来源的正文'))
    expect(await session.call()).toMatchObject({ state: 'plan_ready' })
    const writer = test.profileService!
    const db = writer.orchestra.db
    const actor = 'local-dsh:fixture'
    const scope = test.profileScopeFor('historical-form')!
    const planning = test.planningForSession('historical-form')
    const now = new Date().toISOString()
    const path = 'frozen.txt'
    const input = { goal: `请在来源工作区创建 ${path}，并读回核对。`, requirements: [] }
    const form = createExplicitFormPreparation(input)
    const contract = { version: 1 as const, start_policy: 'plan_only' as const, sources: [form.current], constraints: [] }
    const { view } = await planning.propose({ ...input, requirements_contract: contract }, actor, now)
    expect(view.proposal.planning_protocol).toBe('source-bound-v2')
    expect(view.brief.requirements_contract).toEqual(contract)
    expect(view.quality.checks.filter(check => !check.passed)).toEqual([
      { check: 'deliverables', passed: false, issues: [expect.stringContaining(path)] },
    ])

    // Construct the immutable row a pre-upgrade writer would have produced.
    const quality = { ready: true, checks: view.quality.checks.map(check => ({ ...check, passed: true, issues: [] })) }
    const workflow_hash = view.proposal.engine_contract!.workflow_hash
    const content_hash = sha256Hex(canonicalJson({ schema: 2, brief: view.brief, proposal: view.proposal, quality, workflow_hash }))
    const plan_id = uuidv7()
    withTx(db, tx => {
      tx.run(`INSERT INTO task_plans (plan_id, created_by, input_json, proposal_json, quality_json, workflow_hash, content_hash,
        launch_operation_id, created_at, owner_task_id, auto_workflow_id, contract_version)
        SELECT ?, created_by, input_json, proposal_json, ?, workflow_hash, ?, ?, created_at, owner_task_id, auto_workflow_id, contract_version
        FROM task_plans WHERE plan_id=?`, [plan_id, JSON.stringify(quality), content_hash, uuidv7(), view.plan_id])
      tx.run('INSERT INTO local_plan_sources(plan_id,source_scope) VALUES(?,?)', [plan_id, scope])
    })
    expect(() => planning.confirm({ plan_id, content_hash, confirmed: true }, actor, now)).toThrow('从原请求重新准备')
    expect(count(writer, 'runs')).toBe(0)
    expect(test.approval).not.toHaveBeenCalled()
    expect(test.spawn).not.toHaveBeenCalled()

    const revision = { goal: '补充验收说明', requirements: [], revises: { plan_id, content_hash } }
    const newForm = createExplicitFormPreparation(revision, view.brief)
    const successor = await planning.propose({ ...revision, requirements_contract: { ...contract, sources: [newForm.current] } }, actor, now)
    expect(successor.view.quality).toMatchObject({ ready: false, checks: expect.arrayContaining([
      expect.objectContaining({ check: 'deliverables', issues: [expect.stringContaining(path)] }),
    ]) })
    const uncertain = await planning.propose({ ...input, requirements_contract: { ...contract,
      sources: [{ message_id: 'unverified-form', text: input.goal }],
    } }, actor, now)
    expect(uncertain.view.quality).toMatchObject({ ready: false, checks: expect.arrayContaining([
      expect.objectContaining({ check: 'deliverables', issues: [expect.stringContaining('核对工作区范围')] }),
    ]) })
    expect(count(writer, 'runs')).toBe(0)
  } finally { await test.close() }
})

it('names the real reason for an unusable dispatch instead of a character-count error', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const withImage = {
      id: uuidv7(), role: 'user', source: { kind: 'user', rpcId: uuidv7() },
      content: [{ type: 'text', text: '/orc 核对这张图' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }],
    } as unknown as Message
    const attached = await human.admitClosed(withImage)
    expect(attached).toMatchObject({ kind: 'reject' })
    const attachedText = JSON.stringify(attached)
    expect(attachedText).toContain('附件没有被读入本次任务')
    expect(attachedText).not.toContain('1 至 2000 个字符')
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'PAYLOAD_SCHEMA_INVALID', reason: 'attachments_unsupported' })

    const onlyImage = {
      id: uuidv7(), role: 'user', source: { kind: 'user', rpcId: uuidv7() },
      content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }],
    } as unknown as Message
    await human.admit(onlyImage)
    expect(await human.checkTool('read')).toBeUndefined()
    expect(test.planner).not.toHaveBeenCalled()

    await human.admit(user('/orc ' + '目'.repeat(2001)))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', reason: 'goal_too_long' })

    await human.admit(user('/orc 整理这份办公室事项并交付 markdown 报告'))
    await expect(human.call()).resolves.toMatchObject({ state: 'started' })
  } finally { await test.close() }
})

it('consumes each dispatch in one native batch as its own turn and run', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const firstGoal = '整理第一份办公室事项并交付 first.md'
    const secondGoal = '整理第二份办公室事项并交付 second.md'
    // The two plans need different files. A shared report.md would now fail
    // the original filename check before the second turn can be exercised.
    const proposal = test.planner.getMockImplementation()!
    test.planner.mockImplementation(async input => {
      const plan = await proposal(input)
      const file_name = input.goal === firstGoal ? 'first.md' : 'second.md'
      return {...plan,deliverables: [{title:file_name,node_id:'draft',goal_ids:['goal'],
        acceptance:{kind:'artifact' as const,file_name,minimum_bytes:8}}]}
    })
    const first = user('/orc ' + firstGoal)
    const second = user('/orc ' + secondGoal)
    const admitted = await human.admitMany([first, second])
    expect(admitted).toMatchObject({ kind: 'enter' })
    if (admitted.kind !== 'enter') throw new Error('unreachable')
    const texts = admitted.messages.flatMap((message) => message.content.flatMap((block) => block.type === 'text' ? [block.text] : []))
    // 每条消息各得一条回执：第一条接单，第二条排队；两条目标不合并。
    expect(texts.filter((text) => text.includes('Orchestra 已接单'))).toHaveLength(1)
    expect(texts.filter((text) => text.includes('排到当前会话的下一轮单独处理'))).toHaveLength(1)
    const startedRun = await human.call()
    expect(startedRun).toMatchObject({ state: 'started' })

    // 下一轮只带着第二条消息的来源与幂等键回来。
    const deferred = human.nextTurn.filter((message) => message.id === second.id)
    expect(deferred).toHaveLength(1)
    const secondTurn = await human.admitMany([deferred[0]!], false)
    expect(secondTurn).toMatchObject({ kind: 'enter' })
    if (secondTurn.kind !== 'enter') throw new Error('unreachable')
    const secondText = secondTurn.messages.flatMap((message) => message.content.flatMap((block) => block.type === 'text' ? [block.text] : []))
      .join('\n')
    expect(secondText).toContain('Orchestra 已接单')
    const nextRun = await human.call()
    expect(nextRun).toMatchObject({ state: 'started' })
    expect(nextRun.run_id).not.toBe(startedRun.run_id)
    expect(test.planner.mock.calls.map((call) => call[0].goal)).toEqual([firstGoal, secondGoal])
  } finally { await test.close() }
})

it('admits the complete named income concentration task through the native owner hook', async () => {
  const goal = `请完成一项名为「收入集中度复核」的任务，使用当前工作区已授权的 office-sample.csv。

请并行做两项核对：
1. 「收入排名」只统计类别为“收入”的记录，按金额从高到低列出明细，写入 income-ranking.md。
2. 「收入总额」独立从原始 CSV 统计收入笔数和收入合计，写入 income-total.md。

两份都完成后，由「集中度复核」读取这两份新报告，核对笔数与合计，计算最大单笔收入占总收入的比例，写入 income-concentration.md。金额和百分比均保留两位小数。

本次只交付上述三份新报告。已有的 summary.md 和 collection-review.md 原样保留。正常进度留在面板，只有确实需要我处理或任务结束时才通知我。`
  const deliverables = ['income-ranking.md', 'income-total.md', 'income-concentration.md']
  const test = await fixture({ reportRequirements: deliverables })
  try {
    const human = test.session('work', 'parent')
    const assigned = user('/orc ' + goal)
    const admitted = await human.admit(assigned)
    expect(admitted).toMatchObject({ kind: 'enter', messages: [assigned, expect.objectContaining({
      content: [expect.objectContaining({ text: expect.stringContaining('Orchestra 已接单') })],
    })] })
    await expect(human.call()).resolves.toMatchObject({ state: 'started', run_id: expect.any(String), deliverables })
    expect(test.planner).toHaveBeenCalledOnce()
    expect(test.planner.mock.calls[0]?.[0].goal).toBe(goal)
    const service = test.serviceForSession('parent')!
    expect(count(service, 'runs')).toBe(1)
    expect(count(service, 'chat_task_receipts')).toBe(1)
  } finally { await test.close() }
})

it.each(['approval', 'wait', 'no files', 'declined', 'never'] as const)('enforces named approval and delivery constraints in chat planning (%s)', async (scenario) => {
  const test = await fixture({ routing: { enabled: true }, dispatchPlans: true, approvalPolicy: scenario === 'never' ? 'never' : 'ask', interpret: input => ({
    kind: 'task', relation: 'new', timing: 'immediate', quote: input.current.text, constraints: [
      { id: 'review', kind: 'approval_before', scope: 'steps', action: '计算', gate_name: '批准合成数据核对', reviewer: { kind: 'operator' },
        source_message_id: input.current.message_id, quote: '在我批准前，计算步骤必须等待' },
      ...(scenario === 'no files' ? [{ id: 'no-file', kind: 'no_workspace_files', source_message_id: input.current.message_id, quote: '不要读写文件' }] : []),
    ],
  }) })
  const gateType = scenario === 'wait' ? 'wait' : 'approval'
  const approvalName = '批准合成数据核对'
  const draft = {
    name: '合成数据演练',
    nodes: [
      { node_id: 'start', type: 'trigger' },
      { node_id: 'gate', type: gateType, title: approvalName, config: gateType === 'approval'
        ? { prompt: approvalName, on_timeout: 'fail' }
        : { wait_kind: 'event', match: { type: 'simulated_approval' }, max_wait_ms: 60_000 } },
      { node_id: 'draft', type: 'agent' },
    ],
    edges: [{ from: 'start', to: 'gate' }, { from: 'gate', to: 'draft' }],
  }
  test.workflowGenerator.mockResolvedValue(draft)
  const originalPlan = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async (input) => {
    const plan = await originalPlan(input)
    const draftStep = plan.steps[0]!
    return { ...plan, title: 'F8 演练', constraint_bindings: [{ constraint_id: 'c1', approval_node_id: 'gate', protected_node_ids: ['draft'] }], steps: [
      { ...draftStep, node_id: 'gate', description: approvalName },
      { ...draftStep, depends_on: ['gate'] },
    ], risks: gateType === 'wait' ? [{ severity: 'low', description: '事件可能延迟', mitigation: '等待到期', node_id: 'gate' }] : [] }
  })
  try {
    const human = test.session('work', 'parent')
    // 启动审批发生在 pre-step 里，拒绝要在派单之前设好（C06）。
    if (scenario === 'declined') test.deny(true)
    const delivery = scenario === 'no files' ? '在会话中给出结果。不要读写文件。' : '交付 report.md。'
    await human.admit(user('/orc 新建一次性测试任务「F8 演练」。为本次测试单独生成流程，设置人工审批步骤「批准合成数据核对」。在我批准前，计算步骤必须等待。批准后，使用模拟数据计算净额并' + delivery))
    const service = test.serviceForSession('parent')!
    if (scenario === 'declined') {
      // 拒绝启动：不创建运行，也不留下指向空审批中心的入口（C06）。
      await expect(human.call()).resolves.toMatchObject({ state: 'launch_declined', title: 'F8 演练' })
      expect(count(service, 'runs')).toBe(0)
      expect(service.orchestra.db.raw.prepare('SELECT COUNT(*) AS n FROM decisions').get()).toMatchObject({ n: 0 })
      expect(JSON.stringify(await human.render())).toContain('继续未启动的计划')
      return
    }
    const receipt = await human.call()
    if (scenario !== 'approval' && scenario !== 'never') {
      expect(receipt).toMatchObject({ state: 'quality_blocked', issues: [expect.stringContaining(scenario === 'wait' ? '审批' : '文件')] })
      expect(count(service, 'runs')).toBe(0)
      expect(test.approval).not.toHaveBeenCalled()
      return
    }
    expect(receipt).toMatchObject({ state: 'started', title: 'F8 演练' })
    if (scenario === 'never') expect(test.approval).not.toHaveBeenCalled()
    else {
      const reason = test.approval.mock.calls[0]?.[0].reason ?? ''
      expect(reason.split('\n').slice(0,4)).toEqual([
        'Orchestra 审批', '本次　启动「F8 演练」的 2 步计划吗？后续审批另问。','未确认　保留计划，不启动。',
        '原交办　新建一次性测试任务「F8 演练」。为本次测试单独生成流程，设置人工审批步骤「批准合成数据核对」。在我批准前，计算步骤必须等待。批准后，使用模拟数据计算净额并'+delivery,
      ])
      expect(reason).not.toContain('审批内容　批准启动这份计划')
      expect(reason).toContain('【执行范围与限制】')
      expect(reason).toContain('【交付与验收】')
      expect(reason).toContain('1. gate：批准合成数据核对')
      expect(reason).toContain('2. draft：整理报告；依赖 gate')
      expect(reason).toContain('文件 report.md')
      expect(reason).toMatch(/计划编号：[0-9a-f-]{36}/u)
      expect(reason).toMatch(/计划 SHA-256：[0-9a-f]{64}/u)
    }
    const steps = () => service.orchestra.db.raw.prepare('SELECT node_id, status FROM node_runs WHERE run_id=? ORDER BY seq').all(receipt.run_id)
    await expect.poll(steps, { timeout: 5_000 }).toEqual([{ node_id: 'gate', status: 'blocked_pre' }, { node_id: 'draft', status: 'queued' }])
    expect(test.spawn).not.toHaveBeenCalled()
    const headers = { 'x-orchestra-secret': test.secret }
    const list = await fetch(service.endpoint + '/v1/decisions?inbox=human', { headers }).then((response) => response.json())
    expect(list.data.items).toEqual([expect.objectContaining({ kind: 'pre_execution', status: 'pending', target_summary: approvalName })])
    const notification = () => test.notices.find(({ message }) => message.content.some((part) => part.type === 'text' && part.text.includes(approvalName)))
    await expect.poll(notification, { timeout: 5_000 }).toMatchObject({ sessionId: 'parent' })
    await human.admit(notification()!.message, false)
    if (scenario === 'never') {
      await expect(human.call({ action: 'review', decision_title: approvalName })).resolves.toMatchObject({ kind: 'panel_review', location: { decisionId: list.data.items[0].decision_id } })
      expect(test.approval).not.toHaveBeenCalled()
      expect(test.spawn).not.toHaveBeenCalled()
      expect(steps()[0]).toEqual({ node_id: 'gate', status: 'blocked_pre' })
      return
    }
    await expect(human.call({ action: 'review', decision_title: approvalName })).resolves.toMatchObject({ state: 'approved' })
    expect(test.approval.mock.calls[1]?.[0].reason.split('\n')).toEqual([
      'Orchestra 审批','本次　放行「批准合成数据核对」吗？后续步骤可继续。',
      '任务　F8 演练','未确认　保留已有成果，等待决定。',
    ])
    await expect.poll(() => test.spawn.mock.calls.length, { timeout: 5_000 }).toBe(1)
    expect(steps()[0]).toEqual({ node_id: 'gate', status: 'done' })
  } finally { await test.close() }
}, 15_000)

it('queues fresh owner steering from a managed turn and never returns its older run as the new receipt', async () => {
  const test = await fixture({ routing: { enabled: false } })
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 归纳会议事项，交付清单'))
    const original = await human.call()
    const nextTask = user('/orc 整理另外一份会议纪要')
    const nextQuestion = user('请说明这份文档的结构')
    for (const message of [nextTask, nextQuestion]) {
      const steering = await human.admit(message, true, false)
      expect(steering).toMatchObject({ kind: 'enter', messages: [expect.objectContaining({
        content: [expect.objectContaining({ text: expect.stringContaining('Orchestra 已排队新消息') })],
      })] })
      expect(await human.call()).toMatchObject({ state: 'queued' })
      expect(await human.call()).not.toHaveProperty('run_id')
    }
    expect(human.nextTurn).toEqual([nextTask, nextQuestion])
    const service = test.serviceForSession('parent')!
    expect(count(service, 'runs')).toBe(1)
    await human.admit(nextTask, false)
    const next = await human.call()
    expect(next).toMatchObject({ state: 'started', replayed: false })
    expect(next.run_id).not.toBe(original.run_id)
    await expect(human.admit(nextQuestion, false)).resolves.toEqual({ kind: 'enter', messages: [nextQuestion] })
    expect(human.checkTool('read')).toBeUndefined()
    expect(count(service, 'runs')).toBe(2)
  } finally { await test.close() }
})

it('takes a new preference snapshot for an owner steer in an ordinary open turn', async () => {
  const routing = { enabled: true }
  const test = await fixture({ routing })
  try {
    const human = test.session('work', 'parent')
    const explanation = user('请解释这个项目的背景')
    await expect(human.admit(explanation)).resolves.toEqual({ kind: 'enter', messages: [explanation] })
    // 普通问答与讨论沿用宿主的工具授权（C01）；下面用同一回合的新偏好快照证明任务仍交给 Orchestra。
    expect(human.checkTool('write')).toBeUndefined()
    routing.enabled = false
    const freshSteer = user('整理一份可交付的项目报告')
    await expect(human.admit(freshSteer, true, false)).resolves.toEqual({ kind: 'enter', messages: [freshSteer] })
    expect(human.checkTool('write')).toBeUndefined()
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'CONFIRMATION_REQUIRED' })
    expect(test.services.size).toBe(0)
  } finally { await test.close() }
})

it('ignores unavailable legacy automatic routing preference; only /orc dispatches',async()=>{
 const readRouting=vi.fn(()=>{throw Error('legacy setting unavailable')})
 const test=await fixture({routing:{get enabled(){return readRouting()}}})
 try{
   const human=test.session('work','parent'),ordinary=user('按负责人整理项目待办清单')
   expect(await human.admit(ordinary)).toEqual({kind:'enter',messages:[ordinary]})
   expect(test.handoff).not.toHaveBeenCalled();expect(test.services.size).toBe(0)
   await human.admit(user('/orc 按负责人整理项目待办清单'))
   expect(await human.call()).toMatchObject({state:'started'});expect(readRouting).not.toHaveBeenCalled()
 }finally{await test.close()}
})

it('keeps off-mode DSH and historical approvals, admits only the owner slash, and pins an in-flight turn', async () => {
  const routing = { enabled: false }
  const test = await fixture({ routing })
  try {
    const human = test.session('work', 'parent')
    const child = test.session('work', 'child', { origin: 'subagent', parentSession: 'parent' })
    const goal = '按负责人整理项目待办清单'
    const ordinary = user(goal)
    await expect(human.admit(ordinary)).resolves.toEqual({ kind: 'enter', messages: [ordinary] })
    expect(human.checkTool('read')).toBeUndefined()
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'CONFIRMATION_REQUIRED' })
    expect(test.services.size).toBe(0)

    const rpcId = uuidv7()
    const source = { kind: 'plugin:dsh-orchestra', form: 'notice', summary: 'Orchestra 单次任务' }
    await human.admit(user('/orc ' + goal, { source }))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await human.admit(user('/orc ' + goal, { source: { kind: 'chess-context' } }))
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await child.admit(user('/orc ' + goal))
    await expect(child.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    const bare = await human.admitClosed(user('/orc   '))
    expect(bare).toMatchObject({ kind: 'reject', messages: [expect.anything(), expect.objectContaining({
      source: { kind: 'plugin:dsh-orchestra', form: 'notice', summary: expect.any(String), admission:true, directReceipt:true },
      content: [expect.objectContaining({ text: expect.stringContaining('Orchestra 用法 · /orc 任务内容') })],
    })] })
    expect(test.services.size).toBe(0)
    await human.admit(user('/orc ' + goal, { source: { kind: 'user', rpcId } }))
    const explicit = await human.call()
    expect(explicit).toMatchObject({ state: 'started', replayed: false })
    expect(human.checkTool('write')).toMatch(/Orchestra 接管/u)
    const service = test.serviceForSession('parent')!
    await human.admit(user('/orc ' + goal, { source: { kind: 'user', rpcId } }))
    await expect(human.call()).resolves.toMatchObject({ run_id: explicit.run_id, replayed: true })
    expect(count(service, 'runs')).toBe(1)

    routing.enabled = true
    const entered = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const plan = test.planner.getMockImplementation()!
    test.planner.mockImplementationOnce(async (input) => {
      entered.resolve()
      await proceed.promise
      return plan(input)
    })
    const pending = human.admit(user('/orc 编制下周会议计划'))
    await entered.promise
    routing.enabled = false
    proceed.resolve()
    await pending
    await expect(human.call()).resolves.toMatchObject({ state: 'started' })
    expect(human.checkTool('write')).toMatch(/Orchestra 接管/u)
    await human.admit(user('整理另外一份会议纪要'))
    expect(human.checkTool('write')).toBeUndefined()
    expect(count(service, 'runs')).toBe(2)
    await expect(human.call({ action: 'status', run_id: explicit.run_id })).resolves.toMatchObject({ run_id: explicit.run_id })
    const { db } = service.orchestra
    const decision = decisionId()
    withTx(db, (tx) => openDecision(tx, {
      decisionId: decision, runId: explicit.run_id, nodeRunId: null, kind: 'pre_execution', approver: 'human',
      confirmRequired: true, payload: { target_summary: '关闭自动接管后的待审事项' },
    }))
    const noticeWithDecision = () => test.notices.find((entry) => entry.message.content
      .some((part) => part.type === 'text' && part.text.includes('关闭自动接管后的待审事项')))?.message
    await expect.poll(noticeWithDecision, { timeout: 5_000 }).toBeTruthy()
    await human.admit(noticeWithDecision()!, false)
    expect(human.checkTool('write')).toMatch(/Orchestra 接管/u)
    await expect(human.call({ action: 'review', decision_title: '关闭自动接管后的待审事项' })).resolves.toMatchObject({ state: 'approved', decision_id: decision })
    expect(test.approval).toHaveBeenCalledTimes(2)
  } finally { await test.close() }
})

it('reads the Desktop model catalog from the supplied generation, including 0.3 without the old Session API', async () => {
  const result = { groups: [{ id: 'provider', models: [{ id: 'current' }] }], failures: [{ id: 'offline' }] }
  const modelCatalog = vi.fn(async () => result)
  const resolveAgent = vi.fn()
  const ctx = new Context()
  const get = ctx.get.bind(ctx)
  expect(await desktopModelCatalog({ get, sessionController: { resolveAgent, modelCatalog } })).toBe(result)
  expect(modelCatalog).toHaveBeenCalledTimes(1)
  await expect(desktopModelCatalog({ get, sessionController: { resolveAgent } })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
  const controller = { catalog: vi.fn(async () => result) }
  ctx.provide('modelController', controller)
  expect(await desktopModelCatalog({ get, sessionController: { resolveAgent } })).toBe(result)
  expect(controller.catalog).toHaveBeenCalledTimes(1)
})

it('never retries an empty or rejected modern model directory through the legacy provider', async () => {
  const modelCatalog = vi.fn(async () => ({ groups: [{ id: 'legacy', models: [{ id: 'stale' }] }] }))
  const ctx = new Context()
  const catalog = vi.fn(async () => ({ groups: [], failures: [{ id: 'offline' }] }))
  ctx.provide('modelController', { catalog })
  const host = { get: ctx.get.bind(ctx), sessionController: { resolveAgent: vi.fn(), modelCatalog } }
  expect(await desktopModelCatalog(host)).toEqual({ groups: [], failures: [{ id: 'offline' }] })
  catalog.mockRejectedValueOnce(new Error('provider unavailable'))
  await expect(desktopModelCatalog(host)).rejects.toThrow('provider unavailable')
  expect(modelCatalog).not.toHaveBeenCalled()
})

it('installs the default bundle entry only in a supported Desktop profile and honors explicit disablement', async () => {
  const patch = await readFile('cordis.patch.yml', 'utf8')
  expect(patch).toMatch(/insert:\s*\[\{\s*id: dsh-orchestra, name: dsh-orchestra, config: \{ local: \{ enabled: desktop \} \}/u)
  for (const version of ['0.2.2-rc.5', '0.2.2', '0.3.0-rc.1', '0.3.0']) {
    const test = await fixture({ version })
    try {
      expect(test.routes).toContain('/api/orchestra.request')
      expect(test.registered().activation).toBeDefined()
    } finally { await test.close() }
  }
  const unsupported = ['0.2.2-rc.4', '0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.0', '0.3.0-rc.01', '0.3.1', '0.4.0']
  for (const options of [{ profile: 'web' }, ...unsupported.map(version => ({ version })), { enabled: false as const }]) {
    const test = await fixture(options)
    try {
      expect(test.routes).toEqual([])
      expect(test.registered().activation).toBeUndefined()
      expect(test.serve).not.toHaveBeenCalled()
    } finally { await test.close() }
  }
  const exposed = await fixture({ host: '192.168.5.1' })
  try {
    const owner = exposed.session('work', 'owner')
    expect(exposed.registered().prompt({ agent: owner.agent })).toBe('')
    await owner.admit(user('/orc 整理季度记录并交付报告'))
    await expect(owner.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    expect(exposed.serve).not.toHaveBeenCalled()
  } finally { await exposed.close() }
})

it('acknowledges once, keeps recoverable progress quiet, and reports a late blocker and the terminal result once', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const admission = await human.admit(user('/orc 整理办公记录，交付一份报告'))
    expect(admission).toMatchObject({ kind: 'enter', messages: [expect.anything(), {
      source: { kind: 'plugin:dsh-orchestra', form: 'notice', summary: expect.stringContaining('已接单'),
        directReceipt: true, taskLocation: { kind:'task', sessionId:'parent', workspaceId:'work', taskId:expect.any(String), runId:expect.any(String) } },
    }] })
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    const first = db.raw.prepare("SELECT node_run_id FROM node_runs WHERE run_id = ? AND node_id = 'draft'").get(runId)!.node_run_id
    const runScan = () => vi.advanceTimersByTimeAsync(2_000)
    const setNodeStatus = (status: string) => withTx(db, (tx) => {
      tx.run('UPDATE node_runs SET status = ? WHERE node_run_id = ?', [status, first])
    })

    withTx(db, (tx) => tx.run("UPDATE chat_task_receipts SET reported_key = 'progress:started'"))
    for (const stage of ['queued', 'started', 'verifying', 'waiting', 'startup_unknown', 'paused_bridge_missing', 'started']) {
      setNodeStatus(stage)
      await runScan()
      expect(test.notices).toHaveLength(0)
    }
    withTx(db, (tx) => tx.run("UPDATE runs SET status = 'paused' WHERE run_id = ?", [runId]))
    await runScan()
    expect(test.notices).toHaveLength(0)
    withTx(db, (tx) => tx.run("UPDATE runs SET status = 'running' WHERE run_id = ?", [runId]))

    const now = new Date().toISOString()
    const automatic = decisionId()
    withTx(db, (tx) => {
      openDecision(tx, { decisionId: automatic, runId, nodeRunId: String(first), kind: 'audit_result',
        approver: 'agent:fixture', payload: {}, createdAt: now })
      tx.run("UPDATE node_runs SET status = 'blocked_pre', blocked_decision_id = ? WHERE node_run_id = ?", [automatic, first])
    })
    await runScan()
    expect(test.notices).toHaveLength(0)
    await human.admit(user('这次任务当前进度如何？'))
    await expect(human.call({ action: 'status', run_id: runId })).resolves.toMatchObject({
      run_id: runId, terminal: false, status: 'running',
      blocking: [{ node_run_id: first, status: 'blocked_pre', action_required: false }],
    })
    expect(db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()).toMatchObject({ reported_key: 'progress:started' })

    const file = registerRunArtifact(db, { artifactId: uuidv7(), runId, fileName: 'interim.md', bytes: Buffer.from('interim report') })
    await human.admit(user('/orc 独立整理另一批记录并交付汇总报告'))
    const { run_id: otherRun } = await human.call()
    expect(otherRun).not.toBe(runId)
    const unrelated = registerRunArtifact(db, { artifactId: uuidv7(), runId: otherRun, fileName: 'other-run.md', bytes: Buffer.from('other run only') })
    withTx(db, (tx) => tx.run("UPDATE runs SET status = 'cancelled', ended_at = ? WHERE run_id = ?", [now, otherRun]))
    reportFixtureChatRun(db, otherRun, 'delivered:terminal:cancelled')
    await runScan()
    expect(test.notices).toHaveLength(0)
    await human.admit(user('这个运行已经有哪些产物？'))
    await expect(human.call({ action: 'status', run_id: runId })).resolves.toMatchObject({
      run_id: runId, status: 'running', artifacts: [{ artifact_id: file.artifact_id, file_name: 'interim.md', bytes: 14 }],
    })
    await expect(human.call({ action: 'artifact', run_id: runId, artifact_id: file.artifact_id })).resolves.toMatchObject({
      kind: 'preview', text: 'interim report',
    })
    await expect(human.call({ action: 'artifact', run_id: runId, artifact_id: unrelated.artifact_id })).resolves.toMatchObject({
      state: 'error', code: 'NOT_FOUND',
    })

    const approval = decisionId()
    withTx(db, (tx) => openDecision(tx, {
      decisionId: approval, runId, nodeRunId: null, kind: 'pre_execution', approver: 'human',
      confirmRequired: true, payload: { target_summary: '并行分支需要审核' },
    }))
    await runScan()
    expect(test.notices).toHaveLength(1)
    const lateNode = uuidv7()
    withTx(db, (tx) => {
      for (let index = 0; index < 14; index++) {
        tx.run(`INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'agent', ?, ?, ?)`, [index === 13 ? lateNode : uuidv7(), runId, `extra-${index}`, index + 20,
          index === 13 ? 'started' : 'queued', now, now])
      }
      transitionNode(tx, test.secret, { nodeRunId: lateNode, from: 'started', to: 'blocked_post', attempt: 1, revision: 0,
        reason: 'verification_required', verifyHuman: { reason: '原始报告缺少复核证据', missing: [] }, now })
      for (let index = 0; index < 55; index++) appendNodeRunEvent(tx, test.secret, lateNode, 'tool_finished', { tool_seq: index })
    })
    await runScan()
    await runScan()
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]).toMatchObject({ sessionId: 'parent', message: {
      source: { summary: expect.stringContaining('等待人工处理') },
      content: [{ type: 'text', text: expect.stringContaining('原始报告缺少复核证据') }],
    } })
    const noticeText = test.notices[1]?.message.content[0]
    expect(noticeText).toMatchObject({ text: expect.stringContaining('interim.md') })
    expect(noticeText).not.toMatchObject({ text: expect.stringContaining('other-run.md') })
    await human.admit(user('查看任务的当前阻塞原因'))
    const status = await human.call({ action: 'status', run_id: runId })
    expect(status.nodes).toContainEqual(expect.objectContaining({ node_run_id: lateNode, status: 'blocked_post' }))
    expect(status.blocking).toContainEqual(expect.objectContaining({
      node_run_id: lateNode, reason: '原始报告缺少复核证据', action_required: true,
    }))
    withTx(db, (tx) => tx.run("UPDATE node_runs SET status = 'done' WHERE node_run_id = ?", [lateNode]))
    await runScan()
    expect(test.notices).toHaveLength(3)
    expect(test.notices[2]!.message.content[0]).not.toMatchObject({text:expect.stringContaining('原始报告缺少复核证据')})

    withTx(db, (tx) => tx.run("UPDATE runs SET status = 'failed', ended_at = ? WHERE run_id = ?", [now, runId]))
    await runScan()
    await runScan()
    expect(test.notices).toHaveLength(4)
    expect(test.notices[3]?.message.source).toMatchObject({ summary: expect.stringContaining('运行失败') })
    await human.admit(test.notices[3]!.message, false)
    await runScan()
    expect(db.raw.prepare('SELECT reported_key FROM chat_task_receipts').all()).toEqual(expect.arrayContaining([
      { reported_key: 'delivered:terminal:failed' }, { reported_key: 'delivered:terminal:cancelled' },
    ]))
  } finally {
    await test.close()
    vi.useRealTimers()
  }
})

it('notifies the source conversation with a fixed delivery review and leaves the review to the operator', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const first = await human.call()
    const service = test.serviceForSession('parent')!
    const { db } = service.orchestra
    const actor = String(db.raw.prepare('SELECT created_by FROM task_plans').get()?.created_by)
    const node = db.raw.prepare("SELECT node_run_id,revision FROM node_runs WHERE run_id=? AND node_id='draft'").get(first.run_id)!
    const nodeRunId = String(node.node_run_id)
    const now = new Date().toISOString()
    const reviewHost = createDeliveryReviewHost(db, test.secret, true)
    reviewHost.change({ operation_id: uuidv7(), action: 'hold', run_id: first.run_id, node_run_id: nodeRunId }, actor, now)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(0)
    const artifact = registerRunArtifact(db, {
      artifactId: uuidv7(), runId: first.run_id, fileName: 'report.md', bytes: Buffer.from('需要核算的测试成果'), nodeRunId,
    })
    withTx(db, tx => {
      appendNodeRunEvent(tx, test.secret, nodeRunId, 'started', {attempt:1})
      tx.run("UPDATE node_runs SET status='done',side_effect_policy='pure' WHERE node_run_id=?", [nodeRunId])
    })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    const notice = test.notices[0]!
    expect(notice.sessionId).toBe('parent')
    const noticeText = notice.message.content.find((part) => part.type === 'text')?.text ?? ''
    expect(noticeText.split('\n').slice(1, 7).map(line => line.split('　')[0])).toEqual([
      '任务', '步骤', '待审成果', '审核原因', '审核标准', '处理方式',
    ])
    expect(noticeText).toContain('待审成果　report.md')
    expect(noticeText).not.toContain(artifact.sha256)
    await human.admit(notice.message, false)
    const action = { action: 'review_delivery' }
    const result = await human.invoke(action)
    expect(JSON.parse(result.text)).toEqual({ state: 'delivery_review', count: 1 })
    expect(JSON.stringify(await human.render(action))).not.toContain('需要核算的测试成果')
    const meta = test.registered().tool.output.presentationMeta?.(action, result)
    expect(meta).toMatchObject({ deliveryReview: {
      sessionId: 'parent', reviews: [expect.objectContaining({
        step: '整理报告', preview: '需要核算的测试成果',
        artifact: expect.objectContaining({ sha256: artifact.sha256 }),
      })],
    } })
    expect(test.approval).not.toHaveBeenCalled()
    const feedback = service.rework!.request({
      operation_id: uuidv7(), run_id: first.run_id, target_node_run_id: nodeRunId, expected_revision: Number(node.revision),
      source_artifact_id: artifact.artifact_id, source_artifact_hash: artifact.sha256,
      reason: '合计需复核', expected_result: '列出计算过程',
    }, actor, now)
    expect(feedback).toMatchObject({ target_node_run_id: nodeRunId, reason: '合计需复核' })
    await expect(human.call(action)).resolves.toMatchObject({ state: 'delivery_review', count: 0 })
    expect(feedback.status).toBe('scheduled')
    const revisedId = feedback.new_node_run_id!
    const revised = registerRunArtifact(db, {
      artifactId: uuidv7(), runId: first.run_id, fileName: 'report.bin', bytes: Buffer.from([0, 1, 2, 3]), nodeRunId: revisedId,
    })
    withTx(db, tx => tx.run("UPDATE node_runs SET status='done' WHERE node_run_id=?", [revisedId]))
    service.rework!.recover(now)
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(2)
    const nextNotice = test.notices[1]!.message
    expect(nextNotice.content.find(part => part.type === 'text')?.text).toContain('report.bin（第 1 轮修订）')
    await human.admit(nextNotice, false)
    const resultAfterRework = await human.invoke(action)
    const nextMeta = test.registered().tool.output.presentationMeta?.(action, resultAfterRework)
    expect(nextMeta).toMatchObject({ deliveryReview: { reviews: [expect.objectContaining({
      artifact: expect.objectContaining({ artifact_id: revised.artifact_id, sha256: revised.sha256 }),
      revised: expect.objectContaining({ requestId: feedback.request_id, round: 1 }),
      criteria: expect.arrayContaining(['列出计算过程']),
    })] } })
    expect(JSON.stringify(nextMeta)).not.toContain('"preview"')
    expect(test.approval).not.toHaveBeenCalled()
    const awaiting = service.rework!.list(actor, first.run_id).items[0]!
    const displayed=reviewHost.list(actor,first.run_id).items[0]!
    expect(() => reviewHost.change({ action: 'accept', operation_id: uuidv7(), run_id: first.run_id, node_run_id: revisedId,
      hold_id:displayed.hold_id!,expected_revision:displayed.revision,artifact_id: revised.artifact_id, sha256: revised.sha256 }, actor, now)).toThrow(/正在返工/u)
    service.rework!.review({ operation_id: uuidv7(), request_id: awaiting.request_id, expected_revision: awaiting.revision,
      action: 'accept', note: '修订符合预期', artifact_id: revised.artifact_id, artifact_hash: revised.sha256 }, actor, now)
    expect(reviewHost.list(actor, first.run_id).items[0]).toMatchObject({ status: 'accepted', node_run_id: revisedId, artifact_id: revised.artifact_id })
    await expect(human.call(action)).resolves.toMatchObject({ state: 'delivery_review', count: 0 })
  } finally {
    await test.close()
    vi.useRealTimers()
  }
})

it('reports the blocked step and missing planned file separately from its three registered files', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture({ reportRequirements: ['collection-review.md', 'summary.md'] })
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理采集材料，生成审查报告并保留原 summary.md'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    const draft = db.raw.prepare("SELECT node_run_id, attempt, action_generation FROM node_runs WHERE run_id = ? AND node_id = 'draft'")
      .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
    const files = ['collection-review.md', 'a.txt', 'b.txt']
    const [published] = files.map((fileName) => registerRunArtifact(db, {
      artifactId: uuidv7(), runId, fileName, bytes: Buffer.from('file contents'), nodeRunId: draft.node_run_id,
    }))
    const now = new Date().toISOString()
    withTx(db, (tx) => {
      recordArtifactPublication(tx, test.secret, draft, { run_id: runId, node_id: 'draft' }, files[0]!, published!)
      tx.run("UPDATE node_runs SET status = 'started' WHERE node_run_id = ?", [draft.node_run_id])
      transitionNode(tx, test.secret, { nodeRunId: draft.node_run_id, from: 'started', to: 'blocked_post', attempt: draft.attempt, revision: 0,
        reason: 'evidence_missing', verifyHuman: { reason: 'evidence_missing', missing: [] }, now })
    })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    const notice = test.notices[0]!.message
    const blockedText = notice.content.find((part) => part.type === 'text')?.text
    expect(blockedText).toContain('「整理报告」执行结果待核验')
    expect(blockedText).toContain('现有记录缺少完成核验所需的执行证据')
    expect(blockedText).toContain('还缺「summary.md」的交付记录')
    expect(blockedText).toContain('如果原要求只是保留这些文件，请先核对计划')
    expect(blockedText).toMatch(/已登记文件：.*(?:a\.txt|b\.txt|collection-review\.md)/u)
    for (const file of files) expect(blockedText).toContain(file)
    expect(blockedText).toContain('交付验收尚无通过结论')
    expect(blockedText).not.toMatch(/待办|run_id|terminal|blocked_post|evidence_missing|action_required|sha256|bytes/u)
    expect(blockedText).not.toContain(runId)
    expect(blockedText).not.toContain(published!.sha256)
    await human.admit(notice, false)
    await expect(human.render({ action: 'status' })).resolves.toEqual([
      { type: 'text', text: blockedText }, { type: 'text', text: expect.stringContaining(published!.artifact_id) },
    ])
    const { tool } = test.registered()
    const statusArgs = { action: 'status', run_id: runId }
    const storedContent = [{ type: 'text' as const, text: JSON.stringify({ run_id: runId, status: 'blocked_post' }) }]
    expect(tool.presentCall?.(statusArgs)).toEqual({ card: 'generic', title: '查看任务状态' })
    expect(tool.presentResult?.(statusArgs, { isError: false, content: storedContent, meta: { summary: blockedText! } }))
      .toEqual({ card: 'generic', content: [{ type: 'text', text: blockedText }] })
    expect(JSON.stringify(tool.presentResult?.(statusArgs, { isError: false, content: storedContent }))).not.toContain(runId)
    await expect(human.render({ action: 'artifact', file_name: 'collection-review.md' })).resolves.toEqual([
      { type: 'text', text: expect.stringContaining('「collection-review.md」的内容预览') }, { type: 'text', text: 'file contents' },
    ])
    await expect(human.call({ action: 'status', run_id: uuidv7() })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await expect(human.call({ action: 'status', task_title: '另一项任务' })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    const raw = await human.call({ action: 'status' })
    expect(raw.blocking).toContainEqual(expect.objectContaining({
      node_run_id: draft.node_run_id, status: 'blocked_post', reason: 'evidence_missing', outstanding_files: ['summary.md'],
    }))
    registerRunArtifact(db, { artifactId: uuidv7(), runId, fileName: 'summary.md', bytes: Buffer.from('summarized contents'), nodeRunId: draft.node_run_id })
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status = 'done' WHERE node_run_id = ?", [draft.node_run_id])
      tx.run("UPDATE runs SET status = 'succeeded', ended_at = ? WHERE run_id = ?", [now, runId])
      applyRunAcceptance(tx, runId, now)
    })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(2)
    const finished = test.notices[1]?.message.content.find((part) => part.type === 'text')?.text
    expect(finished).toContain('本次执行已结束')
    expect(finished).toContain('交付验收已通过')
    const accepted = finished?.split('\n').find((line) => line.includes('已通过验收的文件'))
    expect(accepted).toContain('collection-review.md')
    expect(accepted).toContain('summary.md')
    expect(finished).not.toMatch(/sha256|terminal|succeeded|run_id/u)
    await human.admit(test.notices[1]!.message, false)
    const duplicate = registerRunArtifact(db, { artifactId: uuidv7(), runId, fileName: 'summary.md', bytes: Buffer.from('another version') })
    const duplicateStatus = await human.render({ action: 'status' })
    expect(duplicateStatus[0]).toMatchObject({ text: expect.stringContaining('已登记文件：') })
    const acceptedAfterDuplication = (duplicateStatus[0] as { text: string }).text.split('\n').find((line) => line.includes('已通过验收的文件'))
    expect(acceptedAfterDuplication).not.toContain('summary.md')
    await expect(human.call({ action: 'artifact', file_name: 'summary.md' })).resolves.toMatchObject({
      state: 'error', code: 'RESOLUTION_NOT_AVAILABLE',
    })
    await expect(human.call({ action: 'artifact', artifact_id: duplicate.artifact_id })).resolves.toMatchObject({ text: 'another version' })
    for (let index = 0; index < 51; index++) {
      registerRunArtifact(db, { artifactId: uuidv7(), runId, fileName: `extra-${index}.txt`, bytes: Buffer.from('extra contents') })
    }
    await expect(human.call({ action: 'artifact', file_name: 'collection-review.md' })).resolves.toMatchObject({ text: 'file contents' })
  } finally {
    await test.close()
    vi.useRealTimers()
  }
})

it('uses the exact title for an earlier task without falling back to the latest or guessing among same-name tasks', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const other = test.session('work', 'other')
    const firstGoal = '汇总第一批合同并交付核对清单'
    await human.admit(user('/orc ' + firstGoal))
    const first = await human.call()
    await human.admit(user('/orc 汇总第二批合同并交付核对清单'))
    const second = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    for (const [runId, text] of [[first.run_id, 'first batch'], [second.run_id, 'second batch']]) {
      registerRunArtifact(db, { artifactId: uuidv7(), runId, fileName: 'checklist.md', bytes: Buffer.from(text) })
    }
    await human.admit(user('以前第一批合同那项任务做得怎么样了？'))
    await expect(human.call({ action: 'status' })).resolves.toMatchObject({ run_id: second.run_id })
    await expect(human.call({ action: 'status', task_title: first.title })).resolves.toMatchObject({ run_id: first.run_id })
    await expect(human.call({ action: 'artifact', file_name: 'checklist.md' })).resolves.toMatchObject({ text: 'first batch' })
    await expect(human.call({ action: 'status', task_title: first.title, run_id: second.run_id })).resolves.toMatchObject({ state: 'error', code: 'PAYLOAD_SCHEMA_INVALID' })
    await expect(human.render({ action: 'status', task_title: '没有这项任务' })).resolves.toEqual([
      { type: 'text', text: expect.stringContaining('没有找到匹配的任务。请在 Orchestra 面板选择') },
    ])
    await expect(human.call({ action: 'artifact', file_name: 'checklist.md' })).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    await other.admit(user('查看之前的任务'))
    await expect(other.call({ action: 'status', task_title: first.title })).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    await human.admit(user('/orc ' + firstGoal))
    const third = await human.call()
    expect(third).toMatchObject({ state: 'started', title: first.title })
    expect(third.run_id).not.toBe(first.run_id)
    await human.admit(user('第一批合同的状态是什么？'))
    await expect(human.render({ action: 'status', task_title: first.title })).resolves.toEqual([
      { type: 'text', text: expect.stringContaining('多个同名任务。请在 Orchestra 面板选择') },
    ])
  } finally { await test.close() }
})

it('keeps coincident notices for different runs read-only without borrowing either run scope', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理第一套合同'))
    const first = await human.call()
    await human.admit(user('/orc 整理第二套合同'))
    const second = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    withTx(db, (tx) => tx.run("UPDATE runs SET status = 'failed', ended_at = ? WHERE run_id IN (?, ?)",
      [new Date().toISOString(), first.run_id, second.run_id]))
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    const [left, right] = test.notices.map(({ message }) => message)
    expect(left!.source).toMatchObject({ summary: expect.stringContaining(first.title) })
    expect(right!.source).toMatchObject({ summary: expect.stringContaining(second.title) })
    await human.admitMany([left!, right!], false)
    await expect(human.call({ action: 'status' })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await expect(human.call({ action: 'status', run_id: second.run_id })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    expect(human.checkTool('read')).toMatch(/Orchestra 接管/u)
  } finally {
    await test.close()
    vi.useRealTimers()
  }
})

it('keeps approval, planning failure and terminal results in the originating DSH session', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    const other = test.session('work', 'other')
    test.plannerUnavailable(true)
    const failure = await human.admitClosed(user('/orc 请整理这些记录并交付报告'))
    expect(failure).toMatchObject({ kind: 'reject', messages: [expect.anything(), {
      source: { kind: 'plugin:dsh-orchestra', form: 'notice' },
      content: [{ type: 'text', text: expect.stringContaining('服务恢复后，可重新发送原任务') }],
    }] })
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'SERVICE_UNAVAILABLE', retryable: true })
    test.plannerUnavailable(false)
    test.badPlan(true)
    await human.admit(user('/orc 请发送涉及风险的报告'))
    await expect(human.call()).resolves.toMatchObject({ state: 'quality_blocked',
      issues: [expect.stringMatching(/涉及影响.*需要调整/u)] })
    const service = test.serviceForSession('parent')!
    expect(count(service, 'runs')).toBe(0)
    expect(test.approval).not.toHaveBeenCalled()
    test.badPlan(false)
    await human.admit(user('/orc 汇总最近办公事项，并交付一份报告'))
    const prepared = await human.call()
    expect(prepared.state).toBe('started')
    const { db } = service.orchestra
    const decision = decisionId()
    withTx(db, (tx) => openDecision(tx, {
      decisionId: decision, runId: prepared.run_id, nodeRunId: null, kind: 'pre_execution', approver: 'human', confirmRequired: true,
      payload: { target_summary: '人工核对报告' }, createdAt: new Date().toISOString(),
    }))
    const findApproval = () => test.notices.find((entry) => entry.message.content.some((part) => part.type === 'text'
      && part.text.includes('人工核对报告')))
    await expect.poll(findApproval, { timeout: 5_000 }).toMatchObject({ sessionId: 'parent' })
    const notification = findApproval()!.message
    expect(notification.source).toMatchObject({ kind: 'plugin:dsh-orchestra', form: 'notice', summary: expect.any(String),
      attentionLinks: [{ location: { kind: 'decision', sessionId: 'parent', runId: prepared.run_id, decisionId: decision } }] })
    expect(JSON.stringify(notification.content)).not.toContain(decision)
    await other.admit(notification, false)
    await expect(other.call({ action: 'review', run_id: prepared.run_id, decision_id: decision }))
      .resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await human.admit(notification, false)
    await expect(human.call()).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    test.deny(true)
    const review = { action: 'review', decision_title: '人工核对报告' }
    await expect(human.call(review)).resolves.toMatchObject({ state: 'approval_pending' })
    await expect(human.call(review)).resolves.toMatchObject({ state: 'approval_pending' })
    expect(test.approval).toHaveBeenCalledTimes(1)
    expect(db.raw.prepare('SELECT status, resolved_by FROM decisions WHERE decision_id = ?').get(decision))
      .toMatchObject({ status: 'pending', resolved_by: null })
    test.deny(false)
    await human.admit(user('请显示这次任务的审批卡'))
    await expect(human.call(review)).resolves.toMatchObject({ state: 'error', code: 'NOT_FOUND' })
    await expect(human.call({ action: 'status' })).resolves.toMatchObject({ run_id: prepared.run_id })
    const ambiguous = decisionId()
    withTx(db, (tx) => openDecision(tx, {
      decisionId: ambiguous, runId: prepared.run_id, nodeRunId: null, kind: 'audit_result', approver: 'human',
      payload: { target_summary: '人工核对报告' },
    }))
    await expect(human.call(review)).resolves.toMatchObject({ state: 'error', code: 'RESOLUTION_NOT_AVAILABLE' })
    expect(test.approval).toHaveBeenCalledTimes(1)
    await expect(human.call({ action: 'review', run_id: prepared.run_id, decision_id: decision })).resolves.toMatchObject({ state: 'approved' })
    expect(test.approval).toHaveBeenCalledTimes(3)
    expect(test.approval).toHaveBeenNthCalledWith(2, expect.objectContaining({
      agent: human.agent, toolName: 'orchestra_task', reason: expect.stringContaining('人工核对报告'),
    }))
    expect(test.approval).toHaveBeenNthCalledWith(3, expect.objectContaining({
      agent: human.agent, toolName: 'orchestra_task', reason: expect.stringMatching(/二次确认\n本次　再次确认批准「人工核对报告」吗？\n有效至　[^\n]+（UTC）[\s\S]*确认后　/u),
    }))
    expect(db.raw.prepare('SELECT status, resolved_by FROM decisions WHERE decision_id = ?').get(decision))
      .toMatchObject({ status: 'resolved', resolved_by: expect.stringMatching(/^local-dsh:/) })
    withTx(db, (tx) => {
      tx.run("UPDATE runs SET status = 'failed', ended_at = ? WHERE run_id = ?", [new Date().toISOString(), prepared.run_id])
    })
    await expect.poll(() => test.notices.find((entry) => entry.message.content.some((part) => part.type === 'text'
      && part.text.includes('本次运行失败'))), { timeout: 5_000 }).toMatchObject({ sessionId: 'parent' })
    expect(test.notices.every((entry) => entry.sessionId === 'parent')).toBe(true)
    expect(count(service, 'runs')).toBe(1)
  } finally { await test.close() }
}, 16_000)

it.each([
  ['WORKFLOW_DEFINITION_INVALID', ['nodes.2.position'], 'layout', '生成流程的布局未通过校验'],
  ['WORKFLOW_DEFINITION_INVALID', ['nodes.2.position.y'], undefined, '规划模型生成的计划未通过校验'],
  ['WORKFLOW_VALIDATION_FAILED', [], undefined, '规划模型生成的计划未通过校验'],
] as const)('reports pre-launch %s (%j) without a nonexistent task or raw details', async (code, fields, issue, heading) => {
  const privateDetail = 'private provider failure with token=fixture-secret'
  const expectedFields = fields.length ? [...fields, 'field'] : []
  const test = await fixture({ planningError: new OrchError(code, privateDetail, { fields: fields.length ? [...fields, 'provider_secret=fixture-secret'] : fields, planning_issue: issue ?? privateDetail }) })
  try {
    const human = test.session('work', 'parent')
    const assigned = user('/orc 请整理这些记录并交付报告')
    const admission = await human.admitClosed(assigned)
    expect(admission).toMatchObject({ kind: 'reject', messages: [assigned, {
      source: { kind: 'plugin:dsh-orchestra', form: 'notice', summary: `Orchestra ${heading}` },
      content: [{ type: 'text', text: expect.stringContaining('执行尚未开始') }],
    }] })
    const { text, summary } = await human.invoke()
    const receipt = JSON.parse(text)
    expect(receipt).toMatchObject({ state: 'error', code, message: expect.stringContaining('执行尚未开始'),
      diagnostic: { phase: 'proposal', validation_fields: expectedFields, run_state: 'not_started', ledger_persistence: 'recorded' } })
    expect(receipt.validation_fields ?? []).toEqual(expectedFields)
    const rendered = JSON.stringify(await human.render())
    for (const field of fields) {
      for (const output of [text, summary, rendered, JSON.stringify(admission)]) expect(output).toContain(field)
    }
    const rows = readOrcTestJournal(join(test.directory, 'orchestra', 'orc-command-failures.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ request_key: receipt.diagnostic.request_key, phase: 'proposal', validation_fields: expectedFields })]))
    const card = test.registered().tool.presentResult?.({ action: 'start' }, { isError: true, content: [] })
    expect(card).toMatchObject({ content: [{ type: 'text', text: expect.stringContaining('没有返回可显示的接单回执') }] })
    for (const output of [text, summary, rendered, JSON.stringify(card), JSON.stringify(admission)]) {
      expect(output).not.toMatch(/面板|fixture-secret|provider_secret|private provider failure|run_id|plan_id/u)
    }
    expect(JSON.stringify(rows)).not.toMatch(/fixture-secret|provider_secret|private provider failure/u)
    const service = test.serviceForSession('parent')!
    expect(count(service, 'task_plans')).toBe(0)
    expect(count(service, 'runs')).toBe(0)
    expect(count(service, 'chat_task_receipts')).toBe(0)
  } finally { await test.close() }
})

it.each(['rejected', 'expired', 'changed'] as const)(
  'keeps a once-approved high-risk decision open when the second confirmation is %s',
  async (scenario) => {
    const test = await fixture()
    let clock: ReturnType<typeof vi.spyOn> | undefined
    const answer = Promise.withResolvers<'rejected' | 'allowed-once'>()
    try {
      const human = test.session('work', 'parent')
      await human.admit(user('/orc 把材料整理成办公会报告'))
      const started = await human.call()
      const { orchestra: { db, commands } } = test.serviceForSession('parent')!
      const id = decisionId()
      const contentHash = 'b'.repeat(64)
      withTx(db, (tx) => openDecision(tx, {
        decisionId: id, runId: started.run_id, nodeRunId: null, kind: 'pre_execution', approver: 'human',
        confirmRequired: true, contentHash, payload: { target_summary: '运行前确认' },
      }))
      await human.admit(user('请显示执行审批'))
      test.approval.mockResolvedValueOnce('allowed-once').mockImplementationOnce(() => answer.promise)
      const reviewing = human.call({ action: 'review', run_id: started.run_id, decision_id: id })
      await expect.poll(() => test.approval.mock.calls.length).toBe(2)
      const second = test.approval.mock.calls[1]![0]
      expect(second.agent).toBe(human.agent)
      expect(second.reason.split('\n').slice(3, 6)).toEqual(test.approval.mock.calls[0]![0].reason.split('\n').slice(2, 5))
      expect(test.approval.mock.calls[0]![0].reason.split('\n')[1]).toBe('本次　批准「运行前确认」吗？')
      expect(second.reason.split('\n')[1]).toBe('本次　再次确认批准「运行前确认」吗？')
      expect(test.approval.mock.calls[0]![0].reason).toContain('确认后　还需在下一张卡片完成二次确认。')
      expect(second.reason.split('批准「运行前确认」')).toHaveLength(2)
      expect(second.reason).not.toContain(contentHash)
      expect(second.reason).not.toContain(id)
      expect(second.reason.split('\n')[2]).toMatch(/^有效至　.*（UTC）$/u)
      expect(second.signal).not.toBe(test.approval.mock.calls[0]![0].signal)
      const decisionState = () => db.raw.prepare('SELECT status, revision, resolved_by FROM decisions WHERE decision_id = ?').get(id)
      expect(decisionState()).toMatchObject({ status: 'pending', revision: 1, resolved_by: null })
      expect(db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE type = 'decision.resolved'").get()?.n).toBe(0)
      if (scenario === 'changed') {
        const actor = String(db.raw.prepare('SELECT created_by FROM task_plans').get()?.created_by)
        commands.acknowledgeDecision({ decisionId: id, revision: 1, operationId: uuidv7(),
          actor: { kind: 'human', id: actor }, now: new Date().toISOString() })
      }
      if (scenario === 'expired') {
        const afterExpiry = Date.now() + 121_000
        clock = vi.spyOn(Date, 'now').mockReturnValue(afterExpiry)
      }
      answer.resolve(scenario === 'rejected' ? 'rejected' : 'allowed-once')
      const expected = scenario === 'changed' ? { state: 'error', code: 'DECISION_REVISION_CONFLICT' }
        : scenario === 'expired' ? { state: 'error', code: 'CONFIRMATION_EXPIRED' } : { state: 'approval_pending' }
      await expect(reviewing).resolves.toMatchObject(expected)
      expect(decisionState()).toMatchObject({
        status: scenario === 'changed' ? 'acknowledged' : 'pending', revision: scenario === 'changed' ? 2 : 1, resolved_by: null,
      })
    } finally {
      answer.resolve('rejected')
      clock?.mockRestore()
      await test.close()
    }
  },
)

it('keeps brain-only notes out of native result and conversation export content', async () => {
  const test = await fixture({ routing: { enabled: false } })
  try {
    const human = test.session('a', 'brain')
    await human.admit(user('/orc 归纳会议事项，交付清单'))
    const launched = await human.call()
    expect(launched).toMatchObject({ state: 'started', run_id: expect.any(String) })
    const svc = test.serviceForSession('brain')!
    const run = svc.orchestra.db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=?").get(launched.run_id)!
    svc.orchestra.db.raw.prepare("UPDATE node_runs SET status='started',executor_session_id='child',lease_expires_at='2099-01-01T00:00:00.000Z' WHERE node_run_id=?").run(String(run.node_run_id))
    const marker = 'AUDIT_SYNTHETIC_BRAIN_ONLY'
    const binding = { node_run_id: String(run.node_run_id), attempt: Number(run.attempt),
      action_generation: Number(run.action_generation), executor_session_id: 'child' }
    const shared = 'AUDIT_SYNTHETIC_SHARED'
    // Recreate a valid private record that could have been written by the previous version.
    const scope = 'brain'
    const author = 'draft'
    const bodyDigest = createHmac('sha256', test.secret).update('run-note-body\0')
      .update(JSON.stringify([launched.run_id, binding.node_run_id, 'node', author, scope,
        binding.attempt, binding.action_generation, marker])).digest('hex')
    withTx(svc.orchestra.db, (tx) => {
      const entry = appendEvent(tx, { type: 'run.note_created', runId: launched.run_id, nodeRunId: binding.node_run_id,
        payload: { actor_kind: 'node', attempt: binding.attempt, action_generation: binding.action_generation,
          scope, body_digest: bodyDigest, evidence_strength: 'none' } })
      tx.run('INSERT INTO run_note_bodies(event_seq,body,author) VALUES (?,?,?)', [entry.seq, marker, author])
    })
    svc.runNotes!.callNode(binding, { action: 'add', scope: 'run', body: shared }, 'shared-note', new Date().toISOString())
    await human.admit(user('查看这次运行的便条'))
    expect(await human.call({ action: 'status', run_id: launched.run_id })).toMatchObject({ blocking: expect.any(Array) })
    const args = { action: 'notes', run_id: launched.run_id }
    const result = await human.invoke(args)
    const savedHistory = { type: 'tool/result', content: await human.render(args) }
    expect(JSON.stringify(result)).not.toContain(marker)
    expect(JSON.stringify(savedHistory)).not.toContain(marker)
    expect(JSON.stringify(savedHistory)).toContain(shared)
    expect(svc.orchestra.db.raw.prepare('SELECT COUNT(*) n FROM run_note_bodies WHERE body=?').get(marker)?.n).toBe(1)
  } finally { await test.close() }
})

it('C03 clarification remains a discussion until a fresh explicit command',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:[],constraints:[],open_conditions:snapshot.current.text==='帮我整理一下'?['缺少交付物']:[]})})
 try{
   const human=test.session('work','parent')
   await human.admit(user('/orc 帮我整理一下'))
   expect(await human.call()).toMatchObject({state:'clarification_required'})
   await human.admit(user('用 office-sample.csv，按天分组，只读不修改原表'))
   expect(test.planner).not.toHaveBeenCalled()
   await human.admit(user('/orc 用 office-sample.csv 按天分组，交付清单'))
   expect(await human.call()).toMatchObject({state:'started'})
   expect(test.planner.mock.calls.at(-1)?.[0].goal).toContain('office-sample.csv')
 }finally{await test.close()}
})

function attachmentOnlyMessage(): Message {
  type ImagePart = Extract<Message['content'][number], { type: 'image' }>
  const attachmentId = uuidv7() as ImagePart['attachment']['attachmentId']
  return { ...user(''), content: [{ type: 'image', attachment: {
    attachmentId, mediaType: 'image/png', bytes: 68, width: 1, height: 1, name: 'sample.png',
  } }] }
}

it('C03 ordinary cancellation and supplementation never resume a command',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:[],constraints:[],open_conditions:['缺少材料']})})
 try{
   const human=test.session('work','audit-clarify');await human.admit(user('/orc 帮我整理一下'))
   expect(await human.call()).toMatchObject({state:'clarification_required'})
   for(const text of ['算了','这次按负责人分组','开始做吧'])await human.admit(user(text))
   expect(test.handoff).toHaveBeenCalledOnce();expect(test.planner).not.toHaveBeenCalled()
 }finally{await test.close()}
})

it('入口回归 C10 preserves the outcome of a previously successful task', async () => {
 const t=await fixture()
 try {
  const h=t.session('work','audit-stop')
  await h.admit(user('/orc 归纳会议事项，交付清单'))
  const r=await h.call()
  expect(r.state).toBe('started')
  const db=t.serviceForSession('audit-stop')!.orchestra.db
  db.raw.prepare("UPDATE node_runs SET status='done' WHERE run_id=?").run(r.run_id)
  db.raw.prepare("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?").run(new Date().toISOString(),r.run_id)
  await h.admit(user('请停止刚才的任务'))
  const outcome=await h.invoke({action:'stop',run_id:r.run_id})
  expect(JSON.parse(outcome.text).status).toBe('succeeded')
  expect(outcome.summary).toContain('此前已完成')
 } finally {await t.close()}
})
it('入口回归 C10 waits for execution confirmation before reporting an active task stopped', async () => {
 const t=await fixture()
 try {
  const h=t.session('work','audit-active')
  await h.admit(user('/orc 归纳会议事项，交付清单'))
  const r=await h.call()
  expect(r.state).toBe('started')
  const db=t.serviceForSession('audit-active')!.orchestra.db
  db.raw.prepare("UPDATE node_runs SET status='started',executor_session_id='fixture-child' WHERE run_id=?").run(r.run_id)
  await h.admit(user('请停止刚才的任务'))
  t.approval.mockResolvedValueOnce('allowed-once')
  const outcome=await h.call({action:'stop',run_id:r.run_id})
  const attempt=db.raw.prepare("SELECT status,fence_state FROM node_runs WHERE run_id=?").get(r.run_id)
  expect(outcome.state).toBe('stop_requested')
  expect(outcome.status).toBe('running')
  expect(attempt).toMatchObject({status:'stopping'})
 } finally {await t.close()}
})
it('入口回归 C04 leaves ordinary image attachments with the host', async () => {
 const t=await fixture()
 try {
  const h=t.session('work','audit-file')
  const msg = attachmentOnlyMessage()
  await h.admit(msg)
  await h.call()
  expect(await h.checkTool('read')).toBeUndefined()
 } finally {await t.close()}
})

it('入口回归 C05 defers the task even when the user separately protects the source file',async()=>{
 const t=await fixture()
 try {const h=t.session('work','audit-delay')
 const input='请生成审计报告。先不要执行这项任务。不要修改原文件。'
 await h.admit(user(input));await h.call()
 expect(t.planner).not.toHaveBeenCalled()
 }finally{await t.close()}
})
it('入口回归 C04 keeps native read available after a standalone file',async()=>{
 const t=await fixture()
 try {const h=t.session('work','audit-read')
 const msg = attachmentOnlyMessage()
 await h.admit(msg)
 expect(await h.checkTool('read')).toBeUndefined()
 }finally{await t.close()}
})

it('入口回归 C07 shows every approved step, deliverables and plan version', ()=>{
const final = '核对后发送完整审核结果与最新修订明细；将清单与摘要交给负责本次项目验收的客户甲'
const text = formatChatApproval({step:'启动', reason:'核对范围', operation:'启动', consequence:'开始运行',
planSteps:[...Array.from({length:8}, (_, i) => '阶段' + (i + 1)), final],
deliverables:['核对清单'], planVersion:'plan-9 / hash-9'})
expect(text).toContain('9. ' + final);expect(text).toContain('核对清单');expect(text).toContain('plan-9 / hash-9')
})

it('C10 stops the task explicitly named by the human instead of the last status target', async () => {
  const test = await fixture()
  try {
    const human = test.session('work', 'named-stop')
    await human.admit(user('/orc 整理第一批合同'))
    const first = await human.call()
    await human.admit(user('/orc 整理第二批合同'))
    const second = await human.call()
    await human.admit(user('查看第一批合同，然后停止第二批合同'))
    await expect(human.call({ action: 'status', task_title: first.title })).resolves.toMatchObject({ run_id: first.run_id })
    await expect(human.call({ action: 'stop', task_title: second.title, run_id: first.run_id }))
      .resolves.toMatchObject({ state: 'error', code: 'PAYLOAD_SCHEMA_INVALID' })
    await expect(human.call({ action: 'stop', task_title: second.title }))
      .resolves.toMatchObject({ state: 'stop_requested', run_id: second.run_id })
    const { db } = test.serviceForSession('named-stop')!.orchestra
    expect(db.raw.prepare('SELECT cancel_requested_at FROM runs WHERE run_id=?').get(first.run_id)?.cancel_requested_at).toBeNull()
    expect(db.raw.prepare('SELECT cancel_requested_at FROM runs WHERE run_id=?').get(second.run_id)?.cancel_requested_at).not.toBeNull()
    expect(test.approval).toHaveBeenCalledWith(expect.objectContaining({ reason: expect.stringContaining(second.title) }))
  } finally { await test.close() }
})

it.each([
  ['revision', 'allowed-once', false],
  ['revision', 'rejected', false],
  ['revision', 'allowed-once', true],
  ['discarded', 'allowed-once', false],
  ['discarded', 'rejected', false],
  ['same_plan_started', 'rejected', true],
  ['ledger_failure', 'allowed-once', false],
] as const)('keeps plan identity and progress when an old approval completes (%s, %s, started=%s)', async (scenario, answer, alreadyStarted) => {
  const test = await fixture({ routing: { enabled: true } })
  const approvalEntered = Promise.withResolvers<void>()
  const approvalResult = Promise.withResolvers<'rejected' | 'allowed-once'>()
  test.approval.mockImplementationOnce(async () => { approvalEntered.resolve(); return approvalResult.promise })
  const definition = {
    name: '材料复核', nodes: [{ node_id: 'start', type: 'trigger' },
      { node_id: 'gate', type: 'approval', title: '确认材料范围', config: { prompt: '确认材料范围', on_timeout: 'fail' } },
      { node_id: 'draft', type: 'agent' }],
    edges: [{ from: 'start', to: 'gate' }, { from: 'gate', to: 'draft' }],
  }
  test.workflowGenerator.mockResolvedValue(definition)
  const original = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async input => {
    const result = await original(input)
    const step = result.steps[0]!
    return { ...result, steps: [{ ...step, node_id: 'gate', description: '确认材料范围' }, { ...step, depends_on: ['gate'] }] }
  })
  try {
    const human = test.session('work', 'revision-approval')
    const pending = human.admit(user('/orc 整理材料并交付复核报告'))
    await approvalEntered.promise
    const service = test.serviceForSession('revision-approval')!
    const old = service.planning.listDrafts('local-dsh:fixture').items[0]!
    const actor = 'local-dsh:fixture'
    const updated = scenario === 'revision' || scenario === 'ledger_failure'
      ? service.planning.grantMaterials({ operation_id: uuidv7(), plan_id: old.plan_id,
        content_hash: old.content_hash, nodes: ['draft'], items: [{ name: '材料.txt', body: '只授权整理步骤读取' }] },
        actor, new Date().toISOString()) : old
    if (scenario === 'discarded') service.planning.discard({ plan_id: old.plan_id, content_hash: old.content_hash }, actor, new Date().toISOString())
    const existing = alreadyStarted ? service.planning.confirm({ plan_id: updated.plan_id, content_hash: updated.content_hash, confirmed: true }, actor, new Date().toISOString()) : undefined
    if (scenario === 'ledger_failure') service.orchestra.db.raw.exec(`CREATE TEMP TRIGGER fixture_diagnostic_write_failure
      BEFORE INSERT ON events WHEN NEW.type='chat.planning_failed' BEGIN SELECT RAISE(ABORT,'fixture-secret'); END`)
    approvalResult.resolve(answer)
    await pending
    const receipt = await human.call()
    if (scenario === 'same_plan_started') {
      expect(receipt).toMatchObject({ state: 'started', run_id: existing!.run_id, replayed: true })
    } else {
      expect(receipt).toMatchObject({ state: 'error', code: 'CONFIRMATION_MISMATCH',
        reason: scenario === 'discarded' ? 'plan_discarded' : 'plan_updated',
        diagnostic: { phase: 'approval', run_state: 'check_receipt', ledger_persistence: scenario === 'ledger_failure' ? 'write_failed' : 'recorded' } })
      const rendered = JSON.stringify(await human.render())
      expect(rendered).toContain(scenario === 'discarded' ? '已放弃' : '取回最新计划')
      expect(rendered).toContain('不要重复启动')
      expect(rendered).not.toMatch(/fixture-secret|尚未启动任何新运行/u)
      if (scenario === 'ledger_failure') expect(rendered).toContain('失败记录未能写入')
    }
    expect(count(service, 'runs')).toBe(alreadyStarted ? 1 : 0)
    expect(service.planning.progress(actor).items).toMatchObject([{ plan_id: updated.plan_id,
      stage: alreadyStarted ? 'started' : scenario === 'discarded' ? 'cancelled' : 'approval' }])
  } finally { approvalResult.resolve('rejected'); await test.close() }
})

it('uses the production semantic transport for previously unseen task wording and persists its source-bound contract', async () => {
  const test = await fixture({ interpret: input => ({ kind: 'task', relation: 'new', timing: 'immediate',
    quote: input.current.text, constraints: [] }) })
  try {
    const human = test.session('work', 'semantic-production')
    const request = user('/orc 请出一份周报。')
    await human.admit(request)
    expect(await human.call()).toMatchObject({ state: 'started' })
    expect(test.interpret).toHaveBeenCalledTimes(1)
    expect(test.planner.mock.calls[0]?.[0].requirements_contract).toMatchObject({ version: 1,
      start_policy: 'immediate', sources: [{ message_id: request.id, text: '请出一份周报。' }] })
  } finally { await test.close() }
})

it('keeps a human-named task title inside the approved plan hash and scopes status to its signed source', async () => {
  const test = await fixture({ interpret: input => ({ kind: 'task', relation: 'new', timing: 'immediate',
    quote: input.current.text, constraints: [] }) })
  try {
    const human = test.session('work', 'semantic-named-title')
    const title = '周报-定稿'
    await human.admit(user(`/orc 请创建任务「${title}」并整理这批记录`))
    const accepted = await human.call()
    expect(accepted).toMatchObject({ state: 'started', title })

    const { db } = test.serviceForSession('semantic-named-title')!.orchestra
    const taskId = db.raw.prepare('SELECT task_id FROM runs WHERE run_id=?').get(accepted.run_id)?.task_id as string
    const plan = db.raw.prepare('SELECT proposal_json FROM task_plans WHERE owner_task_id=?').get(taskId) as { proposal_json: string }
    expect(JSON.parse(plan.proposal_json)).toMatchObject({ title })

    // Simulate an older approved plan whose generated title expanded the human's exact name.
    db.raw.prepare('UPDATE tasks SET title=? WHERE task_id=?').run('旧版本扩写标题', taskId)
    await expect(human.call({ action: 'status', task_title: title })).resolves.toMatchObject({ run_id: accepted.run_id })
    await expect(human.call({ action: 'status', task_title: '另一个任务' })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await expect(human.call({ action: 'status', run_id: taskId })).resolves.toMatchObject({ run_id: accepted.run_id })
    await expect(human.call({ action: 'status', run_id: 'tsk_unrelated_task' })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
  } finally { await test.close() }
})

it('replays a durable admission after the live Agent is recreated even when the model becomes unavailable', async () => {
  const test = await fixture()
  try {
    const original = test.session('work', 'semantic-replay')
    const request = user('/orc 整理一份周报')
    await original.admit(request)
    const accepted = await original.call()
    expect(accepted).toMatchObject({ state: 'started' })
    const before = test.interpret.mock.calls.length
    test.interpret.mockImplementation(() => { throw Error('model unavailable after restart') })
    const reopened = test.session('work', 'semantic-replay')
    await reopened.admit({ ...request, id: uuidv7() as Message['id'] })
    expect(await reopened.call()).toMatchObject({ state: 'started', run_id: accepted.run_id })
    expect(test.interpret).toHaveBeenCalledTimes(before)
    expect(test.planner).toHaveBeenCalledTimes(1)
    expect(count(test.serviceForSession('semantic-replay')!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it('returns a durable plan-only preview with no execution and no native approval popup', async () => {
  const test = await fixture({ interpret: input => ({ kind: 'task', relation: 'new', timing: 'plan_only',
    quote: input.current.text, constraints: [] }) })
  try {
    const human = test.session('work', 'semantic-plan')
    const message = user('/orc 先给我一份周报计划，确认后再执行')
    await human.admit(message)
    expect(await human.call()).toMatchObject({ state: 'plan_ready', plan_id: expect.any(String) })
    expect(test.planner).toHaveBeenCalledTimes(1)
    expect(test.approval).not.toHaveBeenCalled()
    const service = test.serviceForSession('semantic-plan')!
    expect(count(service, 'runs')).toBe(0)
    const plan = service.orchestra.db.raw.prepare('SELECT plan_id,content_hash,created_by FROM task_plans').get()!
    test.planningForSession('semantic-plan').discard({ plan_id: String(plan.plan_id), content_hash: String(plan.content_hash) }, String(plan.created_by), new Date().toISOString())
    await human.admit(message)
    expect(await human.call()).toMatchObject({ state: 'draft_discarded' })
    expect(test.interpret).toHaveBeenCalledTimes(1)
  } finally { await test.close() }
})

it.each(['为本次会议整理清单，只制定计划，不启动任务。', '先给我一份周报计划，确认后再执行。',
  '为本次会议整理清单，先别执行。','为本次会议整理清单，请不要开始执行任务。',
  '为本次会议整理清单，计划给我看，等我批准后再执行。',
  '如果已有项目清单，照其格式整理周会材料，不过这次只制定计划，不启动任务。',
  '为本次会议整理清单，除非我批准，否则别启动任务。', '为本次会议整理清单，如果我没有确认，就不要启动任务。',
  '为本次会议整理清单，除非我批准「方案审核」步骤，否则别启动整项任务。',
  '为本次会议整理清单，必须先由我批准「方案审核」步骤，再启动整项任务。'])(
  'an authenticated planning-only request stays a draft until its exact plan is confirmed (%s)', async goal => {
    const test = await fixture({handoff: snapshot => ({proposed_brief:snapshot.current.text,
      source_message_ids:[snapshot.current.message_id], constraints:[], open_conditions:[]})})
    try {
      const human = test.session('work', 'source-plan-confirmation')
      await human.admit(user('/orc ' + goal))
      const receipt = await human.call()
      expect(receipt).toMatchObject({state:'plan_ready', plan_id:expect.any(String)})
      const service = test.serviceForSession('source-plan-confirmation')!
      expect(count(service, 'runs')).toBe(0)
      expect(test.approval).not.toHaveBeenCalled()
      const row = service.orchestra.db.raw.prepare('SELECT content_hash,created_by FROM task_plans WHERE plan_id=?').get(String(receipt.plan_id))!
      const command = {plan_id:String(receipt.plan_id), content_hash:String(row.content_hash), confirmed:true as const}
      const planning = test.planningForSession('source-plan-confirmation')
      const now = new Date().toISOString()
      const result = planning.confirm(command, String(row.created_by), now)
      expect(planning.confirm(command, String(row.created_by), now)).toMatchObject({run_id:result.run_id, replayed:true})
      expect(count(service, 'runs')).toBe(1)
    } finally { await test.close() }
  })

it('ordinary hold, acknowledgments and fabricated note capability do not create a task',async()=>{
 const test=await fixture()
 try{
   const human=test.session('work','semantic-held')
   for(const text of ['请整理周报，先别执行，也别改原件','收到','查看摘要'])await human.admit(user(text))
   expect(await human.call({action:'review_brain_notes'})).toMatchObject({state:'error'})
   expect(test.handoff).not.toHaveBeenCalled();expect(test.serve).not.toHaveBeenCalled();expect(test.planner).not.toHaveBeenCalled()
 }finally{await test.close()}
})

it('keeps ordinary image questions and long explanations with host tools and skips interpretation when disabled', async () => {
  const routing = { enabled: true }
  const test = await fixture({ routing })
  try {
    const human = test.session('work', 'semantic-ordinary')
    const withImage = { ...attachmentOnlyMessage(), content: [
      { type: 'text', text: '这张图讲什么？' }, ...attachmentOnlyMessage().content,
    ] } as Message
    await human.admit(withImage)
    expect(human.checkTool('read')).toBeUndefined()
    await human.admit(user('请解释以下文字：' + '示例'.repeat(1100)))
    expect(human.checkTool('read')).toBeUndefined()
    routing.enabled = false
    await human.admit(user('请出一份周报'))
    expect(test.interpret).not.toHaveBeenCalled()
    expect(test.planner).not.toHaveBeenCalled()
  } finally { await test.close() }
})

it('discards a handoff when the source turn is cancelled during the model call',async()=>{
 const blocked=Promise.withResolvers<unknown>(), entered=Promise.withResolvers<void>()
 const test=await fixture({handoff:async()=>{entered.resolve();return blocked.promise}})
 try{
   const human=test.session('work','handoff-cancel')
   const pending=human.admit(user('/orc 请出周报'))
   const outcome=pending.then(()=>null,e=>e)
   // Cancel exactly when the model has been called, independent of first-open database migration speed.
   await Promise.race([entered.promise,outcome])
   expect(test.handoff).toHaveBeenCalledTimes(1)
   human.signal.abort(new DOMException('operator cancelled','AbortError'))
   blocked.resolve({proposed_brief:'请出周报',source_message_ids:[],constraints:[],open_conditions:[]})
   expect(await outcome).toBeTruthy()
   expect(test.planner).not.toHaveBeenCalled();expect(count(test.serviceForSession('handoff-cancel')!,'runs')).toBe(0)
 }finally{await test.close()}
})

it('两次原生工具拒绝后仍进入最终说明步骤，并且提示只注入一次', async () => {
  const test = await fixture()
  try {
    const human = test.session('workspace', 'report-after-denial')
    await human.admit(user('/orc 整理办公室事项，交付一份报告'))
    expect(human.checkTool('skill')).toContain('Orchestra 接管')
    expect(human.checkTool('bili_hot')).toContain('Orchestra 接管')
    const recovery = await human.admitMany([], false, false)
    expect(recovery).toMatchObject({ kind: 'enter', messages: [expect.objectContaining({
      content: [expect.objectContaining({ text: expect.stringContaining('现在用已有通知给出最终回复') })],
    })] })
    expect(human.checkTool('orchestra_task')).toBeUndefined()
    const next = await human.admitMany([], false, false)
    expect(next).toEqual({ kind: 'enter', messages: [] })
    await expect(human.call({ action: 'status' })).resolves.toHaveProperty('run_id')
    expect(count(test.serviceForSession('report-after-denial')!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it.each(['succeeded', 'succeeded_with_unverified', 'failed', 'failed_with_unverified', 'cancelled', 'orphaned'])
('重新检查旧版 %s 入队回执，丢弃后重投同一通知，只在来源会话落盘后确认', async status => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    withTx(db, tx => tx.run('UPDATE runs SET status=?,ended_at=? WHERE run_id=?', [status, new Date().toISOString(), runId]))
    // The old version acknowledged durable insertion before any visible user/message.
    reportFixtureChatRun(db, runId, 'terminal:' + status)
    const readKey = () => db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    const first = test.notices[0]!.message
    expect(first.source).toMatchObject({ final: true })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    expect(readKey()).toBe('terminal:' + status)
    const inbox=async()=>((await (await test.inspect({action:'query',query:{group:'inbox',trace:runId}})).json()).data.rows as Array<{kind:string}>).map(r=>r.kind)
    expect(await inbox()).not.toContain('receipt')
    human.nextStep.splice(human.nextStep.findIndex(message => message.id === first.id), 1)
    human.events.push({ type: 'agent/inbox/spliced', data: { target: 'nextStep', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } })
    human.dispatch.emit('agent/inbox/discarded', { message: first })
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]!.message.id).toBe(first.id)
    await human.admit(test.notices[1]!.message, false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(readKey()).toBe('delivered:terminal:' + status)
    const recorded=await inbox()
    expect(recorded).toEqual(expect.arrayContaining(['mailbox_enqueue','mailbox_discard','mailbox_retry','mailbox_claim','receipt']))
    expect(recorded.filter(k=>k==='receipt')).toHaveLength(1)
    expect(test.notices).toHaveLength(2)
    expect(count(test.serviceForSession('parent')!, 'runs')).toBe(1)
  } finally { await test.close(); vi.useRealTimers() }
})

it('claimed 后的 pre-step 拒绝会恢复通知，在途 claim 与失败 flush 都不会假确认或重复入队', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    withTx(db, tx => tx.run("UPDATE runs SET status='failed',ended_at=? WHERE run_id=?", [new Date().toISOString(), runId]))
    const readKey = () => db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key
    test.flush.mockResolvedValueOnce(false)
    await vi.advanceTimersByTimeAsync(2000)
    const first = test.notices[0]!.message
    expect(readKey()).toBeNull()
    human.nextStep.splice(human.nextStep.findIndex(message => message.id === first.id), 1)
    human.dispatch.emit('agent/inbox/claimed', { message: first, turn: 50 })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    human.events.push({ type: 'turn/end', data: { turn: 50, reason: { kind: 'blocked' } } })
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]!.message.id).toBe(first.id)
    await human.admit(test.notices[1]!.message, false)
    test.flush.mockResolvedValueOnce(false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(readKey()).toBeNull()
    await vi.advanceTimersByTimeAsync(2000)
    expect(readKey()).toBe('delivered:terminal:failed')
    expect(test.notices).toHaveLength(2)
  } finally { await test.close(); vi.useRealTimers() }
})

it.each(['applied', 'replayed', 'rejected', 'old-attempt', 'old-generation'] as const)
('终态会话只显示本次已采纳失败回报的原因与下一步（%s）', async mode => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    const now = new Date().toISOString()
    const completion = { outcome: 'blocked', reason: '执行时限已到，资料尚未整理完成。',
      next_action: '缩小整理范围后重试。', missing: ['完整分类清单'] }
    withTx(db, tx => {
      const node = tx.get<{ node_run_id: string; attempt: number; action_generation: number }>(
        "SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_type='agent'", [runId])!
      tx.run("UPDATE node_runs SET status='failed' WHERE node_run_id=?", [node.node_run_id])
      tx.run("UPDATE runs SET status='failed',ended_at=? WHERE run_id=?", [now, runId])
      tx.run('INSERT INTO report_registry(report_id,node_run_id,attempt,report_seq,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
        ['failed-report', node.node_run_id, node.attempt, 1, mode === 'rejected' ? 'rejected' : mode === 'replayed' ? 'replayed' : 'applied', now, now])
      appendNodeRunEvent(tx, test.secret, node.node_run_id, 'report_applied', { report_id: 'failed-report', report_seq: 1,
        next_status: 'failed', attempt: node.attempt + (mode === 'old-attempt' ? 1 : 0),
        action_generation: node.action_generation + (mode === 'old-generation' ? 1 : 0), completion })
    })
    const result = await human.invoke({ action: 'status' })
    const valid = mode === 'applied' || mode === 'replayed'
    expect(JSON.parse(result.text).failure_details).toHaveLength(valid ? 1 : 0)
    if (valid) {
      expect(result.summary).toContain(completion.reason)
      expect(result.summary).toContain('下一步：' + completion.next_action)
      expect(result.summary).toContain('完整分类清单')
    } else expect(result.summary).not.toContain(completion.reason)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    const text = test.notices[0]!.message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
    expect(text.includes(completion.reason)).toBe(valid)
  } finally { await test.close(); vi.useRealTimers() }
})

it.each(['new', 'actions', 'decision', 'blocked'] as const)
('当前回合收到可跳转待办，旧版 %s 通知仅补送一次，不猜测批准或重试参数', async legacy => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId, task_id: taskId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    const id = decisionId()
    withTx(db, tx => openDecision(tx, { decisionId: id, runId, nodeRunId: null, kind: 'startup_unknown',
      approver: 'human', payload: { target_summary: '这次执行的启动状态有待确认。' } }))
    if (legacy !== 'new') {
      const before = await human.call({ action: 'status' })
      const pair = [id, before.decisions[0].revision]
      const oldKey = legacy === 'actions' ? 'actions:' + sha256Hex(JSON.stringify(pair))
        : legacy === 'decision' ? 'decision:' + sha256Hex(JSON.stringify([pair]))
          : 'blocked:' + sha256Hex(JSON.stringify([]))
      reportFixtureChatRun(db, runId, 'delivered:' + oldKey)
    }
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    const notification = test.notices[0]!
    expect(notification.target).toBe('nextStep')
    expect(human.nextTurn).toHaveLength(0)
    expect(human.nextStep).toHaveLength(1)
    expect(notification.message.source).toMatchObject({ attentionLinks: [{ location: {
      kind: 'decision', workspaceId: 'work', sessionId: 'parent', taskId, runId, decisionId: id,
    } }] })
    // This is another step of the active originating turn, not a follow-up turn.
    await human.admit(notification.message, false, false)
    expect(await human.call({ action: 'status' })).toMatchObject({ decisions: [{ kind: 'startup_unknown',
      explanation: { title: '启动情况待核实' } }], attention_links: [{ location: { decisionId: id } }] })
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await human.invoke({ action: 'review', decision_title: '启动状态待确认' })
      expect(JSON.parse(result.text)).toMatchObject({ kind: 'panel_review', location: { decisionId: id, runId } })
      expect(result.summary).toContain('前往审批中心')
      expect(test.registered().tool.output.presentationMeta?.({}, result)).toMatchObject({ location: { decisionId: id } })
    }
    expect(test.approval).not.toHaveBeenCalled()
    expect(db.raw.prepare('SELECT status,resolved_by FROM decisions WHERE decision_id=?').get(id))
      .toMatchObject({ status: 'pending', resolved_by: null })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    expect(db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key)
      .toMatch(/^delivered:actions:v3:/u)
    expect(count(test.serviceForSession('parent')!, 'runs')).toBe(1)
  } finally { await test.close(); vi.useRealTimers() }
})

it.each(['正在使用', '会话先于账本恢复'] as const)('同一审批获宿主停止回执后给来源会话一次更新，保留人工核验（%s）', async mode => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture({ routing: { enabled: false } })
  try {
    let human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const { db, runtime } = test.serviceForSession('parent')!.orchestra
    const decision = decisionId()
    const now = new Date().toISOString()
    const nodeId = withTx(db, tx => {
      const node = tx.get<{ node_run_id: string }>("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_type='agent' ORDER BY seq LIMIT 1", [runId])!
      tx.run("UPDATE node_runs SET status='stopping', attempt=1, action_generation=1, executor_agent_id='sample-worker' WHERE node_run_id=?", [node.node_run_id])
      expect(openOrdinaryRecoveryDecision(tx, runtime.secret, node.node_run_id, 'action_overrun', now, decision)).toBe(true)
      return node.node_run_id
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]!.message.content).toContainEqual(expect.objectContaining({ text: expect.stringContaining('执行超时，等待处理') }))
    await human.admit(test.notices[0]!.message, false)
    if (mode === '会话先于账本恢复') {
      const history = structuredClone(human.events)
      human.dispatch.emit('agent/disposed', {})
      human = test.session('work', 'parent')
      human.events.push(...history)
      Object.assign(human.agent, { status: 'idle' })
      const service = test.services.get('parent')!
      test.services.delete('parent')
      try { await human.dispatch.serial('agent/created', { source: 'resume' }) }
      finally { test.services.set('parent', service) }
      const other = test.session('other-workspace', 'other-source')
      await other.dispatch.serial('agent/created', { source: 'startup' })
    }
    const approvalCount = test.approval.mock.calls.length
    const planCount = test.planner.mock.calls.length
    withTx(db, tx => recordOrdinaryHostStop(tx, runtime.secret, {
      nodeRunId: nodeId, attempt: 1, generation: 1, agentId: 'sample-worker', stoppedAt: now,
    }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    const notice = test.notices[1]!
    expect(notice.sessionId).toBe('parent')
    expect(notice.message.content).toContainEqual(expect.objectContaining({ text: expect.stringContaining('执行已停止，结果待核验') }))
    if (mode === '会话先于账本恢复') {
      expect(notice.target).toBe('direct')
      await vi.advanceTimersByTimeAsync(6000)
      expect(test.notices).toHaveLength(2)
      expect(human.nextStep).toHaveLength(0)
      expect(human.nextTurn).toHaveLength(0)
      expect(test.services.has('other-source')).toBe(false)
      expect(test.planner).toHaveBeenCalledTimes(planCount)
      expect(test.approval).toHaveBeenCalledTimes(approvalCount)
      expect(test.spawn).not.toHaveBeenCalled()
      expect(db.raw.prepare('SELECT status,resolved_by FROM decisions WHERE decision_id=?').get(decision))
        .toMatchObject({ status: 'pending', resolved_by: null })
      expect(db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key).toMatch(/^delivered:actions:v3:/u)
      return
    }
    await human.admit(notice.message, false)
    const review = await human.call({ action: 'review', decision_title: '执行已停止，结果待核验' })
    expect(review).toMatchObject({ kind: 'panel_review', location: { decisionId: decision, runId } })
    const fromOlderNotice = await human.call({ action: 'review', decision_title: '执行超时，等待处理' })
    expect(fromOlderNotice).toMatchObject({ kind: 'panel_review', title: '执行已停止，结果待核验', location: { decisionId: decision, runId } })
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.notices).toHaveLength(2)
    expect(db.raw.prepare('SELECT status,resolved_by FROM decisions WHERE decision_id=?').get(decision))
      .toMatchObject({ status: 'pending', resolved_by: null })
    withTx(db, tx => openDecision(tx, { decisionId: decisionId(), runId, nodeRunId: null, kind: 'action_overrun',
      approver: 'human', payload: {} }))
    const ambiguous = await human.call({ action: 'review', decision_title: '执行超时，等待处理' })
    expect(ambiguous).toMatchObject({ state: 'error', code: 'RESOLUTION_NOT_AVAILABLE' })
    expect(test.approval).not.toHaveBeenCalled()
  } finally { await test.close(); vi.useRealTimers() }
})

it('只通知真实人工工具审批；内部主脑等待不进入快照，人工待办清除一次', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const service = test.serviceForSession('parent')!
    let pending: ReturnType<NonNullable<Service['pendingNativeApprovals']>> = [{ requestId: 'approval-1', nodeRunId: 'step-1',
      executorSessionId: 'execution-session', tool: 'bili_hot', mode: 'user' }, { requestId: 'approval-2', nodeRunId: 'step-2',
      executorSessionId: 'execution-session', tool: 'read', mode: 'brain' }]
    service.pendingNativeApprovals = id => id === runId ? pending : []
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]).toMatchObject({ sessionId: 'parent', message: {
      source: { summary: expect.stringContaining('等待工具授权') },
      content: [{ type: 'text', text: expect.stringContaining('bili_hot') }],
    } })
    expect(test.notices[0]!.message.content[0]).toMatchObject({ text: expect.stringContaining('执行会话：execution-session') })
    expect(test.notices[0]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('主脑判断') })
    expect((await human.call({ action: 'status' })).nativeApprovals).toHaveLength(1)
    await human.admit(test.notices[0]!.message, false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    pending = pending.slice(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('等待工具授权') })
    expect(test.notices[1]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('主脑判断') })
    expect(test.notices[1]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('bili_hot') })
    await human.admit(test.notices[1]!.message, false)
    pending = []
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]!.message.source).toMatchObject({ taskLocation: { kind: 'task', runId } })
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(2)
    pending = [{ requestId: 'approval-3', nodeRunId: 'step-1', executorSessionId: 'execution-session', tool: 'read', mode: 'brain' }]
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    // A configured brain mode may still reach an authoritative host ASK.
    // Only that explicit escalation, not the configuration itself, is actionable.
    pending = pending.map(item => ({ ...item, requiresHuman: true }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(3)
    expect(test.notices[2]!.message.content[0]).toMatchObject({ text: expect.stringContaining('工具「read」需要你的授权') })
    expect(test.notices[2]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('主脑判断') })
    await human.admit(test.notices[2]!.message, false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(3)
  } finally { await test.close(); vi.useRealTimers() }
})

it.each(['idle', 'running'] as const)('来源%s：仅主脑内部等待不注入消息或待办，真实人工升级后才通知', async status => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    Object.assign(human.agent, { status })
    const service = test.serviceForSession('parent')!
    let pending: ReturnType<NonNullable<Service['pendingNativeApprovals']>> = [{ requestId: 'brain-only', nodeRunId: 'step-1',
      executorSessionId: 'execution-session', tool: 'read', mode: 'brain' }]
    service.pendingNativeApprovals = id => id === runId ? pending : []
    await vi.advanceTimersByTimeAsync(6000)
    expect(test.notices).toHaveLength(0)
    expect(human.nextTurn).toHaveLength(0)
    expect(human.nextStep).toHaveLength(0)
    if (status === 'running') {
      expect(await human.call({ action: 'status' })).toMatchObject({ nativeApprovals: [], attention_links: [] })
    } else {
      // An idle source may receive deterministic notices, but it is not an
      // authenticated active model turn entitled to execute a status tool.
      expect(await human.call({ action: 'status' })).toMatchObject({ state: 'error', code: 'FORBIDDEN' })
      expect(service.pendingNativeApprovals(runId)).toEqual(pending)
    }
    pending = pending.map(item => ({ ...item, requiresHuman: true }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]!.message.content[0]).toMatchObject({ text: expect.stringContaining('需要你的授权') })
    expect(test.notices[0]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('主脑判断') })
    expect(test.approval).not.toHaveBeenCalled()
    // The notification is only a navigation hint; it must not approve the tool.
    expect(service.pendingNativeApprovals(runId)).toEqual(pending)
  } finally { await test.close(); vi.useRealTimers() }
})

it('旧版已投递的主脑等待待办只清除一次，不重新催促', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const service = test.serviceForSession('parent')!
    service.pendingNativeApprovals = id => id === runId ? [{ requestId: 'old-brain', nodeRunId: 'step-1',
      executorSessionId: 'execution-session', tool: 'read', mode: 'brain' }] : []
    const oldAction = ['native_approval', 'old-brain', 'execution-session', 'read', 'brain']
    const oldSnapshot = sha256Hex(JSON.stringify([sha256Hex(JSON.stringify(oldAction))]))
    reportFixtureChatRun(service.orchestra.db, runId, 'delivered:actions:v3:1:' + oldSnapshot)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('主脑判断') })
    expect(test.notices[0]!.message.content[0]).not.toMatchObject({ text: expect.stringContaining('宿主审批卡') })
    await human.admit(test.notices[0]!.message, false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(1)
    expect(service.orchestra.db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key)
      .toBe('delivered:actions:v3:2:' + sha256Hex(JSON.stringify([])))
  } finally { await test.close(); vi.useRealTimers() }
})

it.each([false,true])('空闲通知A→AB→A保留新代次，失败flush与来源重载不重复或假确认（flush失败=%s）', async failedFlush => {
  vi.useFakeTimers({toFake:['setInterval','clearInterval']})
  const test=await fixture({routing:{enabled:false}})
  try{
    const human=test.session('work','parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const {run_id:runId}=await human.call()
    let service=test.serviceForSession('parent')!
    const a={requestId:'approval-A',nodeRunId:'step-1',executorSessionId:'execution-session',tool:'read',mode:'user' as const}
    const b={...a,requestId:'approval-B',tool:'bili_hot'}
    let pending=[a]
    const bindApprovals=()=>{service.pendingNativeApprovals=id=>id===runId?pending:[]}
    bindApprovals()
    const readKey=()=>String(service.orchestra.db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key)
    Object.assign(human.agent,{status:'idle'})
    test.flush.mockResolvedValue(!failedFlush)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(readKey()).toMatch(new RegExp(`^${failedFlush?'pending':'delivered'}:actions:v3:1:`))
    pending=[a,b]
    await vi.advanceTimersByTimeAsync(2000)
    pending=[a]
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(3)
    expect(new Set(test.notices.map(n=>n.message.id)).size).toBe(3)
    expect(test.notices.every(n=>n.target==='direct')).toBe(true)
    expect(test.notices[2]!.message.content[0]).not.toMatchObject({text:expect.stringContaining('bili_hot')})
    expect(readKey()).toMatch(new RegExp(`^${failedFlush?'pending':'delivered'}:actions:v3:3:`))
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(3)
    // Reopen the real SQLite ledger and reconstruct the source Agent from its
    // persisted transcript; no in-memory queue/claim identity is carried over.
    service=await test.restart('parent')
    bindApprovals()
    const restored=test.session('work','parent')
    restored.events.push(...structuredClone(human.events))
    await restored.admit(user('查看当前进度'))
    Object.assign(restored.agent,{status:'idle'})
    test.flush.mockResolvedValue(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(3)
    expect(readKey()).toMatch(/^delivered:actions:v3:3:/u)
    pending=[]
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(4)
    expect(readKey()).toMatch(/^delivered:actions:v3:4:/u)
    expect(test.notices[3]!.message.source).toMatchObject({directReceipt:true,taskLocation:{runId}})
    withTx(service.orchestra.db,tx=>tx.run("UPDATE runs SET status='cancelled',ended_at=? WHERE run_id=?",[new Date().toISOString(),runId]))
    await vi.advanceTimersByTimeAsync(4000)
    expect(test.notices).toHaveLength(5)
    expect(readKey()).toBe('delivered:terminal:cancelled')
    expect(restored.nextStep).toHaveLength(0)
    expect(restored.nextTurn).toHaveLength(0)
  }finally{await test.close();vi.useRealTimers()}
})

it('flush期间才消费的通知留到下一次耐久检查再确认', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    withTx(db, tx => tx.run("UPDATE runs SET status='cancelled',ended_at=? WHERE run_id=?", [new Date().toISOString(), runId]))
    const readKey = () => db.raw.prepare('SELECT reported_key FROM chat_task_receipts').get()?.reported_key
    test.flush.mockImplementationOnce(async () => {
      // This event lands after the flush checkpoint; it was not covered by that flush.
      await human.admit(test.notices[0]!.message, false)
      return true
    })
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(readKey()).toBeNull()
    await vi.advanceTimersByTimeAsync(2000)
    expect(readKey()).toBe('delivered:terminal:cancelled')
    expect(test.notices).toHaveLength(1)
  } finally { await test.close(); vi.useRealTimers() }
})

it('同一 SQLite 重开后由真实通知泵送达取消回执且重复轮询不重复发送', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture({ routing: { enabled: false } })
  try {
    const sessionId = 'restart-cancel-notice'
    const human = test.session('work', sessionId)
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const { run_id: runId } = await human.call()
    const serviceId = [...test.services.keys()][0]!
    const prior = test.serviceForSession(serviceId)!
    const oldNodeRuns = prior.orchestra.db.raw.prepare('SELECT node_run_id FROM node_runs WHERE run_id=? ORDER BY seq').all(runId)
    const cancelled = prior.orchestra.commands.cancelRun({ runId, cancelResult: 'unknown', graceMs: 30_000,
      now: new Date().toISOString() })
    expect(cancelled.terminalStatus).toBe('cancelled')

    const restarted = await test.restart(serviceId)
    expect(restarted.orchestra.db.raw.prepare('SELECT status FROM runs WHERE run_id=?').get(runId)?.status).toBe('cancelled')
    expect(restarted.orchestra.db.raw.prepare('SELECT node_run_id FROM node_runs WHERE run_id=? ORDER BY seq').all(runId)).toEqual(oldNodeRuns)
    const readReceipt = () => restarted.orchestra.db.raw.prepare(`SELECT reported_key FROM chat_task_receipts WHERE plan_id IN
      (SELECT p.plan_id FROM task_plans p JOIN start_run_operations o ON p.launch_operation_id=o.operation_id WHERE o.run_id=?)`).get(runId)
    expect(readReceipt()?.reported_key).toBeNull()

    await vi.advanceTimersByTimeAsync(2_000)
    expect(test.notices).toHaveLength(1)
    const notice = test.notices[0]!.message
    expect(notice.source).toMatchObject({ kind: 'plugin:dsh-orchestra', form: 'notice', final: true,
      summary: expect.stringContaining('已停止') })
    expect(notice.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')).toContain('已停止')
    await human.admit(notice, false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(readReceipt()?.reported_key).toBe('delivered:terminal:cancelled')

    await vi.advanceTimersByTimeAsync(4_000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]!.message.id).toBe(notice.id)
    expect(readReceipt()?.reported_key).toBe('delivered:terminal:cancelled')
  } finally { await test.close(); vi.useRealTimers() }
})

it('exposes exact artifact read arguments to the model and persists every original result link beside its summary', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  const original = test.planner.getMockImplementation()!
  const names = ['AIHOT 原始事实表', 'B站 原始事实表', '最终完整简报']
  const bodies = names.map((name, index) => '# ' + name + '\n\n' + ('逐条核验资料' + index + '。\n').repeat(1500) + '\n原始成果末尾-' + index)
  test.planner.mockImplementation(async input => ({ ...await original(input), deliverables: names.map(title => ({
    title, node_id: 'draft', goal_ids: ['goal'], acceptance: { kind: 'chat/text_result' as const },
  })) }))
  try {
    const human = test.session('work', 'results-parent')
    await human.admit(user('/orc 汇总最近24小时新闻并输出简报'))
    const { run_id: runId } = await human.call()
    const { db } = test.serviceForSession('results-parent')!.orchestra
    const node = db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_id='draft'")
      .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
    const plan = db.raw.prepare('SELECT plan_id,content_hash FROM task_plans LIMIT 1').get() as { plan_id: string; content_hash: string }
    const published = bodies.map((body, index) => registerRunArtifact(db, {
      ...textTarget(plan.plan_id, plan.content_hash, index, node), runId, nodeRunId: node.node_run_id, bytes: Buffer.from(body),
    }))
    const now = new Date().toISOString()
    withTx(db, tx => {
      tx.run("UPDATE node_runs SET status='done' WHERE run_id=?", [runId])
      tx.run("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?", [now, runId])
      applyRunAcceptance(tx, runId, now)
    })
    await vi.advanceTimersByTimeAsync(4000)
    const notice = test.notices[0]!.message
    const links = (notice.source as unknown as { artifacts: ChatArtifactLink[] }).artifacts
    expect(links.map(item => item.title)).toEqual(names)
    expect(links.map(item => item.fileName)).toEqual(['会话正文-1.md', '会话正文-2.md', '会话正文-3.md'])
    expect(links.every(item => item.location.sessionId === 'results-parent' && item.location.runId === runId)).toBe(true)
    expect(JSON.stringify(links)).not.toMatch(/http:|token|secret/u)
    expect(JSON.stringify(notice.content)).not.toContain('原始成果末尾-2')
    await human.admit(notice, false)
    const modelContent = await human.render({ action: 'status' })
    const reference = JSON.parse((modelContent.at(-1) as { text: string }).text) as { run_id: string; artifacts: Array<{
      artifact_id: string; truncated: boolean; read: { action: string; run_id: string; artifact_id: string }
    }> }
    expect(reference.run_id).toBe(runId)
    for (const [index, item] of published.entries()) {
      const exact = reference.artifacts.find(file => file.artifact_id === item.artifact_id)!
      expect(exact.read).toEqual({ action: 'artifact', run_id: runId, artifact_id: item.artifact_id })
      expect(exact.truncated).toBe(true)
      const full = await human.render(exact.read)
      expect((full[1] as { text: string }).text).toBe(bodies[index])
      expect((full[1] as { text: string }).text.endsWith('原始成果末尾-' + index)).toBe(true)
    }
    const status = await human.call({ action: 'status' })
    expect(status.artifact_links).toEqual(links)
    await expect(human.call({ action: 'artifact', task_title: '另一个任务', file_name: '会话正文-1.md' }))
      .resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await expect(human.call({ action: 'artifact', task_title: status.title, file_name: '会话正文-1.md' }))
      .resolves.toMatchObject({ text: bodies[0], truncated: false })
    await expect(human.call({ action: 'artifact', run_id: runId, task_title: status.title, artifact_id: published[0]!.artifact_id }))
      .resolves.toMatchObject({ state: 'error', code: 'PAYLOAD_SCHEMA_INVALID' })
  } finally { await test.close(); vi.useRealTimers() }
})

it('T07: a later request reads only the named third original and starts no second task', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture({ routing: { enabled: true }, interpret: input => input.current.text.includes('系统风险检查报告')
    ? { kind: 'task', relation: 'new', timing: 'immediate', quote: input.current.text,
      constraints: [
        { id: 'offline', kind: 'no_network', source_message_id: input.current.message_id, quote: '不得联网' },
        { id: 'no-read', kind: 'no_workspace_read', source_message_id: input.current.message_id, quote: '不得读取工作区文件' },
        { id: 'no-write', kind: 'no_workspace_files', source_message_id: input.current.message_id, quote: '不得写入工作区文件' },
        { id: 'chat-only', kind: 'chat_only', source_message_id: input.current.message_id,
          quote: '只给我简短总结和以报告标题为文字的完整原件链接，不要贴出正文' },
      ], missing: [] }
    : { kind: 'conversation' } })
  const originalPlan = test.planner.getMockImplementation()!
  const names = ['系统风险检查报告', '执行可靠性检查报告', '用户体验检查报告']
  const endings = ['风险检查结束标记-甲', '可靠性检查结束标记-乙', '用户体验检查结束标记-丙']
  const bodies = names.map((name, index) => '# ' + name + '\n\n'
    + Array.from({ length: 70 }, (_, item) => '第' + (item + 1) + '项检查：核对完整内容与原始证据，确认没有遗漏。').join('\n')
    + '\n' + endings[index])
  expect(bodies.every(body => body.length >= 1500)).toBe(true)
  let restoreReadSpy = () => {}
  const originalPrepare = DatabaseSync.prototype.prepare
  const contentReadIds: string[] = []
  test.planner.mockImplementation(async input => ({ ...await originalPlan(input), deliverables: names.map(title => ({
    title, node_id: 'draft', goal_ids: ['goal'], acceptance: { kind: 'chat/text_result' as const },
  })) }))
  try {
    const human = test.session('work', 't07-originals')
    const taskCountBefore = test.planner.mock.calls.length
    await human.admit(user('/orc 请生成以下三份新报告：\n1.《系统风险检查报告》\n2.《执行可靠性检查报告》\n3.《用户体验检查报告》\n'
      + '不得联网，不得读取工作区文件，不得写入工作区文件；允许内部登记原件。'
      + '只给我简短总结和以报告标题为文字的完整原件链接，不要贴出正文。'))
    const started = await human.call()
    expect(started).toMatchObject({ state: 'started' })
    expect(test.planner.mock.calls[0]?.[0].requirements_contract).toMatchObject({ start_policy: 'immediate', constraints: [
      { kind: 'no_network' }, { kind: 'no_workspace_read' }, { kind: 'no_workspace_files' }, { kind: 'chat_only' },
    ] })
    const { run_id: runId } = started
    const { db } = test.serviceForSession('t07-originals')!.orchestra
    const node = db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_id='draft'")
      .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
    const plan = db.raw.prepare('SELECT plan_id,content_hash FROM task_plans LIMIT 1').get() as { plan_id: string; content_hash: string }
    const published = bodies.map((body, index) => registerRunArtifact(db, {
      ...textTarget(plan.plan_id, plan.content_hash, index, node), runId, nodeRunId: node.node_run_id, bytes: Buffer.from(body),
    }))
    const now = new Date().toISOString()
    withTx(db, tx => {
      tx.run("UPDATE node_runs SET status='done' WHERE run_id=?", [runId])
      tx.run("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?", [now, runId])
      applyRunAcceptance(tx, runId, now)
    })
    const readSpy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      const statement = Reflect.apply(originalPrepare, this, [sql])
      if (sql === 'SELECT bytes FROM artifact_contents WHERE artifact_id = ?') {
        const originalGet = statement.get.bind(statement)
        Object.defineProperty(statement, 'get', { configurable: true, value: (...parameters: unknown[]) => {
          contentReadIds.push(String(parameters[0]))
          return Reflect.apply(originalGet, statement, parameters)
        } })
      }
      return statement
    })
    restoreReadSpy = () => readSpy.mockRestore()
    await vi.advanceTimersByTimeAsync(4000)
    const notice = test.notices[0]!.message
    const links = (notice.source as unknown as { artifacts: ChatArtifactLink[] }).artifacts
    expect(contentReadIds).toEqual([])
    expect(links.map(item => item.title)).toEqual(names)
    expect(links.every(item => item.location.runId === runId && item.location.sessionId === 't07-originals')).toBe(true)
    expect(JSON.stringify(notice.content)).not.toContain(endings[2])
    await human.admit(notice, false)
    expect(links.map(item => item.fileName)).toEqual(['会话正文-1.md', '会话正文-2.md', '会话正文-3.md'])
    const explanationOnly = '只解释这三份报告名称代表什么，不要创建任务。'
    const discussion = user(explanationOnly)
    expect(await human.admit(discussion)).toEqual({ kind: 'enter', messages: [discussion] })
    expect(test.planner.mock.calls.length - taskCountBefore).toBe(1)
    expect(count(test.serviceForSession('t07-originals')!, 'runs')).toBe(1)
    // The follow-up cites only the third original. It must not be reclassified as work.
    const followup = '请读取刚才第三份报告的完整原件，告诉我最后一条检查事项和末尾标记。不要重新生成报告，也不需要重新读取其他两份报告。'
    const taskPlansBefore = count(test.serviceForSession('t07-originals')!, 'task_plans')
    const runsBefore = count(test.serviceForSession('t07-originals')!, 'runs')
    const toolCalls = vi.spyOn(human, 'call')
    const turn = await human.admit(user(followup))
    if (turn.kind !== 'enter') throw new Error('Expected the original follow-up to enter the native chat turn')
    const instruction = turn.messages.find(message => (message.source as { form?: string }).form === 'report_instruction')
    expect(instruction).toBeDefined()
    const instructionText = instruction!.content.find(block => block.type === 'text')!.text
    const payload = JSON.parse(instructionText.slice(instructionText.indexOf('{'), instructionText.lastIndexOf('}') + 1))
    expect(payload).toEqual({ action: 'artifact', run_id: runId, artifact_id: links[2]!.location.artifactId })
    expect(links.find(link => link.location.artifactId === payload.artifact_id)?.title).toBe('用户体验检查报告')
    const onlyRequestedOriginal = await human.call(payload)
    expect(contentReadIds).toEqual([links[2]!.location.artifactId])
    expect(onlyRequestedOriginal.text).toBe(bodies[2])
    expect(onlyRequestedOriginal.text).toContain('第70项检查')
    expect(onlyRequestedOriginal.text.endsWith(endings[2])).toBe(true)
    const artifactToolCalls = toolCalls.mock.calls.flatMap(([call]) => call && 'action' in call && call.action === 'artifact' ? [call] : [])
    expect(artifactToolCalls).toHaveLength(1)
    expect(artifactToolCalls[0]).toEqual({
      action: 'artifact', run_id: runId, artifact_id: links[2]!.location.artifactId,
    })
    expect(await human.call({ action: 'artifact', run_id: runId, artifact_id: links[0]!.location.artifactId }))
      .toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    await expect(human.call(payload)).resolves.toMatchObject({ state: 'error', code: 'RESOLUTION_NOT_AVAILABLE' })
    expect(contentReadIds).toEqual([links[2]!.location.artifactId])
    expect(count(test.serviceForSession('t07-originals')!, 'task_plans')).toBe(taskPlansBefore)
    expect(count(test.serviceForSession('t07-originals')!, 'runs')).toBe(runsBefore)
    expect(test.planner.mock.calls.length - taskCountBefore).toBe(1)
  } finally { restoreReadSpy(); await test.close(); vi.useRealTimers() }
})

it('T07: reads each explicitly named result once and leaves ambiguous or missing selections unread', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const names = ['系统风险检查报告', '执行可靠性检查报告', '用户体验检查报告']
  const endings = ['末尾风险标记', '末尾可靠性标记', '末尾体验标记']
  const bodies = names.map((name, index) => '# ' + name + '\n\n'
    + Array.from({ length: 50 }, (_, item) => '第' + (item + 1) + '项核验：读取已登记的样例事实并核对限制。').join('\n')
    + '\n' + endings[index])
  const test = await fixture({ routing: { enabled: true }, interpret: input => input.current.text.includes('T07 三份报告')
    ? { kind: 'task', relation: 'new', timing: 'immediate', quote: input.current.text, constraints: [], missing: [] }
    : { kind: 'conversation' } })
  const originalPlan = test.planner.getMockImplementation()!
  test.planner.mockImplementation(async input => ({ ...await originalPlan(input), deliverables: names.map(title => ({
    title, node_id: 'draft', goal_ids: ['goal'], acceptance: { kind: 'chat/text_result' as const },
  })) }))
  let restoreReadSpy = () => {}
  try {
    const human = test.session('work', 't07-multi-read')
    const initialRuns = 0
    await human.admit(user('/orc 请完成 T07 三份报告，并只给我简短总结和每份报告标题的原件链接，不要贴出正文。'))
    const started = await human.call()
    expect(started).toMatchObject({ state: 'started' })
    const runId = started.run_id
    const { db } = test.serviceForSession('t07-multi-read')!.orchestra
    const node = db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_id='draft'")
      .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
    const plan = db.raw.prepare('SELECT plan_id,content_hash FROM task_plans LIMIT 1').get() as { plan_id: string; content_hash: string }
    const published = bodies.map((body, index) => registerRunArtifact(db, {
      ...textTarget(plan.plan_id, plan.content_hash, index, node), runId, nodeRunId: node.node_run_id, bytes: Buffer.from(body),
    }))
    const now = new Date().toISOString()
    withTx(db, tx => {
      tx.run("UPDATE node_runs SET status='done' WHERE run_id=?", [runId])
      tx.run("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?", [now, runId])
      applyRunAcceptance(tx, runId, now)
    })
    const originalPrepare = DatabaseSync.prototype.prepare
    const contentReadIds: string[] = []
    const readSpy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      const statement = Reflect.apply(originalPrepare, this, [sql])
      if (sql === 'SELECT bytes FROM artifact_contents WHERE artifact_id = ?') {
        const originalGet = statement.get.bind(statement)
        Object.defineProperty(statement, 'get', { configurable: true, value: (...parameters: unknown[]) => {
          contentReadIds.push(String(parameters[0]))
          return Reflect.apply(originalGet, statement, parameters)
        } })
      }
      return statement
    })
    restoreReadSpy = () => readSpy.mockRestore()
    await vi.advanceTimersByTimeAsync(4000)
    const notice = test.notices[0]!.message
    const links = (notice.source as unknown as { artifacts: ChatArtifactLink[] }).artifacts
    expect(links.map(link => link.title)).toEqual(names)
    expect(contentReadIds).toEqual([])
    await human.admit(notice, false)

    const explicit = '请读取刚才《执行可靠性检查报告》和《用户体验检查报告》的完整原件。'
    const toolCalls = vi.spyOn(human, 'call')
    const multiTurn = await human.admit(user(explicit))
    if (multiTurn.kind !== 'enter') throw new Error('Expected an explicit multi-result read turn')
    const instruction = multiTurn.messages.find(message => (message.source as { form?: string }).form === 'report_instruction')!
    const instructionText = instruction.content.find(block => block.type === 'text')!.text
    const requests = instructionText.split('\n').flatMap(line => line.startsWith('{') ? [JSON.parse(line)] : [])
    expect(requests).toEqual([
      { action: 'artifact', run_id: runId, artifact_id: links[1]!.location.artifactId },
      { action: 'artifact', run_id: runId, artifact_id: links[2]!.location.artifactId },
    ])
    for (const [index, request] of requests.entries()) {
      const outcome = await human.call(request)
      expect(outcome.text).toBe(bodies[index + 1])
      expect(outcome.text.endsWith(endings[index + 1]!)).toBe(true)
    }
    expect(contentReadIds).toEqual([links[1]!.location.artifactId, links[2]!.location.artifactId])
    expect(toolCalls.mock.calls.filter(([call]) => call && 'action' in call && call.action === 'artifact')).toHaveLength(2)

    for (const ambiguous of ['请读取刚才那份报告的完整原件。', '请读取刚才第4份报告的完整原件。']) {
      const turn = await human.admit(user(ambiguous))
      if (turn.kind !== 'enter') throw new Error('Expected an unresolved read request to stay in chat')
      const fallback = turn.messages.find(message => (message.source as { form?: string }).form === 'report_instruction')
      expect(fallback).toBeDefined()
      expect(fallback!.content[0]).toMatchObject({ type: 'text', text: expect.not.stringContaining('"action":"artifact"') })
      await expect(human.call({ action: 'start' })).resolves.toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    }
    expect(contentReadIds).toEqual([links[1]!.location.artifactId, links[2]!.location.artifactId])
    expect(count(test.serviceForSession('t07-multi-read')!, 'runs')).toBe(initialRuns + 1)
    expect(test.planner).toHaveBeenCalledTimes(1)
  } finally { restoreReadSpy(); await test.close(); vi.useRealTimers() }
})

it('T07: restores legacy file-artifact titles and order, selects the third deliverable, and rejects a stale evidence hash', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture({ routing: { enabled: true } })
  const originalPlan = test.planner.getMockImplementation()!
  const names = ['系统风险检查报告', '执行可靠性检查报告', '用户体验检查报告']
  const fileNames = ['risk-audit-v1.md', 'reliability-data-v2.txt', 'experience-review-final.csv']
  const bodies = names.map((name, index) => `正式交付：${name}\n文件内容第 ${index + 1} 份。`)
  test.planner.mockImplementation(async input => ({ ...await originalPlan(input), deliverables: names.map((title, index) => ({
    title, node_id: 'draft', goal_ids: ['goal'],
    acceptance: { kind: 'artifact' as const, file_name: fileNames[index]!, minimum_bytes: 8 },
  })) }))
  try {
    const human = test.session('work', 'legacy-file-results')
    await human.admit(user('/orc 按顺序交付三份文件成果：1.《系统风险检查报告》；2.《执行可靠性检查报告》；3.《用户体验检查报告》。文件名与正式交付名不同。只给简短总结和以正式名称为文字的原件链接，不要贴正文。'))
    const started = await human.call()
    expect(started, JSON.stringify(started)).toMatchObject({ state: 'started' })
    const runId = started.run_id
    const { db } = test.serviceForSession('legacy-file-results')!.orchestra
    const node = db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_id='draft'")
      .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
    const plan = db.raw.prepare('SELECT plan_id,content_hash FROM task_plans LIMIT 1').get() as { plan_id: string; content_hash: string }
    const artifacts = bodies.map((body, index) => registerRunArtifact(db, { artifactId: uuidv7(), runId,
      fileName: fileNames[index]!, bytes: Buffer.from(body), nodeRunId: node.node_run_id }))
    const now = new Date().toISOString()
    withTx(db, tx => {
      tx.run("UPDATE node_runs SET status='done' WHERE run_id=?", [runId])
      tx.run("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?", [now, runId])
      applyRunAcceptance(tx, runId, now)
      for (let index = 0; index < names.length; index++) {
        const key = `draft|${names[index]}`
        const row = tx.get<{ evidence_json: string }>(`SELECT evidence_json FROM run_acceptance_results
          WHERE run_id=? AND plan_id=? AND content_hash=? AND deliverable_key=?`, [runId, plan.plan_id, plan.content_hash, key])!
        const saved = JSON.parse(row.evidence_json) as { evidence: Record<string, unknown>; history: unknown[] }
        const legacyEvidence = { summary: 'passed', file_name: fileNames[index], minimum_bytes: 8, matches: 1, owned: 1,
          artifact_id: artifacts[index]!.artifact_id, sha256: index === 0 ? '0'.repeat(64) : artifacts[index]!.sha256,
          bytes: bodies[index]!.length, node_run_id: node.node_run_id, node_id: 'draft', retain_until: null, expired: false,
          native_text_format: null, capability_scope: 'artifact_registered_only' }
        expect(legacyEvidence).not.toHaveProperty('title')
        expect(legacyEvidence).not.toHaveProperty('item_index')
        tx.run('UPDATE run_acceptance_results SET evidence_json=? WHERE run_id=? AND plan_id=? AND content_hash=? AND deliverable_key=?',
          [JSON.stringify({ ...saved, evidence: legacyEvidence }), runId, plan.plan_id, plan.content_hash, key])
      }
    })
    await vi.advanceTimersByTimeAsync(4000)
    const notice = test.notices[0]!.message
    const links = (notice.source as unknown as { artifacts: ChatArtifactLink[] }).artifacts
    expect(links.map(link => link.title)).toEqual(names.slice(1))
    expect(links.map(link => link.fileName)).toEqual(fileNames.slice(1))
    expect(links.map(link => link.location.sha256)).toEqual(artifacts.slice(1).map(item => item.sha256))
    expect(links.some(link => link.location.artifactId === artifacts[0]!.artifact_id)).toBe(false)
    await human.admit(notice, false)

    const followup = user('请读取刚才第三份报告的完整原件，告诉我里面的正式交付名。')
    const turn = await human.admit(followup)
    if (turn.kind !== 'enter') throw new Error('Expected third-file read request to remain in the native chat turn')
    const instruction = turn.messages.find(message => (message.source as { form?: string }).form === 'report_instruction')
    expect(instruction).toBeDefined()
    const instructionText = instruction!.content.find(block => block.type === 'text')!.text
    const payload = JSON.parse(instructionText.slice(instructionText.indexOf('{'), instructionText.lastIndexOf('}') + 1))
    expect(payload).toEqual({ action: 'artifact', run_id: runId, artifact_id: artifacts[2]!.artifact_id })
    const result = await human.call(payload)
    expect(result.text).toBe(bodies[2])
  } finally { await test.close(); vi.useRealTimers() }
})

it.each([false, true])('普通工作区文件读取仍交给宿主；即使有同名历史原件也不误选（历史原件：%s）', async hasPriorArtifact => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const routing = { enabled: true }
  const test = await fixture({ routing, ...(hasPriorArtifact ? { reportRequirements: ['README.md'] } : {}) })
  try {
    const human = test.session('work', 'workspace-readme-' + hasPriorArtifact)
    if (hasPriorArtifact) {
      await human.admit(user('/orc 整理 README.md 并交付同名原件'))
      const { run_id: runId } = await human.call()
      const { db } = test.serviceForSession('workspace-readme-true')!.orchestra
      const node = db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE run_id=? AND node_id='draft'")
        .get(runId) as { node_run_id: string; attempt: number; action_generation: number }
      const artifact = registerRunArtifact(db, { artifactId: 'orchestra-readme', runId, fileName: 'README.md',
        bytes: Buffer.from('ORCHESTRA-REGISTERED-README'), nodeRunId: node.node_run_id })
      const now = new Date().toISOString()
      withTx(db, tx => {
        recordArtifactPublication(tx, test.secret, node, { run_id: runId, node_id: 'draft' }, 'README.md', artifact)
        tx.run("UPDATE node_runs SET status='done' WHERE node_run_id=?", [node.node_run_id])
        tx.run("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?", [now, runId])
        applyRunAcceptance(tx, runId, now)
      })
      await vi.advanceTimersByTimeAsync(4000)
      const notice = test.notices.find(item => item.message.source &&
        (item.message.source as { summary?: string }).summary?.includes('README.md'))
      expect(notice).toBeDefined()
      await human.admit(notice!.message, false)
      expect((await human.call({ action: 'status' })).run_id).toBe(runId)
      expect((await human.call({ action: 'artifact', run_id: runId, artifact_id: artifact.artifact_id })).text)
        .toBe('ORCHESTRA-REGISTERED-README')
    }

    routing.enabled = false
    await writeFile(join(test.directory, 'README.md'), 'HOST-WORKSPACE-README-CONTENT')
    const message = user('请读取上次提到的工作区文件 README.md')
    const beforePlans = test.planner.mock.calls.length
    const beforeRuns = hasPriorArtifact ? count(test.serviceForSession('workspace-readme-true')!, 'runs') : 0
    const turn = await human.admit(message)
    expect(turn).toEqual({ kind: 'enter', messages: [message] })
    if (turn.kind !== 'enter') throw new Error('Host workspace read should remain in the current turn')
    expect(turn.messages.some(item => (item.source as { form?: string }).form === 'report_instruction')).toBe(false)
    expect(human.checkTool('read')).toBeUndefined()
    expect(test.planner).toHaveBeenCalledTimes(beforePlans)
    expect(test.services.size).toBe(hasPriorArtifact ? 1 : 0)
    if (hasPriorArtifact) expect(count(test.serviceForSession('workspace-readme-true')!, 'runs')).toBe(beforeRuns)
  } finally { await test.close(); vi.useRealTimers() }
})

it('自动接管开启时，明确读取本地 README.md 的普通请求由宿主继续处理', async () => {
  const text = '请读取上次提到的工作区文件 README.md'
  const interpret = vi.fn((input: SemanticInput) => {
    expect(input.current.text).toBe(text)
    return { kind: 'conversation' }
  })
  const test = await fixture({ routing: { enabled: true }, interpret })
  try {
    const human = test.session('work', 'workspace-readme-auto-on')
    await writeFile(join(test.directory, 'README.md'), 'HOST-WORKSPACE-README-CONTENT')
    const message = user(text)
    const turn = await human.admit(message)
    expect(turn).toEqual({ kind: 'enter', messages: [message] })
    if (turn.kind !== 'enter') throw new Error('Host workspace read should remain in the current turn')
    expect(turn.messages.some(item => (item.source as { form?: string }).form === 'report_instruction')).toBe(false)
    expect(human.checkTool('read')).toBeUndefined()
    expect(test.interpret).not.toHaveBeenCalled()
    expect(test.planner).not.toHaveBeenCalled()
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.close() }
})

it('contextual command binds earlier original decisions and requires approval without inheriting an old grant',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:'整理月报，不联网，交付报告',source_message_ids:snapshot.context.map(m=>m.message_id),constraints:snapshot.context.filter(m=>m.role==='user'&&m.text.includes('不联网')).map(m=>({id:'offline',kind:'no_network',source_message_id:m.message_id,quote:'不联网'})),open_conditions:[]})})
 try{
   const human=test.session('work','handoff-history')
   const prior=user('请整理月报，不联网，交付报告');await human.admit(prior)
   await human.admit(user('开始做吧'));expect(test.handoff).not.toHaveBeenCalled()
   test.deny(true);await human.admit(user('/orc 开始做吧'))
   expect(await human.call()).toMatchObject({state:'launch_declined'})
   const service=test.serviceForSession('handoff-history')!;expect(count(service,'runs')).toBe(0)
   expect(test.planner.mock.calls.at(-1)?.[0].requirements_contract).toMatchObject({constraints:[{kind:'no_network',quote:'不联网'}],sources:expect.arrayContaining([{message_id:prior.id,text:'请整理月报，不联网，交付报告'}])})
   expect(test.approval).toHaveBeenCalledOnce()
 }finally{await test.close()}
})

it('lost command receipt after a source Agent replacement replays exact request only; ordinary continuation never launches',async()=>{
 const test=await fixture()
 try{
   const original=test.session('work','handoff-replay'),command=user('/orc 整理月报')
   await original.admit(command);const first=await original.call();expect(first).toMatchObject({state:'started'})
   const service=test.serviceForSession('handoff-replay')!;const reopened=test.session('work','handoff-replay')
   await reopened.admit(user('继续做吧'));expect(await reopened.call()).toMatchObject({state:'error',code:'CONFIRMATION_REQUIRED'})
   test.handoff.mockImplementation(()=>{throw Error('model unavailable')})
   await reopened.admit(command);expect(await reopened.call()).toMatchObject({state:'started',run_id:first.run_id,replayed:true})
   expect(test.planner).toHaveBeenCalledOnce();expect(count(service,'runs')).toBe(1)
 }finally{await test.close()}
})

it('R12e actual local host returns and persists a typed field failure from its model stream',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:42,constraints:[],open_conditions:[]})})
 try{
   const human=test.session('work','r12e-diagnostic')
   const admitted=await human.admitClosed(user('/orc 先规划整理清单，确认后再执行'))
   expect(JSON.stringify(admitted)).toContain('source_message_ids')
   const receipt=await human.call()
   expect(receipt).toMatchObject({state:'error',code:'PAYLOAD_SCHEMA_INVALID',diagnostic:{phase:'handoff',validation_fields:['source_message_ids'],validation_codes:['invalid_type'],persistence:'journal',run_state:'not_started'}})
   expect(test.handoff).toHaveBeenCalledTimes(1);expect(test.planner).not.toHaveBeenCalled()
   expect(count(test.serviceForSession('r12e-diagnostic')!,'runs')).toBe(0)
   const rows=readOrcTestJournal(join(test.directory,'orchestra','orc-command-failures.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
   expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({request_key:receipt.diagnostic.request_key,phase:'handoff',validation_fields:['source_message_ids']})]))
   expect(JSON.stringify(rows)).not.toContain('整理清单')
 }finally{await test.close()}
})
it('R12e actual local model transport uses one bounded brief correction and preserves explicit plan-only',async()=>{
 let calls=0
 const test=await fixture({handoff:snapshot=>({proposed_brief:++calls===1?42:snapshot.current.text,source_message_ids:[snapshot.current.message_id],constraints:[],open_conditions:[],plan_only:true})})
 try{
   const human=test.session('work','r12e-correction')
   const turn=await human.admitClosed(user('/orc 先规划整理清单，确认后再执行'))
   expect(turn.kind).toBe('reject')
   if(turn.kind==='reject'){
     const text=JSON.stringify(turn.messages)
     expect(text).toContain('本回执没有要求补充材料')
     expect(text).toContain('继续未启动的计划')
   }
   expect(await human.call()).toMatchObject({state:'plan_ready'})
   expect(test.handoff).toHaveBeenCalledTimes(2)
   expect(count(test.serviceForSession('r12e-correction')!,'runs')).toBe(0)
 }finally{await test.close()}
})
it('only fixed /orc is executable; legacy alias and command collisions cannot acquire a writer',async()=>{
 const test=await fixture()
 try{
   const settings=createNativeCommandSettings(test.directory)
   expect(()=>settings.save({name:'go',expected_revision:0})).toThrow()
   const human=test.session('work','fixed-command')
   for(const text of ['/orchestra 整理报告','/go 整理报告','/orcx 整理报告','请直接开始做吧']){
     const old=user(text);expect(await human.admit(old)).toEqual({kind:'enter',messages:[old]})
   }
   expect(test.handoff).not.toHaveBeenCalled();expect(test.profileService).toBeUndefined()
   test.commandNames.push('orc');const blocked=await human.admitClosed(user('/orc 整理会议事项并交付清单'))
   expect(JSON.stringify(blocked)).toContain('与已有命令或技能冲突');expect(test.profileService).toBeUndefined()
   test.commandNames.length=0;await human.admit(user('/orc 整理会议事项并交付清单'))
   expect(await human.call()).toMatchObject({state:'started'})
 }finally{await test.close()}
})

it('a failed source notice cannot starve another run in the same conversation', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'parent')
    await human.admit(user('/orc 整理第一批合同'))
    const first = await human.call()
    await human.admit(user('/orc 整理第二批合同'))
    const second = await human.call()
    const { db } = test.serviceForSession('parent')!.orchestra
    withTx(db, tx => tx.run("UPDATE runs SET status='failed',ended_at=? WHERE run_id IN (?,?)", [new Date().toISOString(), first.run_id, second.run_id]))
    const original = human.agent.steer.bind(human.agent)
    const spy = vi.spyOn(human.agent, 'steer').mockImplementationOnce(() => { throw new Error('first notice unavailable') })
    spy.mockImplementation(original)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(1)
    expect(test.notices[0]!.message.source).toMatchObject({ summary: expect.stringContaining(second.title) })
    await human.admit(test.notices[0]!.message, false)
    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(2)
    expect(test.notices[1]!.message.source).toMatchObject({ summary: expect.stringContaining(first.title) })
    await human.admit(test.notices[1]!.message, false)
    await vi.advanceTimersByTimeAsync(4000)
    expect(db.raw.prepare('SELECT reported_key FROM chat_task_receipts').all()).toEqual([
      { reported_key: 'delivered:terminal:failed' }, { reported_key: 'delivered:terminal:failed' },
    ])
    expect(test.notices).toHaveLength(2)
  } finally { await test.close(); vi.useRealTimers() }
})

it('reports the actual pre-admission failure immediately and bounds tool retries without launching a run', async () => {
  const test = await fixture({ interpret: () => { throw new Error('SYNTHETIC_PRIVATE_PROVIDER_PAYLOAD') } })
  try {
    const human = test.session('work', 'failed-admission')
    const request = user('/orc 整理办公事项并交付报告')
    const admission = await human.admitClosed(request)
    expect(admission).toMatchObject({ kind: 'reject', messages: [request, expect.objectContaining({
      source: { kind: 'plugin:dsh-orchestra', form: 'notice', final: true, summary: expect.stringContaining('响应中断'), admission:true, directReceipt:true },
      content: [{ type: 'text', text: expect.stringContaining('本次未启动新任务') }],
    })] })
    const status = await human.invoke({ action: 'status', task_title: '这次任务' })
    const failed = JSON.parse(status.text)
    expect(failed).toMatchObject({ state: 'error', code: 'SERVICE_UNAVAILABLE', reason: 'semantic_stream_failed' })
    expect(failed).not.toHaveProperty('run_id')
    expect(status.summary).toContain('不要调用任何工具')
    expect(status.summary).not.toContain('SYNTHETIC_PRIVATE_PROVIDER_PAYLOAD')
    expect(human.checkTool('read')).toContain('尚未启动任何新运行')
    const report = await human.admitMany([], false, false)
    expect(report).toEqual({ kind: 'reject' })
    // Wrong arguments cannot start a task, query an old run, or obscure the real failure.
    expect(await human.call({ action: 'start', task_title: '新标题', goal: '不要执行' })).toEqual(failed)
    expect(await human.call({ action: 'status', run_id: 'unrelated-run' })).toEqual(failed)
    expect(await human.admitMany([], false, false)).toEqual({ kind: 'reject' })
    expect(test.interpret).toHaveBeenCalledTimes(1)
    expect(test.planner).not.toHaveBeenCalled()
    expect(count(test.serviceForSession('failed-admission')!,'runs')).toBe(0)
    // A new authenticated command can try again.
    test.interpret.mockImplementation(chatSemanticFixture)
    await human.admit(user('/orc 整理办公事项并交付报告'))
    expect(await human.call()).toMatchObject({ state: 'started' })
    expect(count(test.serviceForSession('failed-admission')!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it('a failed-admission tool loop does not discard a new owner message queued in the same turn', async () => {
  const test = await fixture({ interpret: () => { throw new Error('synthetic unavailable') } })
  try {
    const human = test.session('work', 'failure-queue')
    await human.admit(user('/orc 整理一份办公事项报告'))
    await human.call({ action: 'status' })
    await human.admitMany([], false, false)
    await human.call({ action: 'status' })
    const fresh = user('/orc 整理另一份办公事项报告')
    const deferred = await human.admit(fresh, true, false)
    expect(deferred).toEqual({ kind: 'reject' })
    expect(human.nextTurn).toContainEqual(fresh)
    expect(test.planner).not.toHaveBeenCalled()
    test.interpret.mockImplementation(chatSemanticFixture)
    await human.admit(fresh, false)
    expect(await human.call()).toMatchObject({ state: 'started' })
    expect(count(test.serviceForSession('failure-queue')!, 'runs')).toBe(1)
  } finally { await test.close() }
})

it('an unresolved handoff shows the original conditions and ends tool retries without querying another run', async () => {
  const conditions = ['缺少报表访问授权', '尚未核实读取能力']
  const test = await fixture({ handoff: snapshot => ({ proposed_brief: snapshot.current.text,
    source_message_ids: [], constraints: [], open_conditions: conditions }) })
  try {
    const human = test.session('work', 'handoff-conditions')
    const request = user('/orc 整理报表')
    const admission = await human.admitClosed(request)
    expect(admission).toMatchObject({ kind: 'reject', messages: [request, {
      source: { form: 'notice', final: true, summary: 'Orchestra 交接待核对' },
      content: [{ type: 'text', text: expect.stringContaining(conditions.join('\n')) }],
    }] })
    for (const name of ['read', 'write']) {
      const reason = human.checkTool(name)
      expect(reason).toContain('尚未启动')
      expect(reason).not.toContain('status')
    }
    const report = await human.admitMany([], false, false)
    expect(report).toEqual({ kind: 'reject' })
    const status = await human.invoke({ action: 'status', run_id: 'unrelated-run' })
    const receipt = JSON.parse(status.text)
    expect(receipt).toMatchObject({ state: 'clarification_required', diagnostic: {
      phase: 'handoff', reason: 'handoff_open_conditions', run_state: 'not_started',
    }, message: expect.stringContaining(conditions.join('\n')) })
    expect(receipt.message).toContain('已收到交办')
    expect(receipt.message).toContain('尚未验证工具可用性')
    expect(status.summary).toContain('不要重复询问交办意愿')
    expect(receipt.message).toContain('普通回复不会自动启动任务')
    expect(status.summary).toContain('不要调用任何工具')
    expect(await human.call({ action: 'start', goal: '不要执行' })).toEqual(receipt)
    expect(await human.admitMany([], false, false)).toEqual({ kind: 'reject' })
    const reopened = test.session('work', 'handoff-conditions')
    const replay = await reopened.admitClosed(request)
    expect(replay).toMatchObject({ kind: 'reject', messages: [request, {
      source: { form: 'notice', final: true, summary: 'Orchestra 原请求待核对' },
    }] })
    expect(reopened.checkTool('read')).not.toContain('尚未启动')
    expect(await reopened.call({ action: 'status' })).toMatchObject({ state: 'clarification_required' })
    await reopened.admit(user('我还在核对报表内容'))
    expect(reopened.checkTool('read')).toBeUndefined()
    expect(await reopened.call()).toMatchObject({ state: 'error', code: 'CONFIRMATION_REQUIRED' })
    expect(test.handoff).toHaveBeenCalledOnce()
    expect(test.planner).not.toHaveBeenCalled()
    expect(test.approval).not.toHaveBeenCalled()
    expect(test.spawn).not.toHaveBeenCalled()
    const service = test.serviceForSession('handoff-conditions')!
    for (const table of ['task_plans', 'runs', 'tasks'] as const) expect(count(service, table)).toBe(0)
  } finally { await test.close() }
})

it.each(['queued input', 'unrelated notice'])('keeps a pending handoff report-only after a same-turn %s', async kind => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'handoff-mixed')
    await human.admit(user('/orc 整理会议纪要'))
    const original = await human.call()
    expect(original.state).toBe('started')
    test.handoff.mockResolvedValueOnce({ proposed_brief: '核对报表', source_message_ids: [], constraints: [],
      open_conditions: ['缺少报表访问授权'] })
    await human.admit(user('/orc 核对报表'))
    expect(await human.call()).toMatchObject({ state: 'clarification_required' })
    const service = test.serviceForSession('handoff-mixed')!
    const next = user('请解释报表中的栏目')
    if (kind === 'queued input') {
      await human.admit(next, true, false)
      expect(await human.call()).toMatchObject({ state: 'queued' })
    } else {
      withTx(service.orchestra.db, tx => tx.run("UPDATE runs SET status = 'failed', ended_at = ? WHERE run_id = ?",
        [new Date().toISOString(), original.run_id]))
      await vi.advanceTimersByTimeAsync(2000)
      expect(test.notices).toHaveLength(1)
      await human.admit(test.notices[0]!.message, false, false)
      expect(await human.call()).toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    }
    expect(await human.call({ action: 'status', run_id: original.run_id })).toMatchObject({ state: 'error', code: 'FORBIDDEN' })
    const denied = human.checkTool('read')
    expect(denied).toContain('不要调用任何工具')
    expect(denied).not.toContain('status')
    const reminder = await human.admitMany([], false, false)
    expect(reminder).toEqual({ kind: 'reject' })
    if (kind === 'queued input') {
      expect(human.nextTurn).toEqual([next])
      await human.admit(next, false)
      expect(human.checkTool('read')).toBeUndefined()
    }
    expect(test.handoff).toHaveBeenCalledTimes(2)
    expect(test.planner).toHaveBeenCalledOnce()
    expect(count(service, 'runs')).toBe(1)
  } finally {
    await test.close()
    vi.useRealTimers()
  }
})

it('R12g clarification records a source-bound diagnosis without creating a plan or run',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:[],constraints:[],open_conditions:['待核对材料fixture']} )})
 try{
  const human=test.session('work','r12g-clarify');await human.admit(user('/orc 整理报告'))
  const receipt=await human.call();expect(receipt).toMatchObject({state:'clarification_required',diagnostic:{phase:'handoff',reason:'handoff_open_conditions',validation_fields:['open_conditions'],run_state:'not_started',persistence:'journal',ledger_persistence:'recorded'}})
  expect(test.planner).not.toHaveBeenCalled();expect(count(test.serviceForSession('r12g-clarify')!,'runs')).toBe(0)
  const rows=readOrcTestJournal(join(test.directory,'orchestra','orc-command-failures.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line))
  expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({request_key:receipt.diagnostic.request_key,reason:'handoff_open_conditions'})]));expect(JSON.stringify(rows)).not.toContain('待核对材料fixture')
 }finally{await test.close()}
})
it('R12g corrected source evidence is review-only even without the plan option',async()=>{
 let calls=0
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:[],constraints:[{id:'c1',kind:'no_network',source_message_id:snapshot.current.message_id,quote:++calls===1?'not original evidence':'不联网'}],open_conditions:[]})})
 try{
  const human=test.session('work','r12g-evidence-review');await human.admit(user('/orc 整理报告，不联网'))
  const receipt=await human.call();expect(receipt).toMatchObject({state:'plan_ready',corrected_fields:['constraints.0.quote']});expect(test.handoff).toHaveBeenCalledTimes(2);expect(count(test.serviceForSession('r12g-evidence-review')!,'runs')).toBe(0)
 }finally{await test.close()}
})

it('R12r native command with a misleading workflow citation reaches planning, but never auto-launches or pins by name',async()=>{
 const test=await fixture({handoff:snapshot=>({proposed_brief:snapshot.current.text,source_message_ids:[],constraints:[],open_conditions:[],workflow:{name:'不存在的流程标签',quote:'不存在的流程标签',source_message_id:snapshot.current.message_id}})})
 try{
  const human=test.session('work','r12r-reference'),command=user('/orc 任务名称为不存在的流程标签，整理报告')
  await human.admit(command);const result=await human.call();expect(result).toMatchObject({state:'plan_ready',workflow_reference_review:true})
  const service=test.serviceForSession('r12r-reference')!;expect(count(service,'runs')).toBe(0);expect(test.planner).toHaveBeenCalledOnce()
  const reopened=test.session('work','r12r-reference');await reopened.admit(command);expect(await reopened.call()).toMatchObject({state:'plan_ready',workflow_reference_review:true,plan_id:result.plan_id})
  expect(test.handoff).toHaveBeenCalledOnce();expect(count(service,'runs')).toBe(0)
 }finally{await test.close()}
})
it('R12r fresh legacy or workflow option requests never enter planning',async()=>{
 const test=await fixture()
 try{
  const human=test.session('work','r12r-options');
  for(const command of ['/orc --new 整理报告','/orc --plan 整理报告','/orc --workflow=missing-flow@1 整理报告']){
   await human.admit(user(command));expect(await human.call()).toMatchObject({state:'error',code:'PAYLOAD_SCHEMA_INVALID',reason:'orc_flag_invalid'})
  }
  expect(test.handoff).not.toHaveBeenCalled();expect(test.planner).not.toHaveBeenCalled();expect(test.profileService).toBeUndefined()
 }finally{await test.close()}
})

it.each(['current','history'] as const)('official native file reaches the actual profile planning input once (%s)',async placement=>{
 const body='项目,金额\nA,125\nB,75',bytes=Buffer.from(body)
 const digest='f4f1030af9a681d45a8541dbe7c68c89e830a9fae945d55f507ce9c6d2b860f8'
 const file={attachmentId:'sha256:'+digest,name:'inputs.csv',bytes:24}
 const reader=vi.fn(async function*(actual:typeof file){expect(actual).toEqual(file);yield bytes})
 const test=await fixture({nativeFileReader:reader,handoff:snapshot=>({proposed_brief:'核对原始材料并交付报告',
  source_message_ids:[...snapshot.context.map(m=>m.message_id),snapshot.current.message_id],constraints:[],open_conditions:[]})})
 try{
  const original=test.planner.getMockImplementation()!
  test.planner.mockImplementation(async offered=>{
   expect(offered.planning_materials).toMatchObject([{name:'inputs.csv',body,digest,bytes:24}])
   const plan=await original(offered)
   return {...plan,steps:plan.steps.map(step=>({...step,material_refs:offered.planning_materials!.map(m=>m.id)}))}
  })
  const human=test.session('work','official-material-'+placement)
  const materialMessage={...user(placement==='current'?'/orc 核对原始材料并交付报告':'稍后使用这份原始材料'),
   content:[{type:'text' as const,text:placement==='current'?'/orc 核对原始材料并交付报告':'稍后使用这份原始材料'},
    {type:'file' as const,attachment:file}]} as unknown as Message
  if(placement==='history'){
   await human.admit(materialMessage)
   expect(reader).not.toHaveBeenCalled();expect(test.planner).not.toHaveBeenCalled()
  }
  const command=placement==='current'?materialMessage:user('/orc 开始做吧')
  await human.admit(command)
  const receipt=await human.call()
  expect(receipt).toMatchObject({state:'plan_ready'})
  expect(reader).toHaveBeenCalledOnce();expect(test.planner).toHaveBeenCalledOnce()
  const service=test.serviceForSession('official-material-'+placement)!,db=service.orchestra.db
  expect(count(service,'runs')).toBe(0)
  const row=db.raw.prepare('SELECT input_json FROM task_plans WHERE plan_id=?').get(receipt.plan_id)!
  expect(JSON.parse(String(row.input_json))).toMatchObject({materials:[{digest,source:{attachment_id:file.attachmentId,message_id:materialMessage.id}}]})
  const verified=db.raw.prepare("SELECT payload_redacted FROM events WHERE type='chat.handoff_materials_verified'").get()!
  expect(JSON.parse(String(verified.payload_redacted))).toMatchObject({materials:[{sha256:digest,bytes:24,source_message_id:materialMessage.id}],planner_visibility:'reference_data'})
  expect(String(verified.payload_redacted)).not.toContain(body)
  await human.admit(command)
  expect(await human.call()).toMatchObject({state:'plan_ready',plan_id:receipt.plan_id})
  expect(reader).toHaveBeenCalledOnce();expect(test.planner).toHaveBeenCalledOnce()
 }finally{await test.close()}
})

it('native original missing gives a source-bound diagnosis and never asks the planner or starts a run',async()=>{
 const test=await fixture({nativeFileReader:async function*(){throw Object.assign(new Error('PRIVATE/attachment/path'),{code:'ATTACHMENT_NOT_FOUND'})}})
 try{
  const human=test.session('work','missing-native-material')
  const command={...user('/orc 核对这份原件'),content:[{type:'text',text:'/orc 核对这份原件'},
   {type:'file',attachment:{attachmentId:'sha256:'+'a'.repeat(64),name:'inputs.csv',bytes:24}}]} as unknown as Message
  await human.admit(command)
  const result=await human.call()
  expect(result).toMatchObject({state:'error',reason:'material_original_missing',diagnostic:{reason:'material_original_missing',run_state:'not_started',persistence:'journal'}})
  expect(test.planner).not.toHaveBeenCalled()
  expect(count(test.serviceForSession('missing-native-material')!,'runs')).toBe(0)
  expect(JSON.stringify(result)).not.toContain('PRIVATE')
 }finally{await test.close()}
})

it('正式状态结果在报告泵从未见到待办时仍记录同一来源的清空与观测次序', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const test = await fixture()
  try {
    const human = test.session('work', 'status-only')
    await human.admit(user('/orc 整理办公材料并交付审核报告'))
    const started = await human.call()
    expect(started).toMatchObject({ state: 'started', run_id: expect.any(String) })
    const { run_id: runId } = started
    const service = test.serviceForSession('status-only')!
    const db = service.orchestra.db
    const actor = test.serve.mock.calls[0]?.[0].localProfileAuthority?.human
    const sourceScope = test.profileScopeFor('status-only')
    if (!actor || !sourceScope) throw new Error('Missing authenticated profile fixture source')
    const findReceipts = () => db.raw.prepare(`
      SELECT c.reported_key FROM chat_task_receipts c JOIN task_plans p USING(plan_id)
      JOIN start_run_operations o ON p.launch_operation_id=o.operation_id
      WHERE p.created_by=? AND c.source_scope=? AND o.run_id=?
    `).all(actor, sourceScope, runId)
    const previousReceipts = findReceipts()
    expect(previousReceipts).toHaveLength(1)
    const previousPlannerCalls = test.planner.mock.calls.length
    const action = { action: 'status', run_id: runId }
    const output = test.registered().tool.output
    human.events.push({ type: 'tool/call', data: { callId: 'status-read' }, seq: 18 })
    service.pendingNativeApprovals = id => id === runId ? [{
      requestId: 'status-only-ask', nodeRunId: 'step-1', executorSessionId: 'executor', tool: 'read', mode: 'user',
    }] : []
    const before = await human.invoke(action)
    const taskId = JSON.parse(before.text).task_id
    const taskLocation = { kind: 'task', workspaceId: 'work', sessionId: 'status-only', taskId, runId }
    const beforeMeta = output.presentationMeta?.(action, before)
    expect(beforeMeta).toMatchObject({ attentionSnapshot: { taskLocation, final: false,
      order: { sourceEventSeq: 18, observation: expect.any(Number) } }, attentionLinks: [{ location: taskLocation }] })

    service.pendingNativeApprovals = () => []
    const after = await human.invoke(action)
    const afterMeta = output.presentationMeta?.(action, after)
    const orderOf = (value: unknown) =>
      (value as { attentionSnapshot: { order: { observation: number } } }).attentionSnapshot.order.observation
    expect(afterMeta).toMatchObject({ attentionSnapshot: { taskLocation, final: false,
      order: { sourceEventSeq: 18, observation: expect.any(Number) } }, attentionLinks: [] })
    expect(orderOf(afterMeta)).toBeGreaterThan(orderOf(beforeMeta))
    expect(JSON.parse(after.text)).not.toHaveProperty('attentionSnapshot')
    expect(output.presentationMeta?.({ action: 'artifact' }, after)).not.toHaveProperty('attentionSnapshot')
    expect(findReceipts()).toEqual(previousReceipts)

    await vi.advanceTimersByTimeAsync(2000)
    expect(test.notices).toHaveLength(0)
    expect(findReceipts()).toEqual(previousReceipts)
    expect(test.planner.mock.calls).toHaveLength(previousPlannerCalls)
  } finally { await test.close(); vi.useRealTimers() }
})

it('only the authenticated local settings route can inspect, toggle or clear diagnostics',async()=>{
  const test=await fixture()
  try {
    const reset={action:'clear',revision:0}
    const invalid:Record<string,string>[]=[{origin:'https://untrusted.invalid'},{'x-orchestra-request':'0'},{host:'remote.invalid'}]
    for(const headers of invalid) {
      expect((await test.inspect(reset,headers)).status).toBe(403)
    }
    expect((await test.inspect(reset,{},'&ledgerId=unknown')).status).toBe(403)
    const first=await test.inspect()
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toContain('no-store')
    expect((await first.json()).data).toMatchObject({enabled:true,revision:0})
    const stop=await test.inspect({action:'set',enabled:false,revision:0})
    expect((await stop.json()).data).toMatchObject({enabled:false,revision:1})
    expect((await test.inspect(reset)).status).toBe(409)
    expect((await (await test.inspect({...reset,revision:1})).json()).data).toMatchObject({retained:0,enabled:false})
  } finally {await test.close()}
})

it('recovers a durably registered /orc from a restored native inbox without replaying an ordinary message', async () => {
  let onReady = async () => {}
  const test = await fixture({ routing: { enabled: true, ready: () => onReady() } })
  try {
    const original = test.session('work', 'claimed')
    const command = user('/orc 整理月报')
    const unregistered = user('/orc 没有回执的旧消息')
    await original.admit(unregistered, false)
    expect(test.handoff).not.toHaveBeenCalled()
    // Open an isolated writer using a different command and source message.
    await original.admit(user('/orc 生成周报'))
    const service = test.serviceForSession('claimed')!
    const keys = intakeKeys('work/claimed', command)
    const snapshot = captureOrcHandoff([], command.id, parseOrcCommand('/orc 整理月报')!, [], command)
    const origin = { ...keys, signal: original.signal.signal, assertCurrent() {} }
    const actor = 'local-dsh:fixture'
    claimIntake(service.orchestra.db, origin, actor, snapshot.snapshot_sha256, '整理月报', 60_000, Date.now())
    const db = (await test.restart('claimed')).orchestra.db
    expect(canResumeIntake(db, keys, actor, Date.now())).toBe(true)
    const reopened = test.session('work', 'claimed')
    const before = test.handoff.mock.calls.length
    const saved = test.services.get('claimed')!
    test.services.delete('claimed')
    onReady = async () => { await Promise.resolve(); test.services.set('claimed', saved) }
    const outcome = await reopened.admit(command, false)
    expect(outcome.kind).toBe('enter')
    const result = await reopened.call()
    expect(result).toMatchObject({state:'started'})
    expect(test.handoff).toHaveBeenCalledTimes(before + 1)
    await reopened.admit(command)
    expect(await reopened.call()).toMatchObject({state:'started',replayed:true,run_id:result.run_id})
    expect(test.handoff).toHaveBeenCalledTimes(before + 1)
    expect(canResumeIntake(db, keys, actor, Date.now())).toBe(false)
    expect(db.raw.prepare("SELECT count(*) n FROM events WHERE type='chat.intake_resumed'").get()?.n).toBe(1)
  } finally { await test.close() }
})

it('atomically binds interrupted intake to actor, request, original message, snapshot and remaining budget', async () => {
  const test = await fixture({ routing: { enabled: true } })
  try {
    const human = test.session('work', 'recover')
    await human.admit(user('/orc 生成周报'))
    const db = test.serviceForSession('recover')!.orchestra.db
    const actor = 'local-dsh:fixture'
    const ticket = () => ({ ...intakeKeys('work/recover', user('/orc 只用于测试的内容')), signal: human.signal.signal, assertCurrent() {} })
    const o = ticket()
    const claim = (origin = o, who = actor, hash = 'snapshot', now = 100) =>
      claimIntake(db, origin, who, hash, '测试', 1000, now)
    expect(claim()).toMatchObject({expires:1100,resumed:false})
    expect(() => claim()).toThrow()
    withTx(db, tx => restoreInterruptedIntakes(tx, 100))
    for (const key of ['inputHash', 'requestKey', 'sourceScope', 'messageKey'] as const) {
      expect(() => claim({ ...o, [key]: 'changed' })).toThrow()
    }
    expect(() => claim(o, 'other')).toThrow()
    expect(() => claim(o, actor, 'different snapshot')).toThrow()
    expect(() => claim(o, actor, 'snapshot', 99)).toThrow()
    expect(() => claim(o, actor, 'snapshot', 1100)).toThrow()
    expect(claim(o, actor, 'snapshot', 1098)).toMatchObject({expires:1100,resumed:true})
    expect(() => claim()).toThrow()
    const evidence = db.raw.prepare("SELECT payload_redacted FROM events WHERE type='chat.intake_received'").all()
    expect(JSON.stringify(evidence)).not.toContain('只用于测试的内容')
    for (const stage of ['cancelled','failed','declined','blocked','approval']) {
      const closed = ticket()
      claim(closed)
      db.raw.prepare('UPDATE chat_planning_progress SET stage=? WHERE request_key=?').run(stage,closed.requestKey)
      expect(canResumeIntake(db,closed,actor,101)).toBe(false)
      expect(() => claim(closed)).toThrow()
    }
    const legacy = ticket()
    withTx(db, tx => beginPlanningProgress(tx, { request:legacy.requestKey, hash:legacy.inputHash, actor, scope:legacy.sourceScope }, 100))
    expect(canResumeIntake(db,legacy,actor,101)).toBe(false)
    expect(() => claim(legacy)).toThrow()
    const partial = ticket()
    db.raw.exec("CREATE TEMP TRIGGER reject_intake BEFORE INSERT ON events WHEN NEW.type='chat.intake_received' BEGIN SELECT RAISE(ABORT, 'injected'); END")
    expect(() => claim(partial)).toThrow('injected')
    expect(db.raw.prepare('SELECT 1 FROM chat_planning_progress WHERE request_key=?').get(partial.requestKey)).toBeUndefined()
    db.raw.exec('DROP TRIGGER reject_intake')
  } finally { await test.close() }
})

it.each(['interrupted','checkpoint','aborted','newer-input','already-stepped','parked','edited','canceled'] as const)('only an interrupted bare claim wakes a restored agent (%s)', async why => {
  const test = await fixture({ routing: { enabled: true } })
  try {
    const sessionId = 'wake-' + why
    const human = test.session('work', sessionId)
    await human.admit(user('/orc 工作区测试'))
    const command = user(why === 'checkpoint' ? '/orc整理月报' : '/orc 整理月报')
    const origin = { ...intakeKeys('work/'+sessionId,command), signal:human.signal.signal, assertCurrent() {} }
    const prior = test.serviceForSession(sessionId)!
    const snapshot = captureOrcHandoff([],command.id,parseOrcCommand('/orc 整理月报')!,[],command)
    claimIntake(prior.orchestra.db,origin,'local-dsh:fixture',snapshot.snapshot_sha256,'整理月报',60_000,Date.now())
    const db = (await test.restart(sessionId)).orchestra.db
    const reopened = test.session('work',sessionId)
    const put = (m:Message)=>({type:'agent/inbox/spliced',data:{target:'next-turn',start:0,inserted:[m]}})
    reopened.events.push(put(command),{type:'turn/start',data:{turn:4}},
      {type:'agent/inbox/spliced',data:{target:'next-turn',start:0,inserted:[],removedCount:1}})
    if (why==='checkpoint') reopened.events.push({type:'user/message',data:{source:{
      kind:'plugin:dsh-orchestra', form:'intake_progress', commandId:command.id,
    }}})
    if (why==='already-stepped') reopened.events.push({type:'step/start',data:{turn:4}})
    reopened.events.push({type:'turn/end',data:{turn:4,reason:{kind:why==='aborted'?'aborted':'interrupted'}}})
    if (why==='newer-input') reopened.events.push(put(user('暂停')))
    if (why==='parked'||why==='edited'||why==='canceled') {
      const queued = why==='edited' ? user('/orc 改写任务',{id:command.id,source:command.source}) : structuredClone(command)
      reopened.events.push({type:'session/end-seed',data:{}},put(queued))
      if (why==='canceled') reopened.events.push({type:'agent/inbox/spliced',data:{target:'next-turn',start:0,removedCount:1,inserted:[],outcome:'canceled'}})
      else reopened.nextTurn.push(queued)
      Object.assign(reopened.agent.inbox,{remove(id:string) {
        const i=reopened.nextTurn.findIndex(m=>m.id===id)
        if(i<0)return false
        reopened.nextTurn.splice(i,1)
        return true
      }})
    }
    expect(Boolean(interruptedCommand(reopened.agent.session.snapshotEvents(),reopened.nextTurn[0]))).toBe(why==='interrupted'||why==='parked'||why==='checkpoint')
    const before = test.handoff.mock.calls.length
    Object.assign(reopened.agent,{status:'idle'})
    await reopened.dispatch.serial('agent/created',{source:'resume'})
    if(why==='interrupted'||why==='parked'||why==='checkpoint'){
      if(why==='parked')await expect.poll(()=>test.notices.filter(n=>n.sessionId===sessionId&&n.target==='nextTurn').length,{timeout:4000}).toBeGreaterThan(0)
      await expect.poll(()=>reopened.nextTurn.length,{timeout:4000}).toBe(1)
      const ticket = reopened.nextTurn[0]!
      if(why==='parked') expect(ticket).toEqual(command)
      else {
        expect(ticket.source.kind).toBe('plugin:dsh-orchestra')
        expect(JSON.stringify(ticket)).not.toContain('整理月报')
      }
      Object.assign(reopened.agent,{status:'running'})
      await reopened.admit(ticket,false)
      const result = await reopened.call()
      expect(result.state).toBe('started')
      expect(test.handoff).toHaveBeenCalledTimes(before+1)
      expect(db.raw.prepare("SELECT count(*) n FROM events WHERE type='chat.intake_resumed'").get()?.n).toBe(1)
      await reopened.admit(command,false)
      expect(await reopened.call()).toMatchObject({state:'started',replayed:true,run_id:result.run_id})
      expect(reopened.checkTool('read')).toContain('接管')
    } else {
      expect(reopened.nextTurn).toHaveLength(why==='edited'?1:0)
      expect(test.handoff).toHaveBeenCalledTimes(before)
    }
  } finally { await test.close() }
})

it.each(['cancel','clarify'] as const)('a failed diagnostic cannot resurrect an ended intake (%s)',async kind=>{
  const entered=Promise.withResolvers<void>(),wait=Promise.withResolvers<unknown>()
  const test=await fixture({routing:{enabled:true},handoff:async()=>{entered.resolve();return wait.promise}})
  try{
    const human=test.session('work','stop-command')
    const message=user('/orc 整理报告')
    const admission=human.admit(message).catch(e=>e)
    await entered.promise
    const db=test.serviceForSession('stop-command')!.orchestra.db
    db.raw.exec("CREATE TEMP TRIGGER reject_diagnostic BEFORE INSERT ON events WHEN NEW.type='chat.planning_failed' BEGIN SELECT RAISE(ABORT, 'injected'); END")
    if(kind==='cancel') human.signal.abort(new DOMException('operator cancelled','AbortError'))
    wait.resolve({proposed_brief:'整理报告',source_message_ids:[message.id],constraints:[],open_conditions:['请选择统计时间']})
    await admission
    expect(db.raw.prepare('SELECT stage FROM chat_planning_progress').get()?.stage).toBe(kind==='cancel'?'cancelled':'blocked')
    const service=await test.restart('stop-command')
    const reopened=test.session('work','stop-command')
    await reopened.admit(message,false)
    expect((await reopened.call()).state).toBe('clarification_required')
    expect(reopened.checkTool('read')).toBeTruthy()
    expect(test.handoff).toHaveBeenCalledOnce()
    expect(count(service,'runs')).toBe(0)
  }finally{await test.close()}
})

function defaultOrder(s: HandoffSnapshot) {
  return { proposed_brief:s.current.text, source_message_ids:[s.current.message_id], constraints:[], open_conditions:[],
    assignment:{ results:[{ kind:'chat/text_result', title:'两条待办' }] } }
}

it.each(['fresh','small-talk','file'] as const)('compiles one default assignment with no candidate or second planning turn (%s)', async kind => {
  const test = await fixture({ handoff: s => kind==='file'
    ? {...defaultOrder(s), assignment:{results:[{kind:'artifact',title:'报告',file_name:'报告.md',minimum_bytes:20}]}}
    : {...defaultOrder(s),constraints:[{id:'c1',kind:'chat_only',source_message_id:s.current.message_id,quote:'只回复文字'}]} })
  try {
    test.planner.mockImplementation(async () => { throw new Error('must not ask a second model') })
    test.workflowGenerator.mockImplementation(async () => { throw new Error('must not generate a workflow') })
    const human = test.session('work','one-worker')
    if (kind==='small-talk') await human.admit(user('今天阳光很好'))
    const message = user(kind==='file'?'/orc 将这两项整理成报告.md':'/orc 小林写草稿，小陆复核。整理成待办，只回复文字')
    await human.admit(message)
    const result = await human.call()
    expect(result).toMatchObject({state:'started'})
    const db = test.profileService!.orchestra.db
    const row = db.raw.prepare('SELECT input_json,proposal_json,quality_json,auto_workflow_id FROM task_plans').get()!
    const proposal = JSON.parse(String(row.proposal_json))
    expect(row.auto_workflow_id).toMatch(/^tl_/u)
    expect(JSON.parse(String(row.quality_json)).ready).toBe(true)
    expect(proposal.engine_contract.source_scope).toBe(test.profileScopeFor('one-worker'))
    expect(proposal.steps).toHaveLength(1)
    expect(proposal.steps[0]).toMatchObject({node_id:'work',tools:[],depends_on:[]})
    expect(proposal.steps[0].source_fragment_ids.length).toBeGreaterThan(0)
    expect(proposal.deliverables[0].acceptance.kind).toBe(kind==='file'?'artifact':'chat/text_result')
    if(kind!=='file')expect(JSON.parse(String(row.input_json)).requirements_contract.constraints[0].kind).toBe('chat_only')
    await human.admit(message)
    expect(await human.call()).toMatchObject({run_id:result.run_id,replayed:true})
    expect(count(test.profileService!,'runs')).toBe(1)
    expect(test.handoff).toHaveBeenCalledOnce()
    expect(test.planner).not.toHaveBeenCalled()
    expect(test.workflowGenerator).not.toHaveBeenCalled()
    expect(test.approval).not.toHaveBeenCalled()
  } finally { await test.close() }
})

it.each(['plan-only','omitted-review','unresolved','unsupported','injected'] as const)('a default assignment cannot waive a review or supply authority (%s)',async kind=>{
  const test=await fixture({handoff:s=>{
    const order=defaultOrder(s)
    if(kind==='plan-only')return {...order,plan_only:true}
    if(kind==='omitted-review')return order
    if(kind==='unresolved')return {...order,open_conditions:['统计口径是哪一种？']}
    if(kind==='unsupported')return {...order,assignment:{results:[{kind:'artifact',title:'原件',file_name:'报告.pdf',minimum_bytes:20}]}}
    return {...order,assignment:{...order.assignment,approved:true,tools:['shell']}}
  }})
  try{
    const human=test.session('work','guard-'+kind)
    await human.admit(user(kind==='omitted-review'?'/orc 等我确认后再整理材料，生成报告':'/orc 整理材料，生成报告'))
    const result=await human.call()
    expect(result.state).not.toBe('started')
    if(kind==='omitted-review') expect(result.state).toBe('plan_ready')
    expect(count(test.profileService!,'runs')).toBe(0)
    if(kind!=='plan-only'&&kind!=='omitted-review')expect(test.planner).not.toHaveBeenCalled()
  }finally{await test.close()}
})

it('requires exact current-only evidence before using one worker',()=>{
  const message=user('/orc 整理数字')
  const snapshot=captureOrcHandoff([],message.id,parseOrcCommand('/orc 整理数字')!,[],message)
  const order=defaultOrder(snapshot)
  expect(compileCommandHandoff(snapshot,order)).toHaveProperty('assignment')
  for(const changes of [{omitted:1},{nonText:1},{materials_omitted:1},{plan_only:true}]){
    expect(compileCommandHandoff({...snapshot,...changes},order)).not.toHaveProperty('assignment')
  }
  expect(compileCommandHandoff(snapshot,{...order,source_message_ids:[]})).not.toHaveProperty('assignment')
  expect(compileCommandHandoff(snapshot,{...order,proposed_brief:'换掉原文'})).not.toHaveProperty('assignment')
  expect(compileCommandHandoff(snapshot,{...order,constraints:[{id:'g1',kind:'approval_before',scope:'task',
    reviewer:{kind:'operator'},source_message_id:message.id,quote:'整理数字'}]})).not.toHaveProperty('assignment')
})

it.runIf(process.platform==='win32')('does not inventory local commands on a default assignment, loads once for fixed planning', async () => {
  const inventory = vi.fn(async () => undefined)
  const test = await fixture({ inventory, handoff: s => s.current.text==='核对第一份'
    ? defaultOrder(s) : { ...defaultOrder(s), assignment:undefined } })
  try {
    const h=test.session('work','inventory')
    await h.admit(user('/orc 核对第一份'))
    expect(await h.call()).toMatchObject({state:'started'})
    expect(inventory).not.toHaveBeenCalled()
    await h.admit(user('/orc 核对第二份'))
    expect(await h.call()).toMatchObject({state:'started'})
    await h.admit(user('/orc 核对第三份'))
    expect(await h.call()).toMatchObject({state:'started'})
    expect(inventory).toHaveBeenCalledOnce()
  } finally { await test.close() }
})

it.each([
  ['me','先经我审批，再生成报告'],
  ['other','先经财务小林审批，才能生成报告'],
  ['old','按照刚刚约定整理数字'],
  ['standing','整理数字'],
  ['preview-history','整理任务数量'],
  ['out-quote','将本机报告导出为“PDF”，不外传'],
  ['out-first-quote','以「PDF」格式交付报告，不外传'],
  ['quoted-name','将本机报告导出为“报告 A.md”，不外传'],
  ['labeled-agent','请分配给角色「财务复核员」核对金额'],
  ['labeled-flow','请在已有工作流「财务复核」中生成报告'],
  ['labeled-reference','请走工作流「财务复核」生成报告'],
  ['named-workflow','请按「财务复核」工作流 v2 生成报告'],
  ['named-role','仅由「财务复核员」这个固定角色整理数字'],
  ['prefixed','以 PDF 格式交付报告，不外传'],
  ['filename','请交付月报-2026.12.md'],
  ['operator','先由我审批，再生成报告'],
  ['named','须经财务小林审批，才能生成报告'],
  ['role','只允许固定角色「财务复核员」整理数字'],
  ['workflow','请按已有流程「财务复核」v2 生成报告'],
  ['history','按上文限制整理表格'],
  ['file','将这两项整理成报告.md'],
  ['substitution','将本机报告导出为 PDF，不外传'],
  ['same-file','整理日报并分别交付 A.md 和 B.md'],
  ['no-network','整理这份报告，严禁联网'],
] as const)('rejects a single worker order that lost source obligations (%s)',async(kind,text)=>{
  const test=await fixture({handoff:s=>{
    const order=defaultOrder(s)
    const artifact={kind:'artifact',title:'报告',file_name:'报告.md',minimum_bytes:1}
    if(kind==='substitution'||kind==='prefixed'||kind.startsWith('out-')||kind==='quoted-name')return {...order,assignment:{results:[artifact]},
      constraints:[{id:'c1',kind:'no_external_send',source_message_id:s.current.message_id,quote:'不外传'}]}
    if(kind==='filename')return {...order,assignment:{results:[artifact]}}
    if(kind==='same-file')return {...order,assignment:{results:['A','B'].map(title=>({...artifact,title,file_name:'A.md'}))}}
    return order
  }})
  try{
    const h=test.session('work','lost-'+kind)
    if(kind==='preview-history')await h.admit(user('下一条 /orc 只生成计划，暂不执行。'))
    if(kind==='history'||kind==='old'||kind==='standing')await h.admit(user('以下任务须经我审批。严禁联网和读取工作区。'))
    await h.admit(user('/orc '+text))
    const result=await h.call()
    expect(result.state).not.toBe('started')
    expect(count(test.profileService!,'runs')).toBe(0)
    if(kind!=='operator'&&kind!=='me')expect(count(test.profileService!,'task_plans')).toBe(0)
  }finally{await test.close()}
})

it.each([
  ['preview', '整理数字', '下一条 /orc 只生成计划，暂不执行。'],
  ['standing', '整理数字', '以下任务须经我审批。严禁联网和读取工作区。'],
  ['owner', '等我确认后再整理材料，生成报告'],
  ['named', '须经财务小林审批，才能生成报告'],
  ['network', '整理这份报告，严禁联网'],
  ['role', '只允许固定角色「财务复核员」整理数字'],
  ['workflow', '请按已有流程「财务复核」v2 生成报告'],
  ['history', '按上文限制整理表格'],
  ['pdf', '把报告导出为 PDF'],
  ['wrong-name', '整理事项并交付 first.md'],
] as const)('retains source limits without a single worker order (%s)',async(kind,text,prior?:string)=>{
  const test=await fixture({handoff:s=>({
    proposed_brief:s.current.text,source_message_ids:[s.current.message_id],constraints:[],open_conditions:[],
  })})
  try {
    const h=test.session('work','unassigned-'+kind)
    if(prior)await h.admit(user(prior))
    await h.admit(user('/orc '+text))
    const outcome=await h.call()
    expect(outcome.state).not.toBe('started')
    expect(count(test.profileService!,'runs')).toBe(0)
    if(kind==='owner')expect(outcome.state).toBe('plan_ready')
  } finally {await test.close()}
})

it.each(['只回复文字，整理数字','整理数字，只在聊天中回复，不要生成任何文件'])(
  'prevents file substitution in either planner for %s', async text => {
    for (const shortcut of [true,false]) {
      const test=await fixture({handoff:s=>({
        proposed_brief:s.current.text,source_message_ids:[s.current.message_id],constraints:[],open_conditions:[],
        ...(shortcut && {assignment:{results:[{kind:'artifact',title:'报告',file_name:'report.md',minimum_bytes:1}]}}),
      })})
      try {
        const h=test.session('work','text-only-'+shortcut)
        await h.admit(user('/orc '+text))
        const result=await h.call()
        expect(result.state).not.toBe('started')
        expect(count(test.profileService!,'runs')).toBe(0)
      } finally {await test.close()}
    }
  })

it('does not use an unrelated reference to hide a standing instruction or restore a spent one',()=>{
  const prior=user('下一条 /orc 只生成计划，暂不执行。')
  const casual=user('天气不错')
  const current=user('/orc 整理数字')
  const compile=(history:ReturnType<typeof user>[],order:boolean)=>{
    const snap=captureOrcHandoff(history.map(data=>({type:'user/message',data})),current.id,parseOrcCommand('/orc 整理数字')!,[],current)
    return compileCommandHandoff(snap,{
      proposed_brief:snap.current.text,source_message_ids:[casual.id,snap.current.message_id],
      constraints:[],open_conditions:[],...(order&&{assignment:defaultOrder(snap).assignment}),
    })
  }
  for (const order of [true,false]) {
    expect(compile([prior,casual],order)).toMatchObject({kind:'clarify',reason:'handoff_context_unresolved'})
    expect(compile([prior,user('/orc 整理上月数据'),casual],order).kind).toBe('ready')
  }
})

it.each([
  ['@角色「原排版员」 整理数字', true],
  ['@角色「原排版员」 严禁联网，整理数字', false],
  ['@角色「原排版员」 只允许该角色整理数字', false],
  ['@角色「原排版员」 仅限该角色整理数字', false],
  ['@角色「原排版员」 只能由他整理数字，不得改派', false],
  ['请交给@角色「财务复核员」整理数字', false],
  ['请交给角色「财务复核员」整理数字', false],
] as const)('preserves a bare role mention without treating it as authority (%s)',(text,ordinary)=>{
  const m=user('/orc '+text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
  for(const include of [true,false]){
    const result=compileCommandHandoff(snap,{
      proposed_brief:text,source_message_ids:[m.id],constraints:[],open_conditions:[],
      ...(include&&{assignment:defaultOrder(snap).assignment}),
    })
    expect(result.kind==='ready').toBe(ordinary)
    if(result.kind==='ready')expect(result.request.requirements_contract.sources[0]?.text).toBe(text)
  }
})

it.each([false,true])('preserves both workspace limits when only one half was supplied (direct %s)',include=>{
  const text='整理数字，不读写工作区文件'
  const m=user('/orc '+text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
  for(const supplied of [[],['no_workspace_files'],['no_workspace_read'],['no_workspace_files','no_workspace_read']]){
    const result=compileCommandHandoff(snap,{
      proposed_brief:text,source_message_ids:[m.id],open_conditions:[],
      constraints:supplied.map((kind,i)=>({id:'q'+i,kind,source_message_id:m.id,quote:'不读写工作区文件'})),
      ...(include&&{assignment:defaultOrder(snap).assignment}),
    })
    expect(result.kind).toBe('ready')
    if (result.kind==='ready') {
      const {constraints}=result.request.requirements_contract
      expect(constraints.map(c=>c.kind).sort()).toEqual(['no_workspace_files','no_workspace_read'])
      expect(constraints.every(c=>c.source_message_id===m.id&&c.quote==='不读写工作区文件')).toBe(true)
    }
  }
})

it.each([
  '示例数据：甲 3 件，乙 2 件。请将这两项导出为 PDF。',
  '示例：甲 3 件，乙 2 件。请按此样式整理数据并交付 first.md',
  '仅演练：说明怎样在工作区创建 review.md 并读回核对。请将说明导出为 PDF。',
])('keeps the actual delivery after an example (%s)',async text=>{
  const m=user('/orc '+text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
  expect(compileCommandHandoff(snap,defaultOrder(snap)).kind).toBe('clarify')
  const test=await fixture({handoff:s=>({
    proposed_brief:s.current.text,source_message_ids:[s.current.message_id],constraints:[],open_conditions:[],
  })})
  try {
    const human=test.session('work','after-example')
    await human.admit(m)
    expect((await human.call()).state).not.toBe('started')
    expect(count(test.profileService!,'runs')).toBe(0)
  } finally {await test.close()}
})

it.each(['请生成一份审核报告','请交付审核报告'])('keeps a requested report distinct from a reviewer (%s)',text=>{
  const m=user('/orc '+text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
  for(const include of [true,false]){
    expect(compileCommandHandoff(snap,{
      proposed_brief:text,source_message_ids:[m.id],constraints:[],open_conditions:[],
      ...(include&&{assignment:defaultOrder(snap).assignment}),
    })).toMatchObject({kind:'ready',request:{requirements_contract:{start_policy:'immediate'}}})
  }
})

it.each([
  ['let','让两名代理分别独立完成初稿和复核，不得合并为一人'],
  ['arrange','请安排两名代理分别整理与复核数字'],
  ['standing','整理数字'],
  ['role-and-count','@角色「原排版员」 仅限该角色整理数字。安排一名代理完成工作'],
  ['count-and-role','请安排一名代理，必须使用固定角色「财务复核员」'],
  ['one-named','请安排一名代理「财务复核员」整理数字'],
  ['bare-label','请安排一名代理名为财务复核员，不得改派。请整理数字。'],
  ['bare-called','请安排一名代理叫财务复核员，不得改派。请整理数字。'],
  ['bare-no-marker','请安排一名代理名为财务复核员。请整理数字。'],
  ['bare-alias','让一个智能体叫作财务复核员整理数字'],
  ['bare-exclusive','请安排一名代理为财务复核员，不得改派。请整理数字。'],
  ['name-colon','请安排一名代理：「财务复核员」，不得改派。请整理数字。'],
  ['name-as','请安排一名代理为「财务复核员」，不得改派。请整理数字。'],
  ['name-spaced','请安排一名代理 : “财务复核员” 整理数字。'],
  ['name-is','请安排一名代理名为「财务复核员」，请整理数字。'],
] as const)('never trades a required participant or role for an anonymous single agent (%s)',async(kind,text)=>{
  for (const direct of [false,true]) {
    const test=await fixture({handoff:s=>({
      proposed_brief:s.current.text,source_message_ids:[s.current.message_id],constraints:[],open_conditions:[],
      ...(direct&&{assignment:defaultOrder(s).assignment}),
    })})
    try {
      const h=test.session('work','participant-'+kind)
      if(kind==='standing')await h.admit(user('以后安排两名代理分别做初稿和复核'))
      await h.admit(user('/orc '+text))
      const result=await h.call()
      expect(result.state).not.toBe('started')
      expect(count(test.profileService!,'runs')).toBe(0)
      if(kind==='let'||kind==='arrange') expect(result.state).toBe('quality_blocked')
    }finally{await test.close()}
  }
})

it.each([
  '请安排一名代理为我整理材料，原文中的编号不可替换。',
  '请说明你的角色名称是什么。',
])('keeps an unrelated attribute or question out of participant instructions (%s)', async text => {
  for (const direct of [false,true]) {
    const test=await fixture({handoff:s=>({
      proposed_brief:s.current.text,source_message_ids:[s.current.message_id],constraints:[],open_conditions:[],
      ...(direct&&{assignment:defaultOrder(s).assignment}),
    })})
    try {
      const h=test.session('work','participant-normal')
      await h.admit(user('/orc '+text))
      expect(await h.call()).toMatchObject({state:'started'})
      expect(count(test.profileService!,'runs')).toBe(1)
    }finally{await test.close()}
  }
})

it.each([
  ['请让两名代理并行整理材料，不能互相等待',true,false],
  ['请让两名代理并行整理材料，不能互相等待',false,true],
  ['请让两名并行代理分别整理材料',true,false],
  ['请让两名代理依次整理材料，无需并行',true,true],
  ['请安排两名代理为我整理材料',true,true],
] as const)('checks the requested team schedule before starting (%s, serial=%s)',async(text,serial,starts)=>{
  const test=await fixture({handoff: s=>defaultOrder(s)})
  try {
    test.workflowGenerator.mockResolvedValue({
      name:'整理材料', nodes:[{node_id:'start',type:'trigger'},{node_id:'first',type:'agent'},{node_id:'draft',type:'agent'}],
      edges:[{from:'start',to:'first'},{from:serial?'first':'start',to:'draft'}],
    })
    const original=test.planner.getMockImplementation()!
    test.planner.mockImplementation(async input=>{
      const plan=await original(input)
      const step=plan.steps[0]!
      return {...plan,steps:[{...step,node_id:'first',source_fragment_ids:['s1.1']},
        {...step,depends_on:serial?['first']:[],source_fragment_ids:['s1.2']}]}
    })
    const h=test.session('work','team-schedule')
    await h.admit(user('/orc '+text+'，第一人整理甲组。第二人整理乙组。'))
    const result=await h.call()
    expect(result.state==='started',JSON.stringify(result)).toBe(starts)
    expect(count(test.profileService!,'runs')).toBe(starts?1:0)
  } finally {await test.close()}
})

it('routes an explicit team to coordination and keeps quoted instructions as data', () => {
  for (const [text, ordinary] of [
    ['安排两名并行代理分别整理材料，生成报告',false],
    ['把“先由我审批，再生成报告”改写得更短',true],
    ['把“请按已有流程「复核」执行”译成英文',true],
  ] as const) {
    const m=user('/orc '+text)
    const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
    const result=compileCommandHandoff(snap,defaultOrder(snap))
    expect(result.kind).toBe('ready')
    expect('assignment' in result).toBe(ordinary)
  }
})

it.each(['将甲1、乙2整理成 Markdown 表格，只回复文字','输出 JSON 对象，只回复文字','用 Markdown 格式交付，只回复文字'])(
  'keeps an explicit inline format in chat (%s)', text => {
    const m=user('/orc '+text)
    const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
    expect(compileCommandHandoff(snap,{...defaultOrder(snap),constraints:[
      {id:'c1',kind:'chat_only',source_message_id:m.id,quote:'只回复文字'}
    ]})).toHaveProperty('assignment')
  })

it.runIf(process.platform==='win32')('reloads the command inventory for ongoing work before publishing a replacement session',async()=>{
  const inventory = vi.fn(async () => undefined)
  const test = await fixture({ inventory, handoff: s => defaultOrder(s) })
  try{
    const first = test.session('work','reconnecting')
    await first.admit(user('/orc 核对第一次数据'))
    expect(await first.call()).toMatchObject({state:'started'})
    expect(inventory).not.toHaveBeenCalled()
    const replacement=test.session('work','reconnecting')
    await replacement.admit(user('/orc 核对第二次数据'))
    expect(await replacement.call()).toMatchObject({state:'started'})
    expect(inventory).toHaveBeenCalledOnce()
  }finally{await test.close()}
})

it.each([
  ['把这两项保存为报告.md', '报告.md'],
  ['按下面的数字导出为“报告 A.md”', '报告 A.md'],
  ['写出三个角色的简短对白，只回复文字',''],
  ['帮我总结工作流和代理的区别，只回复文字',''],
  ['整理为两行，无需确认，只回复文字',''],
  ['将“请先经我确认，再写入资料.pdf”翻译成英文，只回复文字',''],
])('keeps source-consistent literal and informational requests (%s)',(text,file)=>{
  const m=user('/orc '+text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand('/orc '+text)!,[],m)
  const order = defaultOrder(snap)
  const result=compileCommandHandoff(snap, file
    ? {...order,assignment:{results:[{kind:'artifact',title:'报告',file_name:file,minimum_bytes:1}]}}
    : {...order,constraints:[{id:'c1',kind:'chat_only',source_message_id:m.id,quote:'只回复文字'}]})
  expect(result).toHaveProperty('assignment')
})

it.each([
  '后续任务请分配给角色「财务复核员」核对金额',
  '后续任务请走工作流「财务复核」生成报告',
  '下一条任务只需摘要。后续任务必须经我审批。',
  '从下一条 /orc 起，今后都要先经我审批。',
  'From now on all work needs my approval. The next task is an example.',
  '后续每次交办都不许联网。下一次仅作摘要。',
])('keeps standing requirements after a one-off instruction (%s)', text=>{
  const m=user('/orc 整理数字')
  const snap=captureOrcHandoff([user(text),user('/orc 整理上周数据')].map(data=>({type:'user/message',data})),m.id,parseOrcCommand('/orc 整理数字')!,[],m)
  expect(snap.context).toHaveLength(2)
  expect(compileCommandHandoff(snap,defaultOrder(snap))).toMatchObject({kind:'clarify',reason:'handoff_context_unresolved'})
})

it.each(['生成','交付','保存为','另存为','写入','导出为'])('does not strip the first character of the requested filename (%s)', verb=>{
  for (const file_name of ['成本.csv','成果清单.md','到期日.txt','为你编写.md']) {
    const text='/orc '+verb+file_name,m=user(text)
    const snap=captureOrcHandoff([],m.id,parseOrcCommand(text)!,[],m)
    const result=(file:string)=>compileCommandHandoff(snap,{...defaultOrder(snap),assignment:{results:[
      {kind:'artifact',title:'成果',file_name:file,minimum_bytes:8},
    ]}})
    expect(result(file_name)).toHaveProperty('assignment')
    expect(result(file_name.slice(1))).toMatchObject({kind:'clarify',fields:['assignment']})
  }
})

it.each([
  ['请把发言记录转换成','本次会议纪要.md','成本次会议纪要.md'],
  ['请把签到数据转换成','本月考勤表.csv','成本月考勤表.csv'],
  ['将会议纪要转换成','本周待办.md','成本周待办.md'],
  ['请把数字写入到','报告.md','到报告.md'],['导出','成绩单.csv','绩单.csv'],['输出','成本.csv','本.csv'],
  ['输出','成果清单.md','果清单.md'],['导出到','报告.md','到报告.md'],['输出为','报告.md','为报告.md'],
  ['转换成','报告.md','成报告.md'],['导出','到期日.txt','期日.txt'],['导出','成交量.csv','交量.csv'],
])('matches connector boundaries and the whole requested file (%s%s)',(prefix,name,wrong)=>{
  const text='/orc '+prefix+name,m=user(text)
  const snap=captureOrcHandoff([],m.id,parseOrcCommand(text)!,[],m)
  const choose=(file_name:string)=>compileCommandHandoff(snap,{...defaultOrder(snap),assignment:{results:[
    {kind:'artifact',title:'表格',file_name,minimum_bytes:8},
  ]}})
  expect(choose(name)).toHaveProperty('assignment')
  expect(choose(wrong)).toMatchObject({kind:'clarify',fields:['assignment']})
})

async function questionFixture() {
  return fixture({handoff:snap=>({
    proposed_brief:snap.current.text,
    source_message_ids:[snap.current.message_id],
    constraints:[],open_conditions:snap.panel_answer?[]:['缺少统计日期','保存在哪里'],
  })})
}

it('binds a short panel answer to exactly one original question and never approves or starts a run',async()=>{
  const test=await questionFixture()
  try {
    const a=test.session('work','dates')
    const first=user('/orc 整理甲组月报')
    const notice=await a.admitClosed(first)
    expect(JSON.stringify(notice)).toContain('这份统计要从哪天算到哪天？')
    await a.admit(user('/orc 整理乙组月报'))
    await a.admit(user('好'))
    const service=test.serviceForSession('dates')!
    const db=service.orchestra.db.raw
    const progress=await test.panel('dates')
    expect(progress.status).toBe(200)
    const items=(await progress.json()).data.items as {request_key:string;question:{id:string;text:string};title:string}[]
    expect(items).toHaveLength(2)
    const x=items.find(i=>i.title.includes('甲组'))!
    const y=items.find(i=>i.title.includes('乙组'))!
    expect(x.question.text).toBe(y.question.text)
    expect(x.question.id).not.toEqual(y.question.id)
    const answer='2026 年 5 月 1 日至 5 月 31 日'
    const body={request_key:x.request_key,question_id:x.question.id,answer}
    test.session('work','other')
    expect((await test.panel('other',body)).ok).toBe(false)
    for(const patch of [{question_id:y.question.id},{request_key:y.request_key},{answer:''},{allow:true},{answer:'OK\n/other'}]) {
      expect((await test.panel('dates',{...body,...patch})).ok).toBe(false)
    }
    expect(count(service,'task_plans')).toBe(0)
    const replies=await Promise.all([test.panel('dates',body),test.panel('dates',body)])
    expect(replies.map(r=>r.status).sort(),JSON.stringify(await Promise.all(replies.map(r=>r.clone().json())))).toEqual([200,409])
    expect((await test.panel('dates',body)).ok).toBe(false)
    const [plan]=db.prepare('SELECT input_json FROM task_plans').all()
    const contract=JSON.parse(String(plan!.input_json)).requirements_contract
    expect(contract.start_policy).toBe('plan_only')
    expect(contract.sources.map((s:{text:string})=>s.text).sort()).toEqual(['整理甲组月报',answer].sort())
    expect(contract.handoff.command_message_id).toBe(first.id)
    expect(count(service,'chat_task_receipts')).toBe(1)
    expect(count(service,'task_plans')).toBe(1)
    expect(count(service,'runs')).toBe(0)
    expect(test.approval).not.toHaveBeenCalled()
    const events=db.prepare("SELECT payload_redacted FROM events WHERE type='chat.question_answered'").all()
    expect(events).toHaveLength(1)
    expect(JSON.stringify(events)).not.toContain(answer)
    const after=(await (await test.panel('dates')).json()).data.items
    expect(after.filter((i:{question?:unknown})=>i.question)).toHaveLength(1)
    expect(after.find((i:{question?:unknown})=>i.question).request_key).toBe(y.request_key)
  } finally {await test.close()}
},30000)

it('keeps the open question usable across a model failure, but refuses changed messages and an expired answer',async()=>{
  const test=await questionFixture()
  try{
    const a=test.session('work','retryQuestion')
    const original=user('/orc 准备乙组月报')
    await a.admit(original)
    const service=test.serviceForSession('retryQuestion')!
    const progress=async()=> (await (await test.panel('retryQuestion')).json()).data.items[0]
    const {request_key,question}=await progress()
    const body={request_key,question_id:question.id,answer:'2026年6月'}
    test.plannerUnavailable(true)
    expect((await test.panel('retryQuestion',body)).ok).toBe(false)
    expect((await progress()).question.id).toBe(question.id)
    test.plannerUnavailable(false)
    const entry=a.events.find(e=>e.type==='user/message'&&(e.data as Message).id===original.id)!
    const old=entry.data
    entry.data={...original,content:[{type:'text',text:'/orc 改发给外部'}]}
    expect((await test.panel('retryQuestion',body)).ok).toBe(false)
    entry.data=old
    const clock=vi.spyOn(Date,'now').mockReturnValue(question.expires)
    try{expect((await test.panel('retryQuestion',body)).ok).toBe(false)}finally{clock.mockRestore()}
    expect(count(service,'task_plans')).toBe(0)
    expect((await test.panel('retryQuestion',body)).ok).toBe(true)
    expect(count(service,'chat_task_receipts')).toBe(1)
    expect(count(service,'runs')).toBe(0)
  }finally{await test.close()}
},30000)

it('an answer card cannot commit after the question closes while the model is running',async()=>{
  const entered=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>()
  const test=await fixture({handoff:async snap=>{
    if(snap.panel_answer){entered.resolve();await resume.promise}
    return {proposed_brief:snap.current.text,source_message_ids:[snap.current.message_id],
      constraints:[],open_conditions:snap.panel_answer?[]:['缺少统计年份']}
  }})
  try {
    await test.session('work','closeQuestion').admit(user('/orc 整理丙组月报'))
    const service=test.serviceForSession('closeQuestion')!
    const {request_key,question}=(await (await test.panel('closeQuestion')).json()).data.items[0]
    const pending=test.panel('closeQuestion',{request_key,question_id:question.id,answer:'2026年'})
    await entered.promise
    withTx(service.orchestra.db,tx=>{tx.run("UPDATE chat_planning_progress SET stage='cancelled' WHERE request_key=?",[request_key])})
    resume.resolve()
    expect((await pending).ok).toBe(false)
    expect(count(service,'task_plans')).toBe(0)
    expect(count(service,'chat_task_receipts')).toBe(0)
    expect(count(service,'runs')).toBe(0)
  } finally{resume.resolve();await test.close()}
},30000)

it('the open question keeps the adopted previous human statement and the answer separate',async()=>{
  const test=await fixture({handoff:snap=>({proposed_brief:'整理乙组 2026 年月报',
    source_message_ids:[snap.previous_user_message_id!,snap.current.message_id,...(snap.panel_answer?[snap.panel_answer.message_id]:[])],
    constraints:[],open_conditions:snap.panel_answer?[]:['缺少年份']})})
  try{
    const a=test.session('work','adopt')
    const prior=user('请整理乙组月报')
    await a.admit(prior)
    await a.admit(user('/orc 按上一条要求办。'))
    const {request_key,question}=(await (await test.panel('adopt')).json()).data.items[0]
    const response=await test.panel('adopt',{request_key,question_id:question.id,answer:'2026 年'})
    expect(response.status,JSON.stringify(await response.clone().json())).toBe(200)
    const service=test.serviceForSession('adopt')!
    const row=service.orchestra.db.raw.prepare('SELECT input_json FROM task_plans').get()!
    const c=JSON.parse(String(row.input_json)).requirements_contract
    expect(c.handoff.adopted_message_id).toBe(prior.id)
    expect(c.handoff.references.map((m:{message_id:string})=>m.message_id)).toEqual([prior.id])
    expect(c.sources.find((s:{message_id:string})=>s.message_id===c.handoff.panel_answer.message_id).text).toBe('2026 年')
    expect(count(service,'runs')).toBe(0)
  } finally {await test.close()}
},30000)

it('an open question keeps its answer outside the history page selection and never trusts an answer prefix alone',()=>{
  const cmd=user('/orc 整理乙组月报')
  const s=captureOrcHandoff([],cmd.id,parseOrcCommand('/orc 整理乙组月报')!,[],cmd)
  const panel_answer={message_id:'answer_'+'d'.repeat(64),text:'2026 年'}
  const context=Array.from({length:8},(_,i)=>({message_id:'answer_old_'+i,text:'月报'.repeat(850),role:'user' as const}))
  const withPages={...s,panel_answer,context,plan_only:true}
  expect(handoffContextPages(withPages).length).toBeGreaterThan(1)
  const narrowed=narrowHandoffSnapshot(withPages,[])
  const reply={proposed_brief:'整理乙组 2026 年月报',source_message_ids:[s.current.message_id],constraints:[],open_conditions:[]}
  const r=compileCommandHandoff(narrowed,reply)
  expect(r.kind).toBe('ready')
  if(r.kind==='ready'){
    const c=r.request.requirements_contract
    expect(c.handoff?.references).toEqual([])
    expect(c.handoff?.omitted).toBe(8)
    expect(c.sources).toContainEqual(panel_answer)
    expect(c.start_policy).toBe('plan_only')
    expect(requiresHandoffReview(c.handoff)).toBe(true)
  }
  for(const ids of [['answer_old_1'],[panel_answer.message_id,panel_answer.message_id]]) {
    expect(()=>compileCommandHandoff(narrowed,{...reply,source_message_ids:ids})).toThrow()
  }
})

it.each([false,true])('an answer card enforces required workspace delivery, including when the handoff cites it (%s)',async cite=>{
  const answer='请在来源工作区创建 result.txt，并读回核对。'
  const test=await fixture({handoff:s=>({proposed_brief:s.current.text,source_message_ids:[s.current.message_id],
    constraints:[],open_conditions:s.panel_answer?[]:['需要确定成果格式'],
    ...(cite&&s.panel_answer&&{workspace_file_requirements:[{source_message_id:s.panel_answer.message_id,quote:answer,path:'result.txt'}]})})})
  try {
    const a=test.session('work','fileAnswer')
    await a.admit(user('/orc 整理一份月报'))
    const {request_key,question}=(await (await test.panel('fileAnswer')).json()).data.items[0]
    const post=await test.panel('fileAnswer',{request_key,question_id:question.id,answer})
    expect(post.status,JSON.stringify(await post.clone().json())).toBe(200)
    const service=test.serviceForSession('fileAnswer')!
    const row=service.orchestra.db.raw.prepare('SELECT input_json,quality_json FROM task_plans').get()!
    const contract=JSON.parse(String(row.input_json)).requirements_contract
    expect(contract.workspace_file_requirements).toEqual([{source_message_id:contract.handoff.panel_answer.message_id,quote:answer,path:'result.txt'}])
    expect(JSON.parse(String(row.quality_json)).ready).toBe(false)
    expect(String(row.quality_json)).toContain('result.txt')
    const saved=(await (await test.panel('fileAnswer')).json()).data.items[0]
    expect(saved.stage).toBe('blocked')
    expect(saved.question).toBeUndefined()
    expect(count(service,'runs')).toBe(0)
  } finally {await test.close()}
},30000)

it('registers a pasted Chinese share before planning and never hands off a failed request to the source model', async () => {
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const text = '/orc【课程分享-视频】 https://example.org/v，帮我分析提炼总结该视频内容'
  const test = await fixture({ handoff: async snapshot => {
    entered.resolve()
    await resume.promise
    throw new Error('private provider diagnostic')
  } })
  try {
    const human = test.session('work', 'pasted')
    const input = user(text)
    const pending = human.admitClosed(input)
    await entered.promise
    const db = test.serviceForSession('pasted')!.orchestra.db.raw
    expect(db.prepare('SELECT stage,title FROM chat_planning_progress').all()).toMatchObject([{stage:'planning',title:text.slice(4)}])
    expect(human.events.filter(e => e.type === 'user/message')).toMatchObject([
      { data: { source: { form: 'intake_progress', commandId: input.id } } },
    ])
    expect(human.checkTool('bili_analyze')).toContain('接管')
    resume.resolve()
    const closed = await pending
    expect(JSON.stringify(closed)).not.toContain('private provider diagnostic')
    for (const tool of ['meta_invoke','bili_analyze','cua_run_code','write','shell']) expect(human.checkTool(tool)).toBeTruthy()
    expect(await human.admitMany([], false, false)).toEqual({kind:'reject'})
    expect(test.spawn).not.toHaveBeenCalled()
    expect(test.planner).not.toHaveBeenCalled()
    expect(await human.call({action:'status'})).toMatchObject({state:'error'})
    const normal = user('介绍一下这个功能')
    expect(await human.admit(normal)).toEqual({kind:'enter',messages:[normal]})
    expect(human.checkTool('read')).toBeUndefined()
    test.handoff.mockImplementation(async snapshot => ({ proposed_brief: snapshot.current.text,
      source_message_ids:[snapshot.current.message_id], constraints:[], open_conditions:[] }))
    const retry = user(text)
    expect((await human.admit(retry)).kind).toBe('enter')
    const started = await human.call()
    expect(started.state).toBe('started')
    await human.admit(retry)
    expect(await human.call()).toMatchObject({state:'started',run_id:started.run_id,replayed:true})
    expect(db.prepare('SELECT count(*) n FROM runs').get()?.n).toBe(1)
  } finally { resume.resolve(); await test.close() }
})

it('stops malformed and unverified dispatches before the assistant, while leaving sibling commands alone', async () => {
  const test = await fixture()
  try {
    const human = test.session('work','owner')
    await human.admitClosed(user('/orc，检查清单'))
    expect(await human.call()).toMatchObject({state:'error',reason:'orc_separator_invalid'})
    const untrusted = user('/orc核对清单', {source:{kind:'user', rpcId:uuidv7(), principal:{kind:'guest'}}})
    expect(await human.admit(untrusted)).toEqual({kind:'reject'})
    for (const text of ['/orchestra 核对','/orc-test 核对','引用 /orc【核对】']) {
      const input = user(text)
      expect(await human.admit(input)).toEqual({kind:'enter',messages:[input]})
    }
    expect(test.handoff).not.toHaveBeenCalled()
    expect(test.spawn).not.toHaveBeenCalled()
  } finally { await test.close() }
})
