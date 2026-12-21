import { approvedOutputFiles } from '../rework-manifest.ts'
import { transferFor, deliveryCheck } from './trace-review.ts'
import { verifiedReceipts, type Receipt } from './verified-receipts.ts'
import { runQueue } from './run-queue.ts'
import { repairAllowance } from '../rework-budget.ts'
import { OrchError } from '../../core/errors.ts'
import { workLanes, type WorkLane, traceSize, traceSections, traceGroupSize, type RunTrace, type TraceFile, type TraceRef, type TraceQuery, type TraceSection } from '../../core/run-trace.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { intParam, stringParam } from '../http-query-params.ts'
import { readRunBinding, pinnedRunTopology } from '../run-topology.ts'
import { runtimeEdges } from '../rework-edges.ts'
import { traceModels, readNodeAssignees, readRunNodeDisplay, readTraceNodes, type NodeRunView } from './nodes.ts'
import { handoffReceipts, pendingHandoffs, revisionHandoffs } from './handoff.ts'
import { returnDigest, type TraceIdentity } from './return-digest.ts'
import { withReadTx, type ReadCtx } from './read-tx.ts'

const maxNodes = 8000, maxRefs = 24000
const invalid = () => new OrchError('PAYLOAD_SCHEMA_INVALID', '步骤检索范围无效')
const missing = () => new OrchError('NOT_FOUND', '此运行中没有对应的步骤或执行记录')
const tooLarge = () => new OrchError('RANGE_TOO_LARGE', '交接记录超出单次核对范围')
type Row = {
  node_run_id: string; node_id: string; node_type: string; run_id: string; status: string; attempt: number; action_generation:number
  executor_session_id: string | null; replacement_node_run_id: string | null; captured: number; rework: number; skipped: number; cancel_requested_at: string | null
}

export function traceParams(url: URL): TraceQuery {
  const run_id = stringParam(url, 'run_id'), node_run_id = stringParam(url, 'node_run_id')
  const query = stringParam(url, 'query', 100)?.trim() || undefined
  const section = stringParam(url, 'section', 20)
  const lane = stringParam(url,'lane',16)
  const work_page = url.searchParams.has('work_page') ? intParam(url,'work_page',0) : undefined
  if (lane!==undefined && !Object.hasOwn(workLanes,lane) || work_page!==undefined && !lane) throw invalid()
  const step = url.searchParams.has('step') ? intParam(url, 'step', 0) : undefined
  const page = intParam(url, 'page', 1), match = intParam(url, 'match', 1)
  if (!run_id || [step, page, match, work_page].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 1)) ||
    (section !== undefined && !Object.hasOwn(traceSections, section)) || [node_run_id, query, step].filter(Boolean).length > 1) throw invalid()
  const map = stringParam(url, 'map', 8)
  if (map !== undefined && map !== 'full' && map !== 'models') throw invalid()
  return { ...(map && { map }), run_id, node_run_id, step, query, match, lane:lane as WorkLane|undefined, work_page, since:stringParam(url,'since',96), section: section as TraceSection | undefined, page }
}

function bucket<T>(map: Map<string,T[]>, key: string, value: T) {
  const entries = map.get(key)
  if (entries) entries.push(value)
  else map.set(key, [value])
}

/** Bounded, read-only impact evidence. Never authorizes dispatch, a new attempt or a rework plan. */
export function readRunTrace(db: Db, q: TraceQuery, waiting?: (id: string) => boolean, identity?:TraceIdentity) {
  return withReadTx(db,ctx=>readRunTraceInTx(ctx,q,waiting,identity))
}
export function readRunTraceInTx(ctx:ReadCtx,q:TraceQuery,waiting?: (id:string)=>boolean,identity?:TraceIdentity,window?:import('./handoff.ts').ReceiptWindow){
    const run=q.run_id
    const tx = ctx.tx
    const task = tx.get<{ task_id: string }>('SELECT task_id FROM runs WHERE run_id=?', [run])
    if (!task) throw missing()
    const rows = tx.all<Row>(`SELECT n.node_run_id,n.node_id,n.node_type,n.run_id,n.status,n.attempt,n.action_generation,n.executor_session_id,
      n.replacement_node_run_id,n.cancel_requested_at,
      CASE WHEN n.status='superseded' THEN EXISTS(SELECT 1 FROM node_run_events e WHERE e.node_run_id=n.node_run_id
        AND e.type='branch.skipped') ELSE 0 END AS skipped,EXISTS(SELECT 1 FROM input_snapshots s WHERE s.consumer_node_run_id=n.node_run_id
        AND s.consumer_attempt=n.attempt) AS captured,
      EXISTS(SELECT 1 FROM rework_attempts w WHERE w.new_node_run_id=n.node_run_id) AS rework
      FROM node_runs n WHERE run_id=? ORDER BY seq,attempt,node_run_id LIMIT ?`, [run, maxNodes + 1])
    if (rows.length > maxNodes) throw tooLarge()
    const histories = new Map<string, Row[]>()
    const byId = new Map(rows.map(r => [r.node_run_id, r]))
    for (const r of rows) bucket(histories, r.node_id, r)
    const latest = new Map<string, Row>()
    for (const [key, history] of histories) {
      const current = history.findLast(r => !r.replacement_node_run_id)
      if (!current) throw missing()
      latest.set(key, current)
    }
    const order = [...latest.values()]
    const rank = new Map(order.map((n, i) => [n.node_id, i + 1]))
    const { nodes } = readRunNodeDisplay(tx, run)
    const getRole = readNodeAssignees(tx, run)
    const names = new Map<string,string>()
    const actor = (n: Row) => {
      const cached = names.get(n.node_run_id)
      if (cached) return cached
      const who = getRole(n)
      const name = n.node_type === 'approval' ? '用户' : n.node_type !== 'agent' ? '流程控制'
        : who?.kind === 'role' ? who.name : who?.kind === 'default' ? '默认执行者' : '角色未记录'
      names.set(n.node_run_id, name)
      return name
    }
    const title = (n: Row) => nodes.get(n.node_id)?.title || '步骤 ' + rank.get(n.node_id)
    const key = q.query?.toLowerCase()
    const matches = !key ? [] : order.filter(n => [n.node_id,title(n),actor(n)].some(x => x.toLowerCase().includes(key)))
    const match = matches.length ? ((q.match ?? 1) - 1) % matches.length + 1 : 0
    const selected = q.node_run_id ? byId.get(q.node_run_id) : q.step ? order[q.step - 1] : key ? matches[match - 1]
      : order.find(n => ['blocked_pre','blocked_post','startup_unknown','indeterminate_side_effect','paused_bridge_missing'].includes(n.status))
        ?? order.find(n => ['started','verifying','dispatched','leased'].includes(n.status))
        ?? order.find(n => n.status !== 'done' && n.status !== 'superseded') ?? order[0]
    if (!selected) throw missing()
    const step = rank.get(selected.node_id)!
    const start = Math.floor((step - 1) / traceSize) * traceSize
    const ids = new Set(order.slice(start, start + traceSize).map(r => r.node_run_id))
    ids.add(selected.node_run_id)
    const items = readTraceNodes(ctx, run, [...ids], waiting)
    if (items.length !== ids.size) throw missing()
    const ref = (n: Row, evidence: TraceRef['evidence'], file?: TraceFile): TraceRef => ({
      id: n.node_run_id, step: rank.get(n.node_id)!, title: title(n), actor: actor(n), attempt: n.attempt,
      status: n.skipped ? 'skipped' : n.status === 'superseded' && n.cancel_requested_at && !n.replacement_node_run_id ? 'cancelled' : n.status, evidence, ...(file && { file }),
    })
    const binding = readRunBinding(tx, run)
    const topology = binding?.definition_json ? pinnedRunTopology(binding) : null
    const edges = runtimeEdges(tx, run, topology?.edges ?? [])
    const links: Record<TraceSection, TraceRef[]> = { upstream: [], downstream: [], inputs: [], outputs: [], impact: [], attempts: [] }
    const forward = new Map<string, string[]>()
    let incomplete = false
    for (const edge of edges) {
      const a = latest.get(edge.from), b = latest.get(edge.to)
      if (!a || !b) { incomplete = true; continue }
      if (edge.to === selected.node_id) links.upstream.push(ref(a, 'dependency'))
      if (edge.from === selected.node_id) links.downstream.push(ref(b, 'dependency'))
      bucket(forward, edge.from, edge.to)
    }
    const incompleteEdges = incomplete || !topology
    const history = histories.get(selected.node_id)!
    links.attempts = history.map(r => ref(r, 'history'))
    const now = Date.now()
    const files = tx.all<Omit<TraceFile,'expired'> & { source: string }>(`SELECT a.artifact_id,a.run_id,a.sha256,a.retain_until,
      c.file_name,c.node_run_id AS source FROM artifacts a JOIN artifact_contents c USING(artifact_id)
      JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.run_id=a.run_id
      WHERE a.run_id=? ORDER BY a.created_at,a.artifact_id LIMIT ?`, [run, maxRefs + 1])
    if (files.length > maxRefs) throw tooLarge()
    const catalog = new Map<string, { source: string; file: TraceFile }>()
    for (const { source, ...data } of files) {
      const file = { ...data, expired: data.retain_until !== null && !(Date.parse(data.retain_until) > now) }
      catalog.set(file.artifact_id, { source, file })
      if (source === selected.node_run_id) links.outputs.push(ref(selected, 'output', file))
    }
    const saved = tx.all<{ target: string; source: string; artifact_id: string; artifact_hash: string; consumer_attempt: number }>(
      `SELECT c.consumer_node_run_id AS target,c.upstream_node_run_id AS source,c.artifact_id,c.artifact_hash,c.consumer_attempt
        FROM artifact_consumptions c JOIN node_runs n ON n.node_run_id=c.consumer_node_run_id
        WHERE n.run_id=? ORDER BY n.seq,n.attempt,c.artifact_id LIMIT ?`, [run, maxRefs + 1])
    if (saved.length > maxRefs) throw tooLarge()
    const consumed = new Map<string, { target: Row; file: TraceFile }[]>()
    for (const r of saved) {
      const target = byId.get(r.target), source = byId.get(r.source), found = catalog.get(r.artifact_id)
      if (!source || !target || !target.captured || target.attempt !== r.consumer_attempt ||
        !found || found.source !== r.source || found.file.sha256 !== r.artifact_hash) {
        incomplete = true
        continue
      }
      if (target === selected) links.inputs.push(ref(source, 'input', found.file))
      bucket(consumed, r.source, { target, file: found.file })
    }
    const revisions=revisionHandoffs(tx,selected,catalog)
    incomplete ||= revisions.incomplete
    for(const r of revisions.links){
      const from=byId.get(r.source),to=byId.get(r.target)
      if(!from||!to){incomplete=true;continue}
      if(to===selected)links.inputs.push({...ref(from,'input',r.file),revision:r.revision})
      if(from===selected)links.impact.push({...ref(to,'consumed',r.file),revision:r.revision})
    }
    const seen = new Set([selected.node_run_id]), work = [selected]
    for (const entry of work) {
      for (const link of consumed.get(entry.node_run_id) ?? []) {
        const direct = entry === selected
        if (direct) links.impact.push(ref(link.target, 'consumed', link.file))
        if (seen.has(link.target.node_run_id)) continue
        if (!direct) links.impact.push(ref(link.target, 'indirect'))
        seen.add(link.target.node_run_id)
        work.push(link.target)
      }
    }
    const frontier = new Set(work.map(n => n.node_id))
    for (const id of frontier) {
      for (const to of forward.get(id) ?? []) {
        if (frontier.has(to)) continue
        frontier.add(to)
        const n = latest.get(to)!
        if (!seen.has(n.node_run_id)) links.impact.push(ref(n, n.status === 'queued' || n.captured ? 'dependency' : 'unknown'))
      }
    }
    const section = q.section ?? (links.inputs.length ? 'inputs' : links.upstream.length ? 'upstream' :
      links.impact.length ? 'impact' : links.outputs.length ? 'outputs' : 'downstream')
    const counts = Object.fromEntries(Object.entries(links).map(([key, list]) => [key, list.length])) as RunTrace<NodeRunView>['counts']
    const page = Math.min(q.page ?? 1, Math.max(1, Math.ceil(counts[section] / traceGroupSize)))
    const index = history.indexOf(selected)
    const data: RunTrace<NodeRunView> = {
      task_id: task.task_id, run_id: run, start: start + 1, step, total: order.length, selected: selected.node_run_id,
      completed: order.filter(r => r.status === 'done').length, items, topology: !!topology,
      input_recorded: !!selected.captured, incomplete, returned: !!selected.rework,
      matches: matches.length, match, section, page, counts, links: links[section].slice((page - 1) * traceGroupSize, page * traceGroupSize),
      current: latest.get(selected.node_id)!.node_run_id, prior: history[index - 1]?.node_run_id, later: history[index + 1]?.node_run_id,
    }
    if(binding?.status==='running' && !binding.cancel_requested_at)
      data.work=runQueue(tx,q,order,actor,title,waiting)
    data.handoff={actor:actor(selected),pending:pendingHandoffs(tx,selected),current:data.selected===data.current,
      ...(section==='impact'&&selected.node_type==='agent'&&{repair:repairAllowance(tx,run,selected.node_run_id)})}
    if(identity){
      const verify=verifiedReceipts(tx,identity.secret),cache=new Map<string,Receipt[]>()
      const read=(id:string)=>{
        if(!cache.has(id))cache.set(id,verify(id))
        return cache.get(id)!
      }
      const check=(refs:TraceRef[])=>handoffReceipts(tx,identity.secret,refs,selected,byId,read,window)
      check(data.links)
      data.transfer=transferFor(selected,read)
      data.digest=returnDigest(tx,identity,task.task_id,run,q.since,id=>{
        const row=byId.get(id)
        return row?{id,step:rank.get(row.node_id)!,title:title(row),actor:actor(row)}:undefined
      })
      if(identity.actor&&data.handoff.current&&topology){
        const pending=(id:string)=>id===selected.node_run_id?data.handoff!.pending>0:pendingHandoffs(tx,byId.get(id)!)>0
        let outputs:TraceRef[]
        try{ outputs=approvedOutputFiles(tx,selected.node_run_id,links.outputs,r=>r.file!) }
        catch(error){
          if(!(error instanceof OrchError && error.code==='CONFIRMATION_MISMATCH'))throw error
          data.incomplete=true
          outputs=[]
        }
        data.delivery=deliveryCheck({secret:identity.secret,scope:data.digest.scope,step,source:selected,nodes:byId,
          outputs,downstream:links.downstream,impact:links.impact,pending,incomplete,
          active:binding?.status==='running'&&!binding.cancel_requested_at},check)
      }
    }
    if (q.map === 'full' || q.map === 'models') {
      const models = q.map==='models' ? traceModels(ctx,order.filter(n=>n.node_type==='agent')) : undefined
      if (edges.length > maxRefs) throw tooLarge()
      // Candidates only. A row is never evidence of a decision until its chain verifies.
      const candidates = new Set(tx.all<{node_run_id:string}>(`SELECT DISTINCT n.node_run_id
        FROM node_runs n JOIN node_run_events e USING(node_run_id) WHERE n.run_id=?
        AND e.type IN ('approval.native_review','executor.progress_review','rework.brain_review')`,[run])
        .map(row => row.node_run_id))
      const verify = identity && verifiedReceipts(tx, identity.secret)
      data.map = {
        partial: incompleteEdges,
        steps: order.map(n => {
          const { id, title, actor, status, attempt } = ref(n, 'dependency')
          const transfer = verify && candidates.has(id) ? transferFor(n, verify) : undefined
          const versions=histories.get(n.node_id)!
          const priorId=versions[versions.indexOf(n)-1]?.node_run_id
          return { id, title, actor, status, attempt, ...(q.map==='full'&&priorId&&{priorId}),
            ...(!n.rework&&versions.some(v=>v.rework)&&{reworked:true}),agent:n.node_type==='agent', ...(models?.has(id)&&{model:models.get(id)}), ...(n.rework && {revision:true}), ...(transfer && {transfer}) }
        }),
        edges: edges.flatMap<[number,number]>(edge => {
          const from = rank.get(edge.from), to = rank.get(edge.to)
          return from && to ? [[from,to]] : []
        }),
      }
    }
    return { as_of_seq: ctx.as_of_seq, data }
}
