import { registerReadPrograms, type ApprovedReadProgram } from '../executor/approved-read-program.ts'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import { z } from 'zod'
import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { MEMORY_TOOL_PREFIX } from '../core/memory-graph.ts'
import { MODEL_COMPLEXITIES, MODEL_REF_RE, validModelEffort, type ModelReasoning } from '../executor/model-routing.ts'
import { ReadOnlyToolRunner, ToolRegistry, type ToolDescriptor } from '../executor/tools.ts'
import { createWindowsReadOnlyHost } from '../executor/windows-readonly-host.ts'
import type { serveDshOrchestra } from '../index.ts'
import { terminalRunStatuses as RUN_TERMINAL } from '../core/task-controls.ts'
import type { ExecutionPermissionMode } from '../core/execution-permissions.ts'
import { PROJECT_CONTEXT_FILE, type ProjectContextSource } from './project-shared-context.ts'
import { deriveLedgerSecret, ledgerIdentity, type LedgerOrigin } from './local-task-ownership.ts'
import type { ConfigurableExecutionScheduler } from './execution-scheduler.ts'
import { liveSourceWorkspace, resolveLiveLocalSource } from './local-live-authority.ts'
import { assertLocalNodeAuthority, sameLedgerOrigin, registerLocalExecutionSource } from './local-task-authority.ts'
import { localProfileLedgerName, type LocalProfileAuthority } from './local-profile-authority.ts'
import { readModelRoutingSettings } from './model-routing-settings.ts'
import { readPlanningSettings } from './planning-settings.ts'
import { readExecutionCapacitySettings } from './execution-capacity-settings.ts'
import { validatePersistedWorkflowConcurrency } from './workflow-concurrency-settings.ts'
import { prepareProfileCutover, settlementLocation, type Activation } from './engine-v2-cutover.ts'
import { acquireDbLock, profileLockBudget } from '../infra/lock.ts'
import { makeTx, withTx, type Db } from '../infra/sqlite/driver.ts'
import { localListener } from './local-dsh-protocol.ts'

const localOptions = z.strictObject({
  enabled: z.union([z.boolean(), z.literal('desktop')]).default(false),
  modelCapacity: z.enum(MODEL_COMPLEXITIES).optional(),
  dataDirectory: z.string().refine(isAbsolute, '必须为绝对路径').optional(),
  allowWorkspaceListing: z.boolean().default(false),
  sampleFile: z.string().refine((value) => isAbsolute(value)
    && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,110}\.(?:txt|md|csv|json)$/iu.test(basename(value)),
    '只允许工作区根目录中指定的非隐藏文本文件绝对路径').optional(),
})

export const localDshHostConfig = z.strictObject({ local: localOptions.prefault({}) }).prefault({})

export type LocalOptions = z.output<typeof localOptions>
export type Serve = typeof serveDshOrchestra
export type LocalService = Awaited<ReturnType<Serve>>
export type Agent = AgentHandle['agent']
export type Workspace = { id: string; path: string; sessionIds: readonly string[] }
export type TrustedLocalReadOnlyCommands = (scope: Readonly<{ workspaceId: string; workspaceRoot: string; sessionId: string }>) =>
  Promise<{ commands: readonly ToolDescriptor[]; programs?:readonly ApprovedReadProgram[]; populate(view: string): Promise<void> } | undefined>
export type Model = { provider: string; model: string }
export type NativeModelCatalog = {
  groups: readonly { id: string; name?: string; models: readonly { id: string; name?: string; reasoning?: ModelReasoning }[] }[]
  failures?: readonly { id: string; name?: string }[]
}
type Credential = { kind: 'grant'; payload: unknown } | { kind: 'api-key'; key?: string }
export type Profile = { name?: string; installAnchor?: string; dir?: string; home?: string }

export type LocalHost = Context & {
  connection: {
    fetch: { register(route: { path: string; methods: ['GET', 'POST']; requestBody: 'buffered'; fetch(request: Request): Promise<Response> }): () => Promise<void> }
  }
  credentials: { modifyRecord(key: string, update: (current: Credential | undefined) => Promise<Credential | undefined>): Promise<Credential | undefined> }
  workspaceRegistry: { get(id: string): Workspace | undefined; list(): readonly Workspace[]; archivedSessionIds: readonly string[] }
  sessionController: {
    resolveAgent(id: string): Promise<{ agent: Agent } | { error: unknown }>
    modelCatalog?(): Promise<NativeModelCatalog>
  }
  workspaceFiles: {
    list(scope: { sessionId: string; workspaceRoot: string }, path: string, signal: AbortSignal): Promise<{
      entries: readonly { name: string; type: string; size?: number }[]; truncated: boolean
    }>
    read(scope: { sessionId: string; workspaceRoot: string }, path: string, range: { offset: number; limit: number },
      signal: AbortSignal): Promise<{ text: string; eof: boolean }>
  }
}

export function selectedWorkspace(host: LocalHost, workspaceId: string, sessionId: string) {
  return liveSourceWorkspace(host.workspaceRegistry,sessionId,workspaceId)
}

export function localDataDirectory(options: LocalOptions, profile: Profile | undefined): string {
  if (options.dataDirectory) return options.dataDirectory
  if (profile?.home && isAbsolute(profile.home)) {
    // Both Desktop and explicitly enabled hosts keep the ledger location used before the upgrade.
    return join(profile.home, 'orchestra', 'personal')
  }
  throw new OrchError('SERVICE_UNAVAILABLE', '宿主未提供有效的数据目录，无法确认任务账本所属环境')
}

export async function ledgerMaster(host:LocalHost):Promise<string|undefined>{
  const record=await host.credentials.modifyRecord('dsh-orchestra/local-ledger',async()=>undefined)
  return record?.kind==='grant'&&typeof record.payload==='string'&&/^[a-f0-9]{64}$/u.test(record.payload)?record.payload:undefined
}
export async function ledgerSecret(host: LocalHost, identity: string, dbFile: string) {
  const record = await host.credentials.modifyRecord('dsh-orchestra/local-ledger', async (current) => {
    if (current || existsSync(dbFile)) return undefined
    return { kind: 'grant', payload: randomBytes(32).toString('hex') }
  })
  if (record?.kind !== 'grant' || typeof record.payload !== 'string' || !/^[a-f0-9]{64}$/u.test(record.payload)) {
    throw new Error('Orchestra ledger credential has an invalid format')
  }
  return deriveLedgerSecret(record.payload,identity)
}

/** Native source resources belong to an authenticated source, not to the
 * authority writer. Preparing/closing them never opens a ledger or starts a
 * scheduler. The current single-source assembly consumes the same resource
 * port used by task-origin routing. */
export function localModelRef(provider: string, model: string) {
    const readable = `${provider}/${model}`
    return !provider.includes('/') && MODEL_REF_RE.test(readable) ? readable
      : `dsh:${sha256Hex(JSON.stringify([provider, model])).slice(0, 24)}`
  }
/** DSH 0.3 moved the provider catalog from sessions to the settings model controller.
 * Select once per read. An empty or failed catalog must never revive old routes. */
export async function desktopModelCatalog(host: Pick<LocalHost, 'get' | 'sessionController'>): Promise<NativeModelCatalog> {
  const controller = host.get('modelController') as { catalog(): Promise<NativeModelCatalog> } | undefined
  if (controller !== undefined && controller !== null) {
    if (typeof controller.catalog === 'function') return controller.catalog()
  } else if (typeof host.sessionController.modelCatalog === 'function') {
    return host.sessionController.modelCatalog()
  }
  throw new OrchError('SERVICE_UNAVAILABLE', 'DSH 的模型目录服务尚未就绪。')
}

export const localModelsFor = (catalog: NativeModelCatalog, preferred: Model | undefined, capacity?:LocalOptions['modelCapacity']) => catalog.groups.flatMap((group) => group.models.map((model) => {
    const efforts = model.reasoning?.efforts.filter(({ id }) => validModelEffort(id)) ?? []
    const defaultEffort = model.reasoning?.defaultEffort
    return { provider: group.id, provider_name: group.name, model: model.id, name: model.name,
      ref: localModelRef(group.id, model.id),
      capacity: group.id === preferred?.provider && model.id === preferred.model ? capacity ?? null : null,
      ...(efforts.length ? { reasoning: { efforts, ...(efforts.some(({ id }) => id === defaultEffort) ? { defaultEffort } : {}) } } : {}) }
  }))

async function openLocalSourceResources(host: LocalHost, options: LocalOptions, workspace: Workspace, sessionId: string,
  identity: string, human: string, deferCommands = false) {
  const origin = {identity, workspaceId:workspace.id, workspacePath:workspace.path,sessionId}
  const resolved = await host.sessionController.resolveAgent(sessionId)
  let closed = false
  const parent = () => {const live=!closed&&localListener(host)?resolveLiveLocalSource(host.workspaceRegistry,human,origin,host.agents.get(sessionId as Agent['session']['id'])):undefined;return 'agent' in resolved&&live===resolved.agent?live:undefined}
  if (!('agent' in resolved) || !resolved.agent || parent()!==resolved.agent) throw new OrchError('FORBIDDEN','原工作区会话授权已失效')
  const defaultModel = host.get('agentDefaultModel') as { currentSelection(): Model | undefined } | undefined
  const currentModel = (agent: Agent | undefined) => agent?.model.current() ?? defaultModel?.currentSelection()
  const sessionModelRef = (selection: Model | undefined) => selection && localModelRef(selection.provider, selection.model)
  const registry = new ToolRegistry()
  const sampleFile = options.sampleFile && relative(workspace.path, dirname(options.sampleFile)) === '' ? basename(options.sampleFile) : undefined
  const approvedFallback = sampleFile === 'README.md' || sampleFile === 'AGENTS.md' ? sampleFile : undefined
  const projectScope = { sessionId, workspaceRoot: workspace.path }
  const projectAuthorized = () => Boolean(parent())
  const requireProjectParent = () => {
    const live = parent()
    if(!live)throw new OrchError('FORBIDDEN','原工作区会话授权已失效')
    return live
  }
  const assertSameProjectParent = (live:Agent) => {
    if(parent()!==live)throw new OrchError('FORBIDDEN','操作期间工作区或会话授权已变化')
  }
  let commandHost: Awaited<ReturnType<typeof createWindowsReadOnlyHost>> | undefined
  const commandRegistry = new Set<string>()
  let programs:ReturnType<typeof registerReadPrograms>|undefined
  let inventory: Promise<void> | undefined
  const ensureCommands = () => inventory ??= loadCommands()
  async function loadCommands() {
    const provider = host.get('orchestraReadonlyCommands') as TrustedLocalReadOnlyCommands | undefined
    if (process.platform !== 'win32' || !provider) return
    const live = requireProjectParent()
    const configured = await Promise.resolve().then(() => provider({ workspaceId: workspace.id,
      workspaceRoot: workspace.path, sessionId })).catch(() => undefined)
    assertSameProjectParent(live)
    if (!configured) return
    if(configured.programs?.length){
      programs=registerReadPrograms(registry,workspace.path,configured.programs,async()=>{
        assertSameProjectParent(live)
        const authorized=host.get('orchestraReadonlyCommands') as TrustedLocalReadOnlyCommands|undefined
        const active=await authorized?.({workspaceId:workspace.id,workspaceRoot:workspace.path,sessionId})
        assertSameProjectParent(live)
        return active?.programs
      })
    }
    const commands = configured.commands.map(tool => ({ ...tool, command: { ...tool.command, args: [...tool.command.args] } }))
    if (!commands.length || commands.some(tool=>registry.lookup(tool.name)) || new Set(commands.map(tool => tool.name)).size !== commands.length
      || commands.some(tool => tool.capability !== 'read_only' || !isAbsolute(tool.command.bin)
        || !tool.command.bin.toLowerCase().endsWith('.exe') || tool.name.startsWith(MEMORY_TOOL_PREFIX)
        || tool.name === 'workspace_read_sample' || tool.name === 'workspace_list')) return
    const sandbox = await createWindowsReadOnlyHost(workspace.path, view => configured.populate(view)).catch(() => undefined)
    if (!sandbox) return
    try {
      assertSameProjectParent(live)
      for (const command of commands) {
        registry.register(command)
        commandRegistry.add(command.command.bin)
      }
      commandHost = sandbox
    } catch (error) {
      await sandbox.close()
      throw error
    }
  }
  let completion: Promise<void> | undefined
  const close = () => {
    closed = true
    return completion ??= Promise.resolve().then(() => commandHost?.close())
  }
  try {
    if (!deferCommands) await ensureCommands()
    if (parent() !== resolved.agent) throw new OrchError('FORBIDDEN','初始化期间工作区或会话授权已变化')
    const projectContext: ProjectContextSource = {
      workspaceRoot: workspace.path, isAuthorized: projectAuthorized, approvedFallback,
      async read(path, signal) {
        const files = host.get('workspaceFiles') as LocalHost['workspaceFiles'] | undefined
        if (!files || !projectAuthorized() || (path !== PROJECT_CONTEXT_FILE && path !== approvedFallback)) {
          throw new OrchError('FORBIDDEN', '共享项目文字未获当前工作区授权')
        }
        const live = requireProjectParent()
        const result = await files.read(projectScope, path, { offset: 1, limit: 120 }, signal)
        assertSameProjectParent(live)
        return result
      },
      ...(options.allowWorkspaceListing ? {
        async list(signal: AbortSignal) {
          if (!projectAuthorized()) throw new OrchError('FORBIDDEN', '共享项目目录未获当前工作区授权')
          const live = requireProjectParent()
          const result = await host.workspaceFiles.list(projectScope, '.', signal)
          assertSameProjectParent(live)
          return result
        },
      } : {}),
    }
    if (options.allowWorkspaceListing) registry.register({
      name: 'workspace_list', capability: 'read_only', command: { bin: 'dsh:workspace.list', args: ['.'] },
    })
    if (sampleFile) registry.register({
      name: 'workspace_read_sample', capability: 'read_only', command: { bin: 'dsh:workspace.read', args: [sampleFile] },
    })
    const runner = new ReadOnlyToolRunner(registry, {
      readonlyAvailable: (bin) => projectAuthorized() && (
        (bin === 'dsh:workspace.read' && Boolean(sampleFile))
        || (bin === 'dsh:workspace.list' && options.allowWorkspaceListing)
        || (bin === undefined && (Boolean(programs?.size) || options.allowWorkspaceListing || Boolean(sampleFile) || Boolean(commandHost?.readonlyAvailable())))
        || (bin !== undefined && programs?.has(bin)===true)
        || (bin !== undefined && commandRegistry.has(bin) && Boolean(commandHost?.readonlyAvailable(bin)))),
      async run({ bin, args, cwd, timeoutMs, signal: cancel }) {
        const live = requireProjectParent()
        const program=programs?.get(bin)
        if(program){
          const result=await program({bin,args,cwd,timeoutMs,signal:cancel})
          assertSameProjectParent(live)
          return result
        }
        if (commandHost && commandRegistry.has(bin)) {
          const result = await commandHost.run({ bin, args, cwd, timeoutMs, signal: cancel })
          assertSameProjectParent(live)
          return result
        }
        if (args.length !== 1 || relative(workspace.path, cwd) !== '') {
          throw new OrchError('FORBIDDEN', '工具不属于获准工作区')
        }
        const scope = { sessionId, workspaceRoot: workspace.path }
        const timeout = AbortSignal.timeout(timeoutMs)
        const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
        if (bin === 'dsh:workspace.read' && sampleFile && args[0] === sampleFile) {
          const sample = await host.workspaceFiles.read(scope, sampleFile, { offset: 1, limit: 200 }, signal)
          assertSameProjectParent(live)
          if (!sample.eof || Buffer.byteLength(sample.text, 'utf8') > 16 * 1024) {
            throw new OrchError('RANGE_TOO_LARGE', '验收样本应不超过 200 行和 16 KiB')
          }
          return { exitCode: 0, stdout: sample.text, stderr: '', boundary: 'dsh_workspace_rpc' }
        }
        if (bin === 'dsh:workspace.list' && options.allowWorkspaceListing && args[0] === '.') {
          const listing = await host.workspaceFiles.list(scope, '.', signal)
          assertSameProjectParent(live)
          const visible = listing.entries.filter((item) => !item.name.startsWith('.'))
          return { exitCode: 0, stdout: JSON.stringify({ entries: visible.slice(0, 200), truncated: listing.truncated || visible.length > 200 }), stderr: '',
            boundary: 'dsh_workspace_rpc' }
        }
        throw new OrchError('FORBIDDEN', '工具不属于获准工作区')
      },
    }, workspace.path)
    const boundNative = { parent, modelRef: () => { const live = parent(); return live ? sessionModelRef(currentModel(live)) : undefined } }
    const loadModelCatalog = async () => {
      const live = parent()
      const catalog = await desktopModelCatalog(host)
      if(live)assertSameProjectParent(live)
      const selection = live ? currentModel(live) : undefined
      return { profiles: localModelsFor(catalog, selection,options.modelCapacity), session_execution_model_ref: sessionModelRef(selection),
        unavailable_providers: catalog.failures?.map(({ id, name }) => name || id) ?? [] }
    }
    return { origin, registry, runner, projectContext, ensureCommands, native: boundNative, currentModel, loadModelCatalog, close, boundAgent:resolved.agent }
  } catch (error) {
    await close()
    throw error
  }
}

export async function openLocalService(host: LocalHost, options: LocalOptions, directory: string, workspace: Workspace, sessionId: string,
  identity: string, human: string, serve: Serve, executionPermissionMode: () => ExecutionPermissionMode, scheduler: ConfigurableExecutionScheduler, settlementProof?:string) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const dbFile = join(directory, `${identity}.sqlite`)
  const secret = await ledgerSecret(host, identity, dbFile)
  const proof = randomBytes(32).toString('hex')
  const resources = await openLocalSourceResources(host,options,workspace,sessionId,identity,human)
  const {origin, registry, runner, projectContext, native, currentModel, loadModelCatalog} = resources
  const { parent } = native
  let service: LocalService | undefined
  service = await serve({
    dbFile, secret, localLedgerOrigin: origin, localSettlementProof:settlementProof,
    phase: 'S6', tools: { registry, runner }, scheduler, preferNamedPipe: true, taskTriggersWritable: false,
    projectContext,
    localExecutionResources: authority=>sameLedgerOrigin(authority,origin)?resources:undefined,
    localSourceResources: authority=>sameLedgerOrigin(authority,origin)?resources:undefined,
    resolveHttpHuman: (req) => req.headers['x-orchestra-local-proof'] === proof ? { id: human, sourceScope: origin.identity,assertCurrent(){
      if(!resources.projectContext.isAuthorized()||parent()!==resources.boundAgent)throw new OrchError('FORBIDDEN','原会话授权已变化')
    } } : null,
    dsh: { context: host, parentForNode: (nodeRunId) => {
      if(service?.orchestra?.db){try{assertLocalNodeAuthority(service.orchestra.db,nodeRunId,origin)}catch{return undefined}}
      return parent()
    }, models: [], executionPermissionMode,
      sessionExecutionModelRef: native.modelRef,
      loadModelCatalog,
      recommend: () => ({ complexity: 'routine', reason: '使用此宿主已批准的 DSH 默认执行模型。' }) },
    dshPlanner: { parent, model: currentModel, useModelRoutingSettings: true, executionPermissionMode },
    asOfSeq: () => Number(service?.orchestra.db.raw.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM events').get()?.n ?? 0),
    listTasks: () => [], listEvents: () => [],
    appendLedgerEvent: () => { throw new OrchError('FORBIDDEN', '个人面板不提供原始账本写入') },
  }).catch(async (error) => {
    await resources.close()
    throw error
  })
  const close = service.close
  let completion: Promise<void> | undefined
  service.close = () => completion ??= (async () => {
    try { await close() } finally { await resources.close() }
  })()
  return { service, secret, proof }
}

/** One Desktop profile owns one writer and one scheduler. Source adapters
 * contain no database or scheduler ownership and may be replaced independently. */
export async function openLocalProfileService(host:LocalHost,options:LocalOptions,directory:string,authority:LocalProfileAuthority,master:string,serve:Serve,
    executionPermissionMode:()=>ExecutionPermissionMode,scheduler:ConfigurableExecutionScheduler,lifetime:AbortSignal) {
  const human=authority.human
  const startupLockBudget = profileLockBudget(lifetime)
  const cutover=await prepareProfileCutover({directory,authority,master,registry:host.workspaceRegistry,lock:file=>acquireDbLock(file, startupLockBudget),validateSettings:tx=>{
    readModelRoutingSettings(tx);readPlanningSettings(tx);readExecutionCapacitySettings(tx);validatePersistedWorkflowConcurrency(tx)
  }})
  type Resources=Awaited<ReturnType<typeof openLocalSourceResources>>
  type Adapter={resources:Resources;proof:string}
  const sources=new Map<string,Adapter>(),proofs=new Map<string,string>(),flights=new Map<string,Promise<Adapter>>()
  let db:Db|undefined,service:LocalService|undefined,closing=false,archiveCount=0
  let activation:Activation|undefined
  const checkLifetime=()=>{lifetime.throwIfAborted();if(closing)throw new OrchError('SERVICE_UNAVAILABLE','统一任务引擎正在停止')}
  const requireAdapter=(scope:string)=>{
    checkLifetime();const adapter=sources.get(scope)
    if(!adapter||!adapter.resources.projectContext.isAuthorized())throw new OrchError('FORBIDDEN','任务来源执行授权已撤回')
    return adapter
  }
  const resolve=(origin:LedgerOrigin)=>{const entry=sources.get(origin.identity);return entry&&sameLedgerOrigin(entry.resources.origin,origin)&&entry.resources.projectContext.isAuthorized()?entry.resources:undefined}
  const retire=async(scope:string,entry:Adapter)=>{
    if(sources.get(scope)===entry)sources.delete(scope)
    proofs.delete(entry.proof);await entry.resources.close()
  }
  const attach=(origin:LedgerOrigin):Promise<Adapter>=>{
    checkLifetime()
    const existing=sources.get(origin.identity)
    if(existing&&sameLedgerOrigin(existing.resources.origin,origin)&&existing.resources.projectContext.isAuthorized())return Promise.resolve(existing)
    const pending=flights.get(origin.identity);if(pending)return pending
    const flight=(async()=>{
      if(existing)await retire(origin.identity,existing)
      checkLifetime()
      const workspace=selectedWorkspace(host,origin.workspaceId,origin.sessionId)
      if(!workspace||workspace.path!==origin.workspacePath||ledgerIdentity(workspace,origin.sessionId,human)!==origin.identity)throw new OrchError('FORBIDDEN','原任务工作区授权已失效')
      const resources=await openLocalSourceResources(host,options,workspace,origin.sessionId,origin.identity,human,true)
      try{
        // A replacement Agent may resume an existing approval or dispatch
        // before its next planning call. Do not expose an empty registry to
        // that work. A new source has neither an active run nor a pending pin.
        if (db && db.raw.prepare(`SELECT 1 FROM local_task_sources s JOIN runs r USING(task_id)
          WHERE s.source_scope=? AND r.status NOT IN (${RUN_TERMINAL.map(v=>"'"+v+"'").join(',')})
          UNION ALL SELECT 1 FROM local_plan_sources s JOIN task_plans p USING(plan_id)
          LEFT JOIN start_run_operations o ON o.operation_id=p.launch_operation_id
          WHERE s.source_scope=? AND o.run_id IS NULL AND EXISTS (
            SELECT 1 FROM json_each(p.proposal_json,'$.steps') step WHERE json_array_length(step.value,'$.tools')>0
          ) LIMIT 1`).get(origin.identity,origin.identity)) await resources.ensureCommands()
        checkLifetime();if(!sameLedgerOrigin(resources.origin,origin)||!resources.projectContext.isAuthorized()||!db)throw new OrchError('FORBIDDEN','任务来源初始化期间授权已变化')
        withTx(db,tx=>{checkLifetime();if(!resources.projectContext.isAuthorized())throw new OrchError('FORBIDDEN','任务来源授权已撤回');registerLocalExecutionSource(tx,origin)})
        const adapter={resources,proof:randomBytes(32).toString('hex')}
        sources.set(origin.identity,adapter);proofs.set(adapter.proof,origin.identity)
        return adapter
      }catch(error){await resources.close();throw error}
    })().finally(()=>{flights.delete(origin.identity)})
    flights.set(origin.identity,flight);return flight
  }
  const closeResources=async()=>{closing=true;await Promise.allSettled([...flights.values()]);await Promise.allSettled([...sources].map(([scope,entry])=>retire(scope,entry)))}
  try{
    const registry=new ToolRegistry()
    // There is deliberately no default session/tool runner in a shared engine.
    const runner=new ReadOnlyToolRunner(registry,{readonlyAvailable:()=>false,async run(){throw new OrchError('FORBIDDEN','执行必须绑定具体任务来源')}},authority.profilePath)
    const fallback=()=> (host.get('agentDefaultModel') as {currentSelection():Model|undefined}|undefined)?.currentSelection()
    service=await serve({
      dbFile:join(directory,localProfileLedgerName(authority)),secret:cutover.secret,localProfileAuthority:authority,startupLockBudget,
      async initializeLocalProfile(writer,validate){
        checkLifetime();activation=await cutover.initialize(writer,validate);archiveCount=activation.archives?.length??0;db=writer
        // Recover the ORIGINAL Agent via the official controller, never the
        // currently selected session. A missing source remains unavailable;
        // the existing recovery/settlement protocol decides the actual outcome.
        const active=makeTx(writer.raw).all<{source_scope:string;workspace_id:string;workspace_path:string;source_session_id:string}>(
          `SELECT DISTINCT s.* FROM local_execution_sources s JOIN local_task_sources ts USING(source_scope)
           JOIN runs r USING(task_id) WHERE r.status NOT IN (${RUN_TERMINAL.map(v=>"'"+v+"'").join(',')})`)
        for(const row of active){checkLifetime();try{
          const adapter=await attach({identity:row.source_scope,workspaceId:row.workspace_id,workspacePath:row.workspace_path,sessionId:row.source_session_id})
          await adapter.resources.ensureCommands()
        }catch{/* unavailable source is settled by the recovery path, not substituted */}}
      },
      phase:'S6',collaboration:true,tools:{registry,runner},scheduler,preferNamedPipe:true,taskTriggersWritable:false,
      localExecutionResources:resolve,localSourceResources:resolve,
      assertLocalProfileHttpSource(scope){requireAdapter(scope)},
      resolveHttpHuman(req){
        const proof=req.headers['x-orchestra-local-proof'];const scope=typeof proof==='string'?proofs.get(proof):undefined
        if(!scope)return null
        try{const adapter=requireAdapter(scope);return {id:human,sourceScope:scope,assertCurrent:()=>{
          if(proofs.get(proof as string)!==scope||requireAdapter(scope)!==adapter)throw new OrchError('FORBIDDEN','原执行来源凭据已撤回或更换')
        }}}catch{return null}
      },
      dsh:{context:host,parentForNode:()=>undefined,models:[],executionPermissionMode,
        async loadModelCatalog(){const catalog=await desktopModelCatalog(host);checkLifetime();return {profiles:localModelsFor(catalog,undefined),unavailable_providers:catalog.failures?.map(({id,name})=>name||id)??[]}},
        recommend:()=>({complexity:'routine',reason:'使用此任务来源已批准的 DSH 执行模型。'})},
      dshPlanner:{parent:()=>undefined,model:parent=>parent.model.current()??fallback(),useModelRoutingSettings:true,executionPermissionMode},
      asOfSeq:()=>Number(db?.raw.prepare('SELECT COALESCE(MAX(seq),0) n FROM events').get()?.n??0),
      listTasks:()=>[],listEvents:()=>[],appendLedgerEvent:()=>{throw new OrchError('FORBIDDEN','个人面板不提供原始账本写入')},
    })
    const shared=service
    checkLifetime()
    let completion:Promise<void>|undefined
    return {service:shared,secret:cutover.secret,archiveCount,settlementCount:activation?.settlementIds?.length??0,
      settlement:(id:string)=>activation&&settlementLocation(directory,activation,id,cutover.secret),
      hasSettlement:(id:string)=>Boolean(activation?.settlementIds?.includes(id)),
      hasHistory:(id:string)=>Boolean(activation?.backups.some(b=>b.ledger_id===id)
        && !activation.archives?.some(a=>a.ledger_id===id&&a.code==='SOURCE_UNAUTHORIZED')),
      async source(workspace: Workspace, sessionId: string, deferCommands = false) {
        const identity = ledgerIdentity(workspace,sessionId,human)
        const adapter = await attach({identity,workspaceId:workspace.id,workspacePath:workspace.path,sessionId})
        if (!deferCommands) await adapter.resources.ensureCommands()
        checkLifetime()
        if (requireAdapter(identity) !== adapter) throw new OrchError('FORBIDDEN','任务来源已变化')
        return {service:shared,secret:cutover.secret,archiveCount,proof:adapter.proof}
      },
      hasSource(scope:string){return Boolean(db?.raw.prepare('SELECT 1 FROM local_execution_sources WHERE source_scope=?').get(scope))},
      disposeSession(agent:Agent){for(const [scope,adapter] of sources)if(adapter.resources.origin.sessionId===agent.session.id&&adapter.resources.boundAgent===agent)void retire(scope,adapter).catch(()=>{})},
      close(){return completion??=(async()=>{await shared.close();await closeResources();await cutover.release()})()},
    }
  }catch(error){
    // If shutdown cannot be proven, retaining the old writer fences is safer
    // than letting another engine start. No automatic downgrade after commit.
    if(service)await service.close()
    await closeResources();await cutover.release();throw error
  }
}
