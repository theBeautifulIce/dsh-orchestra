import {safePayload,subject} from './queries/decision-subject.ts'
import type { LocatedRecord, RecordKind } from '../core/operator-records.ts'
import { readOperatorRecords } from './queries/operator-records.ts'
import type { QueryMemo } from './local-legacy-query-cache.ts'
import type { GlobalDecisionRow, GlobalEffectRow, TaskLedgerOrigin } from '../core/local-task-center.ts'
import { matchesTaskLane, type TaskLane, type TaskLaneFilter } from '../core/task-workspace.ts'
import { DECISION_PRIORITY_RANK, priorityRank } from '../core/decision-priority.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { UNVERIFIED_EFFECT_OCCURRED } from '../infra/db/unverified-effects.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import type { ReadCtx } from './queries/read-tx.ts'

export type IndexedTask = { task_id: string; title: string; lane: TaskLane; archived: number; sort_at: string; sort_weight: number; current_run_id: string | null }
export type IndexedTaskRow = IndexedTask & { origin: TaskLedgerOrigin }
export type IndexedDecision = Omit<GlobalDecisionRow, 'origin' | 'workflow_approval' | 'confirm_required' | 'summary_truncated' | 'host_stop_confirmed'> & { workflow_approval: number; confirm_required: number; summary_truncated: number }
export function taskIndexSelect(withTrash = false) {
  const folder = withTrash ? 'CASE WHEN t.deleted_at IS NOT NULL THEN 2 ELSE o.archived END' : 'o.archived'
  return `SELECT o.task_id,t.title,o.lane,${folder} AS archived,o.sort_at,o.sort_weight,t.current_run_id
    FROM task_attention_order o JOIN tasks t USING(task_id)`
}
const TASK_SELECT = taskIndexSelect()
// Only the human-facing subject is projected. Do not leak raw payloads or action tokens into the cross-ledger list.
export const DECISION_COLUMNS = `d.decision_id,d.run_id,r.task_id,t.title,d.kind,d.status,d.created_at,
  substr(${subject},1,500) AS target_summary, COALESCE(length(${subject})>500,0) AS summary_truncated,
  CASE WHEN d.kind='pre_execution' AND d.approver='human' AND json_extract(${safePayload}, '$.node_type')='approval'
    AND EXISTS (SELECT 1 FROM node_runs n WHERE n.node_run_id=d.node_run_id AND n.run_id=d.run_id AND n.node_type='approval') THEN 1 ELSE 0 END AS workflow_approval,
  d.expires_at,d.confirm_required,d.priority`
export const DECISION_FROM = ` FROM human_decision_inbox h JOIN decisions d ON d.decision_id=h.decision_id
  JOIN runs r ON r.run_id=d.run_id JOIN tasks t ON t.task_id=r.task_id`
const DECISION_SELECT = `SELECT ${DECISION_COLUMNS}${DECISION_FROM}`
export const decisionRow = (d: IndexedDecision, origin: TaskLedgerOrigin): GlobalDecisionRow => ({
  ...d, workflow_approval: d.workflow_approval === 1, confirm_required: d.confirm_required === 1,
  summary_truncated: d.summary_truncated === 1, origin,
})

export type PageKind = 'task' | 'decision' | 'effect' | 'record'
export type PageKey = (string | number)[]
export const lanes: TaskLane[] = ['running', 'attention', 'upcoming', 'finished']
export const taskKey = (t: IndexedTaskRow): PageKey => [lanes.indexOf(t.lane), -t.sort_weight, t.sort_at, t.origin.ledger_id, t.task_id]
export const decisionKey = (d: GlobalDecisionRow): PageKey => [-priorityRank(d.priority), d.created_at, d.origin.ledger_id, d.decision_id]
export const effectKey = (e: GlobalEffectRow): PageKey => [e.sort_at, e.origin.ledger_id, e.node_run_id]
export function compareKeys(kind: PageKind, a: PageKey, b: PageKey) {
  for (let i=0; i<a.length; i++) {
    const x=a[i]!, y=b[i]!
    if (x === y) continue
    const order=typeof x==='number' && typeof y==='number' ? x-y : Buffer.compare(Buffer.from(String(x)),Buffer.from(String(y)))
    return (kind==='task' && i===2 || (kind==='effect'||kind==='record') && i===0) ? -order : order
  }
  return 0
}

type Clause = { sql: string; args: unknown[] }
const and = (parts: Clause[]) => ({sql: parts.length ? ' WHERE '+parts.map(p=>'('+p.sql+')').join(' AND ') : '', args: parts.flatMap(p=>p.args)})
const clause = (sql: string,...args: unknown[]): Clause => ({sql,args})
const registered = new WeakSet<Db['raw']>()
function registerReadFunctions(db: Db) {
  if (registered.has(db.raw)) return
  db.raw.function('orchestra_fold', {deterministic:true,directOnly:true}, value=>String(value).toLocaleLowerCase())
  db.raw.function('orchestra_sha256', {deterministic:true,directOnly:true}, value=>sha256Hex(String(value ?? '')))
  registered.add(db.raw)
}
const foldedColumn = (column:string) => `CASE WHEN ${column} GLOB '*[^ -~一-鿿]*' THEN orchestra_fold(${column}) ELSE lower(${column}) END`
function filters(query:string,scope:string|undefined,taskColumn:string): Clause[] {
  const parts:Clause[]=[]
  if (scope) parts.push(clause(`${taskColumn} IN (SELECT task_id FROM local_task_sources WHERE source_scope=?)`,scope))
  if (query) parts.push(clause(`instr(${foldedColumn('t.title')},?) OR instr(${foldedColumn('t.task_id')},?)`,query,query))
  return parts
}
function tieAfter(origin:string,key:PageKey,column:string): Clause {
  const previous=key.at(-2)
  if (origin!==previous) return clause(origin>String(previous)?'1':'0')
  return clause(column+' > ?',key.at(-1))
}

// A sealed ledger keeps its historical schema. Compute its logical digest in
// SQLite in fixed-size blocks without returning an unbounded array of records.
// Order by logical ID so checkpoints, no-op writes and physical row order are immaterial.
function historicalRevision(ctx:ReadCtx,select:string,where:Clause,id:string,fields:string[]) {
  const sql=`SELECT orchestra_sha256(group_concat(block_hash,'' ORDER BY block)) AS revision FROM (
    SELECT block,orchestra_sha256(group_concat(body,char(10) ORDER BY logical_id)) AS block_hash FROM (
      SELECT *, (row_number() OVER (ORDER BY logical_id)-1)/256 AS block FROM (
        SELECT ${id} AS logical_id,json_array(${fields.join(',')}) AS body FROM (${select}${where.sql})
      )
    ) GROUP BY block
  )`
  return ctx.tx.get<{revision:string}>(sql,where.args)!.revision
}

export type ReadPlan = {
  lane?: TaskLaneFilter
  query:string; archived:boolean | 2; limit:number; overview:boolean; tasks:boolean; decisions:boolean; effects:boolean;
  historyFolders?:readonly import('./local-history-task-folders.ts').HistoryTaskFolder[]
  records?:RecordKind; recordAfter?:PageKey; taskAfter?:PageKey; decisionAfter?:PageKey; effectAfter?:PageKey
}
export type LedgerPage = {
  records?:LocatedRecord[]; tasks:IndexedTaskRow[]; decisions:GlobalDecisionRow[]; effects:GlobalEffectRow[];
  counts:Record<TaskLane,number>; pending:number; effectCount:number;
  taskRevision:string; decisionRevision:string; effectRevision:string
}
const prioritySql='CASE d.priority '+Object.entries(DECISION_PRIORITY_RANK).map(([priority,rank])=>`WHEN '${priority}' THEN ${rank}`).join(' ')+' ELSE 0 END'
const taskFields=['task_id','title','lane','archived','sort_at','sort_weight','current_run_id']
const decisionFields=['decision_id','run_id','task_id','title','kind','status','created_at','target_summary','summary_truncated','workflow_approval','expires_at','confirm_required','priority']
const effectFields=['task_id','title','run_id','node_run_id','node_id','status','side_effect_policy','sort_at']
const effectColumns='t.task_id,t.title,n.run_id,n.node_run_id,n.node_id,n.status,n.side_effect_policy,COALESCE(n.started_at,n.created_at) AS sort_at'
const effectFrom=' FROM node_runs n JOIN runs r ON r.run_id=n.run_id JOIN tasks t ON t.task_id=r.task_id'
function indexedSearch(ctx:ReadCtx,query:string,scope?:string):Clause {
  const chars=Array.from(query)
  const long=chars.length>=3
  let gram=query
  if(long){
    // Estimate posting sizes with bounded index probes instead of scanning a
    // common trigram's entire list merely to choose a selective one.
    const last=chars.length-3
    const samples=[...new Set(Array.from({length:Math.min(8,last+1)},(_,i)=>{
      const start=Math.round(last*i/Math.max(1,Math.min(7,last)))
      return chars.slice(start,start+3).join('')
    }))]
    gram=ctx.tx.get<{gram:string}>(`SELECT j.value AS gram FROM json_each(?) j
      ORDER BY (SELECT COUNT(*) FROM (SELECT 1 FROM management_search_grams g WHERE g.gram=j.value LIMIT 64)),j.key LIMIT 1`,[JSON.stringify(samples)])!.gram
  }
  const posting=long ? 'g.gram=?' : 'g.gram>=? AND g.gram<=?'
  const bound=scope ? ' AND EXISTS(SELECT 1 FROM local_task_sources owned WHERE owned.task_id=s.task_id AND owned.source_scope=?)' : ''
  const extended=scope
    ? 'management_search_extended_sources x CROSS JOIN management_search_documents s ON s.doc=x.doc CROSS JOIN tasks t ON t.task_id=s.task_id WHERE x.source_scope=? AND EXISTS(SELECT 1 FROM local_task_sources owned WHERE owned.task_id=s.task_id AND owned.source_scope=x.source_scope)'
    : 'management_search_documents s CROSS JOIN tasks t ON t.task_id=s.task_id WHERE s.needs_fold=1'
  return clause(`SELECT s.task_id FROM management_search_grams g CROSS JOIN management_search_documents s ON s.doc=g.doc
    WHERE ${posting}${bound} AND (instr(s.title_key,?) OR instr(s.id_key,?))
    UNION ALL SELECT s.task_id FROM ${extended} AND (instr(orchestra_fold(t.title),?) OR instr(orchestra_fold(t.task_id),?))`,
    ...(long?[gram]:[gram,gram+String.fromCodePoint(0x10ffff)]),...(scope?[scope]:[]),query,query,...(scope?[scope]:[]),query,query)
}

function readTaskPage(ctx: ReadCtx, origin: TaskLedgerOrigin, plan: ReadPlan, counts: LedgerPage['counts'],
  filters: Clause[], select: string): IndexedTaskRow[] {
  if (!plan.tasks && !plan.overview) return []
  const tasks: IndexedTaskRow[] = []
  for (const [rank, lane] of lanes.entries()) {
    if (!counts[lane] || !matchesTaskLane(lane,plan.lane)) continue
    const limit = plan.overview ? 4 : plan.limit - tasks.length
    if (limit === 0) break
    const parts = [...filters, clause('o.lane=?', lane)]
    const after = plan.taskAfter
    if (after) {
      if (rank < Number(after[0])) continue
      if (rank === after[0]) {
        const tie = tieAfter(origin.ledger_id, after, 'o.task_id')
        const weight = -Number(after[1])
        parts.push(clause(`o.sort_weight < ? OR (o.sort_weight=? AND (o.sort_at < ? OR (o.sort_at=? AND ${tie.sql})))`,
          weight, weight, after[2], after[2], ...tie.args))
      }
    }
    const where = and(parts)
    const rows = ctx.tx.all<IndexedTask>(select + where.sql + ' ORDER BY o.sort_weight DESC,o.sort_at DESC,o.task_id LIMIT ?',
      [...where.args, limit])
    tasks.push(...rows.map(row => ({ ...row, origin })))
  }
  return tasks
}

function decisionAfter(ledger: string, key: PageKey, priorityColumn: string, timeColumn: string, idColumn: string): Clause {
  const tie = tieAfter(ledger, key, idColumn)
  const priority = -Number(key[0])
  return clause(`${priorityColumn} < ? OR (${priorityColumn}=? AND (${timeColumn}>? OR (${timeColumn}=? AND ${tie.sql})))`,
    priority, priority, key[1], key[1], ...tie.args)
}

function folderFilter(plan:ReadPlan) {
  const folder=Number(plan.archived), moved=plan.historyFolders
  if(!moved?.length)return clause('o.archived=?',folder)
  const assigned=moved.filter(row=>row.folder===folder).map(row=>row.task_id)
  return clause('(o.archived=? AND o.task_id NOT IN (SELECT value FROM json_each(?))) OR o.task_id IN (SELECT value FROM json_each(?))',
    folder,JSON.stringify(moved.map(row=>row.task_id)),JSON.stringify(assigned))
}

function indexedLedgerLists(ctx:ReadCtx,origin:TaskLedgerOrigin,scope:string|undefined,plan:ReadPlan,result:LedgerPage) {
  const search=plan.query?indexedSearch(ctx,plan.query,scope):undefined
  const membership=(name:string)=>[
    ...(scope?[clause(name+'.source_scope=?',scope)]:[]),
    ...(search?[clause(`${name}.task_id IN (${search.sql})`,...search.args)]:[])
  ]
  const taskParts=[folderFilter(plan),...membership('o')]
  const scopeOnly=scope?[clause('source_scope=?',scope)]:[]
  const taskCountWhere=and(search?taskParts:[clause('archived=?',Number(plan.archived)),...scopeOnly])
  const counts=ctx.tx.all<{lane:TaskLane;n:number;revision:number}>((search?
    'SELECT o.lane,COUNT(*) AS n,MAX(o.revision) AS revision FROM management_task_versions o':
    'SELECT lane,SUM(n) AS n,MAX(revision) AS revision FROM management_task_totals')+taskCountWhere.sql+' GROUP BY lane',taskCountWhere.args)
  for(const row of counts)result.counts[row.lane]=row.n
  if(!search && plan.historyFolders?.length) {
    // Start with indexed lane totals and adjust only the immutable rows moved by this operator.
    const changes=ctx.tx.all<{lane:TaskLane;delta:number}>(`SELECT o.lane,SUM((json_extract(f.value,'$.folder')=?)-(o.archived=?)) delta
      FROM json_each(?) f CROSS JOIN management_task_versions o ON o.task_id=json_extract(f.value,'$.task_id') GROUP BY o.lane`,
      [Number(plan.archived),Number(plan.archived),JSON.stringify(plan.historyFolders)])
    for(const change of changes)result.counts[change.lane]+=change.delta
  }
  if(plan.tasks&&counts.length)result.taskRevision=sha256Hex(canonicalJson(counts.sort((a,b)=>lanes.indexOf(a.lane)-lanes.indexOf(b.lane))))
  result.tasks = readTaskPage(ctx, origin, plan, result.counts, taskParts,
    'SELECT o.task_id,o.title,o.lane,o.archived,o.sort_at,o.sort_weight,o.current_run_id FROM management_task_versions o')
  const approvalParts = search && plan.decisions && !plan.tasks
    ? [...scopeOnly, clause(`v.task_id IN (${search.sql}) OR instr(lower(v.decision_id),?) OR instr(lower(json_extract(v.body,'$[0]')),?)
        OR instr(lower(json_extract(v.body,'$[6]')),?)`, ...search.args,plan.query,plan.query,plan.query)]
    : membership('v')
  const countWhere=and(search?approvalParts:scopeOnly)
  const count=ctx.tx.get<{n:number;revision:number|null}>((search?
    'SELECT COUNT(*) AS n,MAX(v.revision) AS revision FROM management_decision_versions v':
    'SELECT COALESCE(SUM(n),0) AS n,MAX(revision) AS revision FROM management_decision_totals')+countWhere.sql,countWhere.args)!
  result.pending=count.n
  if(!plan.decisions||!count.n)return result
  result.decisionRevision=String(count.revision)
  if (plan.decisionAfter) approvalParts.push(decisionAfter(origin.ledger_id, plan.decisionAfter, 'v.priority_rank', 'v.created_at', 'v.decision_id'))
  const page=and(approvalParts)
  const keys=ctx.tx.all<{decision_id:string}>('SELECT v.decision_id FROM management_decision_versions v'+page.sql+
    ' ORDER BY v.priority_rank DESC,v.created_at,v.decision_id LIMIT ?',[...page.args,plan.limit])
  // Read the authoritative human inbox and task binding for the chosen IDs.
  // Derived indexes cannot grant access to a decision or its payload.
  if(keys.length){
    const parts=[clause('d.decision_id IN ('+keys.map(()=>'?').join(',')+')',...keys.map(k=>k.decision_id)),...(scope?[clause('EXISTS(SELECT 1 FROM local_task_sources owned WHERE owned.task_id=r.task_id AND owned.source_scope=?)',scope)]:[])]
    const actual=and(parts)
    const rows=ctx.tx.all<IndexedDecision>(DECISION_SELECT+actual.sql+' ORDER BY '+prioritySql+' DESC,d.created_at,d.decision_id',actual.args)
    if(rows.length!==keys.length)throw new OrchError('FORBIDDEN','审批索引与当前来源不一致')
    result.decisions=rows.map(row=>decisionRow(row,origin))
  }
  return result
}

export function collectLedgerPage(db:Db,ctx:ReadCtx,origin:TaskLedgerOrigin,scope:string|undefined,plan:ReadPlan,memo:QueryMemo=(_key,read)=>read()):LedgerPage {
  registerReadFunctions(db)
  const result:LedgerPage={tasks:[],decisions:[],effects:[],counts:{running:0,attention:0,upcoming:0,finished:0},
    pending:0,effectCount:0,taskRevision:'',decisionRevision:'',effectRevision:''}
  if (plan.records) {
    const after=plan.recordAfter
    result.records=readOperatorRecords(ctx,plan.records,scope,origin.ledger_id,plan.query,plan.limit,
      after?{at:String(after[0]),origin:String(after[1]),id:String(after[2])}:undefined).map(row=>({...row,origin}))
    return result
  }
  const ledger=origin.ledger_id
  const memoKey=(kind:string)=>JSON.stringify([kind,scope,plan.query,plan.archived,plan.historyFolders?.reduce((max,row)=>Math.max(max,row.revision),0)])
  if(plan.effects){
    const parts=[...filters(plan.query,scope,'t.task_id'),clause(UNVERIFIED_EFFECT_OCCURRED)]
    const all=and(parts), select='SELECT '+effectColumns+effectFrom
    result.effectCount=ctx.tx.get<{n:number}>('SELECT COUNT(*) AS n'+effectFrom+all.sql,all.args)!.n
    if(!result.effectCount)return result
    result.effectRevision=memo(memoKey('effect-revision'),()=>historicalRevision(ctx,select,all,'node_run_id',effectFields))
    if(plan.effectAfter){
      const key=plan.effectAfter,tie=tieAfter(ledger,key,'n.node_run_id')
      parts.push(clause(`COALESCE(n.started_at,n.created_at) < ? OR (COALESCE(n.started_at,n.created_at)=? AND ${tie.sql})`,key[0],key[0],...tie.args))
    }
    const page=and(parts)
    result.effects=ctx.tx.all<Omit<GlobalEffectRow,'origin'>>(select+page.sql+' ORDER BY sort_at DESC,n.node_run_id LIMIT ?',[...page.args,plan.limit]).map(row=>({...row,origin}))
    return result
  }

  const indexed=Boolean(ctx.tx.get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='management_task_versions'"))
  if(indexed)return indexedLedgerLists(ctx,origin,scope,plan,result)
  // Old sealed files have no search index. Resolve a selective title once;
  // subsequent counts, approvals and page queries can seek by primary key.
  const terms=filters(plan.query,scope,'t.task_id')
  const matches=plan.query?memo(memoKey('legacy-ids'),()=>{
    const where=and(terms)
    const found=ctx.tx.all<{task_id:string}>('SELECT t.task_id FROM tasks t'+where.sql+' LIMIT 65',where.args)
    return found.length<=64?found.map(row=>row.task_id):undefined
  }):undefined
  const searchApprovals = Boolean(plan.query && plan.decisions && !plan.tasks)
  if(matches && !matches.length && !searchApprovals)return result
  const member=(id:string)=>matches?[clause(id+' IN ('+matches.map(()=>'?').join(',')+')',...matches)]:filters(plan.query,scope,id)
  const taskParts=[folderFilter(plan),...member('o.task_id')]
  const allTasks=and(taskParts)
  const counts=memo(memoKey('legacy-lanes'),()=>ctx.tx.all<{lane:TaskLane;n:number;revision:number}>(`SELECT o.lane,COUNT(*) AS n,0 AS revision
    FROM task_attention_order o ${plan.query&&!matches?'JOIN tasks t USING(task_id)':''}
    ${allTasks.sql} GROUP BY o.lane`,allTasks.args))
  for(const row of counts) result.counts[row.lane]=row.n
  if(plan.tasks && counts.length) result.taskRevision=memo(memoKey('legacy-task-revision'),()=>historicalRevision(ctx,TASK_SELECT,allTasks,'task_id',taskFields))
  result.tasks = readTaskPage(ctx, origin, plan, result.counts, taskParts, TASK_SELECT)

  const decParts=searchApprovals
    ? [...filters('',scope,'r.task_id'),clause(`instr(${foldedColumn('t.title')},?) OR instr(${foldedColumn('t.task_id')},?)
        OR instr(lower(d.decision_id),?) OR instr(lower(d.run_id),?) OR instr(lower(substr(${subject},1,500)),?)`,
        plan.query,plan.query,plan.query,plan.query,plan.query)]
    : member('r.task_id')
  const allDec=and(decParts)
  const dec=memo(memoKey(searchApprovals?'legacy-pending-subject':'legacy-pending'),()=>ctx.tx.get<{n:number;revision:number|null}>(`SELECT COUNT(*) AS n,0 AS revision
    FROM human_decision_inbox h JOIN decisions d ON d.decision_id=h.decision_id JOIN runs r ON r.run_id=d.run_id ${searchApprovals||plan.query&&!matches?'JOIN tasks t USING(task_id)':''}
    ${allDec.sql}`,allDec.args)!)
  result.pending=dec.n
  if(plan.decisions && dec.n){
    result.decisionRevision=memo(memoKey(searchApprovals?'legacy-decision-subject-revision':'legacy-decision-revision'),()=>historicalRevision(ctx,DECISION_SELECT,allDec,'decision_id',decisionFields))
    if (plan.decisionAfter) decParts.push(decisionAfter(ledger, plan.decisionAfter, '('+prioritySql+')', 'd.created_at', 'd.decision_id'))
    const page=and(decParts)
    result.decisions=ctx.tx.all<IndexedDecision>(DECISION_SELECT+page.sql+' ORDER BY '+prioritySql+' DESC,d.created_at,d.decision_id LIMIT ?',
      [...page.args,plan.limit]).map(row=>decisionRow(row,origin))
  }
  return result
}
