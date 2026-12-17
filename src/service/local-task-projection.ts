import { historyFolderRevision,readHistoryFolders } from './local-history-task-folders.ts'
import { hasTaskControls } from './queries/tasks.ts'
import {readOperatorPage} from './queries/operator-records.ts'
import type { LocatedRecord, RecordKind } from '../core/operator-records.ts'
import type { createLegacyQueryCache, QueryMemo } from './local-legacy-query-cache.ts'
import { localProfileActivation,profileActivationPresent,profilePublicOrigin,profileReadSources,withAuthorizedProfileReader } from './local-profile-reads.ts'
import { withLegacyTaskLedger } from './engine-v2-cutover.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { performance } from 'node:perf_hooks'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { GlobalEffectRow, GlobalDecisionRow, GlobalTaskView, TaskLedgerOrigin } from '../core/local-task-center.ts'
import type { TaskLane } from '../core/task-workspace.ts'
import { authorizeLedger, legacyOrigins, listLedgerIds, publicOrigin, sourceState,
  type LedgerOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { CURSOR_TTL_MS } from './queries/cursor.ts'
import { MEMORY_RECOVERY_COLUMN, ordinaryDecisionHostStopConfirmed } from './decision/choices.ts'
import type { OrdinaryRecoveryCard } from './decision/ordinary-recovery.ts'

import { collectLedgerPage, type LedgerPage, compareKeys, taskKey, decisionKey, effectKey, lanes,
  decisionRow, taskIndexSelect, DECISION_COLUMNS, DECISION_FROM, type IndexedTask, type IndexedTaskRow, type IndexedDecision,
  type PageKey, type PageKind } from './local-management-queries.ts'

export type LocalIndexParams = { lane?:import('../core/task-workspace.ts').TaskLaneFilter; records?:RecordKind; query?: string; workspace?: string; archived?: boolean | 2; cursor?: string; decisionCursor?: string; limit?: number; view?: GlobalTaskView; viewOnly?: boolean }
export type { IndexedTask, IndexedTaskRow } from './local-management-queries.ts'

const SCAN_BUDGET_MS = 15000
const folded = (s: string) => s.trim().toLocaleLowerCase()
const digest = (value: unknown) => sha256Hex(canonicalJson(value))
export function normalizeIndexParams(params: LocalIndexParams) {
  if (params.view === 'overview' && (params.query || params.workspace || params.archived || params.cursor || params.decisionCursor))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '全局总览不接受列表筛选或分页游标')
  const limit = params.limit ?? 20
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20 || (params.query?.length ?? 0) > 1024 || (params.workspace?.length ?? 0) > 256)
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '任务索引筛选或分页大小无效')
  return { query: folded(params.query ?? ''), workspace: params.workspace ?? '', archived: params.archived === 2 ? 2 as const : Boolean(params.archived), limit }
}

type Cursor = {revision:string; after:PageKey}
function readCursor(raw:string|undefined,kind:PageKind,filter:string,now:number):Cursor|undefined {
  if(!raw)return
  const expired=()=>new OrchError('CURSOR_EXPIRED','任务索引已变化或游标过期，请刷新后继续')
  let v:unknown
  try{
    if(raw.length>2048||!/^[A-Za-z0-9_-]+$/u.test(raw))throw expired()
    v=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'))
  }catch{throw expired()}
  if(!Array.isArray(v)||v.length!==6||v[0]!==3||typeof v[3]!=='string'||!/^[0-9a-f]{64}$/.test(v[3])
    || !Number.isSafeInteger(v[5])||v[5]>now||now-v[5]>CURSOR_TTL_MS)throw expired()
  if(v[1]!==kind||v[2]!==filter)throw new OrchError('CURSOR_FILTER_MISMATCH','任务索引筛选已改变，请返回第一页')
  const key:unknown=v[4], numbers=kind==='task'?2:kind==='decision'?1:0
  if(!Array.isArray(key)||key.length!==numbers+3||key.some((value,i)=>i<numbers?!Number.isSafeInteger(value):typeof value!=='string'||value.length>512))
    throw expired()
  return {revision:v[3],after:key}
}
const encode=(kind:PageKind,filter:string,revision:string,key:PageKey,now:number)=>
  Buffer.from(JSON.stringify([3,kind,filter,revision,key,now])).toString('base64url')

export function localIndexChanged(params: LocalIndexParams): never {
  throw new OrchError(params.cursor || params.decisionCursor ? 'CURSOR_EXPIRED' : 'SERVICE_UNAVAILABLE', '任务索引在读取期间发生变化，请刷新后继续')
}

/** Each authorized ledger returns its counts and at most one page of candidates.
 * The cross-ledger merge retains a single page. Source identity and permissions
 * are rechecked before any page or continuation is released. */
export async function scanLocalTaskProjection(directory:string,registry:LocalRegistry,human:string,master:string,
  params:LocalIndexParams,signal?:AbortSignal,profile?:LocalProfileAuthority,cache?:ReturnType<typeof createLegacyQueryCache>) {
  const now=Date.now(),started=performance.now(),filter=normalizeIndexParams(params)
  const check=()=>{
    signal?.throwIfAborted()
    if(performance.now()-started>SCAN_BUDGET_MS)throw new OrchError('QUERY_TIMEOUT','任务索引超过读取时限，请按工作区筛选后重试')
  }
  check()
  const baseFilter={query:filter.query,workspace:filter.workspace,limit:filter.limit}
  const filters={task:digest({...baseFilter,archived:filter.archived,...(params.lane && { lane:params.lane })}),decision:digest(params.view==='decisions'&&filter.query?{...baseFilter,subjects:true}:baseFilter),effect:digest(filter),record:digest({...filter,kind:params.records??null})}
  const effectView=params.view==='effects',overview=params.view==='overview'
  const recordCursor=params.records?readCursor(params.cursor,'record',filters.record,now):undefined
  const taskCursor=effectView||params.records?undefined:readCursor(params.cursor,'task',filters.task,now)
  const decisionCursor=readCursor(params.decisionCursor,'decision',filters.decision,now)
  const effectCursor=effectView?readCursor(params.cursor,'effect',filters.effect,now):undefined
  const plan={...filter,lane:params.lane,records:params.records,recordAfter:recordCursor?.after,limit:filter.limit+1,overview,effects:effectView,
    tasks:!effectView&&!overview&&(params.view!=='decisions'||Boolean(taskCursor)),
    decisions:!effectView&&!overview&&(!params.viewOnly||params.view==='decisions'||Boolean(decisionCursor)),
    taskAfter:taskCursor?.after,decisionAfter:decisionCursor?.after,effectAfter:effectCursor?.after}
  const ids=listLedgerIds(directory),legacy=legacyOrigins(registry,human,ids)
  const activation=profile?localProfileActivation(directory,profile,master):undefined
  const activeProfile=Boolean(activation)
  const observed:{origin:LedgerOrigin;state:TaskLedgerOrigin['source_state']}[]=[]
  const unavailable=new Set<string>(),profileKeys=new Set<string>()
  const library=profile&&activeProfile&&!plan.records&&!plan.effects&&(plan.tasks||plan.overview)
    ? withAuthorizedProfileReader(directory,profile,master,(_db,ctx)=>readHistoryFolders(ctx.tx,filter.workspace)) : undefined
  let profileRead=false, pending=0
  const counts:Record<TaskLane,number>={running:0,attention:0,upcoming:0,finished:0}
  const tasks:IndexedTaskRow[]=[],decisions:GlobalDecisionRow[]=[],effects:GlobalEffectRow[]=[]
  const records:LocatedRecord[]=[]
  const recordKey=(row:LocatedRecord):PageKey=>[row.at,row.origin.ledger_id,row.id]
  const checks:Record<PageKind,unknown[][]>={task:[],decision:[],effect:[],record:[]}
  function merge(origin:TaskLedgerOrigin,part:LedgerPage) {
    if(part.records){
      checks.record.push([origin])
      records.push(...part.records)
      records.sort((a,b)=>compareKeys('record',recordKey(a),recordKey(b)))
      if(records.length>plan.limit)records.length=plan.limit
      return
    }
    for(const lane of lanes)counts[lane]+=part.counts[lane]
    pending+=part.pending
    if(part.taskRevision)checks.task.push([origin,part.taskRevision])
    if(part.pending&&plan.decisions)checks.decision.push([origin,part.pending,part.decisionRevision])
    if(part.effectCount)checks.effect.push([origin,part.effectCount,part.effectRevision])
    tasks.push(...part.tasks);tasks.sort((a,b)=>compareKeys('task',taskKey(a),taskKey(b)))
    if(overview){
      const taken=new Map<TaskLane,number>()
      for(let i=0;i<tasks.length;){
        const lane=tasks[i]!.lane,n=taken.get(lane)??0
        if(n>=4){tasks.splice(i,1);continue}
        taken.set(lane,n+1);i++
      }
    }else if(tasks.length>plan.limit)tasks.length=plan.limit
    decisions.push(...part.decisions);decisions.sort((a,b)=>compareKeys('decision',decisionKey(a),decisionKey(b)))
    if(decisions.length>plan.limit)decisions.length=plan.limit
    effects.push(...part.effects);effects.sort((a,b)=>compareKeys('effect',effectKey(a),effectKey(b)))
    if(effects.length>plan.limit)effects.length=plan.limit
  }
  const fileable = new Set(activation?.backups.map(b=>b.ledger_id))
  for(const id of activation?.settlementIds??[])fileable.delete(id)
  for(const item of activation?.archives??[])if(item.code==='SOURCE_UNAUTHORIZED')fileable.delete(item.ledger_id)
  let i=0
  for(const id of [...ids].sort()){
    check()
    if(++i%16===0){await new Promise<void>(resolve=>setImmediate(resolve));check()}
    try{
      const read=withLegacyTaskLedger(directory,id,activation,master,db=>{
        const snapshot=(memo?:QueryMemo)=>withReadTxOnReader(db,ctx=>{
          const {origin,state}=authorizeLedger(db,id,master,registry,human,legacy.get(id))
          const ref={...publicOrigin(origin,state),...(activeProfile&&!activation?.settlementIds?.includes(id)&&{read_only:true})}
          const moved=fileable.has(id)?library?.folders.get(id):undefined
          const part=!filter.workspace||filter.workspace===origin.workspaceId ? collectLedgerPage(db,ctx,ref,undefined,
            moved?{...plan,historyFolders:[...moved.values()]}:plan,memo) : undefined
          return {origin,state,ref,part}
        })
        return cache?cache.read(db.file,snapshot,()=>localIndexChanged(params)):snapshot()
      })
      observed.push({origin:read.origin,state:read.state})
      if(read.part){
        if(plan.tasks && library?.folders.has(id) && fileable.has(id))
          checks.task.push([id,[...library.folders.get(id)!.values()].reduce((max,row)=>Math.max(max,row.revision),0)])
        merge(read.ref,read.part)
      }
    }catch(error){
      if(error instanceof OrchError&&['CURSOR_EXPIRED','RANGE_TOO_LARGE'].includes(error.code))throw error
      if(!(error instanceof OrchError&&error.code==='FORBIDDEN'&&activation?.archives?.some(n=>n.ledger_id===id&&n.code==='SOURCE_UNAUTHORIZED')))unavailable.add(id)
    }
  }
  if(profile&&activeProfile){
    check()
    try{
      const read=withAuthorizedProfileReader(directory,profile,master,(db,ctx)=>{
        const sources=profileReadSources(ctx,profile,registry)
        const pages:{ref:TaskLedgerOrigin;part:LedgerPage}[]=[]
        const recordSources=new Map<string,string>(),refs=new Map<string,TaskLedgerOrigin>()
        for(const [id,{origin,state}] of sources){
          if(ids.has(id))throw new OrchError('FORBIDDEN','新旧账本索引身份冲突')
          if(filter.workspace&&filter.workspace!==origin.workspaceId)continue
          const ref=profilePublicOrigin(profile,origin,state)
          if(plan.records){recordSources.set(origin.identity,ref.ledger_id);refs.set(ref.ledger_id,ref);continue}
          pages.push({ref,part:collectLedgerPage(db,ctx,ref,origin.identity,plan)})
        }
        const located:LocatedRecord[]=[]
        if(plan.records){
          const after=plan.recordAfter
          const entries=readOperatorPage(ctx,plan.records,{sources:recordSources},plan.query,plan.limit,
            after?{at:String(after[0]),origin:String(after[1]),id:String(after[2])}:undefined)
          for(const entry of entries)located.push({...entry.record,origin:refs.get(entry.origin)!})
        }
        return {sources,pages,located,refs}
      })
      for(const [id,entry] of read.sources){profileKeys.add(id);observed.push(entry)}
      for(const page of read.pages)merge(page.ref,page.part)
      if(plan.records){
        for(const ref of read.refs.values())checks.record.push([ref])
        records.push(...read.located)
        records.sort((a,b)=>compareKeys('record',recordKey(a),recordKey(b)))
        if(records.length>plan.limit)records.length=plan.limit
      }
      profileRead=true
    }catch(error){
      if(error instanceof OrchError&&['FORBIDDEN','RANGE_TOO_LARGE'].includes(error.code))throw error
      unavailable.add(profile.identity)
    }
  }
  const assertCurrent=()=>{
    check()
    if(profile&&profileActivationPresent(directory,profile,master)!==activeProfile)localIndexChanged(params)
    if(library?.supported&&profile&&withAuthorizedProfileReader(directory,profile,master,(_db,ctx)=>
      historyFolderRevision(ctx.tx,filter.workspace))!==library.revision)localIndexChanged(params)
    for(const {origin,state} of observed)if(sourceState(origin,registry,human)!==state)localIndexChanged(params)
  }
  const unavailableIds=[...unavailable].sort()
  function continuation<T>(kind:PageKind,rows:T[],cursor:Cursor|undefined,key:(row:T)=>PageKey) {
    const revision=digest([unavailableIds,checks[kind]])
    if(cursor&&revision!==cursor.revision)localIndexChanged(params)
    return rows.length>filter.limit?encode(kind,filters[kind],revision,key(rows[filter.limit-1]!),now):null
  }
  const next=params.records?continuation('record',records,recordCursor,recordKey):effectView?continuation('effect',effects,effectCursor,effectKey):
    plan.tasks?continuation('task',tasks,taskCursor,taskKey):null
  const nextDecision=plan.decisions?continuation('decision',decisions,decisionCursor,decisionKey):null
  assertCurrent()
  return { ...(params.records&&{records:records.slice(0,filter.limit)}),now,legacy,profileKeys,activeProfile,activation,library,fileable,assertCurrent,checkBudget:check,lane_counts:counts,
    total:Object.values(counts).reduce((a,b)=>a+b,0),pending_decisions:pending,
    workspaces:registry.list().map(w=>({id:w.id,label:w.path.split(/[\\/]/).filter(Boolean).at(-1)??w.id})),
    ledger_count:observed.length-profileKeys.size+Number(profileRead),unavailable_ledgers:unavailable.size,
    page:overview?tasks:tasks.slice(0,filter.limit),decisions:decisions.slice(0,filter.limit),next_cursor:next,
    decision_next_cursor:nextDecision,...(effectView&&{effects:effects.slice(0,filter.limit)})}
}

/** Page hydration must read the exact indexed rows in the same snapshot used for
 * details. A disappeared/reordered row must not advance an offset past it. */
export function assertIndexedTaskRows(ctx: ReadCtx, rows: readonly IndexedTaskRow[], origin: TaskLedgerOrigin, params: LocalIndexParams) {
  if (!rows.length) return
  const select = taskIndexSelect(hasTaskControls(ctx.tx))
  const actual = ctx.tx.all<IndexedTask>(select + ` WHERE o.task_id IN (${rows.map(()=>'?').join(',')})`, rows.map(row=>row.task_id))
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
