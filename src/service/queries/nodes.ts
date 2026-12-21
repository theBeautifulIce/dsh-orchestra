import { isTerminal } from '../../core/state-machine.ts'
import { terminalNodeSql } from '../../infra/db/terminal-status.ts'
import { OrchError } from '../../core/errors.ts'
import { MODEL_COMPLEXITIES, readModelUse, validModelEffort, type ModelAssignment } from '../../executor/model-routing.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts'
import { withReadTx, type ReadCtx, type ReadTx } from './read-tx.ts'
import type { EffectVerdict } from '../../executor/tools.ts'
import { dependencyReadiness, pinnedRunTopology, readRunBinding, runPredecessors } from '../run-readiness.ts'
import { reworkBlocksNode } from '../rework-runtime.ts'
import { flowDevelopmentFact, flowFocus, flowShowsBlockReason, type FlowStep } from '../../core/task-flow-summary.ts'
import { isProfileLedger } from '../local-profile-authority.ts'
import { localBoundSource } from '../local-task-authority.ts'
import { readApprovedTaskPlanForRun } from '../task-planning.ts'
import { resolvePinnedNodeId } from '../rework-extra-steps.ts'
import { resolveRole } from '../fixed-roles.ts'
import type { EffectiveRole } from '../../core/fixed-role.ts'

export { TERMINAL_STATUSES as NODE_TERMINAL } from '../../core/state-machine.ts'

const NODE_LABEL: Record<string, string> = {
  queued: '排队中还没派给执行者',
  leased: '已分到执行位，等执行者接手',
  dispatched: '已派出，等执行者启动',
  started: '已开跑，等回写',
  verifying: '等验证',
  waiting: '等外部条件',
  timing_out: '已请求停止，正在确认停没停',
  stopping: '已请求停止，动作可能还在跑',
  startup_unknown: '启动情况不明——可能没开跑，也可能已开跑',
  indeterminate_side_effect: '操作已停止，外部影响待核验',
  blocked_pre: '执行前被挡住，等人处理',
  blocked_post: '执行完了，结果等人定',
  paused_bridge_missing: '桥断了，先暂停跟踪',
  done: '已完成',
  failed: '没做成',
  timeout: '超时收口',
  abandoned_unverified: '已停止跟踪，外部影响待核验',
  failed_with_unverified: '执行失败，外部影响待核验',
  orphaned: '没有新 attempt 接手',
  superseded: '本次尝试已停止',
}

export function nodeDisplayStatus(status: string, settling: boolean): string {
  if (!NODE_LABEL[status]) return 'projection_missing'
  if (isTerminal(status)) return status
  if (settling) return 'settling'
  if (status === 'waiting' || status === 'blocked_pre' || status === 'blocked_post') return 'blocked'
  return 'running'
}

export type NodeRunView = {
  node_run_id: string
  run_id: string
  node_id: string
  title?: string
  node_type: string
  attempt: number
  status: string
  display_status: string
  status_label: string
  execution_state?: string
  /** Direct predecessors from the pinned workflow and approved runtime edges. Missing means unknown. */
  depends_on?: string[]
  waiting_on?: string[]
  revision: number
  side_effect_policy: string
  side_effect_verified_none: boolean
  declared_effect: string | null
  verified_effect: string | null
  evidence_strength: null
  evidence_state: 'none' | 'not_required' | 'unverified' | 'settled'
  evidence_state_reason: string | null
  effect_resolution_basis?: 'verified_none' | 'evidence' | 'decision' | null
  effect_decision_id?: string | null
  execution_ids: string[]
  execution_count: number
  projection_missing: string[]
  attestation_id: string | null
  action_start_source: 'human_attested' | 'human_confirmed' | null
  stop_evidence: string | null
  hang_reason: string | null
  recovery_uncertain: string | null
  replacement_node_run_id: string | null
  heartbeat_at: string | null
  started_at: string | null
  created_at: string
  updated_at: string
  active_decision_ids: string[]
  model_assignment?: ModelAssignment & { state: 'selected' | 'confirmed' | 'rejected' }
  assignee?: NodeAssignee
}

type NodeAssignee =
  | { kind:'role'; reason?:string; name:string; version:number; endpoint:EffectiveRole['endpoint']; stage:'planned'|'assigned'|'observed' }
  | { kind:'default'; stage:'planned'|'assigned'|'observed' }
  | { kind:'unknown' }

type NodeRow = Record<string, unknown> & { node_run_id: string; status: string; run_id: string }

function wasCancelled(row: NodeRow): boolean {
  return row.status === 'superseded' && Boolean(row.cancel_requested_at) && !row.replacement_node_run_id
}

const NODE_VIEW_SELECT = `SELECT n.*, s.resolution_basis,
  CASE WHEN n.status='superseded' THEN EXISTS(SELECT 1 FROM node_run_events e WHERE e.node_run_id=n.node_run_id AND e.type='branch.skipped') ELSE 0 END AS branch_skipped,
  COALESCE(s.decision_id, (
    SELECT d.decision_id FROM node_run_events e JOIN decisions d
    ON d.decision_id = CASE WHEN json_valid(e.payload) THEN json_extract(e.payload, '$.decision_id') END
    WHERE s.resolution_basis = 'verified_none' AND e.node_run_id = n.node_run_id AND e.type = 'effect.resolved'
    AND d.run_id = n.run_id AND d.node_run_id = n.node_run_id
    AND CASE WHEN json_valid(e.payload) THEN json_extract(e.payload, '$.resolved_at') = s.resolved_at
      AND json_extract(e.payload, '$.stop_evidence') = s.stop_evidence END
    ORDER BY e.seq DESC LIMIT 1
  ), n.contradiction_decision_id, (
    SELECT d.decision_id FROM decisions d WHERE d.run_id = n.run_id AND d.node_run_id = n.node_run_id
    AND d.kind IN ('verify_human','action_overrun','report_contradicted')
    ORDER BY d.created_at DESC, d.decision_id DESC LIMIT 1
  )) AS effect_decision_id,
  (SELECT a.attestation_id FROM attestations a WHERE a.node_run_id = n.node_run_id AND a.attempt = n.attempt
    ORDER BY a.created_at DESC, a.attestation_id DESC LIMIT 1) AS attestation_id
  FROM node_runs n LEFT JOIN unverified_resolutions s ON s.node_run_id = n.node_run_id`

function toNodeView(row: NodeRow, settling: boolean, decisionIds: string[], executionIds: string[], model?: NodeRunView['model_assignment'],
  doc?: { title: string; declaredEffect: EffectVerdict | null }): NodeRunView {
  const replacement = typeof row.replacement_node_run_id === 'string' ? row.replacement_node_run_id : null
  const label = row.branch_skipped === 1 ? '分支未选中' : wasCancelled(row) ? '已取消'
    : row.status === 'superseded' && replacement ? '已由新尝试接替' : NODE_LABEL[row.status] ?? row.status
  const declared = doc?.declaredEffect ?? null
  const verified = row.resolution_basis === 'verified_none' ? 'not_applied'
    : row.resolution_basis === 'evidence' || row.resolution_basis === 'decision' ? 'applied' : null
  const evidenceState = verified ? 'settled' : row.side_effect_policy === 'pure' ? 'not_required'
    : row.status === 'done' || executionIds.length === 0 ? 'none' : 'unverified'
  const reasons = {
    none: '尚无能够核实这次外部操作结果的证据。',
    not_required: '此步骤按只读策略执行，无需核验外部操作。',
    unverified: '已有工具执行记录，外部操作结果仍待核实。',
    settled: '账本已有结算记录。',
  }
  // 流程生成器可能只给 node_id：主视图不裸露内部标识，退回可读的「步骤 N」（T12）。
  const nodeId = String(row.node_id ?? '')
  const docTitle = doc?.title && doc.title !== nodeId ? doc.title : undefined
  const seqNumber = Number(row.seq ?? 0)
  const fallbackTitle = seqNumber > 0 ? `步骤 ${seqNumber}` : undefined
  return {
    node_run_id: String(row.node_run_id),
    run_id: String(row.run_id),
    node_id: nodeId,
    ...(docTitle ?? fallbackTitle ? { title: docTitle ?? fallbackTitle } : {}),
    node_type: String(row.node_type ?? ''),
    attempt: Number(row.attempt ?? 0),
    status: String(row.status),
    display_status: nodeDisplayStatus(String(row.status), settling),
    status_label: label,
    revision: Number(row.revision ?? 0),
    side_effect_policy: String(row.side_effect_policy ?? 'compensable'),
    side_effect_verified_none: Number(row.side_effect_verified_none ?? 0) === 1,
    declared_effect: declared,
    verified_effect: verified,
    evidence_strength: null,
    evidence_state: evidenceState,
    evidence_state_reason: reasons[evidenceState],
    effect_resolution_basis: row.resolution_basis === 'verified_none' || row.resolution_basis === 'evidence' || row.resolution_basis === 'decision'
      ? row.resolution_basis : null,
    effect_decision_id: typeof row.effect_decision_id === 'string' ? row.effect_decision_id : null,
    execution_ids: executionIds,
    execution_count: executionIds.length,
    projection_missing: declared === null && row.side_effect_policy !== 'pure' ? ['declared_effect'] : [],
    attestation_id: typeof row.attestation_id === 'string' ? row.attestation_id : null,
    action_start_source: row.action_start_source === 'human_confirmed' ? 'human_confirmed'
      : typeof row.attestation_id === 'string' ? 'human_attested' : null,
    stop_evidence: typeof row.stop_evidence === 'string' ? row.stop_evidence : null,
    hang_reason: typeof row.hang_reason === 'string' ? row.hang_reason : null,
    recovery_uncertain: typeof row.recovery_uncertain === 'string' ? row.recovery_uncertain : null,
    replacement_node_run_id: replacement,
    heartbeat_at: typeof row.heartbeat_at === 'string' ? row.heartbeat_at : null,
    started_at: typeof row.started_at === 'string' ? row.started_at : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    active_decision_ids: decisionIds,
    ...(model ? { model_assignment: model } : {}),
  }
}

function modelAssignment(model: {payload:string} | undefined): NodeRunView['model_assignment'] {
  if (!model) return undefined
  const payload = JSON.parse(model.payload) as NonNullable<NodeRunView['model_assignment']>
  if (!MODEL_COMPLEXITIES.includes(payload.complexity) || typeof payload.model_ref !== 'string' || typeof payload.reason !== 'string'
    || !['selected', 'confirmed', 'rejected'].includes(payload.state)) return undefined
  const usage = payload.state === 'confirmed' ? readModelUse(payload.usage) : undefined
  const settingsRevision = payload.settings_revision
  return { model_ref: payload.model_ref, complexity: payload.complexity, reason: payload.reason, state: payload.state,
    ...(typeof payload.provider === 'string' && typeof payload.model === 'string' ? { provider: payload.provider, model: payload.model } : {}),
    ...(payload.reasoning_effort === null || validModelEffort(payload.reasoning_effort) ? { reasoning_effort: payload.reasoning_effort } : {}),
    ...(usage ? { usage } : {}), ...(Number.isSafeInteger(settingsRevision) && settingsRevision! > 0 ? { settings_revision: settingsRevision } : {}) }
}

/** Project assignment from the immutable approved plan, never the current role card or model prose. */
export function readNodeAssignees(tx:ReadTx,runId:string, onRole?: (node: string, identity: string) => void) {
  const profile=isProfileLedger(tx)
  let plan:ReturnType<typeof readApprovedTaskPlanForRun>=null
  try{
    if(profile)plan=readApprovedTaskPlanForRun(tx,runId)
  }catch{
    return (row:NodeRow):NodeAssignee|undefined=>row.node_type==='agent'?{kind:'unknown'}:undefined
  }
  const steps=new Map(plan?.proposal.steps.map(step=>[step.node_id,step]))
  const scope=plan&&localBoundSource(tx,'plan',plan.plan_id)
  const roles=new Map<string,Pick<Extract<NodeAssignee,{kind:'role'}>,'name'|'version'|'endpoint'>>()
  return (row:NodeRow,model?:NodeRunView['model_assignment']):NodeAssignee|undefined=>{
    if(row.node_type!=='agent')return undefined
    const stage=model?.usage&&model.usage.execution_started!==false?'observed'
      :row.executor_session_id||model?.state==='confirmed'?'assigned':'planned'
    try{
      const nodeId=String(row.node_id)
      const key=plan&&!steps.has(nodeId)?resolvePinnedNodeId(tx,row.node_run_id):nodeId
      const step=steps.get(key)
      const binding=step?.role_binding
      if(!binding)return plan||stage!=='planned'?{kind:'default',stage}:{kind:'unknown'}
      if(!scope)return {kind:'unknown'}
      const identity=JSON.stringify([binding.role_id,binding.version,binding.digest,binding.project])
      let facts=roles.get(identity)
      if(!facts){
        const {name,version,endpoint}=resolveRole(tx,binding,scope)
        facts={name,version,endpoint}
        roles.set(identity,facts)
      }
      onRole?.(row.node_run_id, identity)
      return {kind:'role',stage,...facts,...(step?.fixed_role_reason&&{reason:step.fixed_role_reason})}
    }catch{return {kind:'unknown'}}
  }
}

const selected = `WITH selected(id,attempt,generation) AS (
    SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each(?)
  ) `

function selectedModels(ctx:ReadCtx, keys:string) {
  const models = new Map<string,NonNullable<NodeRunView['model_assignment']>>()
  for (const row of ctx.tx.all<{id:string;payload:string}>(selected+`SELECT id,(
    SELECT payload FROM node_run_events e WHERE e.node_run_id=s.id
      AND e.type IN ('executor.model_selected','executor.model_confirmed','executor.model_rejected','executor.model_used')
      AND CASE WHEN json_valid(payload) THEN json_extract(payload,'$.attempt')=s.attempt
        AND json_extract(payload,'$.action_generation')=s.generation END ORDER BY seq DESC LIMIT 1
    ) AS payload FROM selected s`,[keys])) {
    const model = row.payload && modelAssignment(row)
    if (model) models.set(row.id,model)
  }
  return models
}

export function traceModels(ctx:ReadCtx, page:{node_run_id:string;attempt:number;action_generation:number}[]) {
  const result = new Map<string,string>()
  for(let start=0;start<page.length;start+=100){
    const keys = page.slice(start,start+100).map(n=>[n.node_run_id,n.attempt,n.action_generation])
    for(const [id,m] of selectedModels(ctx,JSON.stringify(keys))){
      const name = m.usage?.model ?? m.model ?? m.model_ref
      const label = m.usage ? m.usage.execution_started===false?'选定未调用':'实际调用'
        : m.state==='confirmed'?'宿主已确认':m.state==='rejected'?'宿主未确认':'拟用模型'
      result.set(id,label+' · '+name.slice(0,160))
    }
  }
  return result
}

// Use the authorized page from this snapshot as the driving table. Keep the indexed
// last-event lookup per attempt/generation, without round trips for every step.
function pageDetails(ctx: ReadCtx, page: NodeRow[]) {
  type Details = { decisions:string[]; executions:string[]; model?:NodeRunView['model_assignment'] }
  const byId = new Map<string,Details>()
  for (const row of page) byId.set(row.node_run_id,{decisions:[],executions:[]})
  if (!page.length) return byId
  const keys = JSON.stringify(page.map(row=>[row.node_run_id,Number(row.attempt??0),Number(row.action_generation)]))
  for (const [id,model] of selectedModels(ctx,keys)) byId.get(id)!.model=model
  for (const row of ctx.tx.all<{node_run_id:string;decision_id:string}>(selected+`
    SELECT d.node_run_id,d.decision_id FROM selected s CROSS JOIN decisions d
    WHERE d.node_run_id=s.id AND d.status IN ('pending','acknowledged','blocked_for_human')
    ORDER BY d.node_run_id,d.created_at,d.decision_id`,[keys])) byId.get(row.node_run_id)!.decisions.push(row.decision_id)
  for (const row of ctx.tx.all<{node_run_id:string;execution_id:string}>(selected+`
    SELECT t.node_run_id,t.execution_id FROM selected s CROSS JOIN tool_executions t
    WHERE t.node_run_id=s.id AND t.attempt=s.attempt
    ORDER BY t.node_run_id,t.tool_seq,t.execution_id`,[keys])) byId.get(row.node_run_id)!.executions.push(row.execution_id)
  return byId
}

export function readRunNodeDisplay(tx: ReadTx, runId: string) {
  const row = tx.get<{ settling: number; doc_json: string | null }>(
    'SELECT r.settling, w.doc_json FROM runs r LEFT JOIN workflow_versions w'
    + ' ON w.workflow_id = r.workflow_id AND w.version = r.workflow_version'
    + ' AND (r.workflow_definition_hash IS NULL OR w.content_hash = r.workflow_definition_hash) WHERE r.run_id = ?', [runId],
  )
  if (!row) throw new OrchError('NOT_FOUND', '没找到这次运行', { run_id: runId })
  const nodes = new Map<string, { title: string; declaredEffect: EffectVerdict | null }>()
  if (row.doc_json) {
    // A legacy or damaged document cannot supply display labels for the execution facts.
    try {
      const doc = JSON.parse(row.doc_json) as { nodes?: { node_id?: string; title?: string; contract?: { declared_effect?: unknown } }[] } | null
      if (Array.isArray(doc?.nodes)) {
        for (const node of doc.nodes) {
          if (typeof node?.node_id !== 'string' || typeof node.title !== 'string') continue
          const declared = node.contract?.declared_effect
          nodes.set(node.node_id, { title: node.title, declaredEffect: declared === 'applied' || declared === 'not_applied' ? declared : null })
        }
      }
    } catch { /* Keep the persisted node IDs as labels. */ }
  }
  return { settling: row.settling === 1, nodes }
}

function readExecutionStates(tx: ReadTx, runId: string, isWaiting?: (nodeRunId: string) => boolean) {
  const binding = readRunBinding(tx, runId)
  const topology = binding ? pinnedRunTopology(binding) : null
  const preds = topology ? runPredecessors(tx, runId, topology.edges) : null
  return (row: NodeRow): Pick<NodeRunView, 'execution_state' | 'depends_on' | 'waiting_on'> => {
    const depends_on = preds?.get(String(row.node_id)) ?? []
    const state = (execution_state: string, waiting_on: string[] = []) => ({
      execution_state, waiting_on, ...(binding?.definition_json && preds ? { depends_on } : {}),
    })
    if (wasCancelled(row)) return state('cancelled')
    if (row.status !== 'queued') return state(row.status)
    if (binding?.cancel_requested_at) return state('cancelled')
    if (binding?.status === 'paused' || reworkBlocksNode(tx, row.node_run_id)) return state('paused')
    if (!preds) return state('queued_unknown')
    const readiness = dependencyReadiness(tx, runId, row.node_run_id, depends_on, String(row.node_id), undefined, topology)
    if (!readiness.ready) {
      if (readiness.missingPreds.length > 0) return state('queued_unknown', [...readiness.missingPreds, ...readiness.failedPreds, ...readiness.waitingPreds])
      if (readiness.failedPreds.length > 0) return state('blocked_dependencies', readiness.failedPreds)
      return state('waiting_dependencies', readiness.waitingPreds)
    }
    return state(isWaiting?.(row.node_run_id) ? 'waiting_capacity' : 'ready')
  }
}

/** Use the same persisted state projection as the detail/queue views, without reading heavy evidence bodies. */
export function readFlowStepProjector(tx: ReadTx, runId: string, isWaiting?: (nodeRunId: string) => boolean) {
  const { nodes } = readRunNodeDisplay(tx, runId)
  const state = readExecutionStates(tx, runId, isWaiting)
  const identify = readNodeAssignees(tx, runId)
  const additions = new Map(tx.all<{node_id: string; before_node_id: string}>(
    'SELECT node_id,before_node_id FROM rework_extra_steps WHERE run_id=? ORDER BY created_at,node_id',[runId])
    .map((row,index) => [row.node_id, `返工新增步骤 ${index+1}${nodes.get(row.before_node_id)?.title ? ` · ${nodes.get(row.before_node_id)!.title} 前` : ''}`]))
  const facts = new Map<string, ReturnType<typeof flowDevelopmentFact>>()
  const reasons = new Map<string,string>()
  const reviews = new Map<string, NonNullable<FlowStep['last_review']>>()
  type TimingEvent = { seq: number; created_at: string; timing_bound: number }
  const started = new Map<string, TimingEvent>()
  const ended = new Map<string, TimingEvent>()
  const events = tx.all<TimingEvent & {node_run_id:string;type:string;payload:string;started:number;terminal:number}>(`WITH candidates AS (
    SELECT e.node_run_id,e.type,e.seq,e.created_at,n.attempt,n.action_generation,n.rearm_generation,n.status,
      CASE WHEN json_valid(e.payload) THEN e.payload END AS payload
    FROM node_runs n JOIN node_run_events e USING(node_run_id)
    WHERE n.run_id=? AND n.replacement_node_run_id IS NULL
      AND e.type IN ('development.receipt','development.repair_required','development.blocked','status_changed','executor.progress_review')
    ), observed AS (
      SELECT *,
        CASE WHEN type='status_changed' AND json_extract(payload,'$.to')='started' THEN 1 ELSE 0 END AS started,
        CASE WHEN type='status_changed' AND status IN (${terminalNodeSql})
          AND json_extract(payload,'$.to')=status THEN 1 ELSE 0 END AS terminal,
        CASE WHEN type='status_changed' AND json_type(payload,'$.attempt')='integer'
          AND json_extract(payload,'$.attempt')=attempt AND CASE
            WHEN json_type(payload,'$.observed_action_generation') IS NOT NULL THEN
              json_type(payload,'$.observed_action_generation')='integer'
              AND json_extract(payload,'$.observed_action_generation')=action_generation
            ELSE json_type(payload,'$.action_generation')='integer'
              AND json_extract(payload,'$.action_generation')=action_generation
          END THEN 1 ELSE 0 END AS timing_bound
      FROM candidates WHERE payload IS NOT NULL
    ), latest AS (
      SELECT *,ROW_NUMBER() OVER(PARTITION BY node_run_id,type,started,terminal ORDER BY seq DESC) AS rn
      FROM observed WHERE CASE WHEN type='development.receipt' THEN
        json_extract(payload,'$.receipt.attempt')=attempt AND json_extract(payload,'$.receipt.action_generation')=action_generation
      WHEN type='executor.progress_review' THEN status='started' AND json_extract(payload,'$.attempt')=attempt
        AND json_extract(payload,'$.action_generation')=action_generation AND json_extract(payload,'$.rearm_generation')=rearm_generation
      WHEN type='status_changed' THEN json_extract(payload,'$.attempt')=attempt
        AND (json_extract(payload,'$.action_generation') IS NULL OR json_extract(payload,'$.action_generation')=action_generation)
        AND (json_extract(payload,'$.verify_human.reason') IS NOT NULL OR terminal=1 OR (started=1 AND timing_bound=1))
      ELSE json_extract(payload,'$.attempt')=attempt AND json_extract(payload,'$.action_generation')=action_generation END
    ) SELECT node_run_id,type,payload,seq,created_at,started,terminal,timing_bound FROM latest WHERE rn=1 ORDER BY node_run_id,seq DESC`,[runId])
  for(const e of events){
    if(e.type==='executor.progress_review'){
      const data=JSON.parse(e.payload)
      if(['permission_wait','extended','grace','observe'].includes(data.outcome)&&Number.isSafeInteger(data.next_ms)
        &&data.next_ms>=0&&Number.isFinite(Date.parse(e.created_at))){
        reviews.set(e.node_run_id,{at:e.created_at,outcome:data.outcome,next_ms:data.next_ms,
          ...(Number.isSafeInteger(data.waiting_ms)&&data.waiting_ms>=0&&{waiting_ms:data.waiting_ms})})
      }
    }else if(e.type==='status_changed'){
      if (e.terminal === 1) ended.set(e.node_run_id, e)
      if (e.started === 1 && e.timing_bound === 1) started.set(e.node_run_id, e)
      if(!reasons.has(e.node_run_id)){try{const reason=JSON.parse(e.payload).verify_human?.reason;if(typeof reason==='string')reasons.set(e.node_run_id,reason.slice(0,160))}catch{/* ignore invalid display data */}}
    }else if(!facts.has(e.node_run_id))facts.set(e.node_run_id,flowDevelopmentFact(e.type,e.payload))
  }
  return (row: NodeRow & { parent_node_run_id: string | null; branch_skipped?: number }): FlowStep => {
    const projection = state(row)
    const assignment = identify(row)
    const actor = row.node_type === 'approval' ? '用户' : assignment?.kind === 'role' ? assignment.name : undefined
    const id = String(row.node_id)
    const label = row.branch_skipped === 1 ? '分支未选中' : wasCancelled(row) ? '已取消' : NODE_LABEL[row.status] ?? row.status
    const execution_state=row.branch_skipped === 1 ? 'skipped' : projection.execution_state ?? row.status
    const showReason=flowShowsBlockReason({status:row.status,execution_state,node_type:String(row.node_type)})
    const start = started.get(row.node_run_id)
    const end = ended.get(row.node_run_id)
    const startMs = Date.parse(start?.created_at ?? '')
    const endMs = Date.parse(end?.created_at ?? '')
    let observed_timing: FlowStep['observed_timing']
    if (start && Number.isFinite(startMs) && execution_state !== 'skipped') {
      if (end?.timing_bound === 1 && end.seq > start.seq && endMs >= startMs) {
        observed_timing = { started_at: start.created_at, ended_at: end.created_at }
      } else if (!end && flowFocus({ status: row.status, execution_state }) === 'active') {
        observed_timing = { started_at: start.created_at }
      }
    }
    return {
      node_run_id: row.node_run_id, run_id: row.run_id, node_id: id,
      title: nodes.get(id)?.title || additions.get(id) || `步骤 ${Number(row.seq ?? 0) || '?'}`,
      node_type: String(row.node_type), attempt: Number(row.attempt), status: row.status,
      status_label: label, execution_state, ...(actor && { actor }),
      ...(projection.depends_on !== undefined ? { depends_on: projection.depends_on } : {}),
      ...(projection.waiting_on !== undefined ? { waiting_on: projection.waiting_on } : {}),
      started_at: typeof row.started_at === 'string' ? row.started_at : null,
      ...(end && Number.isFinite(endMs) ? { ended_at: end.created_at } : {}),
      ...(observed_timing ? { observed_timing } : {}),
      heartbeat_at: typeof row.heartbeat_at === 'string' ? row.heartbeat_at : null,
      updated_at: String(row.updated_at), parent_node_run_id: row.parent_node_run_id,
      ...(facts.get(row.node_run_id)?{development:facts.get(row.node_run_id)}:{}),
      ...(execution_state==='started'&&reviews.has(row.node_run_id)?{last_review:reviews.get(row.node_run_id)!}:{}),
      ...(showReason&&reasons.get(row.node_run_id)?{block_reason:reasons.get(row.node_run_id)}:{}),
    }
  }
}

function projectNodePage(ctx: ReadCtx, runId: string, page: NodeRow[], isWaiting?: (nodeRunId: string) => boolean) {
  const { settling, nodes } = readRunNodeDisplay(ctx.tx, runId)
  const executionState = readExecutionStates(ctx.tx, runId, isWaiting)
  const assignee=readNodeAssignees(ctx.tx,runId)
  const details=pageDetails(ctx,page)
  return page.map((row) => {
    const {decisions,executions,model}=details.get(row.node_run_id)!
    const actor=assignee(row,model)
    return {
      ...toNodeView(row, settling, decisions, executions,
        model, nodes.get(String(row.node_id))),
      ...executionState(row), ...(actor&&{assignee:actor}),
    }
  })
}

/** Keep the source and run predicates on every detail, even when ids came from the trace index. */
export function readTraceNodes(ctx: ReadCtx, runId: string, ids: string[], isWaiting?: (id: string) => boolean) {
  const rows = ctx.tx.all<NodeRow>(NODE_VIEW_SELECT
    + ' WHERE n.run_id=? AND n.node_run_id IN (SELECT value FROM json_each(?)) ORDER BY n.seq,n.attempt,n.node_run_id',
    [runId, JSON.stringify(ids)])
  return projectNodePage(ctx, runId, rows, isWaiting)
}

/**
 * 运行节点清单：稳定游标，第 201 条尝试也能翻到（T05）。
 * 游标按 (seq, attempt, node_run_id) 升序推进，与展示顺序一致。
 */
export function listNodes(db: Db, runId: string, limit = 100, isWaiting?: (nodeRunId: string) => boolean,
  cursorInput?: string, only?: 'attention'): { items: NodeRunView[]; as_of_seq: number; has_more: boolean; next_cursor: string | null } {
  if (!Number.isInteger(limit) || limit < 1) throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'limit 要是正整数', { limit })
  if (limit > 200) throw new OrchError('RANGE_TOO_LARGE', '一次最多要 200 条', { limit })
  const filter = { run_id: runId, ...(only ? { only } : {}) }
  const now = Date.now()
  return withReadTx(db, (ctx) => {
    const where = ['n.run_id = ?']
    const values: unknown[] = [runId]
    if (only === 'attention') {
      // 队列先读“真正需要人处理”的步骤：超过 200 条尝试时，第 201 项阻塞也要一次看到（T05）。
      where.push("n.replacement_node_run_id IS NULL")
      where.push("n.status IN ('blocked_pre','blocked_post','indeterminate_side_effect','startup_unknown','paused_bridge_missing')")
      where.push(`n.attempt = (SELECT MAX(m.attempt) FROM node_runs m
        WHERE m.run_id = n.run_id AND m.node_id = n.node_id AND m.replacement_node_run_id IS NULL)`)
    }
    if (cursorInput) {
      const cursor = decodeCursor(cursorInput, 'nodes', filter, now)
      const [seq, attempt] = cursor.last_key.split('\t').map(Number)
      if (!Number.isInteger(seq) || !Number.isInteger(attempt)) {
        throw new OrchError('CURSOR_EXPIRED', '游标里的节点位置不合法，请重新加载', { node_run_id: cursor.last_id })
      }
      where.push('(n.seq, n.attempt, n.node_run_id) > (?, ?, ?)')
      values.push(seq, attempt, cursor.last_id)
    }
    const rows = ctx.tx.all<NodeRow>(
      NODE_VIEW_SELECT + ' WHERE ' + where.join(' AND ') + ' ORDER BY n.seq, n.attempt, n.node_run_id LIMIT ?',
      [...values, limit + 1],
    )
    const page = rows.slice(0, limit)
    const items = projectNodePage(ctx, runId, page, isWaiting)
    const last = page[page.length - 1]
    const next_cursor = rows.length > limit && last
      ? encodeCursor(makeCursor('nodes', filter, `${Number(last.seq ?? 0)}\t${Number(last.attempt ?? 0)}`, String(last.node_run_id), ctx.as_of_seq, now))
      : null
    return { items, as_of_seq: ctx.as_of_seq, has_more: rows.length > limit, next_cursor }
  })
}

export function getNodeSnapshot(db: Db, nodeRunId: string, isWaiting?: (nodeRunId: string) => boolean): { item: NodeRunView; as_of_seq: number } {
  return withReadTx(db, (ctx) => {
    const row = ctx.tx.get<NodeRow>(NODE_VIEW_SELECT + ' WHERE n.node_run_id = ?', [nodeRunId])
    if (!row) throw new OrchError('NOT_FOUND', '没找到这个执行节点', { node_run_id: nodeRunId })
    const { settling, nodes } = readRunNodeDisplay(ctx.tx, row.run_id)
    const {decisions,executions,model}=pageDetails(ctx,[row]).get(row.node_run_id)!
    const actor=readNodeAssignees(ctx.tx,row.run_id)(row,model)
    return {
      item: {
        ...toNodeView(row, settling, decisions, executions,
          model, nodes.get(String(row.node_id))),
        ...readExecutionStates(ctx.tx, row.run_id, isWaiting)(row), ...(actor&&{assignee:actor}),
      },
      as_of_seq: ctx.as_of_seq,
    }
  })
}

export function getNode(db: Db, nodeRunId: string): NodeRunView {
  return getNodeSnapshot(db, nodeRunId).item
}
