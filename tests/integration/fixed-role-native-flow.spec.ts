import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { createServer } from 'node:net'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, type AgentHandle } from '@deepseek-ai/dsh-agent'
import { expect, it } from 'vitest'
import { serveDshOrchestra } from '../../src/index.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import { TOOL_SCOPE_EVENT } from '../../src/core/execution-permissions.ts'
import { chainIsIntact, readChain, readChainHead } from '../../src/infra/db/ledger.ts'
import { makeTx } from '../../src/infra/sqlite/driver.ts'
import { localProfileAuthority } from '../../src/service/local-profile-authority.ts'
import { deriveLedgerSecret } from '../../src/service/local-task-ownership.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import type { RoleRuntime } from '../../src/executor/fixed-role-runtime.ts'
import { roleProjectKey } from '../../src/service/fixed-roles.ts'
import { createExecutionPermissionSettings } from '../../src/service/execution-permission-settings.ts'
import { installLocalDshHost, localDshHostConfig } from '../../src/service/local-dsh-host.ts'
import { listNodes } from '../../src/service/queries/nodes.ts'

type Agent = AgentHandle['agent']
type Message = Parameters<Agent['followup']>[0]
type Tool = Parameters<Context['tools']['register']>[0]
type Execution = Parameters<Tool['execute']>[1]
type BeforeTool = (execution: Execution, next: () => Promise<unknown>) => Promise<unknown>
type StepResult = { kind: 'enter'; messages: Message[] }
type BeforeStep = (step: { agent: Agent; modelSelection: typeof model; signal: AbortSignal }, next: () => Promise<StepResult>) => Promise<StepResult>
type ChildOptions = { meta: { parentSession: string }; sessionId: string; agentOptions: { provider: string; model: string; maxTokens?: number }; setup: (context: unknown, child: unknown) => void }
const model = { provider: 'fixture', model: 'one' }
const name = '核验员', fileName = 'review.md', statement = '材料记录编号 A-21，复核结果一致。'
const instructions = '读取任务给定的编号，核对后原样登记。', expression = '核验结果应列出任务中的材料编号。'

async function pairProfiles(source: string, worker: string, project: string, denyWorker: boolean) {
  const bind = createServer()
  await new Promise<void>((resolve, reject) => bind.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = bind.address() as { port: number }
  await new Promise<void>(resolve => bind.close(() => resolve()))
  const clientDir = join(source, 'orchestra'), workerDir = join(worker, 'orchestra')
  await mkdir(workerDir, { recursive: true })
  const makeCert = (dir: string, identity: string) => execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes',
    '-days', '1', '-keyout', 'peer.key', '-out', 'peer.crt', '-subj', '/CN=' + identity, '-addext', 'subjectAltName=DNS:' + identity,
    '-addext', 'basicConstraints=critical,CA:TRUE'], { cwd: dir, stdio: 'pipe', timeout: 5000 })
  makeCert(clientDir, 'mother'); makeCert(workerDir, 'localhost')
  await copyFile(join(clientDir, 'peer.crt'), join(workerDir, 'other.crt'))
  await copyFile(join(workerDir, 'peer.crt'), join(clientDir, 'other.crt'))
  const fingerprint = async (dir: string) => new X509Certificate(await readFile(join(dir, 'peer.crt'))).fingerprint256
  const caps = { tools: ['bili_video'], skills: {}, mcp: [], plugins: ['fixture-review'] }, tls = { key: 'peer.key', cert: 'peer.crt', ca: 'other.crt' }
  await writeFile(join(clientDir, 'role-peers.json'), JSON.stringify({ projects: { [project]: { capabilities: { ...caps, skills: { review: '母端已批准核验技能' } }, peer: { host: '127.0.0.1', port, servername: 'localhost', tls, serverFingerprint: await fingerprint(workerDir) } } } }))
  await writeFile(join(workerDir, 'role-peers.json'), JSON.stringify({
    projects: { [project]: { capabilities: { ...caps, skills: denyWorker ? {} : { review: '独立端现场核验细则' } }, worker_session: 'worker-root' } },
    worker: { host: '127.0.0.1', port, tls, clientFingerprint: await fingerprint(clientDir) }
  }))
}

it.each([
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false }, { correctDraft: true, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false },
  { correctDraft: true, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false, wrongEvidence: true },
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false, defaultAgent: true },
  ...[false, true].map(defaultAgent => ({ correctDraft: false, paired: false, denyWorker: false, revokeOwner: false, auxFailure: false, defaultAgent, missingReader: true })),
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false, revokeSkill: true },
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:true, auxFailure: false },
  { correctDraft: false, paired: true, denyWorker: false, revokeOwner:false, auxFailure: false }, { correctDraft: false, paired: true, denyWorker: true, revokeOwner:false, auxFailure: false },
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:false, auxFailure: true },
  { correctDraft: false, paired: false, denyWorker: false, revokeOwner:false, auxFailure: false, quota: true },
  ...[true,false].map(paired=>({correctDraft:false,paired,denyWorker:false,revokeOwner:false,auxFailure:false,optional:true})),
  ...(['user','brain'] as const).flatMap(review=>[false,true].map(useTool=>({correctDraft:false,paired:true,denyWorker:false,revokeOwner:false,auxFailure:false,review,useTool}))),
])('credits one native /orc publication (optional $optional, report correction $correctDraft, tool name $wrongEvidence, default agent $defaultAgent, paired worker $paired, denied $denyWorker, suggestion owner revoked $revokeOwner, skill revoked $revokeSkill, missing reader $missingReader)', async scenario => {
  const {correctDraft,paired,denyWorker,revokeOwner,auxFailure}=scenario
  const revokeSkill='revokeSkill' in scenario && scenario.revokeSkill
  const missingReader = 'missingReader' in scenario && scenario.missingReader
  const missingReason = '执行会话没有可用的报表读取工具'
  const nextAction = '请提供可读取的报表副本'
  const restriction='不得读取工作区文件'
  let withdrawn=false
  const defaultAgent='defaultAgent' in scenario && scenario.defaultAgent
  const review='review' in scenario?scenario.review:undefined,useTool='useTool' in scenario&&scenario.useTool
  const temp = await mkdtemp(join(tmpdir(), 'orchestra-role-native-'))
  const directory = join(temp, 'source-profile'), workerDirectory = join(temp, 'worker-profile')
  const sourcePath = join(temp, 'source-project'), workerPath = join(temp, 'worker-project')
  await Promise.all([directory, workerDirectory, sourcePath, workerPath].map(dir => mkdir(dir)))
  createExecutionPermissionSettings(directory).save({ mode: review??'inherit', expected_revision: 0 })
  const host = new Context(), workspace = { id: 'project-a', path: sourcePath, sessionIds: ['root-human'] }
  const registry = new Map<string, Agent>(), messages: Message[] = [], parentEvents: { type: string; data: unknown; seq: number }[] = []
  const errors: string[] = [], executorPrompts: string[] = [], plannerInputs: Record<string, unknown>[] = [], receipts: { artifact_id: string }[] = []
  const workerRegistry = new Map<string, Agent>(), workerContext = new Context()
  const executionParents: string[] = [], executionSessions: string[] = []
  const nativeBusinessTool={name:'bili_video'}
  const visibleTools = { schemas: () => review?[nativeBusinessTool]:[], get: (name:string) => review&&name==='bili_video'?nativeBusinessTool:undefined }
  const actualCalls:string[]=[],humanCalls:string[]=[],memoryCalls:string[]=[]
  if (paired) await pairProfiles(directory, workerDirectory, roleProjectKey(workspace.id, workspace.path), denyWorker)
  if (revokeSkill) {
    await mkdir(join(directory,'orchestra'),{recursive:true})
    await writeFile(join(directory,'orchestra','role-peers.json'),JSON.stringify({projects:{
      [roleProjectKey(workspace.id,workspace.path)]:{capabilities:{tools:[],skills:{review:'项目内嵌核验规范'},plugins:[],mcp:[]}},
    }}))
  }
  const roleId = uuidv7(), master = 'c'.repeat(64)
  const suggestionInputs: Record<string,unknown>[] = []
  const autoSuggest = (correctDraft && !paired) || revokeOwner
  let sourceCredential = master, revokedChecks=0, releaseReview: (()=>void)|undefined
  const reviewGate=new Promise<void>(resolve=>{releaseReview=resolve})
  let nativeTool: Tool | undefined, route: ((req: Request) => Promise<Response>) | undefined, service: Awaited<ReturnType<typeof serveDshOrchestra>> | undefined
  const childProvider = {
    async create(options: ChildOptions) {
      const tools = new Map<string, Tool>(), events: Array<{ type: string; data: unknown; seq: number; time: number }> = []
      const append = (type: string, data: unknown) => events.push({ type, data, seq: events.length, time: Date.now() })
      let turn = 0
      const preTools:BeforeTool[]=[]
      const toolHooks: BeforeTool[] = [], preSteps: BeforeStep[] = []
      let selection = options.agentOptions, idle = Promise.resolve()
      const child = {
        status: 'idle', model: { current: () => selection, select: (next: typeof selection) => { selection = next } }, session: {
          id: options.sessionId,
          snapshotEvents: () => events, append
        },
        followup(message: Message) {
          child.status = 'running'
          idle = (async () => {
            turn++; append('turn/start', { turn }); append('step/start', { turn, step: 0 })
            const step = { agent: child as unknown as Agent, modelSelection: selection, signal: AbortSignal.timeout(10000) }
            const enter = preSteps.reduceRight<() => Promise<StepResult>>((next, hook) => () => hook(step, next), async () => ({ kind: 'enter', messages: [message] }))
            await enter()
            const prompt = message.content.flatMap(c => c.type === 'text' ? [c.text] : []).join('\n')
            const runtime = options.meta.parentSession === 'worker-root' ? workerContext : host
            if (options.agentOptions.maxTokens !== 8192) {
              const compact = async (sessionId: string) => {
                const stream = runtime.waterfall(runtime.llm, 'llm/stream', { ...selection, sessionId: sessionId as never, purpose: 'compaction' as never,
                  messages: [message] }, async function* () {
                  yield { type: 'usage' as const, usage: { inputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 2, reasoningTokens: 0, totalTokens: 7 } }
                  yield { type: 'finish' as const, reason: { kind: 'stop' as const } }
                })
                for await (const _chunk of stream) { }
              }
              await compact(child.session.id)
              await compact(options.meta.parentSession)
              if (auxFailure) throw new Error('fixture auxiliary failure before execution request')
            }
            append('request/header', { header: { config: selection } })
            const requestInput = async (sessionId: string, description: string) => {
              const stream = runtime.waterfall(runtime.llm, 'llm/stream', { ...selection, sessionId: sessionId as never,
                messages: [message], tools: [{ name: 'fixture', description, parameters: {} }] }, async function* () { })
              for await (const _chunk of stream) { /* no provider chunks in this dispatch fixture */ }
            }
            await requestInput(child.session.id, 'first request')
            // A different session cannot replace this attempt's input snapshot.
            await requestInput(options.meta.parentSession, 'unrelated chat '.repeat(100))
            if (correctDraft && options.agentOptions.maxTokens !== 8192 && turn === 1) {
              append('assistant/attempt', { turn, step: 0, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: {
                inputTokens: 7, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 3, reasoningTokens: 2, totalTokens: 10,
              } } }] })
              append('llm/retry-started', { turn, step: 0 })
              await requestInput(child.session.id, 'retry request with refreshed tool schema')
            }
            let output: unknown
            if (options.agentOptions.maxTokens === 8192) {
              const input = JSON.parse(prompt.split('\n').at(-1)!)
              plannerInputs.push(input)
              if (input.model_calibration) { output = { steps: input.model_calibration.map((s: { node_id: string }) => ({ node_id: s.node_id, complexity: 'routine', model_reason: '核对给定材料' })) } }
              else if (input.workflows) {
                const workflow = input.workflows.find((w: { nodes: { id: string }[] }) => w.nodes.some(n => n.id === 'role_review'))
                if (!workflow) output = { kind: 'no_candidate', reason: '需要简单的材料核验步骤' }
                else {
                  const candidate = input.fixed_roles?.find((v: { role_id: string }) => v.role_id === roleId)
                  if (!candidate) throw Error('No authorized role in the actual planner request')
                  output = {
                    title: '核验材料', workflow_id: workflow.workflowId, workflow_version: workflow.version,
                    steps: [{
                      node_id: 'role_review', goal_ids: ['goal'], source_fragment_ids: input.source_fragments.map((s: { id: string }) => s.id), tools: [], complexity: 'routine', model_reason: '核对给定编号',
                      ...(!defaultAgent ? {
                        fixed_role_id: candidate.role_id,
                        fixed_role_version: correctDraft && !input.planner_correction ? candidate.version + 1 : candidate.version,
                        fixed_role_reason: '此角色熟悉材料核验与回执登记'
                      } : {})
                    }],
                    deliverables: [{ title: fileName, node_id: 'role_review', goal_ids: ['goal'], acceptance: { kind: 'artifact', file_name: fileName, minimum_bytes: 8 } }], open_conditions: []
                  }
                }
              } else output = { name: '材料核验', nodes: [{ node_id: 'start', type: 'trigger' }, { node_id: 'role_review', type: 'agent', title: '核验材料' }], edges: [{ from: 'start', to: 'role_review' }] }
            } else if (missingReader) {
              executorPrompts.push(prompt)
              output = { status: 'failed', output: {
                completion: { outcome: 'blocked', reason: missingReason, next_action: nextAction, missing: ['报表核验结果'] },
                ...(!defaultAgent && { delivery: { status: '阻塞', summary: '报表尚未核验', results: [], gap: missingReason, next: nextAction } }),
              } }
            } else {
              executionParents.push(options.meta.parentSession)
              executionSessions.push(options.sessionId)
              executorPrompts.push(prompt)
              if ('quota' in scenario) {
                append('turn/end', { turn, reason: { kind: 'error', error: { status: 402, code: 'ACCOUNT_QUOTA' } } })
                return
              }
              if (!receipts.length) {
                if(useTool){
                  const args={id:'A-21'}
                  const call={agent:child,name:'bili_video',arguments:args,callId:uuidv7(),signal:AbortSignal.timeout(15000)} as unknown as Execution
                  const checked=await preTools.reduceRight<()=>Promise<unknown>>((next,hook)=>()=>hook(call,next),async()=>({kind:'allow'}))() as {kind:string}
                  expect(checked.kind).toBe('allow')
                  await toolHooks.reduceRight<()=>Promise<unknown>>((next,hook)=>()=>hook(call,next),async()=>actualCalls.push(call.callId))()
                  const memory=tools.get('orchestra_project_memory')!
                  const q={action:'get',id:'original-fact'}
                  const result=await memory.execute(q,{...call,name:'orchestra_project_memory',arguments:q,callId:uuidv7() as Execution['callId']}) as {text:string}
                  expect(JSON.parse(result.text)).toMatchObject({status:'ok',items:['mother-only']})
                }
                const publish = tools.get('orchestra_rework')
                if (!publish) throw Error('Native result publisher was not registered')
                const args = { action: 'publish', file_name: fileName, text: statement }
                const context = { agent: child, name: 'orchestra_rework', arguments: args, callId: uuidv7(), signal: AbortSignal.timeout(10000) } as unknown as Execution
                const invoke = toolHooks.reduceRight<() => Promise<unknown>>((next, hook) => () => hook(context, next), async () => publish.execute(args, context))
                if ('wrongEvidence' in scenario) {
                  const invalid = { ...args, text: '## 今日热点榜 Top 10\n热点榜第 2、11 条未确认' }
                  await expect(publish.execute(invalid, { ...context, arguments: invalid, callId: uuidv7() as Execution['callId'] }))
                    .rejects.toThrow('超出 Top 10')
                  expect(receipts).toHaveLength(0)
                }
                const raw = await invoke() as { text: string }
                receipts.push(JSON.parse(raw.text))
              } else {
                expect(tools.size).toBe(0)
                expect(prompt).toContain('results.0.evidence')
                if ('wrongEvidence' in scenario) {
                  expect(prompt).toContain(receipts[0]!.artifact_id)
                  expect(prompt).toContain('完成时不写 gap 和 next')
                }
              }
              const evidence = correctDraft && executorPrompts.length === 1
                ? ('wrongEvidence' in scenario ? 'bili_video BV123' : undefined) : receipts[0]!.artifact_id
              output = {
                status: 'done', output: {
                  completion: { outcome: 'completed' }, delivery: {
                    status: '完成', summary: '材料编号已核对',
                    results: [{ text: '核对 A-21 与原文一致', evidence }]
                  }
                }
              }
            }
            append('assistant/message', { turn, step: 0, usage: { inputTokens: 50, cacheReadTokens: 10, cacheWriteTokens: 0, outputTokens: 20, reasoningTokens: 5, totalTokens: 80 }, message: { content: [{ type: 'text', text: JSON.stringify(output) }] } })
            append('turn/end', { turn, reason: { kind: 'completed' } })
          })().catch(e => { errors.push(String(e)); append('turn/end', { turn, reason: { kind: 'blocked' } }) }).finally(() => { child.status = 'idle' })
        }, whenIdle: () => idle, cancel() { }
      }
      const context = {
        get: () => undefined,
        on(event: string, hook: BeforeStep | BeforeTool) {
          if (event === 'tools/pre-execute') preTools.push(hook as BeforeTool)
          if (event === 'tools/execute') toolHooks.push(hook as BeforeTool)
          if (event === 'agent/pre-step') preSteps.push(hook as BeforeStep)
          return () => { }
        },
        systemPrompt: { section: () => () => { } },
        tools: {
          get:visibleTools.get,schemas: () => [...tools.keys(), 'run_code', 'memory_search'].map(name => ({ name })), restrict: () => () => { }, guard() { },
          register(tool: Tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) }
        },
      }
      const owner = options.meta.parentSession === 'worker-root' ? workerRegistry : registry
      owner.set(options.sessionId, child as unknown as Agent)
      options.setup(context, child)
      return { agent: child, dispose: async () => { owner.delete(options.sessionId) } }
    }
  }
  const parent = {
    id: 'root-human', status: 'running', model: { current: () => model }, inbox: { nextTurn: messages, nextStep: [] },
    ctx: { agents: childProvider, tools: visibleTools, get: (key: string) => key === 'approval' ? host.get('approval') : undefined },
    session: {
      id: 'root-human', header: { cwd: sourcePath, origin: 'root' }, snapshotEvents: () => parentEvents,
      append: (type: string, data: unknown) => { parentEvents.push({ type, data, seq: parentEvents.length + 1 }) }
    },
    followup(m: Message) { messages.push(m); agentEvents(host, parent).emit('agent/inbox/inserted', { message: m }) }, steer(m: Message) { parent.followup(m) },
  } as unknown as Agent
  registry.set(parent.session.id, parent)
  host.provide('profileContext', { name: 'desktop', dir: directory })
  host.provide('agents', { get: (id: string) => registry.get(id), list: () => [...registry.values()] })
  host.provide('connection', { fetch: { register(r: { fetch: typeof route }) { route = r.fetch } } })
  host.provide('credentials', { modifyRecord: async () => {if(sourceCredential!==master)revokedChecks++;return { kind: 'grant', payload: sourceCredential }} })
  host.provide('workspaceRegistry', { get: (id: string) => id === workspace.id ? workspace : undefined, list: () => [workspace], archivedSessionIds: [] })
  host.provide('agentDefaultModel', { currentSelection: () => model })
  host.provide('sessionController', { resolveAgent: async (id: string) => ({ agent: registry.get(id) }), modelCatalog: async () => ({ default: model, groups: [{ id: model.provider, models: [{ id: model.model }] }] }) })
  host.provide('commands', { list: () => [] }); host.provide('skills', { list: async () => [] })
  host.provide('approval', { overrideOf: () => review?'ask':'never', request: async (r:{toolName:string}) => {if(r.toolName==='bili_video')humanCalls.push(r.toolName);return 'allowed-once'} })
  if(useTool)host.provide('orchestraMemoryReader',{protocol:1,isolate(){},read(){throw Error('unexpected child lookup')},async readOrigin(agent:Agent,b:Record<string,unknown>,q:unknown,ticket:object){
    const authority=host.get('orchestraMemoryDelegation') as {authorizeOrigin(a:Agent,b:unknown,t:object):{workspace?:string}}
    expect(agent).toBe(parent);expect(authority.authorizeOrigin(agent,b,ticket).workspace).toBe(sourcePath)
    expect(q).toEqual({action:'get',id:'original-fact'});memoryCalls.push(String(b.executor_session_id));return {status:'ok',items:['mother-only']}
  }})
  host.provide('tools', { register(tool: Tool) { if (tool.name === 'orchestra_task') nativeTool = tool; return () => { } }, guard: () => () => { } })
  host.provide('systemPrompt', { section: () => () => { } }); host.provide('sessions', { flush: async () => true }); host.provide('webServer', { host: '127.0.0.1' })
  host.provide('llm', {
    listModels: async () => [{ id: model.model }], resolveModelInfo: async () => ({}), async prepareCall(config: object) {
      return {
        config, async *stream(req: { messages: { content: { text: string }[] }[] }) {
          const input = JSON.parse(req.messages[0]!.content[0]!.text)
          if (Array.isArray(input.outcomes)) {suggestionInputs.push(input);if(revokeOwner) await reviewGate}
          const result = input.tool==='bili_video'?{decision:'allow',effect:'read',reason:'核验已批准的只读材料'}:Array.isArray(input.outcomes)
            ? { definition: { ...input.current, instructions: '交付前逐项核验编号并登记原件' }, reasons: { instructions: '验收记录和本次短报均可核对材料编号' } }
            : { proposed_brief: input.current.text, source_message_ids: [input.current.message_id], constraints: revokeSkill ? [
                {id:'no-read',kind:'no_workspace_read',source_message_id:input.current.message_id,quote:restriction},
              ] : [], open_conditions: [] }
          yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(result) } }; yield { type: 'finish', reason: { kind: 'stop' } }
        }
      }
    }
  })
  let workerHost: ReturnType<Context['plugin']> | undefined, workerService: Awaited<ReturnType<typeof serveDshOrchestra>> | undefined
  if (paired) {
    const workerParent = {
      ...parent, id: 'worker-root', session: { ...parent.session, id: 'worker-root', header: { cwd: workerPath, origin: 'root' } },
      ctx: { agents: childProvider, tools: visibleTools, get: (key: string) => key === 'approval' ? workerContext.get('approval') : undefined }
    } as unknown as Agent
    workerRegistry.set(workerParent.session.id, workerParent)
    workerContext.provide('agents', { get: (id: string) => workerRegistry.get(id), list: () => [...workerRegistry.values()] })
    workerContext.provide('profileContext', { name: 'desktop', dir: workerDirectory })
    workerContext.provide('credentials', { modifyRecord: async () => ({ kind: 'grant', payload: 'e'.repeat(64) }) })
    workerContext.provide('connection', { fetch: { register() { } } })
    const remote = { id: 'worker-project', path: workerPath, sessionIds: ['worker-root'] }
    workerContext.provide('workspaceRegistry', { get: (id: string) => id === remote.id ? remote : undefined, list: () => [remote], archivedSessionIds: [] })
    workerContext.provide('sessionController', { resolveAgent: async (id: string) => ({ agent: workerRegistry.get(id) }), modelCatalog: async () => ({ groups: [{ id: model.provider, models: [{ id: model.model }] }] }) })
    workerContext.provide('llm', { listModels: async () => [{ id: model.model }], resolveModelInfo: async () => ({}) })
    workerContext.provide('tools', { register: () => () => { }, guard: () => () => { } })
    workerContext.provide('approval', { overrideOf: () => 'never', request: async () => 'allowed-once' })
    const workerReady=Promise.withResolvers<void>()
    workerHost = workerContext.plugin(ctx => installLocalDshHost(ctx, localDshHostConfig.parse({ local: { enabled: true, dataDirectory: join(workerDirectory, 'ledger') } }).local,
      async options => {
        try {
          workerService=await serveDshOrchestra(options)
          workerReady.resolve()
          return workerService
        } catch(e) {workerReady.reject(e);throw e}
      }, true))
    await Promise.all([workerHost.await(),workerReady.promise])
    expect(workerService).toBeDefined()
  }
  const open: typeof serveDshOrchestra = async options => service = await serveDshOrchestra(options)
  const plugin = host.plugin(ctx => installLocalDshHost(ctx, localDshHostConfig.parse({ local: { enabled: true, modelCapacity: 'routine', dataDirectory: join(directory, 'ledger') } }).local, open, true))
  const request = (scope: string, path: string, payload?: unknown, extra: Record<string, string> = {}) => route!(new Request('http://dsh.internal/api/orchestra.request?' + new URLSearchParams({ scope, path, ...extra }), {
    method: payload ? 'POST' : 'GET', headers: { host: 'localhost', 'x-orchestra-request': '1', 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }))
  try {
    await plugin.await(); await expect.poll(() => Boolean(route && nativeTool)).toBe(true)
    if (revokeSkill) {
      // The project grants the skill when planning. Simulate revocation at the first live preflight.
      const runtime=host.get('orchestraRoleRuntime') as RoleRuntime
      const capabilities=runtime.capabilities
      runtime.capabilities=(parent,role)=>{
        if(!withdrawn)return capabilities(parent,role)
        return {tools:[],skills:{},plugins:[],mcp:[]}
      }
      withdrawn=true
    }
    const save = await request('role-manager', '/v1/local-roles', {
      action: 'save', role_id: roleId, base: 0, definition: {
        ...defaultRole, name: defaultAgent ? '排版编辑' : name,
        brief: defaultAgent ? '调整演示稿版式' : '核验任务材料并登记报告',
        instructions: defaultAgent ? '统一字体和段落间距' : instructions,
        endpoint: paired ? 'independent' : 'local', skills: paired || revokeSkill ? ['review'] : [],
        ...('optional' in scenario && scenario.optional && {
          tools:['optional_missing'],mcp:['mcp__local__optional'],
          optional_tools:['optional_missing'],optional_mcp:['mcp__local__optional'],
        }),
        ...(review&&{tools:['bili_video'],plugins:['fixture-review'],memory:'project'}),
        template: { ...defaultRole.template, expression, require_attachment: true }
      }
    })
    expect(await save.json()).toMatchObject({ ok: true, data: 1 })
    if (autoSuggest) {
      const on = await request('role-manager','/v1/local-roles',{action:'auto-suggest',role_id:roleId,base:1,enabled:true})
      expect(await on.json()).toMatchObject({ok:true,data:1})
    }
    const taskText = missingReader ? '核对报表中的材料编号 A-21，交付 review.md。' : '核对材料编号 A-21，交付 review.md。'+(revokeSkill?restriction+'。':'')
    const commandText = defaultAgent ? '/orc @角色「已下线角色」 ' + taskText : '/orc ' + taskText
    const command = { id: uuidv7(), role: 'user', source: { kind: 'user', rpcId: uuidv7() }, content: [{ type: 'text', text: commandText }] } as unknown as Message
    const signal = AbortSignal.timeout(20000), dispatch = agentEvents(host, parent)
    dispatch.emit('agent/inbox/inserted', { message: command }); dispatch.emit('agent/inbox/claimed', { message: command, turn: 1 })
    const decision = await dispatch.waterfall('agent/pre-step', { messages: [command], turn: 1, step: 0, signal, modelSelection: model }, async () => ({ kind: 'enter', messages: [command] }))
    if (decision.kind === 'enter') for (const msg of decision.messages) parentEvents.push({ type: 'user/message', data: msg, seq: parentEvents.length + 1 })
    const response = await nativeTool!.execute({ action: 'start' }, { agent: parent, signal, callId: uuidv7() } as Parameters<Tool['execute']>[1]) as { text: string }
    const start = JSON.parse(response.text)
    expect(start, JSON.stringify({ start, errors, plannerInputs })).toMatchObject({ state: 'started', run_id: expect.any(String) })
    const programs = plannerInputs.filter(input => input.workflows)
    expect(programs[0]).toMatchObject({ fixed_roles: [{ role_id: roleId, version: 1, name: defaultAgent ? '排版编辑' : name }] })
    expect(programs.every(input => !Object.hasOwn(input, 'requested_fixed_role'))).toBe(true)
    if (correctDraft) {
      expect(programs).toHaveLength(2)
      expect(programs[1]).toMatchObject({ planner_correction: { fields: ['fixed_role_id', 'fixed_role_version'] } })
    }
    const db = service!.orchestra.db.raw
    if (missingReader) {
      const block = () => db.prepare("SELECT payload FROM node_run_events WHERE type='verify_human'").get()
      await expect.poll(block, { timeout: 5000 }).toBeDefined()
      const evidence = JSON.parse(String(block()!.payload))
      expect(evidence).toMatchObject({ status: 'blocked_post', missing: ['报表核验结果'] })
      expect(evidence.reason).toContain(missingReason)
      expect(evidence.reason).toContain(nextAction)
      expect(db.prepare('SELECT status FROM node_runs WHERE run_id=?').get(start.run_id)?.status).toBe('blocked_post')
      expect(db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE run_id=?').get(start.run_id)?.n).toBe(0)
      expect(receipts).toHaveLength(0)
      expect(errors).toEqual([])
      const feedback = () => JSON.stringify([...messages, ...parentEvents])
      await expect.poll(feedback, { timeout: 5000 }).toContain(missingReason)
      expect(feedback()).toContain(nextAction)
      expect(executorPrompts).toHaveLength(1)
      expect(executorPrompts[0]).toContain('接单后核实本步骤所需的工具')
      if (!defaultAgent) expect(executorPrompts[0]).toContain('同步填写阻塞原因和下一步')
      return
    }
    if (revokeSkill) {
      await expect.poll(()=>db.prepare('SELECT reason FROM fixed_role_waits').get()?.reason,{timeout:5000}).toMatch(/不允许读取本机技能/)
      expect(db.prepare('SELECT status FROM node_runs WHERE run_id=?').get(start.run_id)?.status).toBe('queued')
      expect(executionParents).toEqual([])
      const waiting=await (await request('task-center','/v1/local-roles?role='+roleId)).json()
      expect(waiting.data.roles[0]).toMatchObject({waiting:1,waits:[expect.stringContaining('本机技能')]})
      withdrawn=false
    }
    if (denyWorker) {
      await expect.poll(() => db.prepare('SELECT reason FROM fixed_role_waits').get()?.reason, { timeout: 5000 }).toMatch(/独立端|授权/u)
      expect(db.prepare('SELECT status FROM node_runs WHERE run_id=?').get(start.run_id)?.status).toBe('queued')
      expect(db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE run_id=?').get(start.run_id)?.n).toBe(0)
      expect(executionParents).toEqual([])
      expect(listNodes(service!.orchestra.db,start.run_id).items.find(n=>n.node_type==='agent')?.assignee)
        .toEqual({kind:'role',stage:'planned',name,version:1,endpoint:'independent',reason:'此角色熟悉材料核验与回执登记'})
      expect(db.prepare('SELECT COUNT(*) n FROM events WHERE run_id=? AND type=?').get(start.run_id, TOOL_SCOPE_EVENT)?.n).toBe(0)
      expect((await (await request('task-center', '/v1/local-roles')).json()).data.roles[0]).toMatchObject({ completed: 0, waiting: 1, waits: [] })
      const detail = await (await request('task-center', '/v1/local-roles?role=' + roleId)).json()
      expect(detail.data.roles.find((role: { id: string }) => role.id === roleId)).toMatchObject({
        waiting: 1, waits: [db.prepare('SELECT reason FROM fixed_role_waits').get()!.reason],
      })
      return
    }
    if ('quota' in scenario) {
      await expect.poll(() => db.prepare("SELECT json_extract(payload,'$.reason') reason FROM node_run_events WHERE type='verify_human'").get()?.reason,
        { timeout: 5000 }).toBe('execution_model_quota')
      expect(receipts).toHaveLength(0)
      expect(db.prepare('SELECT count(*) n FROM artifacts WHERE run_id=?').get(start.run_id)?.n).toBe(0)
      expect(executorPrompts).toHaveLength(1)
      return
    }
    if (auxFailure) {
      await expect.poll(() => db.prepare("SELECT payload FROM node_run_events WHERE type='executor.model_used'").get()?.payload, { timeout: 5000 }).toBeDefined()
      const receipt = JSON.parse(String(db.prepare("SELECT payload FROM node_run_events WHERE type='executor.model_used'").get()!.payload))
      expect(receipt.usage).toMatchObject({ execution_started: false, observed_request_headers: 0, auxiliary_request_count: 1,
        metering: { details: { call_count: 1, auxiliary_call_count: 1, tokens: { input_tokens: 5, output_tokens: 2 } } } })
      expect(db.prepare('SELECT status FROM runs WHERE run_id=?').get(start.run_id)?.status).not.toBe('succeeded')
      expect(db.prepare('SELECT status FROM node_runs WHERE run_id=?').get(start.run_id)?.status).not.toBe('done')
      const measured = await (await request('task-center', '/v1/local-role-metrics?' + new URLSearchParams({ role_id: roleId, task_id: start.task_id }))).json()
      expect(measured).toMatchObject({ ok: true, data: { summary: { tasks: 1, completed_tasks: 0, calls: 1, tokens: { input_tokens: { total: 5 }, output_tokens: { total: 2 } } },
        tasks: [{ attempts: [{ calls: [{ kind: 'compaction' }] }] }] } })
      expect(executorPrompts).toEqual([])
      expect(errors).toContain('Error: fixture auxiliary failure before execution request')
      return
    }
    await expect.poll(() => { const status = db.prepare('SELECT status FROM runs WHERE run_id=?').get(start.run_id)?.status; return status === 'succeeded' ? status : { status, errors, waits: db.prepare('SELECT reason FROM fixed_role_waits').all(), chain: db.prepare('SELECT type,payload FROM node_run_events ORDER BY seq DESC LIMIT 2').all() } }, { timeout: 6500 }).toBe('succeeded')
    if (revokeSkill) {
      expect(db.prepare('SELECT count(*) n FROM fixed_role_waits').get()?.n).toBe(0)
      expect(executorPrompts[0]).toContain('项目内嵌核验规范')
    }
    if (defaultAgent) {
      expect(programs).toHaveLength(1)
      expect(listNodes(service!.orchestra.db,start.run_id).items.find(n=>n.node_type==='agent')?.assignee)
        .toEqual({kind:'default',stage:'observed'})
      expect(executorPrompts).toHaveLength(1)
      expect(executorPrompts[0]).not.toContain('统一字体和段落间距')
      expect(db.prepare('SELECT COUNT(*) AS n FROM fixed_role_contributions').get()?.n).toBe(0)
      expect(db.prepare('SELECT kind,outcome FROM run_acceptance_results WHERE run_id=?').all(start.run_id)).toEqual([{ kind: 'artifact', outcome: 'passed' }])
      expect(receipts).toHaveLength(1)
      expect(errors).toEqual([])
      return
    }
    expect(listNodes(service!.orchestra.db,start.run_id).items.find(n=>n.node_type==='agent')?.assignee)
      .toEqual({kind:'role',stage:'observed',name,version:1,endpoint:paired?'independent':'local',reason:'此角色熟悉材料核验与回执登记'})
    expect(executorPrompts).toHaveLength(correctDraft ? 2 : 1)
    if (paired) {
      expect(executorPrompts[0]).toContain('独立端现场核验细则')
      const node = db.prepare('SELECT node_run_id,executor_session_id FROM node_runs WHERE run_id=?').get(start.run_id)!
      const id = String(node.node_run_id), session = String(node.executor_session_id)
      expect(executionSessions).toEqual([session])
      const tx = makeTx(db), chain = readChain(tx, id), profile = localProfileAuthority(directory, 'local-dsh:' + userInfo().username)
      expect(chainIsIntact(deriveLedgerSecret(master, profile.identity), chain, readChainHead(tx, id), true)).toBe(true)
      const snapshots = chain.filter(row => row.type === TOOL_SCOPE_EVENT)
      expect(snapshots).toHaveLength(1)
      const stored = JSON.parse(snapshots[0]!.payload)
      expect(stored).toMatchObject({
        node_run_id: id, executor_session_id: session, attempt: 1, action_generation: 1, mode: review??'inherit',
        tools: expect.arrayContaining(['orchestra_rework']), fixed_tools: []
      })
      expect(stored.assigned_role).toBe(name+' · v1')
      expect(stored.tool_count).toBe(stored.tools.length)
    expect(stored.tools).not.toContain('optional_missing')
    expect(stored.tools).not.toContain('mcp__local__optional')
      if(review){
        expect(actualCalls).toHaveLength(useTool?1:0);expect(memoryCalls).toEqual(useTool?[session]:[])
        const snapshot=await (await request('plugin-diagnostics','/v1/settings/run-diagnostics',
          {action:'query',query:{trace:start.run_id}})).json()
        expect(snapshot.data.counts.memory).toBe(useTool?1:0)
        expect(JSON.stringify(snapshot)).not.toContain('mother-only')
        const decisions=chain.filter(e=>e.type==='approval.native_review').map(e=>JSON.parse(e.payload))
        expect(decisions).toHaveLength(useTool?1:0)
        if(useTool)expect(decisions[0]).toMatchObject({assigned_role:name+' · v1',call_id:actualCalls[0],actor:review==='brain'?'brain':'policy',executor_session_id:session})
        expect(humanCalls).toHaveLength(useTool&&review==='user'?1:0)
        expect(chain.filter(e=>e.type==='approval.role_human')).toHaveLength(humanCalls.length)
      }
      expect(stored.tools).not.toContain('run_code')
      expect(stored.tools).not.toContain('memory_search')
      const audit = db.prepare('SELECT payload_redacted FROM events WHERE run_id=? AND node_run_id=? AND type=?').get(start.run_id, id, TOOL_SCOPE_EVENT)
      expect(JSON.parse(String(audit?.payload_redacted))).toMatchObject({ node_event_seq: snapshots[0]!.seq, tool_count: stored.tool_count })
    }
    expect(new Set(executionParents)).toEqual(new Set([paired ? 'worker-root' : 'root-human']))
    if (workerService) expect(workerService.orchestra.db.raw.prepare('SELECT COUNT(*) n FROM tasks').get()?.n).toBe(0)
    for (const prompt of executorPrompts) { expect(prompt).toContain(instructions); expect(prompt).toContain(expression) }
    expect(db.prepare('SELECT attempt,action_generation FROM node_runs WHERE run_id=?').all(start.run_id)).toEqual([{ attempt: 1, action_generation: 1 }])
    const v = db.prepare('SELECT p.proposal_json FROM task_plans p JOIN start_run_operations o ON o.operation_id=p.launch_operation_id WHERE o.run_id=?').get(start.run_id)
    expect(JSON.parse(String(v?.proposal_json)).steps).toMatchObject([{ role_binding: { role_id: roleId, version: 1 } }])
    const output = db.prepare('SELECT a.artifact_id,c.bytes,a.sha256 FROM artifacts a JOIN artifact_contents c USING(artifact_id) WHERE a.run_id=? AND c.file_name=?').get(start.run_id, fileName)!
    expect(Buffer.from(output.bytes as Uint8Array).toString('utf8')).toBe(statement)
    expect(output.sha256).toBe(createHash('sha256').update(statement).digest('hex'))
    expect(db.prepare('SELECT kind,outcome FROM run_acceptance_results WHERE run_id=?').all(start.run_id)).toEqual([{ kind: 'artifact', outcome: 'passed' }])
    const view = await (await request('task-center', '/v1/local-roles')).json()
    expect(view.data.roles).toMatchObject([{ id:roleId,version:1,completed:1,summary:true,tasks:[],workspace_completed:{[workspace.id]:1} }])
    const roleTasks=await (await request('task-center','/v1/local-role-history?id='+roleId)).json()
    expect(roleTasks).toMatchObject({ok:true,data:{next:null,items:[{task_id:start.task_id,run_id:start.run_id,accepted:1,origin:{workspace_id:workspace.id,session_id:parent.session.id}}]}})
    const origin = roleTasks.data.items[0].origin
    const metricsPath = '/v1/local-role-metrics?' + new URLSearchParams({ role_id: roleId, task_id: start.task_id })
    const metrics = await (await request('task-center', metricsPath)).json()
    const expectedCalls = correctDraft ? 5 : 2
    const expectedInput = correctDraft ? 137 : 65
    expect(metrics).toMatchObject({ ok: true, data: { role_id: roleId, summary: { tasks: 1, attempts: 1, calls: expectedCalls,
      tokens: { input_tokens: { total: expectedInput, mean: expectedInput, complete: true },
        reasoning_output_tokens: { total: correctDraft ? 12 : 5 }, non_reasoning_output_tokens: { total: correctDraft ? 35 : 17 } } },
      tasks: [{ task_id: start.task_id, origin: { workspace_id: workspace.id }, attempts: [{ attempt: 1, call_count: expectedCalls, calls: expect.any(Array) }] }],
      coverage: { historical_gaps: 0, incomplete_attempts: 0, truncated: false } } })
    expect(metrics.data.tasks[0].attempts[0].calls).toHaveLength(expectedCalls)
    const calls = metrics.data.tasks[0].attempts[0].calls.filter((c: { kind: string }) => c.kind === 'execution')
    expect(metrics.data.tasks[0].attempts[0].calls.filter((c: { kind: string }) => c.kind === 'compaction')).toHaveLength(correctDraft ? 2 : 1)
    expect(calls[0].input_composition.parts).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'workflow', utf8_bytes: expect.any(Number) }),
      expect.objectContaining({ category: 'role', utf8_bytes: expect.any(Number) }),
    ]))
    expect(calls[0].input_composition.parts.find((p: { category: string }) => p.category === 'tool_schemas').utf8_bytes).toBeLessThan(200)
    if (correctDraft) {
      expect(calls[0].status).toBe('failed')
      expect(calls[1].retry).toBe(1)
      expect(calls[1].input_composition.parts.find((p: { category: string }) => p.category === 'tool_schemas').utf8_bytes)
        .toBeGreaterThan(calls[0].input_composition.parts.find((p: { category: string }) => p.category === 'tool_schemas').utf8_bytes)
    }
    expect(await (await request('task-center', metricsPath + '&limit=21')).json()).toMatchObject({ ok: false, error: { code: 'PAYLOAD_SCHEMA_INVALID' } })
    expect(await (await request('task-center', metricsPath, undefined, { ledgerId: origin.ledger_id })).json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    expect(await (await request('task-center', metricsPath + '&project=' + 'f'.repeat(64))).json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    const target = '/v1/artifacts/content?' + new URLSearchParams({ run_id: start.run_id, artifact_id: String(output.artifact_id), mode: 'download' })
    const downloaded = await (await request('task-center', target, undefined, { ledgerId: origin.ledger_id })).json()
    expect(downloaded.data).toMatchObject({ kind: 'download', file_name: fileName, sha256: output.sha256 })
    expect(Buffer.from(downloaded.data.base64, 'base64').toString('utf8')).toBe(statement)
    expect(view.data.roles[0].auto_suggest).toBe(autoSuggest)
    if (autoSuggest || !paired) {
      if (!autoSuggest) {
        expect(suggestionInputs).toHaveLength(0)
        expect(db.prepare('SELECT count(*) AS n FROM fixed_role_auto_tasks').get()?.n).toBe(0)
        const manual = await request('role-manager','/v1/local-roles',{action:'suggest',task_id:start.task_id,role_id:roleId,base:1,project:roleProjectKey(workspace.id,workspace.path)})
        expect(await manual.json()).toMatchObject({ok:true})
      }
      if (revokeOwner) {
        await expect.poll(()=>suggestionInputs.length).toBe(1)
        sourceCredential='a'.repeat(64);releaseReview!()
        await expect.poll(()=>revokedChecks).toBeGreaterThanOrEqual(1)
        expect(db.prepare('SELECT COUNT(*) AS n FROM fixed_role_proposals').get()?.n).toBe(0)
        expect(db.prepare('SELECT COUNT(*) AS n FROM fixed_role_auto_tasks').get()?.n).toBe(1)
        return
      }
      await expect.poll(() => db.prepare('SELECT count(*) AS n FROM fixed_role_proposals').get()?.n).toBe(1)
      expect(suggestionInputs).toMatchObject([{deliveries:[{role_version:1,summary:'材料编号已核对',results:['核对 A-21 与原文一致']}]}])
      if (autoSuggest) expect(suggestionInputs[0]).toMatchObject({pinned:{version:1,instructions}})
      const after = await (await request('task-center','/v1/local-roles?role='+roleId)).json()
      const created = db.prepare('SELECT created_at FROM fixed_role_proposals').get()
      expect(after.data).toMatchObject({roles:[{version:1,definition:{instructions}}],proposals:[{role_id:roleId,task_id:start.task_id,
        task_title:'核验材料',created_at:created?.created_at,project:roleProjectKey(workspace.id,workspace.path),changes:[{field:'instructions',state:'pending'}]}]})
    } else expect(suggestionInputs).toHaveLength(0)
    expect(receipts).toHaveLength(1)
    if (!paired && !correctDraft && !revokeOwner) {
      receipts.length = 0
      const command2 = { ...command, id: uuidv7(), source: { kind: 'user', rpcId: uuidv7() } } as unknown as Message
      dispatch.emit('agent/inbox/inserted', { message: command2 }); dispatch.emit('agent/inbox/claimed', { message: command2, turn: 2 })
      const next = await dispatch.waterfall('agent/pre-step', { messages: [command2], turn: 2, step: 0, signal, modelSelection: model }, async () => ({ kind: 'enter', messages: [command2] }))
      if (next.kind === 'enter') for (const msg of next.messages) parentEvents.push({ type: 'user/message', data: msg, seq: parentEvents.length + 1 })
      const launched = JSON.parse((await nativeTool!.execute({ action: 'start' }, { agent: parent, signal, callId: uuidv7() } as Parameters<Tool['execute']>[1]) as { text: string }).text)
      expect(launched).toMatchObject({ state: 'started' })
      await expect.poll(() => db.prepare('SELECT status FROM runs WHERE run_id=?').get(launched.run_id)?.status).toBe('succeeded')
      const combined = await (await request('task-center', '/v1/local-role-metrics?' + new URLSearchParams({ role_id: roleId, limit: '1' }))).json()
      expect(combined).toMatchObject({ ok: true, data: { summary: { tasks: 2, attempts: 2, calls: 4,
        tokens: { input_tokens: { total: 130, mean: 65, measured: 2, samples: 2, complete: true } } }, page: { total: 2, has_more: true } } })
      expect(combined.data.tasks).toHaveLength(1)
      const page2 = await (await request('task-center', '/v1/local-role-metrics?' + new URLSearchParams({ role_id: roleId, limit: '1', offset: '1' }))).json()
      expect(page2.data.tasks[0].task_id).not.toBe(combined.data.tasks[0].task_id)
      expect(page2.data.page.has_more).toBe(false)
    }
    expect(errors).toEqual([])
  } finally { releaseReview!();await plugin.dispose(); await workerHost?.dispose(); await rm(temp, { recursive: true, force: true }) }
}, 30000)
