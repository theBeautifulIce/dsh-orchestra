import { localProfileActivation,profileActivationPresent,profilePublicOrigin,profileReadSources,withAuthorizedProfileReader } from './local-profile-reads.ts'
import { withLegacyTaskLedger } from './engine-v2-cutover.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { performance } from 'node:perf_hooks'
import { priorityRank } from '../core/decision-priority.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { UNVERIFIED_EFFECT_OCCURRED } from '../infra/db/unverified-effects.ts'
import type { GlobalEffectRow, GlobalDecisionRow, GlobalTaskView, TaskLedgerOrigin } from '../core/local-task-center.ts'
import type { TaskLane } from '../core/task-workspace.ts'
import { authorizeLedger, legacyOrigins, listLedgerIds, publicOrigin, sourceState,
  type LedgerOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { CURSOR_TTL_MS } from './queries/cursor.ts'
import { MEMORY_RECOVERY_COLUMN, ordinaryDecisionHostStopConfirmed } from './decision/choices.ts'
import type { OrdinaryRecoveryCard } from './decision/ordinary-recovery.ts'

export type LocalIndexParams = { query?: string; workspace?: string; archived?: boolean; cursor?: string; decisionCursor?: string; limit?: number; view?: GlobalTaskView }
export type IndexedTask = { task_id: string; title: string; lane: TaskLane; archived: number; sort_at: string; sort_weight: number; current_run_id: string | null }
export type IndexedTaskRow = IndexedTask & { origin: TaskLedgerOrigin }
type IndexedDecision = Omit<GlobalDecisionRow, 'origin' | 'workflow_approval' | 'confirm_required' | 'summary_truncated' | 'host_stop_confirmed'> & { workflow_approval: number; confirm_required: number; summary_truncated: number }
const ROW_CAP = 100000
const SCAN_BUDGET_MS = 15000
const LANE_RANK: Record<TaskLane, number> = { running: 0, attention: 1, upcoming: 2, finished: 3 }
const TASK_SELECT = `SELECT o.task_id,t.title,o.lane,o.archived,o.sort_at,o.sort_weight,t.current_run_id
  FROM task_attention_order o JOIN tasks t USING(task_id)`
// Only the human-facing subject is projected. Do not leak raw payloads or action tokens into the cross-ledger list.
const safePayload = "CASE WHEN json_valid(d.payload_json) THEN d.payload_json ELSE '{}' END"
const subject = `COALESCE(${['target_summary','title','summary'].map(k=>`CASE WHEN json_type(${safePayload}, '$.${k}')='text' AND length(trim(json_extract(${safePayload}, '$.${k}')))>0 THEN json_extract(${safePayload}, '$.${k}') END`).join(',')})`
const DECISION_COLUMNS = `d.decision_id,d.run_id,r.task_id,t.title,d.kind,d.status,d.created_at,
  substr(${subject},1,500) AS target_summary, COALESCE(length(${subject})>500,0) AS summary_truncated,
  CASE WHEN d.kind='pre_execution' AND d.approver='human' AND json_extract(${safePayload}, '$.node_type')='approval'
    AND EXISTS (SELECT 1 FROM node_runs n WHERE n.node_run_id=d.node_run_id AND n.run_id=d.run_id AND n.node_type='approval') THEN 1 ELSE 0 END AS workflow_approval,
  d.expires_at,d.confirm_required,d.priority`
const DECISION_FROM = ` FROM human_decision_inbox h JOIN decisions d ON d.decision_id=h.decision_id
  JOIN runs r ON r.run_id=d.run_id JOIN tasks t ON t.task_id=r.task_id`
const DECISION_SELECT = `SELECT ${DECISION_COLUMNS}${DECISION_FROM}`
const decisionRow = (d: IndexedDecision, origin: TaskLedgerOrigin): GlobalDecisionRow => ({
  ...d, workflow_approval: d.workflow_approval === 1, confirm_required: d.confirm_required === 1,
  summary_truncated: d.summary_truncated === 1, origin,
})
type IndexedEffect = Omit<GlobalEffectRow, 'origin'>
function readEffectRows(ctx: ReadCtx, visibleScopes?: string) {
  const scoped = visibleScopes !== undefined
  const sql = `SELECT t.task_id,t.title,n.run_id,n.node_run_id,n.node_id,n.status,n.side_effect_policy,
    COALESCE(n.started_at,n.created_at) AS sort_at${scoped ? ',lts.source_scope' : ''}
    FROM node_runs n JOIN runs r ON r.run_id=n.run_id JOIN tasks t ON t.task_id=r.task_id
    ${scoped ? 'JOIN local_task_sources lts ON lts.task_id=t.task_id' : ''}
    WHERE (${UNVERIFIED_EFFECT_OCCURRED}) ${scoped ? 'AND lts.source_scope IN (SELECT value FROM json_each(?))' : ''} LIMIT ?`
  return ctx.tx.all<IndexedEffect & {source_scope?: string}>(sql, scoped ? [visibleScopes, ROW_CAP+1] : [ROW_CAP+1])
}
const cmp = (a: string, b: string) => a === b ? 0 : a < b ? -1 : 1
const folded = (s: string) => s.trim().toLocaleLowerCase()
const digest = (value: unknown) => sha256Hex(canonicalJson(value))
export function normalizeIndexParams(params: LocalIndexParams) {
  if (params.view === 'overview' && (params.query || params.workspace || params.archived || params.cursor || params.decisionCursor))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '全局总览不接受列表筛选或分页游标')
  const limit = params.limit ?? 20
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20 || (params.query?.length ?? 0) > 1024 || (params.workspace?.length ?? 0) > 256)
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '任务索引筛选或分页大小无效')
  return { query: folded(params.query ?? ''), workspace: params.workspace ?? '', archived: Boolean(params.archived), limit }
}

type CursorKind = 'task' | 'decision' | 'effect'
/** A cursor binds one ordered logical projection, never database file metadata,
 * another list's unrelated updates, event sequence from a different ledger, or wall-clock display ages. */
function cursorOffset(raw: string | undefined, kind: CursorKind, filter: string, revision: string, total: number, now: number) {
  if (!raw) return 0
  const expired = () => new OrchError('CURSOR_EXPIRED', '任务索引已变化或游标过期，请刷新后继续')
  let v: unknown
  try {
    if (raw.length > 1024 || !/^[A-Za-z0-9_-]+$/u.test(raw)) throw expired()
    v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch { throw expired() }
  if (!Array.isArray(v) || v.length !== 6 || v[0] !== 2 || typeof v[1] !== 'string' || typeof v[2] !== 'string' || typeof v[3] !== 'string'
    || typeof v[4] !== 'number' || !Number.isSafeInteger(v[4]) || v[4] <= 0 || v[4] > ROW_CAP
    || typeof v[5] !== 'number' || !Number.isSafeInteger(v[5]) || v[5] > now || now - v[5] > CURSOR_TTL_MS) throw expired()
  if (v[1] !== kind || v[2] !== filter) throw new OrchError('CURSOR_FILTER_MISMATCH', '任务索引筛选已改变，请返回第一页')
  if (v[3] !== revision || v[4] >= total) throw expired()
  return v[4] as number
}
const cursorFor = (kind: CursorKind, filter: string, revision: string, offset: number, now: number) =>
  Buffer.from(JSON.stringify([2, kind, filter, revision, offset, now])).toString('base64url')

export function localIndexChanged(params: LocalIndexParams): never {
  throw new OrchError(params.cursor || params.decisionCursor ? 'CURSOR_EXPIRED' : 'SERVICE_UNAVAILABLE', '任务索引在读取期间发生变化，请刷新后继续')
}

/** Read ownership and projection in one read-only SQLite snapshot. No persistent
 * file-based cache: a new request re-verifies ownership and current business rows.
 * A snapshot can be partial across different ledgers; its unavailable set is explicit. */
export async function scanLocalTaskProjection(directory: string, registry: LocalRegistry, human: string, master: string,
  params: LocalIndexParams, signal?: AbortSignal, profile?:LocalProfileAuthority) {
  const now = Date.now(), started = performance.now(), filter = normalizeIndexParams(params)
  const check = () => {
    signal?.throwIfAborted()
    if (performance.now() - started > SCAN_BUDGET_MS) throw new OrchError('QUERY_TIMEOUT', '任务索引超过读取时限，请按工作区筛选后重试')
  }
  check()
  const ids = listLedgerIds(directory), legacy = legacyOrigins(registry, human, ids)
  const observed: { origin: LedgerOrigin; state: TaskLedgerOrigin['source_state'] }[] = []
  const profileKeys=new Set<string>()
  let profileRead = false
  const activation=profile?localProfileActivation(directory,profile,master):undefined
  const activeProfile=Boolean(activation)
  const unavailable = new Set<string>(), tasks: IndexedTaskRow[] = [], decisions: GlobalDecisionRow[] = []
  const effects: GlobalEffectRow[] = []
  const effectsOnly = params.view === 'effects'
  let i = 0
  const matches = (t: {title: string; task_id: string}) => !filter.query || folded(t.title).includes(filter.query) || folded(t.task_id).includes(filter.query)
  for (const id of [...ids].sort()) {
    check()
    if (++i % 16 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); check() }
    try {
      const result = withLegacyTaskLedger(directory, id, activation, master, db => withReadTxOnReader(db, ctx => {
        const { origin, state } = authorizeLedger(db, id, master, registry, human, legacy.get(id))
        if (filter.workspace && origin.workspaceId !== filter.workspace) return { origin, state, tasks: [], decisions: [], effects: [] }
        if (effectsOnly) return { origin, state, tasks: [], decisions: [], effects: readEffectRows(ctx) }
        return { origin, state, effects: [],
          tasks: ctx.tx.all<IndexedTask>(TASK_SELECT + ' WHERE o.archived=? LIMIT ?', [Number(filter.archived), ROW_CAP+1]),
          // Approval inbox is independent of the task archive filter.
          decisions: ctx.tx.all<IndexedDecision>(DECISION_SELECT + ' LIMIT ?', [ROW_CAP+1]),
        }
      }))
      if (result.tasks.length > ROW_CAP || result.decisions.length > ROW_CAP || result.effects.length > ROW_CAP) throw new OrchError('RANGE_TOO_LARGE', '账本索引超过上限')
      const origin = {...publicOrigin(result.origin, result.state),...(activeProfile&&!activation?.settlementIds?.includes(id)&&{read_only:true})}
      observed.push({ origin: result.origin, state: result.state })
      for (const effect of result.effects) if (matches(effect)) effects.push({ ...effect, origin })
      for (const t of result.tasks) if (matches(t)) tasks.push({ ...t, origin })
      for (const d of result.decisions) if (matches(d)) decisions.push(decisionRow(d, origin))
    } catch (error) {
      if (error instanceof OrchError && error.code === 'RANGE_TOO_LARGE') throw error
      // A sealed, verified, unowned history was deliberately excluded at upgrade.
      // Keep reporting genuine read failures and later revocations as partial coverage.
      if(!(error instanceof OrchError && error.code==='FORBIDDEN' && activation?.archives?.some(n=>n.ledger_id===id && n.code==='SOURCE_UNAUTHORIZED')))unavailable.add(id)
    }
    if (tasks.length > ROW_CAP || decisions.length > ROW_CAP || effects.length > ROW_CAP) throw new OrchError('RANGE_TOO_LARGE', '任务索引超过上限，请按工作区筛选')
  }
  // A V2 profile has one file regardless of source count. Query all visible
  // task origins in one snapshot; old ledgers remain separately addressable.
  if(profile&&activeProfile){
    check()
    try{
      withAuthorizedProfileReader(directory,profile,master,(_db,ctx)=>{
        const sources=profileReadSources(ctx,profile,registry)
        const byScope=new Map([...sources].map(([id,entry])=>[entry.origin.identity,{id,...entry}]))
        const visible=JSON.stringify([...sources.values()].filter(e=>!filter.workspace||e.origin.workspaceId===filter.workspace).map(e=>e.origin.identity))
        const foundTasks=effectsOnly ? [] : ctx.tx.all<IndexedTask&{source_scope:string}>(TASK_SELECT.replace('SELECT o.task_id','SELECT lts.source_scope,o.task_id')+' JOIN local_task_sources lts USING(task_id) WHERE o.archived=? AND lts.source_scope IN (SELECT value FROM json_each(?)) LIMIT ?',[Number(filter.archived),visible,ROW_CAP+1])
        const foundDecisions=effectsOnly ? [] : ctx.tx.all<IndexedDecision&{source_scope:string}>(`SELECT lts.source_scope,${DECISION_COLUMNS}${DECISION_FROM} JOIN local_task_sources lts ON lts.task_id=r.task_id WHERE lts.source_scope IN (SELECT value FROM json_each(?)) LIMIT ?`,[visible,ROW_CAP+1])
        if(foundTasks.length>ROW_CAP||foundDecisions.length>ROW_CAP)throw new OrchError('RANGE_TOO_LARGE','全局账本索引超过上限')
        for(const [id,entry] of sources){
          if(ids.has(id))throw new OrchError('FORBIDDEN','新旧账本索引身份冲突')
          profileKeys.add(id);observed.push(entry)
        }
        if (effectsOnly) {
          const rows = readEffectRows(ctx, visible)
          if (rows.length > ROW_CAP) throw new OrchError('RANGE_TOO_LARGE','核验事项超过上限，请按工作区筛选')
          for (const {source_scope, ...row} of rows) {
            const entry = source_scope && byScope.get(source_scope)
            if (entry && matches(row)) effects.push({...row, origin: profilePublicOrigin(profile, entry.origin, entry.state)})
          }
        }
        for(const {source_scope,...row} of foundTasks){const entry=byScope.get(source_scope);if(entry&&(!filter.workspace||entry.origin.workspaceId===filter.workspace)&&matches(row))tasks.push({...row,origin:profilePublicOrigin(profile,entry.origin,entry.state)})}
        for(const {source_scope,...row} of foundDecisions){const entry=byScope.get(source_scope);if(entry&&(!filter.workspace||entry.origin.workspaceId===filter.workspace)&&matches(row))decisions.push(decisionRow(row,profilePublicOrigin(profile,entry.origin,entry.state)))}
      })
      profileRead = true
    }catch(error){if(error instanceof OrchError&&['RANGE_TOO_LARGE','FORBIDDEN'].includes(error.code))throw error;unavailable.add(profile.identity)}
  }
  if(tasks.length>ROW_CAP||decisions.length>ROW_CAP||effects.length>ROW_CAP)throw new OrchError('RANGE_TOO_LARGE','任务索引超过上限，请按工作区筛选')
  const assertCurrent = () => {
    check()
    if(profile&&profileActivationPresent(directory,profile,master)!==activeProfile)localIndexChanged(params)
    // No await between revalidation and return; do not publish a revoked origin.
    for (const { origin, state } of observed) if (sourceState(origin, registry, human) !== state) localIndexChanged(params)
  }
  assertCurrent()
  tasks.sort((a,b)=>LANE_RANK[a.lane]-LANE_RANK[b.lane]||b.sort_weight-a.sort_weight||cmp(b.sort_at,a.sort_at)||cmp(a.origin.ledger_id,b.origin.ledger_id)||cmp(a.task_id,b.task_id))
  const lane_counts: Record<TaskLane, number> = { upcoming: 0, running: 0, attention: 0, finished: 0 }
  const previews: IndexedTaskRow[] = []
  for (const task of tasks) {
    lane_counts[task.lane]++
    if (params.view === 'overview' && lane_counts[task.lane] <= 4) previews.push(task)
  }
  const summary = { now, legacy, profileKeys, activeProfile, activation, assertCurrent, checkBudget: check, lane_counts,
    total: tasks.length, pending_decisions: decisions.length,
    workspaces: registry.list().map(w=>({id:w.id,label:w.path.split(/[\\/]/).filter(Boolean).at(-1)??w.id})),
    ledger_count: observed.length-profileKeys.size+Number(profileRead), unavailable_ledgers: unavailable.size }
  if (effectsOnly) {
    effects.sort((a,b) => cmp(b.sort_at,a.sort_at) || cmp(a.origin.ledger_id,b.origin.ledger_id) || cmp(a.node_run_id,b.node_run_id))
    const key = digest(filter), revision = digest([[...unavailable].sort(), effects])
    const offset = cursorOffset(params.cursor, 'effect', key, revision, effects.length, now)
    assertCurrent()
    return {...summary, effects:effects.slice(offset, offset+filter.limit), page:[], decisions:[], decision_next_cursor:null,
      next_cursor: offset+filter.limit < effects.length ? cursorFor('effect',key,revision,offset+filter.limit,now) : null}
  }
  if (params.view === 'overview') {
    assertCurrent()
    return { ...summary, page: previews, decisions: [], next_cursor: null, decision_next_cursor: null }
  }
  decisions.sort((a,b)=>priorityRank(b.priority)-priorityRank(a.priority)||cmp(a.created_at,b.created_at)||cmp(a.origin.ledger_id,b.origin.ledger_id)||cmp(a.decision_id,b.decision_id))
  const baseFilter = { query: filter.query, workspace: filter.workspace, limit: filter.limit }
  const taskFilter = digest({ ...baseFilter, archived: filter.archived }), decisionFilter = digest(baseFilter)
  // Every sort field, identity, source state and membership field participates.
  // Availability changes invalidate a possibly incomplete enumeration; sidecar
  // creation, checkpoint and no-op writes cannot invalidate an unchanged list.
  const unavailableIds = [...unavailable].sort()
  const taskRevision = digest([unavailableIds, tasks]), decisionRevision = digest([unavailableIds, decisions])
  const offset = cursorOffset(params.cursor, 'task', taskFilter, taskRevision, tasks.length, now)
  const dOffset = cursorOffset(params.decisionCursor, 'decision', decisionFilter, decisionRevision, decisions.length, now)
  const page = tasks.slice(offset, offset+filter.limit)
  assertCurrent()
  return { ...summary, page,
    decisions: decisions.slice(dOffset,dOffset+filter.limit),
    next_cursor: offset+filter.limit < tasks.length ? cursorFor('task',taskFilter,taskRevision,offset+filter.limit,now) : null,
    decision_next_cursor: dOffset+filter.limit < decisions.length ? cursorFor('decision',decisionFilter,decisionRevision,dOffset+filter.limit,now) : null,
  }
}

/** Page hydration must read the exact indexed rows in the same snapshot used for
 * details. A disappeared/reordered row must not advance an offset past it. */
export function assertIndexedTaskRows(ctx: ReadCtx, rows: readonly IndexedTaskRow[], origin: TaskLedgerOrigin, params: LocalIndexParams) {
  if (!rows.length) return
  const actual = ctx.tx.all<IndexedTask>(TASK_SELECT + ` WHERE o.task_id IN (${rows.map(()=>'?').join(',')})`, rows.map(row=>row.task_id))
  const byId = new Map(actual.map(t=>[t.task_id,t]))
  for (const expected of rows) {
    const row = byId.get(expected.task_id)
    if (!row || digest({...row,origin}) !== digest(expected)) localIndexChanged(params)
  }
}

/** Read stop evidence only for current-page recovery decisions. The inbox row,
 * task membership and authorized source must still match the indexed snapshot. */
export function readIndexedDecisionStops(ctx: ReadCtx, rows: readonly GlobalDecisionRow[], origin: TaskLedgerOrigin,
  params: LocalIndexParams, evidence: { ledgerSecret: string; now: number }, scope?: string): GlobalDecisionRow[] {
  if (!rows.length) return []
  const source = scope === undefined ? '' : ' AND EXISTS (SELECT 1 FROM local_task_sources WHERE task_id=r.task_id AND source_scope=?)'
  const actual = ctx.tx.all<IndexedDecision & OrdinaryRecoveryCard & { memory_recovery: number }>(
    `SELECT ${DECISION_COLUMNS},d.node_run_id,d.payload_json,${MEMORY_RECOVERY_COLUMN}${DECISION_FROM}
     WHERE d.decision_id IN (${rows.map(() => '?').join(',')})${source}`,
    [...rows.map(row => row.decision_id), ...(scope === undefined ? [] : [scope])],
  )
  const byId = new Map(actual.map(row => [row.decision_id, row]))
  return rows.filter(expected => {
    const row = byId.get(expected.decision_id)
    if (!row) localIndexChanged(params)
    const { node_run_id, payload_json, memory_recovery, ...indexed } = row
    if (digest(decisionRow(indexed, origin)) !== digest(expected)) localIndexChanged(params)
    try {
      return ordinaryDecisionHostStopConfirmed(ctx.tx, { decision_id: row.decision_id, run_id: row.run_id, kind: row.kind,
        node_run_id, payload_json, memory_recovery }, evidence)
    } catch {
      // An unreadable stop record cannot replace the still-valid inbox summary.
      return false
    }
  })
}
