import { recordLocalSample } from './diagnostic-collector.ts'
import { isLocalExecutionDenial, localPreflightDenialEligibility } from './local-execution-resources.ts'
import { resolvePinnedNodeId } from './rework-extra-steps.ts'
// src/service/dispatcher.ts —— 主脑派发：把 run 下排队的节点交给生产执行器（审计 F-01）
// 评审 P1：agent 执行是长时间任务，不许占着写队列的名额；并发闸由装配层统一注入。
// 调度器不再由 dispatcher 自己持有：否则 /v1/node-runs/run 与 /v1/runs/dispatch 各走一套，
// 或者同一次 runNode 被调度两次、重复占用名额（S2 第三十七轮 P0-01）。
import { hasUnresolvedRework, queuedReworkHolds, reworkBlocksNode } from './rework-runtime.ts'
import { dependencyReadiness, pinnedRunTopology, readRunBinding, runPredecessors } from './run-readiness.ts'
import { makeTx } from '../infra/sqlite/driver.ts'
import { ERROR_STATUS, PROPOSED_ERROR_CODES, OrchError, type AnyOrchErrorCode } from '../core/errors.ts'
import { DEFAULT_LEASE_TTL_MS, runNode, type RunNodeDeps, type RunNodeParams, type RunNodeResult } from '../executor/run-node.ts'
import { inTx } from '../infra/db/tx.ts'
import { acquireNodeRun, acquireNodeRunInTx, assertNodeRunReadyInTx, type RuntimeDeps } from './commands/runtime.ts'
import type { Db, Tx } from '../infra/sqlite/driver.ts'
import { enterWaiting, type WaitKind, type WaitMatch } from './commands/wait.ts'
import { startSubworkflowNode } from './commands/subworkflow.ts'
import { loadNodeRun, releaseLease } from './commands/lease.ts'
import { definitionHashOf, type WorkflowCatalog } from './workflows.ts'
import { closeRun } from './commands/run-close.ts'
import { applyBranchRoute, applyTransition, enterBlockedPre, recordPolicyEvaluation } from './commands/nodes.ts'
import { appendEvent, appendNodeRunEvent } from '../infra/db/ledger.ts'
import { ExecutionAlreadySubmittedError, ExecutionQueueFullError } from './execution-scheduler.ts'
import { branchEdgesOf, type ApprovalNodeConfig, type PolicyNodeConfig, type WorkflowDefinition, type WorkflowNodeDef } from '../core/workflow-def.ts'
import { sha256Hex, canonicalJson } from '../core/canonical.ts'
import { uuidv7 } from '../core/ids.ts'
import { openDecision } from './commands/decisions.ts'
import { persistBranchSelection, ruleNodeInput } from './branch-routing.ts'
import { runStandaloneToolNode } from '../executor/run-tool-node.ts'
import { openWorkflowParallel, refreshWorkflowParallelGroups } from './workflow-parallel.ts'

export type NodeSpec = {
  tools: { command: string; args: string[]; cwd: string; timeoutMs: number }[]
  input?: unknown
  outputSchema?: unknown
}

export type DispatchParams = {
  runId: string
  // 按 node_id 给每个节点要跑的工具与策略；没给的节点这一轮跳过
  nodes: Record<string, NodeSpec>
  now: string
  ownerEpoch?: number
  leaseTtlMs?: number
  leaseRenewIntervalMs?: number
}

/** Internal to the approved-plan pump. Each continuation re-reads its dispatch authority. */
export type DispatchProgress = {
  signal: AbortSignal
  ticks: EventTarget
  now: () => string
  resolve: () => Promise<Record<string, NodeSpec> | undefined>
}

/** 只认登记过的错误码：任意异常的 code 字符串不进联合类型（评审 P2-3） */
const KNOWN_ERROR_CODES = new Set<string>([...Object.keys(ERROR_STATUS), ...Object.keys(PROPOSED_ERROR_CODES)])
function dispatchErrorCode(err: unknown): DispatchOutcomeErrorCode {
  const raw = err instanceof OrchError ? err.code : (err as { code?: unknown } | null | undefined)?.code
  // 登记表之外的一律不进联合类型：宿主拿到的永远是登记过的码
  return typeof raw === 'string' && KNOWN_ERROR_CODES.has(raw) ? (raw as DispatchOutcomeErrorCode) : ''
}

/** 派发结果错误码：DISPATCH_SETTLE_FAILED 是派发结果级（非顶层 OrchError），其余复用 OrchErrorCode */
export type DispatchOutcomeErrorCode = 'DISPATCH_SETTLE_FAILED' | AnyOrchErrorCode | ''

export type DispatchOutcome = {
  node_run_id: string
  node_id: string
  status: 'done' | 'failed' | 'skipped' | 'waiting'
  reason?: string
  /** 派发结果级错误码：含派发专属 DISPATCH_SETTLE_FAILED 与顶层 OrchErrorCode（S3 r64 P2） */
  error_code?: DispatchOutcomeErrorCode
  agent_id?: string
  evidence_source?: string
  /** 节点被并发流程接管时的当前状态：返回 skipped 而不是 failed（S1/S2 round60 P2） */
  current_status?: string
  /** 收口结果类别：storage_error 时调用方必须查状态后再决定能否重派 */
  settlement?: 'applied' | 'already_moved' | 'storage_error'
  /** storage_error 时节点在库里的真实状态；查不到写 unknown（S2/S3 round61 P2） */
  persisted_status?: string
}

/**
 * 派发期失败收口的结果。不要用布尔值：调用方必须能区分
 * 「已经收成 failed」「被别人接管了」「收口本身写库失败」三种情况。
 */
export type DispatchSettlement =
  | { kind: 'applied' }
  | { kind: 'already_moved'; currentStatus: string }
  | { kind: 'storage_error'; error: unknown; persistedStatus?: string }

/**
 * 宿主要不要重派：由派发结果本身决定，不让每个集成方各自理解（评审 P2-3）。
 * - never：节点已经落库或已被接管，重派只会盖掉事实；
 * - after_reread：写库失败但库里状态读到了，先重读确认仍是 queued 再重派；
 * - after_status_query：写库失败且状态未知，必须先独立查一次，绝不直接重派。
 */
export type DispatchRetry = 'never' | 'after_reread' | 'after_status_query'

export function retryDirective(outcome: Pick<DispatchOutcome, 'settlement' | 'persisted_status'>): DispatchRetry {
  if (outcome.settlement !== 'storage_error') return 'never'
  const persisted = outcome.persisted_status
  return persisted === undefined || persisted === 'unknown' ? 'after_status_query' : 'after_reread'
}

// 派发依赖 = 账本/运行时 + 执行器（可选）。
// 控制节点（wait / subworkflow）不需要宿主执行器：没装配执行器的进程也能推进它们；
// agent 节点才必须要有执行器，缺了就在派发前明确拒绝，不留下 dispatched 半截状态。
export type DispatchDeps = {
  db: Db
  secret: string
  runtime: RuntimeDeps
  /** Host-owned durable task origin check for every node kind before any dispatch. */
  authorizeNode?: (nodeRunId: string, attempt: number) => void
  // 装配层注入的「已经过调度」的执行函数；注入后 dispatcher 不再自己排一次队
  executeNode?: (p: RunNodeParams) => Promise<RunNodeResult>
  // 老装配（没有 scheduler）可以直接给完整执行器依赖，由 dispatcher 自己调 runNode
  executor?: RunNodeDeps
  // 控制节点（wait / subworkflow）要靠已加载的工作流目录固定子流程版本
  catalog?: WorkflowCatalog
  cancelParallelAttempt?: (intent: { nodeRunId: string; attempt: number; groupId: string }) => void
  // 生产装配从配置读出的执行时限；缺省时由 runNode 使用默认值。
  executionLimits?: Pick<RunNodeParams, 'actionTimeoutMs' | 'startupTimeoutMs' | 'verifyTimeoutMs'>
}

type DispatchRow = { node_run_id: string; node_id: string; seq: number; attempt: number; action_generation: number }
type DispatchCandidate = DispatchRow & { has_extra_step: 0 | 1; parent_node_run_id: string | null }
type DispatchSelection = { rows: DispatchCandidate[]; settled: DispatchOutcome[] }

function selectReadyNodes(deps: DispatchDeps, p: DispatchParams, submitted?: ReadonlySet<string>): DispatchSelection | undefined {
  const all = deps.db.raw.prepare(
    `SELECT n.node_run_id,n.node_id,n.seq,n.attempt,n.action_generation,n.parent_node_run_id,
      EXISTS (SELECT 1 FROM rework_extra_steps e WHERE e.run_id=n.run_id AND e.node_id=n.node_id) AS has_extra_step
      FROM node_runs n WHERE n.run_id=? AND n.status='queued' ORDER BY n.seq ASC`,
  ).all(p.runId) as DispatchCandidate[]
  const tx = makeTx(deps.db.raw)
  const run = readRunBinding(tx, p.runId)
  if (!run || run.cancel_requested_at || run.status === 'paused' || tx.get('SELECT 1 FROM runs r JOIN tasks t USING(task_id) WHERE r.run_id=? AND t.operator_paused_at IS NOT NULL', [p.runId])) return undefined
  const topology = pinnedRunTopology(run, deps.catalog)
  const preds = topology ? runPredecessors(tx, p.runId, topology.edges) : null
  const directReworkHolds = hasUnresolvedRework(tx, p.runId) ? null : queuedReworkHolds(tx, p.runId)
  const rows: DispatchCandidate[] = []
  const settled: DispatchOutcome[] = []
  for (const row of all) {
    if (submitted?.has(row.node_run_id)
      || (directReworkHolds ? directReworkHolds.has(row.node_run_id) : reworkBlocksNode(tx, row.node_run_id))) continue
    if (!preds) {
      if (p.nodes[row.node_id] || row.has_extra_step) {
        const reason = '运行固定的依赖图不可用'
        const code = 'WORKFLOW_VERSION_IMMUTABLE'
        settled.push(outcomeForSettlement(failQueuedNode(deps, p, row, reason, code), row, reason, code))
      }
      continue
    }
    const readiness = dependencyReadiness(tx, p.runId, row.node_run_id, preds.get(row.node_id) ?? [], row.node_id, deps.secret, topology)
    if (readiness.ready) {
      rows.push(row)
      continue
    }
    // 防御面与失败传播：两种都不能让节点永滞 queued，收口结果要进 outcomes（调用方看得见）
    if (readiness.missingPreds.length > 0) {
      settled.push(outcomeForSettlement(
        failQueuedNode(deps, p, row, '前置节点不在本 run 里：' + readiness.missingPreds.join(','), 'SCHEMA_VERSION_UNSUPPORTED'),
        row, '前置节点不在本 run 里', 'SCHEMA_VERSION_UNSUPPORTED' as DispatchOutcomeErrorCode,
      ))
    } else if (readiness.failedPreds.length > 0) {
      settled.push(outcomeForSettlement(
        failQueuedNode(deps, p, row, '前置节点未成功完成：' + readiness.failedPreds.join(','), 'RESOLUTION_NOT_AVAILABLE'),
        row, '前置节点未成功完成', 'RESOLUTION_NOT_AVAILABLE' as DispatchOutcomeErrorCode,
      ))
    }
  }
  return { rows, settled }
}

async function dispatchProgressively(deps: DispatchDeps, p: DispatchParams, initial: DispatchSelection, progress: DispatchProgress) {
  const submitted = new Set<string>()
  const inFlight = new Set<string>()
  const heldRoles = new Map<string,DispatchOutcome>()
  const outcomes: DispatchOutcome[] = []
  let failure: { error: unknown } | undefined
  let completion = Promise.withResolvers<void>()
  const wake = () => completion.resolve()

  // A pump tick also picks up transitions performed outside these execution promises, such as a wait waking.
  const tick = () => {
    // A role wait released its slot. A completion alone must not trigger a
    // tight retry loop. Re-read readiness and permissions on a later tick.
    for (const id of heldRoles.keys()) if (!inFlight.has(id)) submitted.delete(id)
    wake()
  }
  progress.ticks.addEventListener('tick', tick)
  progress.signal.addEventListener('abort', wake, { once: true })
  try {
    let selection: DispatchSelection | undefined = initial
    let request = p
    for (;;) {
      for (const outcome of selection?.settled ?? []) {
        heldRoles.delete(outcome.node_run_id)
        outcomes.push(outcome)
        submitted.add(outcome.node_run_id)
      }
      if (!failure && !progress.signal.aborted) {
        for (const row of selection?.rows ?? []) {
          submitted.add(row.node_run_id)
          inFlight.add(row.node_run_id)
          let queueFull = false
          void dispatchWithParallelProgress(deps, request, row, true).then(
            ({ retryRole, ...outcome }) => {
              if (retryRole) heldRoles.set(row.node_run_id,outcome)
              else { heldRoles.delete(row.node_run_id); outcomes.push(outcome) }
            },
            (error: unknown) => {
              queueFull = error instanceof ExecutionQueueFullError
              if (!queueFull) failure ??= { error }
            },
          ).finally(() => {
            inFlight.delete(row.node_run_id)
            // Retry from a later pump tick or another completion, after reading queued rows again.
            if (queueFull) submitted.delete(row.node_run_id)
            if (!queueFull || failure || progress.signal.aborted) wake()
          })
        }
      }

      const settledPredecessor = selection?.settled.some((outcome) => outcome.settlement === 'applied')
      if (!settledPredecessor || failure || progress.signal.aborted) {
        if (!inFlight.size) break
        await completion.promise
        completion = Promise.withResolvers<void>()
      }

      selection = undefined
      if (failure || progress.signal.aborted) continue
      try {
        request = { ...p, now: progress.now() }
        selection = selectReadyNodes(deps, request, submitted)
        if (selection?.rows.length) {
          const specs = await progress.resolve()
          if (specs && Object.keys(specs).length) request = { ...request, nodes: specs, now: progress.now() }
          else selection.rows = []
        }
      } catch (error) {
        if (!progress.signal.aborted) failure ??= { error }
      }
    }
  } finally {
    progress.ticks.removeEventListener('tick', tick)
    progress.signal.removeEventListener('abort', wake)
  }
  if (failure) throw failure.error
  return outcomes.concat([...heldRoles.values()])
}

export async function dispatchRun(deps: DispatchDeps, p: DispatchParams, progress?: DispatchProgress): Promise<DispatchOutcome[]> {
  if (progress?.signal.aborted) return []
  const selection = selectReadyNodes(deps, p)
  if (!selection) return []
  const { rows, settled } = selection
  // 装配层给了执行函数，它已经带并发闸：同批节点可以一起排，谁先拿到名额谁先跑。
  // 没给执行函数（老装配/单测）时保持原来的串行次序，不凭空放并发。
  let outcomes: DispatchOutcome[]
  if (progress && deps.executeNode) outcomes = await dispatchProgressively(deps, p, selection, progress)
  else if (deps.executeNode) outcomes = [...settled, ...await Promise.all(rows.map((row) => dispatchWithParallelProgress(deps, p, row)))]
  else {
    outcomes = settled
    for (const row of rows) outcomes.push(await dispatchWithParallelProgress(deps, p, row))
  }
  // 这一轮跑完后收口 run：所有子节点都已终态才写，未满足条件保持原状。
  inTx(deps.db, (tx) => {
    const latest = tx.get<{ updated_at: string | null }>('SELECT MAX(updated_at) AS updated_at FROM node_runs WHERE run_id=?', [p.runId])
    const settledAt = latest?.updated_at && Date.parse(latest.updated_at) > Date.parse(p.now) ? latest.updated_at : p.now
    closeRun(tx, deps.secret, p.runId, settledAt)
  })
  return outcomes
}

async function dispatchWithParallelProgress(deps: DispatchDeps, p: DispatchParams, row: DispatchCandidate, retryOnQueueFull = false): Promise<DispatchOutcome & {retryRole?:true}> {
  const start=performance.now()
  const link={run:p.runId,node:row.node_run_id}
  recordLocalSample(deps.db,{...link,kind:'dispatch',reason:'started'})
  try {
    const result=await dispatchOne(deps, p, row, retryOnQueueFull)
    const state=result.status
    recordLocalSample(deps.db,{...link,ms:performance.now()-start,
      kind:state==='failed'?'dispatch_error':state==='waiting'?'dispatch_wait':'dispatch',
      outcome:state==='done'?'ok':state==='failed'?'failed':state==='waiting'?'wait':'info',
      reason:state==='waiting'?(result.reason==='attempt_reserved'?'attempt_reserved':'fixed_role_wait'):state==='skipped'?result.reason==='operator_paused'?'paused':'skipped':'finished'})
    return result
  } catch(error) {
    const queued=error instanceof ExecutionQueueFullError
    recordLocalSample(deps.db,{...link,ms:performance.now()-start,kind:queued?'dispatch_wait':'dispatch_error',
      outcome:queued?'wait':'failed',reason:queued?'capacity':'exception'})
    throw error
  } finally {
    if (row.parent_node_run_id) {
      const clock = deps.runtime.clock
      const now = new Date(Math.max(Date.parse(p.now), clock.sample().wallClockMs)).toISOString()
      const stops = inTx(deps.db, tx => refreshWorkflowParallelGroups(tx, deps.secret, p.runId, now, clock))
      for (const stop of stops) deps.cancelParallelAttempt?.(stop)
    }
  }
}

async function dispatchOne(
  deps: DispatchDeps,
  p: DispatchParams,
  row: DispatchCandidate,
  retryOnQueueFull = false,
): Promise<DispatchOutcome & {retryRole?:true}> {
  // 取消与派发可能并发：选行之后、真正执行之前再查一次取消位，
  // 避免已取消的 run 因为节点还留在 queued 又被执行一次。
  const run = deps.db.raw.prepare('SELECT r.cancel_requested_at,t.operator_paused_at FROM runs r JOIN tasks t USING(task_id) WHERE r.run_id = ?').get(p.runId) as
    | { cancel_requested_at: string | null; operator_paused_at: string | null }
    | undefined
  if (run?.operator_paused_at) return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'skipped', reason: 'operator_paused' }
  if (run?.cancel_requested_at) {
    return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'skipped', reason: 'run_cancelled' }
  }
  if (!p.nodes[row.node_id] && !row.has_extra_step) {
    return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'skipped', reason: 'no_node_spec' }
  }
  const roleId = resolvePinnedNodeId(makeTx(deps.db.raw), row.node_run_id)
  const spec = p.nodes[roleId]
  if (!spec) {
    return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'skipped', reason: 'no_node_spec' }
  }
  // 控制节点配置只能来自已签名的工作流定义：请求体里带 control 一律拒绝，
  // 否则派发方可以把一个已发布的 subworkflow 节点改指到别的工作流版本。
  if ((spec as { control?: unknown }).control !== undefined) {
    const reason = '控制节点配置必须写在已签名的工作流定义里，请求体不能指定'
    const code = 'PAYLOAD_SCHEMA_INVALID'
    // 服务层也要保持状态一致：返回 failed 就必须把 queued 节点收成 failed 并留事件，
    // 不能只靠 HTTP 层拦请求——commands.dispatch 是可直接调用的服务接口（审计 P2-1）。
    return outcomeForSettlement(failQueuedNode(deps, p, row, reason, code), row, reason, code as DispatchOutcomeErrorCode)
  }
  let control: ControlNodeConfig | null
  try {
    deps.authorizeNode?.(row.node_run_id, row.attempt)
    control = resolveControlConfig(deps, p, row)
  } catch (err) {
    // 配置解析失败是这一行的确定性错误：留在 queued 会让 run 永远收不了口，直接按失败收口
    const reason = err instanceof Error ? err.message : String(err)
    const code = dispatchErrorCode(err)
    return outcomeForSettlement(failQueuedNode(deps, p, row, reason, code), row, reason, code as DispatchOutcomeErrorCode)
  }
  if (control?.kind === 'tool') return dispatchToolNode(deps, p, row, spec, retryOnQueueFull)
  if (control) {
    return dispatchControlNode(deps, p, row, control, spec)
  }
  // 一个节点失败不拖垮同批别的节点：异常在这里收成一条 failed 结果
  try {
    const params: RunNodeParams = {
      nodeRunId: row.node_run_id,
      nodeId: row.node_id,
      attempt: Number(row.attempt),
      queuedGeneration: row.action_generation,
      input: spec.input ?? {},
      outputSchema: spec.outputSchema ?? {},
      tools: spec.tools,
      now: p.now,
      ownerEpoch: p.ownerEpoch ?? deps.db.epoch,
      leaseTtlMs: p.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS,
      leaseRenewIntervalMs: p.leaseRenewIntervalMs,
      ...deps.executionLimits,
    }
    if (!deps.executeNode && !deps.executor) {
      // 直接调 dispatchRun 且没装执行器：与配置类错误一致，把 queued 收成 failed 并留事件，
      // 不能只返回失败让节点永远排队（S2 第 59 轮 P2-3）。
      const reason = '执行器没有装配，不能跑 agent 节点'
      return outcomeForSettlement(
        failQueuedNode(deps, p, row, reason, 'EVIDENCE_SOURCE_UNAVAILABLE'),
        row,
        reason,
        'EVIDENCE_SOURCE_UNAVAILABLE',
      )
    }
    const res = deps.executeNode
      ? await deps.executeNode(params)
      : await runNode(deps.executor!, params)
    return {
      node_run_id: row.node_run_id,
      node_id: row.node_id,
      status: res.final_status === 'done' ? 'done' : 'failed',
      reason: res.final_status === 'done' ? undefined : 'final_status_' + res.final_status,
      agent_id: res.agent_id,
      evidence_source: res.evidence?.source,
    }
  } catch (err) {
    if(err instanceof ExecutionAlreadySubmittedError)return {node_run_id:row.node_run_id,node_id:row.node_id,status:'waiting',reason:'attempt_reserved'}
    if(err instanceof OrchError && err.details.reason==='fixed_role_wait')return {node_run_id:row.node_run_id,node_id:row.node_id,status:'waiting',reason:err.message,...(retryOnQueueFull&&{retryRole:true as const})}
    if (err instanceof OrchError && err.details.reason === 'operator_paused')
      return {node_run_id:row.node_run_id,node_id:row.node_id,status:'skipped',reason:'operator_paused'}
    if (retryOnQueueFull && err instanceof ExecutionQueueFullError) throw err
    if (isLocalExecutionDenial(err)) return outcomeForSettlement(
      settleLocalExecutionDenial(deps,p,row,err),row,err.message,err.code)
    return {
      node_run_id: row.node_run_id,
      node_id: row.node_id,
      status: 'failed',
      reason: err instanceof Error ? err.message : String(err),
      error_code: dispatchErrorCode(err),
    }
  }
}

type ControlNodeConfig =
  | { kind: 'wait'; waitKind: WaitKind; match: WaitMatch; idempotencyKey: string; fromSeq?: number; maxWaitMs: number }
  | { kind: 'subworkflow'; workflowId: string; workflowVersion: number; resumeFrom: string | null }
  | { kind: 'policy'; config: PolicyNodeConfig; definition: WorkflowDefinition }
  | { kind: 'approval'; config: ApprovalNodeConfig; definitionHash: string }
  | { kind: 'branch'; definition: WorkflowDefinition; branchId: string }
  | { kind: 'tool' }
  | { kind: 'parallel'; definition: WorkflowDefinition; role: WorkflowNodeDef }

type RunBinding = {
  workflow_id: string | null
  workflow_version: number | null
  workflow_definition_hash: string | null
}

/**
 * 派发前的确定性失败：把还留在 queued 的节点收成 failed。
 * 留成 queued 会让 run 永远等一个不会执行的节点（维护扫描也不碰 queued）。
 */
export function failQueuedNode(
  deps: Pick<DispatchDeps, 'db' | 'secret'>,
  p: DispatchParams,
  row: { node_run_id: string; attempt: number; action_generation?:number },
  reason: string,
  code: string,
): DispatchSettlement {
  try {
    return inTx(deps.db, (tx): DispatchSettlement => {
      if(row.action_generation!==undefined){
        const current=tx.get<{status:string;attempt:number;action_generation:number}>('SELECT status,attempt,action_generation FROM node_runs WHERE node_run_id=?',[row.node_run_id])
        if(current&&(current.attempt!==row.attempt||current.action_generation!==row.action_generation))return {kind:'already_moved',currentStatus:current.status}
      }
      applyTransition(tx, deps.secret, {
        nodeRunId: row.node_run_id,
        from: ['queued'],
        to: 'failed',
        // 派发期确定性错误走 liveness 的失败边，并显式点名，避免借控制节点的出口
        ruleId: 'M-48',
        attempt: row.attempt, actionGeneration:row.action_generation,
        now: p.now,
        context: { hasToolCall: false, cancelResult: null, hangReason: null, sideEffectVerifiedNone: true },
        patch: { side_effect_policy: 'pure', side_effect_verified_none: 1 },
      })
      appendNodeRunEvent(tx, deps.secret, row.node_run_id, 'dispatch.failed', {
        reason,
        error_code: code,
      })
      return { kind: 'applied' }
    })
  } catch (err) {
    // 先分清「被别人接管」和「写库失败」：前者不能覆盖，后者必须让调用方看见
    const current = currentStatusOf(deps, row.node_run_id)
    if (current !== null && current !== 'queued') return { kind: 'already_moved', currentStatus: current }
    return { kind: 'storage_error', error: err, persistedStatus: current === null ? 'unknown' : current }
  }
}

/** A live source can disappear while waiting in the scheduler. Settle only
 * the same, still queued attempt; never manufacture zero-effect evidence for
 * an acquired attempt. Explicit permission failure is visible and recoverable
 * by the existing authorized retry/rework flow, not automatic replay. */
export function settleLocalExecutionDenial(
  deps:Pick<DispatchDeps,'db'|'secret'>,p:DispatchParams,row:{node_run_id:string;attempt:number;action_generation?:number},error:OrchError,
):DispatchSettlement {
  const eligible=localPreflightDenialEligibility(deps.db,p.runId,row.node_run_id,row.attempt,row.action_generation)
  if(eligible.kind==='unbound')return {kind:'storage_error',error:new OrchError('FORBIDDEN','节点与运行不匹配'),persistedStatus:'unknown'}
  if(eligible.kind==='moved')return {kind:'already_moved',currentStatus:eligible.status}
  return failQueuedNode(deps,p,row,error.message,error.code)
}

/** 把收口结果翻译成派发结果：applied→failed，already_moved→skipped，storage_error→显式失败 */
export function outcomeForSettlement(
  settlement: DispatchSettlement,
  row: { node_run_id: string; node_id: string },
  reason: string,
  code: DispatchOutcomeErrorCode,
): DispatchOutcome {
  if (settlement.kind === 'applied') {
    return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'failed', reason, error_code: code, settlement: 'applied' }
  }
  if (settlement.kind === 'already_moved') {
    return {
      node_run_id: row.node_run_id,
      node_id: row.node_id,
      status: 'skipped',
      reason: reason + '（节点已被并发流程接管，当前状态 ' + settlement.currentStatus + '）',
      error_code: code,
      current_status: settlement.currentStatus,
      settlement: 'already_moved',
    }
  }
  const detail = settlement.error instanceof Error ? settlement.error.message : String(settlement.error)
  return {
    node_run_id: row.node_run_id,
    node_id: row.node_id,
    status: 'failed',
    reason: '收口失败，节点状态保持不变：' + reason + '（' + detail + '）。重派前先查节点状态',
    error_code: 'DISPATCH_SETTLE_FAILED',
    settlement: 'storage_error',
    persisted_status: settlement.persistedStatus ?? 'unknown',
  }
}

function currentStatusOf(deps: Pick<DispatchDeps, 'db'>, nodeRunId: string): string | null {
  try {
    const row = deps.db.raw.prepare('SELECT status FROM node_runs WHERE node_run_id = ?').get(nodeRunId) as
      | { status: string }
      | undefined
    return row?.status ?? null
  } catch {
    return null
  }
}

// 控制节点类型与数据库行上的 node_type 必须一一对应：
// 请求不能把 agent 节点变成控制节点，也不能把 parallel/decision 当成 wait 执行。
const CONTROL_KINDS: Record<string, ControlNodeConfig['kind'] | null> = {
  wait: 'wait',
  subworkflow: 'subworkflow',
  agent: null,
  policy: 'policy',
  approval: 'approval',
  branch: 'branch',
  tool: 'tool',
  parallel: 'parallel',
}

/**
 * 从 run 绑定的（workflow_id, workflow_version, definition_hash）重读定义，取出这个节点的控制配置。
 * 定义哈希也参与校验：目录里的定义被换过就不能继续派发。
 */
function resolveControlConfig(
  deps: DispatchDeps,
  p: DispatchParams,
  row: { node_run_id: string; node_id: string; attempt: number },
): ControlNodeConfig | null {
  const node = deps.db.raw.prepare('SELECT node_type FROM node_runs WHERE node_run_id = ?').get(row.node_run_id) as
    | { node_type: string }
    | undefined
  if (!node) {
    throw new OrchError('NOT_FOUND', 'node_run 不存在', { nodeRunId: row.node_run_id })
  }
  const nodeType = node.node_type
  const kind = CONTROL_KINDS[nodeType]
  if (kind === undefined) {
    // parallel / decision 目前只有状态机与用例，没有生产派发实现：
    // 明确拒绝并持久化失败，不能悄悄落进 agent 执行路径。
    const message = nodeType === 'decision'
      ? nodeType + ' 节点还没有执行实现，不能派发'
      : '未知节点类型，不能派发'
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', message, {
      nodeRunId: row.node_run_id,
      nodeType,
    })
  }
  const run = deps.db.raw.prepare(
    'SELECT workflow_id, workflow_version, workflow_definition_hash FROM runs WHERE run_id = ?',
  ).get(p.runId) as RunBinding | undefined
  const bound = Boolean(run?.workflow_id) && run?.workflow_version !== null
  if (!bound) {
    // 控制节点必须有绑定才能取到已签名配置；agent 节点仍走执行器自己的工具授权
    if (kind === null) return null
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', 'run 没有绑定工作流定义，控制节点不能派发', {
      runId: p.runId,
      nodeRunId: row.node_run_id,
    })
  }
  if (!deps.catalog) {
    if (kind === null) return null
    throw new OrchError('EVIDENCE_SOURCE_UNAVAILABLE', '控制节点缺少工作流目录，不能固定执行配置', {
      nodeRunId: row.node_run_id,
    })
  }
  // 控制节点的执行配置完全依赖签名定义：哈希为空说明这个 run 没有可校验的定义身份，
  // 不能靠“老数据兼容”把闸门静默放开，一律 fail closed。
  if (!run!.workflow_definition_hash) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', 'run 没有绑定定义哈希，控制节点不能派发', {
      runId: p.runId,
      nodeRunId: row.node_run_id,
      workflow_id: run!.workflow_id,
      workflow_version: run!.workflow_version,
    })
  }
  const def = deps.catalog.getImmutable(run!.workflow_id!, run!.workflow_version!)
  if (definitionHashOf(def) !== run!.workflow_definition_hash) {
    throw new OrchError('WORKFLOW_VERSION_IMMUTABLE', 'run 绑定的定义哈希与目录不一致，不能派发', {
      runId: p.runId,
      workflow_id: run!.workflow_id,
      workflow_version: run!.workflow_version,
    })
  }
  const roleId = resolvePinnedNodeId(makeTx(deps.db.raw), row.node_run_id)
  const declared = deps.catalog.getImmutableNode(run!.workflow_id!, run!.workflow_version!, roleId)
  if (!declared) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '节点不在已签名的工作流定义里', {
      runId: p.runId,
      nodeId: row.node_id,
    })
  }
  // 库里的 node_type 也必须与定义一致：不能让改过行的节点被当成另一种类型执行
  if (declared.type !== nodeType) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '节点类型与已签名定义不一致', {
      nodeId: row.node_id,
      databaseType: nodeType,
      definitionType: declared.type,
    })
  }
  if (kind === null) return null
  if (kind === 'policy') {
    if (!declared.policy) {
      throw new OrchError('WORKFLOW_VALIDATION_FAILED', 'policy 节点缺少已发布的规则', { nodeId: row.node_id })
    }
    return { kind: 'policy', config: declared.policy, definition: def }
  }
  if (kind === 'approval') {
    if (!declared.approval) {
      throw new OrchError('WORKFLOW_VALIDATION_FAILED', 'approval 节点缺少已发布的审批配置', { nodeId: row.node_id })
    }
    return { kind: 'approval', config: declared.approval, definitionHash: run!.workflow_definition_hash }
  }
  if (kind === 'branch') return { kind: 'branch', definition: def, branchId: declared.node_id }
  if (kind === 'tool') return { kind: 'tool' }
  if (kind === 'parallel') {
    if (!declared.parallel) throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '旧 parallel 定义没有固定汇合策略，不能派发')
    return { kind: 'parallel', definition: def, role: declared }
  }
  if (kind === 'wait') {
    const cfg = declared.wait
    if (!cfg) {
      throw new OrchError('WORKFLOW_VALIDATION_FAILED', 'wait 节点在定义里没有等待配置', { nodeId: row.node_id })
    }
    return {
      kind: 'wait',
      waitKind: cfg.wait_kind,
      match: cfg.match,
      // 幂等键由 run/node/attempt 派生：定义是共享的，键必须按实例唯一。
      idempotencyKey: `${p.runId}:${row.node_id}:${row.attempt}`,
      fromSeq: cfg.from_seq,
      maxWaitMs: cfg.max_wait_ms,
    }
  }
  const cfg = declared.subworkflow
  if (!cfg) {
    throw new OrchError('WORKFLOW_VALIDATION_FAILED', 'subworkflow 节点在定义里没有目标工作流配置', { nodeId: row.node_id })
  }
  return {
    kind: 'subworkflow',
    workflowId: cfg.workflow_id,
    workflowVersion: cfg.pinned_version,
    resumeFrom: cfg.resume_from ?? null,
  }
}

// 控制节点只推进状态机：wait 进等待登记，subworkflow 建子运行并让父节点等待。
// 它们与 agent 节点共用 acquire/started 这两步，避免出现绕过租约与 Ga 的第二条入口。
async function dispatchControlNode(
  deps: DispatchDeps,
  p: DispatchParams,
  row: DispatchRow,
  control: Exclude<ControlNodeConfig, { kind: 'tool' }>,
  spec: NodeSpec,
): Promise<DispatchOutcome> {
  if (control.kind === 'policy') return dispatchPolicyNode(deps, p, row, control, spec)
  if (control.kind === 'approval') return dispatchApprovalNode(deps, p, row, control, spec)
  if (control.kind === 'branch') return dispatchBranchNode(deps, p, row, control, spec)
  if (control.kind === 'parallel') return dispatchParallelNode(deps, p, row, control, spec)
  try {
    acquireNodeRun(deps.runtime, {
      nodeRunId: row.node_run_id,
      ownerEpoch: p.ownerEpoch ?? deps.db.epoch,
      leaseTtlMs: p.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS,
      now: p.now,
    })
    const now = p.now
    if (control.kind === 'wait') {
      inTx(deps.db, (tx) => {
        tx.run("UPDATE node_runs SET side_effect_policy = 'pure' WHERE node_run_id = ?", [row.node_run_id])
        const current = loadNodeRun(tx, row.node_run_id)
        // 控制节点只走 applyTransition：transitionNode 是报告/执行器那条入口，不接受控制节点
        applyTransition(tx, deps.secret, {
          nodeRunId: row.node_run_id,
          from: ['dispatched'],
          to: 'started',
          attempt: current.attempt,
          expectedRevision: current.revision,
          now,
        })
        enterWaiting(tx, deps.secret, {
          nodeRunId: row.node_run_id,
          attempt: current.attempt,
          runId: current.run_id,
          waitKind: control.waitKind,
          match: control.match,
          idempotencyKey: control.idempotencyKey,
          fromSeq: control.fromSeq,
          maxWaitMs: control.maxWaitMs,
          now,
          clock: deps.runtime.clock,
        })
      })
      return { node_run_id: row.node_run_id, node_id: row.node_id, status: 'waiting', reason: 'wait_registered' }
    }
    if (!deps.catalog) {
      throw new Error('subworkflow 节点缺少工作流目录，不能固定子流程版本')
    }
    const child = inTx(deps.db, (tx) => {
      const current = loadNodeRun(tx, row.node_run_id)
      applyTransition(tx, deps.secret, {
        nodeRunId: row.node_run_id,
        from: ['dispatched'],
        to: 'started',
        attempt: current.attempt,
        expectedRevision: current.revision,
        now,
      })
      // 父节点的副作用等级由 startSubworkflowNode 按子图静态下界写入，不能在这里写死 pure。
      return startSubworkflowNode(tx, deps.secret, deps.catalog!, {
        nodeRunId: row.node_run_id,
        attempt: current.attempt,
        workflowId: control.workflowId,
        workflowVersion: control.workflowVersion,
        resumeFrom: control.resumeFrom,
        now,
      })
    })
    return {
      node_run_id: row.node_run_id,
      node_id: row.node_id,
      status: 'waiting',
      reason: 'child_run:' + child.run_id,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const code = dispatchErrorCode(err)
    // 初始化失败必须把已经拿到的租约与 dispatched 状态一起收干净：
    // 只返回 failed 而不改库，会留下“API 说失败、节点还 dispatched 且持租约”的分叉，
    // closeRun 也永远等不到终态（审计 P2-2）。
    return outcomeForSettlement(failControlDispatch(deps, p, row, reason, code), row, reason, code as DispatchOutcomeErrorCode)
  }
}

function dispatchParallelNode(deps: DispatchDeps, p: DispatchParams, row: DispatchRow,
  parallel: Extract<ControlNodeConfig, { kind: 'parallel' }>, spec: NodeSpec): DispatchOutcome {
  const ref = { node_run_id: row.node_run_id, node_id: row.node_id }
  try {
    if (spec.tools.length > 0) throw new OrchError('TOOL_NOT_ALLOWED', 'parallel 节点不直接调用工具')
    inTx(deps.db, tx => {
      startSynchronousNode(tx, deps, p, row)
      const input = ruleNodeInput(tx, deps.secret, p.runId, row.node_id, parallel.definition, spec.input ?? {})
      openWorkflowParallel(tx, deps.secret, deps.runtime.catalog, deps.runtime.clock, {
        runId: p.runId, nodeRunId: row.node_run_id, definition: parallel.definition, role: parallel.role, input, now: p.now,
      })
    })
    return { ...ref, status: 'waiting', reason: 'parallel_members_pending' }
  } catch (error) {
    return settleSynchronousError(deps, p, row, error)
  }
}

async function dispatchToolNode(deps: DispatchDeps, p: DispatchParams, row: DispatchRow, spec: NodeSpec, retryOnQueueFull: boolean): Promise<DispatchOutcome> {
  const ref = { node_run_id: row.node_run_id, node_id: row.node_id }
  if (spec.tools.length > 0) return { ...ref, status: 'skipped', reason: '工具命令只能来自发布版本', error_code: 'TOOL_NOT_ALLOWED' }
  if (!deps.executeNode && !deps.executor) return { ...ref, status: 'waiting', reason: 'tool_host_unavailable', error_code: 'EVIDENCE_SOURCE_UNAVAILABLE' }
  const params: RunNodeParams = {
    standaloneTool: true, nodeRunId: row.node_run_id, nodeId: row.node_id, attempt: row.attempt, queuedGeneration:row.action_generation, tools: [], input: {}, outputSchema: {},
    now: p.now, ownerEpoch: p.ownerEpoch ?? deps.db.epoch, leaseTtlMs: p.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS,
    leaseRenewIntervalMs: p.leaseRenewIntervalMs, ...deps.executionLimits,
  }
  try {
    const outcome = deps.executeNode ? await deps.executeNode(params) : await runStandaloneToolNode(deps.executor!, params)
    if (outcome.final_status === 'waiting' || outcome.final_status === 'startup_unknown' || outcome.final_status === 'stopping' || outcome.final_status === 'timing_out') {
      return { ...ref, status: 'waiting', reason: outcome.reason ?? outcome.final_status }
    }
    return { ...ref, status: outcome.final_status === 'done' ? 'done' : 'failed', reason: outcome.reason, evidence_source: outcome.evidence?.source }
  } catch (error) {
    if (retryOnQueueFull && error instanceof ExecutionQueueFullError) throw error
    if (isLocalExecutionDenial(error)) return outcomeForSettlement(
      settleLocalExecutionDenial(deps,p,row,error),row,error.message,error.code)
    return settleSynchronousError(deps, p, row, error)
  }
}

function dispatchPolicyNode(
  deps: DispatchDeps, p: DispatchParams, row: DispatchRow, policy: Extract<ControlNodeConfig, { kind: 'policy' }>, spec: NodeSpec,
): DispatchOutcome {
  const nodeRunId = row.node_run_id
  const nodeId = row.node_id
  try {
    if (spec.tools.length > 0) throw new OrchError('TOOL_NOT_ALLOWED', 'policy 节点不允许调用工具')
    inTx(deps.db, (tx) => {
      startSynchronousNode(tx, deps, p, row)
      const input = ruleNodeInput(tx, deps.secret, p.runId, nodeId, policy.definition, spec.input ?? {})
      const outcome = recordPolicyEvaluation(tx, deps.secret, nodeRunId, policy.config.condition, input, { ruleId: policy.config.rule_id ?? nodeId })
      finishSynchronousNode(tx, deps, p, row, { reason: 'policy_evaluated', decision: outcome.decision })
    })
    return { node_run_id: nodeRunId, node_id: nodeId, status: 'done' }
  } catch (error) {
    return settleSynchronousError(deps, p, row, error)
  }
}

function dispatchBranchNode(
  deps: DispatchDeps, p: DispatchParams, row: DispatchRow, branch: Extract<ControlNodeConfig, { kind: 'branch' }>, spec: NodeSpec,
): DispatchOutcome {
  const nodeRunId = row.node_run_id
  try {
    if (spec.tools.length > 0) throw new OrchError('TOOL_NOT_ALLOWED', 'branch 节点不允许调用工具')
    const output = inTx(deps.db, (tx) => {
      startSynchronousNode(tx, deps, p, row)
      const input = ruleNodeInput(tx, deps.secret, p.runId, row.node_id, branch.definition, {})
      const decisionId = 'dec_' + uuidv7()
      const choice = applyBranchRoute(tx, deps.secret, { nodeRunId, attempt: row.attempt, from: ['started'],
        edges: branchEdgesOf(branch.definition, branch.branchId), input, now: p.now, decisionId, runId: p.runId, approver: 'human',
      })
      if (choice.kind === 'blocked') {
        releaseLease(tx, { nodeRunId, now: p.now })
        tx.run("UPDATE node_runs SET side_effect_policy='pure', side_effect_verified_none=1 WHERE node_run_id=?", [nodeRunId])
        appendEvent(tx, { type: 'decision.created', runId: p.runId, nodeRunId, decisionId, payload: { kind: 'rule_ambiguous' } })
        return { status: 'waiting' as const, reason: 'rule_ambiguous' }
      }
      persistBranchSelection(tx, deps.secret, branch.definition, { runId: p.runId, nodeRunId, branchId: branch.branchId, targetId: choice.to, now: p.now })
      finishSynchronousNode(tx, deps, p, row, { reason: 'branch_selected', target_node_id: choice.to })
      return { status: 'done' as const }
    })
    return { node_run_id: nodeRunId, node_id: row.node_id, ...output }
  } catch (error) {
    return settleSynchronousError(deps, p, row, error)
  }
}

function dispatchApprovalNode(
  deps: DispatchDeps, p: DispatchParams, row: DispatchRow, approval: Extract<ControlNodeConfig, { kind: 'approval' }>, spec: NodeSpec,
): DispatchOutcome {
  const nodeRunId = row.node_run_id
  try {
    if (spec.tools.length > 0) throw new OrchError('TOOL_NOT_ALLOWED', 'approval 节点不允许调用工具')
    const bound = { run_id: p.runId, node_run_id: nodeRunId, attempt: row.attempt, definition_hash: approval.definitionHash }
    const hash = sha256Hex(canonicalJson(bound))
    const result = inTx(deps.db, (tx) => {
      const current = loadNodeRun(tx, nodeRunId)
      if (current.status !== 'queued' || current.attempt !== row.attempt) {
        throw new OrchError('STALE_GENERATION', '审批节点已被处理')
      }
      const decision = tx.get<{ decision_id: string; status: string; closed_reason: string | null; approver: string }>(
        "SELECT decision_id,status,closed_reason,approver FROM decisions WHERE run_id=? AND node_run_id=? AND kind='pre_execution' AND content_hash=?",
        [p.runId, nodeRunId, hash],
      )
      if (decision) {
        if (decision.approver !== 'human' || decision.status !== 'resolved' || decision.closed_reason !== 'approved') {
          throw new OrchError('DECISION_REQUIRED', '没有与此审批节点绑定的有效人工批准')
        }
        startSynchronousNode(tx, deps, p, row)
        appendNodeRunEvent(tx, deps.secret, nodeRunId, 'approval.completed', { decision_ref: decision.decision_id, payload: {} })
        finishSynchronousNode(tx, deps, p, row, { reason: 'approval_approved', decision_id: decision.decision_id })
        return { status: 'done' as const }
      }
      assertNodeRunReadyInTx(tx, deps.runtime, nodeRunId)
      const decisionId = 'dec_' + uuidv7()
      openDecision(tx, { decisionId, runId: p.runId, nodeRunId, kind: 'pre_execution', approver: 'human', contentHash: hash,
        payload: { node_type: 'approval', target_summary: approval.config.prompt, on_timeout: approval.config.on_timeout, required_evidence: [] },
        createdAt: p.now, expiresAt: new Date(Date.parse(p.now) + 24 * 60 * 60 * 1000).toISOString(),
      })
      tx.run("UPDATE node_runs SET side_effect_policy='pure', side_effect_verified_none=1 WHERE node_run_id=?", [nodeRunId])
      enterBlockedPre(tx, deps.secret, { nodeRunId, attempt: row.attempt, decisionId, actionGeneration: current.action_generation, now: p.now })
      appendEvent(tx, { type: 'decision.created', runId: p.runId, nodeRunId, decisionId, payload: { kind: 'pre_execution' } })
      return { status: 'waiting' as const, reason: 'approval_required' }
    })
    return { node_run_id: nodeRunId, node_id: row.node_id, ...result }
  } catch (error) {
    return settleSynchronousError(deps, p, row, error)
  }
}

function startSynchronousNode(tx: Tx, deps: DispatchDeps, p: DispatchParams, row: DispatchRow): void {
  const nodeRunId = row.node_run_id
  acquireNodeRunInTx(tx, deps.runtime, {
    nodeRunId, attempt:row.attempt, queuedGeneration:row.action_generation,
    ownerEpoch: p.ownerEpoch ?? deps.db.epoch,
    leaseTtlMs: p.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS,
    now: p.now,
  })
  applyTransition(tx, deps.secret, { nodeRunId, from: ['dispatched'], to: 'started', attempt: row.attempt, now: p.now })
}

function finishSynchronousNode(tx: Tx, deps: DispatchDeps, p: DispatchParams, row: DispatchRow, evidence: object): void {
  const nodeRunId = row.node_run_id
  applyTransition(tx, deps.secret, {
    nodeRunId, from: ['started'], to: 'done', ruleId: 'M-44', attempt: row.attempt, now: p.now,
    patch: { side_effect_policy: 'pure', side_effect_verified_none: 1 },
  })
  releaseLease(tx, { nodeRunId, now: p.now })
  appendNodeRunEvent(tx, deps.secret, nodeRunId, 'status_changed', { from: 'started', to: 'done', ...evidence })
}

function settleSynchronousError(deps: DispatchDeps, p: DispatchParams, row: DispatchRow, error: unknown): DispatchOutcome {
  const reason = error instanceof Error ? error.message : String(error)
  const code = dispatchErrorCode(error)
  const currentStatus = currentStatusOf(deps, row.node_run_id)
  if (currentStatus !== null && (code === 'STALE_GENERATION' || code === 'RESOLUTION_NOT_AVAILABLE')) {
    return outcomeForSettlement({ kind: 'already_moved', currentStatus }, row, reason, code)
  }
  const settled = code ? failQueuedNode(deps, p, row, reason, code)
    : { kind: 'storage_error' as const, error, persistedStatus: currentStatus ?? undefined }
  return outcomeForSettlement(settled, row, reason, code)
}

/**
 * 控制节点初始化失败的收口：按当前 revision 做 CAS，清租约与执行器绑定，落 dispatch.failed 事件。
 * 返回是否真的把这一行收成终态；并发已改走的行不覆盖别人的结论。
 */
export function failControlDispatch(
  deps: Pick<DispatchDeps, 'db' | 'secret'>,
  p: { now: string },
  row: { node_run_id: string; node_id: string; attempt: number },
  reason: string,
  code: string,
): DispatchSettlement {
  try {
    return inTx(deps.db, (tx): DispatchSettlement => {
      const current = loadNodeRun(tx, row.node_run_id)
      if (!['leased', 'dispatched', 'started'].includes(current.status)) {
        return { kind: 'already_moved', currentStatus: current.status }
      }
      applyTransition(tx, deps.secret, {
        nodeRunId: row.node_run_id,
        from: ['leased', 'dispatched', 'started'],
        to: 'failed',
        // 派发期初始化失败走 liveness 的失败边，显式点名，不借控制节点出口
        ruleId: 'M-48',
        attempt: current.attempt,
        expectedRevision: current.revision,
        now: p.now,
        patch: {
          lease_id: null,
          lease_expires_at: null,
          executor_session_id: null,
          executor_agent_id: null,
          wait_started_at: null,
          // 控制节点在派发期没有执行任何工具：副作用事实是「零副作用、无需核实」，
          // 不能让 run 终态误报成 failed_with_unverified（S3 第 11 轮 P2-1）。
          side_effect_policy: 'pure',
          side_effect_verified_none: 1,
        },
        context: { hasToolCall: false, cancelResult: null, hangReason: null, sideEffectVerifiedNone: true },
      })
      appendNodeRunEvent(tx, deps.secret, row.node_run_id, 'dispatch.failed', { reason, error_code: code })
      return { kind: 'applied' }
    })
  } catch (err) {
    const current = currentStatusOf(deps, row.node_run_id)
    if (current !== null && !['leased', 'dispatched', 'started'].includes(current)) {
      return { kind: 'already_moved', currentStatus: current }
    }
    return { kind: 'storage_error', error: err, persistedStatus: current === null ? 'unknown' : current }
  }
}
