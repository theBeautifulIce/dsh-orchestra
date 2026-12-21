import { isTaskLaneFilter } from '../core/task-workspace.ts'
import { readWorkflowCatalog, readWorkflowResource } from './local-workflow-catalog.ts'
import { readRoleHistory } from './fixed-role-details.ts'
import { teamDirectory } from './role-teams.ts'
import { roleDirectory } from './fixed-roles.ts'
import { roleMetrics } from './queries/role-metrics.ts'
import { z } from 'zod'
import { withAuthorizedProfileReader, profileReadSources } from './local-profile-reads.ts'
import { isRecordKind } from '../core/operator-records.ts'
import { OrchError, failEnvelope, okEnvelope } from '../core/errors.ts'
import { isGlobalTaskView, type GlobalTaskPage, type TaskLedgerOrigin } from '../core/local-task-center.ts'
import { artifactReceiptLocation, type ArtifactReceiptLocation } from '../core/receipt-location.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import { artifactBrowserPath, artifactDownloadPath, createArtifactBrowserReader } from './artifact-browser.ts'
import { legacyFiles } from './engine-v2-legacy-inventory.ts'
import { withLegacyTaskLedger } from './engine-v2-cutover.ts'
import { readLegacyArchive } from './local-legacy-archive.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { authorizeLocalProfileHttp } from './local-profile-http.ts'
import { getAuthorizedProfileSource, localProfileActivation, profileActivationPresent, profileLedgerPresent, profilePublicOrigin, profileSourceKey } from './local-profile-reads.ts'
import { createLegacyQueryCache } from './local-legacy-query-cache.ts'
import { createLocalTaskIndex } from './local-task-index.ts'
import { authorizeLedger, legacyOrigins, ledgerIdentity, publicOrigin, type LedgerOrigin, type LocalRegistry, type RegistryWorkspace } from './local-task-ownership.ts'
import { LOCAL_TASK_READS, localTaskRead } from './local-task-reads.ts'
import { acceptedArtifactTitle, getArtifactContent } from './queries/artifacts.ts'
import { getDecisionSnapshot } from './queries/decisions.ts'
import { getRun } from './queries/runs.ts'

type EngineStatus = Pick<GlobalTaskPage, 'engine_state' | 'engine_message' | 'management_available'>
type Options = {
  directory: string
  human: string
  registry: LocalRegistry & { get(id: string): RegistryWorkspace | undefined }
  profile?: LocalProfileAuthority
  master(): Promise<string | undefined>
  signal: AbortSignal
  isAuthorized(): boolean
}

/** This port has no Agent, model, source adapter, scheduler or writer dependency.
 * The caller must mount it on the owner-authenticated Connection exact route. */
export function createLocalTaskCenterRead(options: Options) {
  const { directory, human, registry, profile, signal } = options
  const cache = createLegacyQueryCache()
  const index = createLocalTaskIndex(directory, registry, human, profile, cache)
  const check = (request?: Request) => {
    if (signal.aborted || request?.signal.aborted) throw new OrchError('SERVICE_UNAVAILABLE', '任务中心读取已取消')
    if (!options.isAuthorized()) throw new OrchError('FORBIDDEN', '此面板仅供本机 DSH 操作人使用')
  }
  const requireMaster = async () => {
    const master = await options.master()
    check()
    if (!master) throw new OrchError('FORBIDDEN', '任务账本凭据不可用，不能确认历史账本归属')
    return master
  }
  const activated = (master: string) => Boolean(profile && profileActivationPresent(directory, profile, master))
  const withOrigin = <T>(identity: string, master: string,
    fn: (db: Db, origin: LedgerOrigin, state: TaskLedgerOrigin['source_state'], secret: string, shared: boolean) => T): T => {
    check()
    if (legacyFiles(directory).includes(identity)) {
      const record=profile&&localProfileActivation(directory,profile,master)
      return withLegacyTaskLedger(directory,identity,record,master,db=>{
        const {origin,state,secret}=authorizeLedger(db,identity,master,registry,human,legacyOrigins(registry,human,new Set([identity])).get(identity))
        return fn(db,origin,state,secret,false)
      })
    }
    if (!profile) throw new OrchError('NOT_FOUND', '任务账本不存在')
    return getAuthorizedProfileSource(directory, profile, master, registry, identity, (db, origin, state, secret) => fn(db, origin, state, secret, true))
  }
  const originForRun = (workspace: RegistryWorkspace, sessionId: string, master: string, runId: string) => {
    const source = ledgerIdentity(workspace, sessionId, human)
    if (profile && activated(master)) {
      const key = profileSourceKey(profile, source)
      // Select by immutable run membership, never the currently open service.
      try {
        const exists = getAuthorizedProfileSource(directory, profile, master, registry, key, (db, origin) => Boolean(db.raw.prepare(
          'SELECT 1 FROM runs r JOIN local_task_sources ts USING(task_id) WHERE r.run_id=? AND ts.source_scope=?').get(runId, origin.identity)))
        if (exists) return key
      } catch (error) { if (!(error instanceof OrchError && error.code === 'FORBIDDEN')) throw error }
    }
    return source
  }
  const readArtifact = async (location: ArtifactReceiptLocation, identity: string) => {
    const master = await requireMaster()
    return withOrigin(identity, master, (db, origin, _state, _secret, shared) => {
      if (shared) authorizeLocalProfileHttp({ db, assertCurrent: () => check() }, origin.identity, 'GET', new URL(
        'http://localhost/v1/artifacts/content?' + new URLSearchParams({ run_id: location.runId, artifact_id: location.artifactId })))
      if (origin.workspaceId !== location.workspaceId || origin.sessionId !== location.sessionId) throw new OrchError('FORBIDDEN', '成果来源不匹配')
      const run = getRun(db, location.runId, { includeAcceptanceArtifactIds: true })
      if (run.task_id !== location.taskId) throw new OrchError('FORBIDDEN', '成果不属于此任务')
      const item = getArtifactContent(db, location.runId, location.artifactId, 'download', Date.now()).item
      if (item.kind !== 'download' || item.sha256 !== location.sha256) throw new OrchError('CONFIRMATION_MISMATCH', '成果版本已改变')
      const title = acceptedArtifactTitle(run.delivery_checks?.items ?? [], location.artifactId, item.sha256)
      return { fileName: item.file_name, title, bytes: Buffer.from(item.base64, 'base64'), sha256: item.sha256 }
    })
  }
  const browser = createArtifactBrowserReader({ read: readArtifact })
  const json = (data: unknown, seq = 0) => Response.json(okEnvelope(seq, data), { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

  return {
    withOrigin,
    originForRun,
    readArtifact,
    close: () => {cache.close();browser.close()},
    async fetch(request: Request, target: URL, status: EngineStatus = {}): Promise<Response> {
      try {
        check(request)
        const query = new URL(request.url).searchParams
        if (query.get('scope') !== 'task-center' || request.headers.get('x-orchestra-request') !== '1') {
          throw new OrchError('FORBIDDEN', '统一任务中心需要本机面板请求')
        }
        if (request.method === 'GET' && target.pathname === '/health') {
          // Discovery reports the read port, not an execution grant. It must
          // never resolve a Session, create credentials or start a writer.
          return json({ ok: true, scope: 'task-center', read_only: true, ...status })
        }
        if (request.method === 'GET' && target.pathname === '/v1/local-workflows') {
          if (query.size !== 2 || !query.has('path')) throw new OrchError('FORBIDDEN', '流程目录只接受全局面板读取')
          const master = await options.master()
          check(request)
          const page = await readWorkflowCatalog(options, master ?? '', target, AbortSignal.any([signal, request.signal]))
          check(request)
          return json(page)
        }
        if (request.method === 'GET' && (target.pathname === '/v1/workflows/get'
          || (target.pathname === '/v1/runs' && target.searchParams.has('workflow_id') && !target.searchParams.has('task_id')))) {
          if (query.size !== 3 || !query.has('path')) throw new OrchError('FORBIDDEN', '请指定唯一的流程来源')
          const result = readWorkflowResource(options, await requireMaster(), query.get('ledgerId') ?? '', target)
          check(request)
          return json(result.item, result.as_of_seq)
        }
        if (request.method==='GET' && ['/v1/local-roles','/v1/local-role-history'].includes(target.pathname)) {
          const master=await requireMaster()
          if(!profile||!activated(master))throw new OrchError('SERVICE_UNAVAILABLE','角色目录等待统一任务账本就绪')
          if(query.has('ledgerId')||query.has('workspaceId')||query.has('sessionId'))throw new OrchError('FORBIDDEN','角色目录只接受全局面板读取')
          const result=withAuthorizedProfileReader(directory,profile,master,(_db,ctx)=>{
            const sources=profileReadSources(ctx,profile,registry)
            const origins=new Map([...sources].map(([key,v])=>[v.origin.identity,{ledger_id:key,workspace_id:v.origin.workspaceId,session_id:v.origin.sessionId,source_state:v.state}] as const))
            const params=Object.fromEntries(target.searchParams)
            if([...target.searchParams.keys()].some(k=>target.searchParams.getAll(k).length!==1))throw new OrchError('PAYLOAD_SCHEMA_INVALID','重复的角色查询参数')
            if(target.pathname==='/v1/local-role-history'){
              const p=z.strictObject({id:z.uuid(),workspace:z.string().min(1).max(256).optional(),offset:z.coerce.number().int().min(0).max(1000000).default(0)}).safeParse(params)
              if(!p.success)throw new OrchError('PAYLOAD_SCHEMA_INVALID','角色历史查询无效')
              return readRoleHistory(ctx.tx,p.data.id,origins,registry.list(),p.data.workspace,p.data.offset)
            }
            const p=z.strictObject({role:z.union([z.literal('new'),z.uuid()]).optional(),history:z.literal('proposals').optional(),
              offset:z.coerce.number().int().min(0).max(1000000).default(0),start:z.coerce.number().int().min(0).max(1000000).optional(),
              search:z.string().max(240).optional(),tier:z.enum(['R','SR','SSR','UR']).optional(),
              project:z.string().regex(/^[\da-f]{64}$/u).optional(),enabled:z.enum(['yes','no']).optional()}).safeParse(params)
            if(!p.success||!p.data.role&&!p.data.history&&p.data.offset||p.data.history&&p.data.role)throw new OrchError('FORBIDDEN','角色目录查询无效')
            const workspaces=registry.list()
            const directory=roleDirectory(ctx.tx,origins,workspaces,true,p.data.role,p.data.offset,p.data)
            if(p.data.history)return {projects:directory.projects,proposals:directory.proposals,proposal_next:directory.proposal_next}
            if(!directory.roles.length)return directory
            // Use the same pinned visibility as the team directory, never the unscoped membership table.
            const refs=new Map(directory.roles.map(r=>[r.id,[] as {id:string;name:string;enabled:boolean;duty:string}[]]))
            for(const {id,definition} of teamDirectory(ctx.tx,workspaces).teams){
              for(const m of definition.members)if(m.kind==='existing')
                refs.get(m.role_id)?.push({id,name:definition.name,enabled:definition.enabled,duty:m.duty})
            }
            return {...directory,roles:directory.roles.map(r=>({...r,team_refs:refs.get(r.id)}))}
          })
          check(request)
          return json(result)
        }
        if (request.method === 'GET' && target.pathname === '/v1/local-role-metrics') {
          const master = await requireMaster()
          if (!profile || !activated(master)) throw new OrchError('SERVICE_UNAVAILABLE', '角色统计等待统一任务账本就绪')
          if (query.has('ledgerId') || query.has('workspaceId') || query.has('sessionId')) throw new OrchError('FORBIDDEN', '角色统计只接受全局面板读取')
          const keys = ['role_id', 'project', 'task_id', 'offset', 'limit']
          if ([...target.searchParams.keys()].some(k => !keys.includes(k) || target.searchParams.getAll(k).length !== 1)) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '角色统计参数无效')
          const parsed = z.object({ role_id: z.uuid(), project: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
            task_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u).optional(),
            offset: z.coerce.number().int().min(0).max(1000000).default(0), limit: z.coerce.number().int().min(1).max(20).default(20),
          }).safeParse(Object.fromEntries(target.searchParams))
          if (!parsed.success) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '角色统计查询范围无效')
          const result = withAuthorizedProfileReader(directory, profile, master, (_db, ctx, secret) => {
            const sources = profileReadSources(ctx, profile, registry)
            return roleMetrics(ctx, secret, new Map([...sources].map(([key, v]) => [v.origin.identity,
              { ledger_id: key, workspace_id: v.origin.workspaceId, session_id: v.origin.sessionId, source_state: v.state }])), registry.list(), parsed.data)
          })
          check(request)
          return json(result)
        }
        if (request.method === 'GET' && target.pathname === '/v1/local-task-center') {
          const master = await options.master()
          check(request)
          const limit = Number(target.searchParams.get('limit') ?? 20)
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '分页大小无效')
          const view = target.searchParams.get('view') ?? undefined
          if (view !== undefined && !isGlobalTaskView(view)) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '任务索引视图无效')
          const records = target.searchParams.get('records') ?? (view==='results'?'results':undefined)
          if(records!==undefined && (!isRecordKind(records) || (view==='results' ? !['results','deliveries'].includes(records) : view!=='decisions'||['results','deliveries'].includes(records)))) throw new OrchError('PAYLOAD_SCHEMA_INVALID','记录类别与视图不匹配')
          const lane = target.searchParams.get('lane') ?? undefined
          if (lane !== undefined && (view !== 'tasks' || !isTaskLaneFilter(lane))) throw new OrchError('PAYLOAD_SCHEMA_INVALID','任务状态筛选无效')
          const page = await index.page(master ?? '', {
            lane,
            query: target.searchParams.get('query') ?? undefined,
            workspace: target.searchParams.get('workspace') ?? undefined,
            archived: target.searchParams.get('archived') === '2' ? 2 : target.searchParams.get('archived') === '1',
            cursor: target.searchParams.get('cursor') ?? undefined,
            decisionCursor: target.searchParams.get('decision_cursor') ?? undefined,
            records,limit, view, viewOnly: target.searchParams.get('projection') === 'view',
          }, AbortSignal.any([signal, request.signal]))
          check(request)
          const unpublished = !page.legacy_archive_available && profile && profileLedgerPresent(directory, profile)
          return json({ ...page, ...status, ...(unpublished ? {
            unavailable_ledgers: page.unavailable_ledgers + 1,
            engine_state: 'blocked',
            engine_message: [status.engine_message, '发现尚未完成签名切换的全局账本，其任务暂不可确认；列表为空不代表没有历史任务。'].filter(Boolean).join(' '),
          } : {}) })
        }
        const master = await requireMaster()
        check(request)
        let identity = query.get('ledgerId') ?? ''
        if (target.pathname === '/v1/local-task-center/origin') {
          if (request.method !== 'GET') throw new OrchError('FORBIDDEN', '来源查询只读')
          const workspace = registry.get(query.get('workspaceId') ?? '')
          if (!workspace) throw new OrchError('FORBIDDEN', '原工作区授权不可用')
          identity = originForRun(workspace, query.get('sessionId') ?? '', master, target.searchParams.get('run_id') ?? '')
          const result = withOrigin(identity, master, (db, origin, state, _secret, shared) => {
            if (shared) authorizeLocalProfileHttp({ db, assertCurrent: () => check(request) }, origin.identity, 'GET', new URL(
              'http://localhost/v1/runs/get?' + new URLSearchParams({ run_id: target.searchParams.get('run_id') ?? '' })))
            const run = getRun(db, target.searchParams.get('run_id') ?? '')
            if (run.task_id !== target.searchParams.get('task_id')) throw new OrchError('FORBIDDEN', '通知任务归属不匹配')
            const decisionId = target.searchParams.get('decision_id')
            if (decisionId && getDecisionSnapshot(db, decisionId).item.run_id !== run.run_id) throw new OrchError('FORBIDDEN', '通知审批归属不匹配')
            if(shared && profile)return profilePublicOrigin(profile,origin,state)
            const record=profile&&localProfileActivation(directory,profile,master)
            return {...publicOrigin(origin,state),...(record&&!record.settlementIds?.includes(identity)&&{read_only:true})}
          })
          return json(result)
        }
        if (request.method === 'GET' && target.pathname === '/v1/local-task-center/legacy-archive') {
          if (!profile || !activated(master)) throw new OrchError('SERVICE_UNAVAILABLE', '统一任务引擎尚未完成切换')
          const p = target.searchParams
          return json(readLegacyArchive(directory, profile, master, registry, {
            ledgerId: identity || undefined, kind: p.get('kind') ?? undefined, id: p.get('id') ?? undefined,
            version: p.get('version') ?? undefined, offset: Number(p.get('offset') ?? 0),
          }))
        }
        if (request.method === 'GET' && LOCAL_TASK_READS.has(target.pathname)) {
          const result = withOrigin(identity, master, (db, origin, _state, secret, shared) => localTaskRead(db, target, human, secret, shared ? origin.identity : undefined))
          return Response.json(result, { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
        }
        if (request.method === 'POST' && (target.pathname === artifactBrowserPath || target.pathname === artifactDownloadPath)) {
          const location = artifactReceiptLocation.parse(await request.json())
          check(request)
          const workspace = registry.get(location.workspaceId)
          if (!workspace) throw new OrchError('FORBIDDEN', '成果来源不可用')
          const id = originForRun(workspace, location.sessionId, master, location.runId)
          const content = target.pathname === artifactDownloadPath ? await readArtifact(location, id) : undefined
          const result = content ? { kind: 'download', file_name: content.fileName, sha256: content.sha256, size_bytes: content.bytes.byteLength,
            base64: Buffer.from(content.bytes).toString('base64') } : await browser.open(location, id)
          check(request)
          return json(result)
        }
        throw new OrchError('FORBIDDEN', '全局查询为只读，请从任务办理入口操作')
      } catch (error) {
        const known = error instanceof OrchError ? error : new OrchError('SERVICE_UNAVAILABLE', '统一任务索引或来源读取失败，请刷新后重试')
        return Response.json(failEnvelope(0, known), { status: known.httpStatus, headers: { 'cache-control': 'no-store' } })
      }
    },
  }
}
