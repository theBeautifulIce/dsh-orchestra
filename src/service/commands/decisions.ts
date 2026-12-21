import { armWatch } from '../delivery-watch.ts'
import { terminalRunStatuses } from '../../core/task-controls.ts'
// src/service/commands/decisions.ts —— 八种 decision 的生成、查重与收口（S3 Task 3，规格 3.6）
import { OrchError } from '../../core/errors.ts'
import type { DecisionKind } from '../../core/state-machine.ts'
import { assertApprover, type Actor, type Approver } from '../decision/approver.ts'
import { appendEvent, appendNodeRunEvent, assertChainIntact } from '../../infra/db/ledger.ts'
import { closeRun } from './run-close.ts'
import { settleDecisionOutcome } from './effects.ts'
import { applyTransition } from './nodes.ts'
import type { Tx } from '../../infra/sqlite/driver.ts'
import { requestHashOf, runIdempotentCommand } from './idempotency.ts'
import { abandonOrdinaryRecovery, applyOrdinaryEffectResolution, confirmOrdinaryUnsentAttempt, expireOrdinaryAbandon,
  ordinaryEffectResolution, ordinaryRecoveryBound, signOrdinaryAbandon } from '../decision/ordinary-recovery.ts'
import { applyOrdinaryLiveResolution, isOrdinaryLiveResolution, type OrdinaryLiveRecovery } from '../decision/ordinary-live-recovery.ts'
import {
  ACTIVE_STATUSES,
  type DecisionDraft,
  activeDecision,
  openDecision,
  timeoutDisposition,
  cancelDecision,
} from './decision-store.ts'
export {
  DECISION_KINDS,
  type DecisionDraft,
  activeDecision,
  openDecision,
  type DecisionTimeoutDisposition,
  timeoutDisposition,
  type CancelDecisionParams,
  cancelDecision,
} from './decision-store.ts'

export function acknowledgeDecision(tx: Tx, req: { decisionId: string; revision: number; operationId: string; actor: Actor; now: string }) {
  const kind = 'decision.acknowledge'
  const decision = tx.get<{ run_id: string; node_run_id: string | null; approver: string }>(
    'SELECT run_id, node_run_id, approver FROM decisions WHERE decision_id = ?', [req.decisionId],
  )
  if (!decision) throw new OrchError('NOT_FOUND', '找不到这条决定')
  assertApprover({ approver: decision.approver as Approver, actor: req.actor })
  return runIdempotentCommand(tx, {
    kind, operationId: req.operationId, now: req.now,
    requestHash: requestHashOf(kind, { decision_id: req.decisionId, revision: req.revision, actor: req.actor.id }),
  }, () => {
    const result = tx.run("UPDATE decisions SET status = 'acknowledged', revision = revision + 1 WHERE decision_id = ? AND revision = ? AND status = 'pending'",
      [req.decisionId, req.revision])
    if (result.changes !== 1) throw new OrchError('DECISION_REVISION_CONFLICT', '决定状态或版本已变')
    appendEvent(tx, {
      type: 'decision.acknowledged', runId: decision.run_id, nodeRunId: decision.node_run_id, decisionId: req.decisionId,
      payload: { actor: req.actor.id, revision: req.revision + 1 },
    })
    return { decisionId: req.decisionId, revision: req.revision + 1 }
  }).result
}

/**
 * 不可逆动作在派发前必须有前置审批（规格 5.6）：
 * - 非 irreversible 不开卡；
 * - 已有活跃 pre_execution 卡时复用，不重复开第二张；
 * - 只写 decision 行，节点迁移交给调用方。
 */
export function ensurePreExecutionDecision(
  tx: Tx,
  draft: DecisionDraft & { policy: 'pure' | 'compensable' | 'irreversible' },
): string | null {
  if (draft.policy !== 'irreversible') return null
  if (draft.kind !== 'pre_execution') {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '不可逆前置审批必须是 pre_execution 卡', { kind: draft.kind })
  }
  const existing = activeDecision(tx, draft.runId, 'pre_execution', draft.nodeRunId)
  if (existing) return existing.decision_id
  openDecision(tx, draft)
  return draft.decisionId
}

export type Resolution =
  | 'approved'
  | 'rejected'
  | 'expired'
  | 'confirm_applied'
  | 'confirm_not_applied'
  | 'confirm_started'
  | 'confirm_started_attested'
  | 'confirm_not_started'
  | 'continue_tracking'
  | 'continue_wait'
  | 'abandon'
  | 'uphold_report'
  | 'uphold_decision'

const FINAL_RESOLUTIONS: readonly Resolution[] = ['approved', 'rejected', 'expired', 'uphold_report', 'uphold_decision']

export type ResolveDecisionRequest = {
  decisionId: string
  revision: number
  resolution: Resolution
  now: string
  requireEffectSettlement?: boolean
  payload?: Record<string, unknown>
  // 批准人校验：actor 必须由命令入口给出，不能从卡类型反推
  actor?: Actor
  evidenceProducers?: readonly string[]
  // escalations 命中 confirm_required=1 时，必须显式带 confirm=true
  confirm?: boolean
  // 审批绑定的内容哈希；卡上有哈希时由调用方带入审批往返，不匹配不放行。
  contentHash?: string | null
}

export type DecisionResolution = {
  decisionId: string
  status: string
  closedReason: string | null
  runId: string
  // 这张卡如果还压着一个 blocked_pre 节点，生产入口要在同一事务里恢复它
  blockedNode: { nodeRunId: string; attempt: number } | null
}

/**
 * 结论落地：
 * - approved/rejected/expired 收口为 resolved，closed_reason 记 approved/rejected/expired_final；
 * - confirm/continue/abandon/uphold 类结论只推进 revision，status 保持原活跃态。
 * CAS 带 revision，旧 revision 抛 DECISION_REVISION_CONFLICT。
 */
const MEMORY_RECOVERY = Symbol('memory-recovery')
const MEMORY_APPROVAL = Symbol('memory-approval')
const REPORT_CONFLICT = Symbol('report-conflict')

export function resolveMemoryRecoveryDecision(tx: Tx, secret: string, req: ResolveDecisionRequest): DecisionResolution {
  return resolveDecision(tx, secret, req, MEMORY_RECOVERY)
}

export function resolveMemoryApprovalDecision(tx: Tx, secret: string, req: ResolveDecisionRequest): DecisionResolution {
  return resolveDecision(tx, secret, req, MEMORY_APPROVAL)
}

/** Used after applyReport verifies the registered report and checks the conflict resolution. */
export function resolveReportContradictionDecision(tx: Tx, secret: string, req: ResolveDecisionRequest): DecisionResolution {
  if (req.actor?.kind !== 'human') throw new OrchError('FORBIDDEN', '报告冲突只能由人工裁决')
  return resolveDecision(tx, secret, req, REPORT_CONFLICT)
}

export function resolveDecision(tx: Tx, secret: string, req: ResolveDecisionRequest, scope?: symbol,
  liveRecovery?: OrdinaryLiveRecovery): DecisionResolution {
  if (scope !== MEMORY_RECOVERY && tx.get(
    'SELECT 1 FROM memory_write_recoveries WHERE decision_id = ? OR abandon_ack_id = ?',
    [req.decisionId, req.decisionId],
  )) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '记忆恢复决定必须走带对账证据的恢复命令')
  if (scope !== MEMORY_APPROVAL && tx.get('SELECT 1 FROM memory_batches WHERE decision_id = ?', [req.decisionId])) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '记忆审批必须同时记录批次批准快照')
  }
  const current = tx.get<{ decision_id: string; kind: string; status: string; payload_json: string; approver: string; confirm_required: number; run_id: string; node_run_id: string | null; revision: number; expires_at: string | null }>(
    'SELECT decision_id, kind, status, payload_json, approver, confirm_required, run_id, node_run_id, revision, expires_at FROM decisions WHERE decision_id = ?',
    [req.decisionId],
  )
  if (!current) {
    throw new OrchError('DECISION_REVISION_CONFLICT', 'decision 不存在', { decisionId: req.decisionId })
  }
  const upholding = req.resolution === 'uphold_report' || req.resolution === 'uphold_decision'
  if ((current.kind === 'report_contradicted' || upholding || scope === REPORT_CONFLICT)
    && !(current.kind === 'report_contradicted' && upholding && scope === REPORT_CONFLICT)) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '报告冲突必须走已登记回报的收口流程')
  }
  if (current.confirm_required === 1 && req.confirm !== true) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '这张 decision 命中升级规则，必须显式确认', {
      decisionId: req.decisionId,
    })
  }
  const actor = req.actor
  if (!actor) {
    throw new OrchError('FORBIDDEN', '必须说明批准人', { approver: current.approver })
  }
  const producers = [...(req.evidenceProducers ?? [])]
  if (actor.kind === 'agent') {
    const aliases = actor.id.startsWith('agent:') ? [actor.id, actor.id.slice(6)] : [actor.id, 'agent:' + actor.id]
    const produced = tx.get('SELECT 1 FROM node_runs n WHERE n.run_id = ? AND (? IS NULL OR n.node_run_id = ?)'
      + ' AND (n.executor_agent_id IN (?, ?) OR EXISTS (SELECT 1 FROM bridge_stream_cursors c'
      + ' WHERE c.node_run_id = n.node_run_id AND c.attempt = n.attempt AND c.executor_agent_id IN (?, ?))) LIMIT 1',
    [current.run_id, current.node_run_id, current.node_run_id, ...aliases, ...aliases])
    if (produced) producers.push(actor.id)
  }
  assertApprover({
    approver: current.approver as Approver,
    actor,
    evidenceProducers: producers,
  })
  let ordinaryLive: ReturnType<typeof applyOrdinaryLiveResolution> | undefined
  if (scope === undefined && ordinaryRecoveryBound(current) && isOrdinaryLiveResolution(current, req.resolution)) {
    if (current.revision !== req.revision || !['pending', 'acknowledged', 'blocked_for_human'].includes(current.status)) {
      throw new OrchError('DECISION_REVISION_CONFLICT', '裁决修订已改变，请重新选择')
    }
    if (current.expires_at && !(Date.parse(current.expires_at) > (liveRecovery?.clock.sample().wallClockMs ?? Date.parse(req.now)))) {
      throw new OrchError('RESOLUTION_NOT_AVAILABLE', '这条裁决已到期')
    }
    ordinaryLive = applyOrdinaryLiveResolution(tx, current, { ...req, resolution: req.resolution }, liveRecovery)
  }
  const abandoning = scope === undefined && req.resolution === 'abandon'
  const confirmingUnsent = scope === undefined && current.kind === 'startup_unknown'
    && req.resolution === 'confirm_not_started' && ordinaryRecoveryBound(current)
  const ordinaryEffect = scope === undefined && req.requireEffectSettlement
    && (req.resolution === 'confirm_applied' || req.resolution === 'confirm_not_applied')
    ? ordinaryEffectResolution(tx, secret, current, req) : undefined
  if (abandoning) abandonOrdinaryRecovery(tx, secret, current, req)
  if (confirmingUnsent) confirmOrdinaryUnsentAttempt(tx, secret, current, req)
  if (scope === undefined && current.kind === 'abandon_ack' && req.resolution === 'approved') signOrdinaryAbandon(tx, secret, current, req)
  const closing = abandoning || confirmingUnsent || !!ordinaryEffect || ordinaryLive?.closing || FINAL_RESOLUTIONS.includes(req.resolution)
  const nextStatus = closing ? 'resolved' : current.status
  const closedReason = closing
    ? req.resolution === 'expired'
      ? 'expired_final'
      : req.resolution === 'uphold_report'
        ? 'approved'
        : req.resolution === 'uphold_decision' || req.resolution === 'rejected' ? 'rejected'
          : abandoning || confirmingUnsent || ordinaryEffect || ordinaryLive ? 'approved' : req.resolution
    : null
  const payload = ordinaryLive?.payload ?? (ordinaryEffect ? { ...req.payload, effect_verdict: ordinaryEffect.verdict, resolution: req.resolution }
    : abandoning || confirmingUnsent ? { resolution: req.resolution } : req.payload)
  const payloadJson = payload
    ? JSON.stringify({ ...(JSON.parse(current.payload_json) as Record<string, unknown>), ...payload })
    : current.payload_json
  const res = tx.run(
    'UPDATE decisions SET status = ?, revision = revision + 1, closed_reason = ?, decided_at = ?, payload_json = ?, resolved_by = COALESCE(?, resolved_by) ' +
      `WHERE decision_id = ? AND revision = ? AND status IN ${ACTIVE_STATUSES}`,
    [nextStatus, closedReason, closing ? req.now : null, payloadJson, actor.id, req.decisionId, req.revision],
  )
  if (res.changes !== 1) {
    throw new OrchError('DECISION_REVISION_CONFLICT', 'decision 收口 CAS 未命中', {
      decisionId: req.decisionId,
      revision: req.revision,
    })
  }
  const priorExecution = current.node_run_id && (req.resolution === 'confirm_not_started' || req.resolution === 'confirm_not_applied')
    ? tx.get<{ attempt: number; action_generation: number }>(
      'SELECT attempt, action_generation FROM node_runs WHERE node_run_id = ? AND run_id = ?',
      [current.node_run_id, current.run_id],
    ) : undefined
  if (priorExecution && current.node_run_id && actor.kind === 'human') {
    assertChainIntact(tx, secret, current.node_run_id)
    appendNodeRunEvent(tx, secret, current.node_run_id, 'decision.original_finding', {
      decision_id: req.decisionId, revision: req.revision + 1, resolution: req.resolution, actor_kind: actor.kind, actor_id: actor.id,
      ...priorExecution,
    })
  }
  appendEvent(tx, {
    type: 'decision.resolved',
    runId: current.run_id,
    nodeRunId: current.node_run_id,
    decisionId: req.decisionId,
    payload: {
      decisionId: req.decisionId,
      revision: req.revision + 1,
      resolution: req.resolution,
      status: nextStatus,
      resolvedBy: actor.id,
      actorKind: actor.kind,
      ...priorExecution,
    },
  })
  if (current.kind === 'pre_execution' && current.node_run_id && actor.kind === 'human' && req.resolution === 'approved') {
    armWatch(tx, {actor:actor.id,secret}, req.decisionId, current.run_id, current.node_run_id, req.revision+1)
  }
  // 裁决卡收口后，先找回被它压住的节点；生产入口在同一事务里恢复：
  // approved 回 queued，rejected/expired 落 failed。这里只返回事实，状态变更仍走迁移表。
  const blocked = closing
    ? tx.get<{ node_run_id: string; attempt: number }>(
      "SELECT node_run_id, attempt FROM node_runs WHERE blocked_decision_id = ? AND status = 'blocked_pre'",
      [req.decisionId],
    )
    : undefined
  // 副作用结算：人工裁决收口的同一笔事务里落结算行（附录 §4）。
  // 裁决说「已发生」→ decision 分支；说「没发生」→ verified_none 分支（事件带 decision_id）。
  if (closing) {
    const settled = settleDecisionOutcome(tx, secret, { decisionId: req.decisionId, now: req.now })
    if (req.requireEffectSettlement && !settled) {
      throw new OrchError('RESOLUTION_NOT_AVAILABLE', '裁决需要绑定当前运行与尝试的系统核验证据')
    }
    if (ordinaryEffect) applyOrdinaryEffectResolution(tx, secret, req, ordinaryEffect)
  }
  // 裁决卡收口后，若所有节点都已到终态，run 也要在同一笔事务里收口。
  if (closing) closeRun(tx, secret, current.run_id, req.now)
  return {
    decisionId: req.decisionId,
    status: nextStatus,
    closedReason,
    runId: current.run_id,
    blockedNode: blocked
      ? { nodeRunId: blocked.node_run_id, attempt: Number(blocked.attempt) }
      : null,
  }
}

// 继续等 / 继续跟踪：只续一版，不改变 status
export function extendDecision(tx: Tx, secret: string, req: Omit<ResolveDecisionRequest, 'resolution'> & {
  resolution: 'continue_wait' | 'continue_tracking'
}): void {
  resolveDecision(tx, secret, req)
}

export type EscalateOptions = {
  now: string
  blockedAfterMs?: number
  expireAfterMs?: number
}

// run 终态：这些 run 上的卡不再被维护扫描改写
// 旧子流程曾用 done 表示整次运行结束，清理时继续识别。
const RUN_TERMINAL_STATUSES = [...terminalRunStatuses, 'done'] as const
export type SweepDecisionsOptions = EscalateOptions & {
  // 自动过期后要尝试收口对应 run
  closeRunAfter?: boolean
  /** 哈希链已断或已标不确定的节点：不做自动升级、不放行节点（评审 P1-1） */
  skipNodeRunIds?: ReadonlySet<string>
  /** 含断链节点的 run：不做自动收口 */
  skipRunIds?: ReadonlySet<string>
}

export type SweepDecisionsOutcome = {
  blocked: number
  expired: number
  // 被超时收口的裁决卡放掉的 blocked_pre 节点
  releasedNodes: string[]
  closedRuns: string[]
}

function decisionEscalationKey(decisionId: string): string {
  return 'decision.escalation:' + decisionId
}

function decisionEscalationTime(tx: Tx, row: { decision_id: string; revision: number; created_at: string }, now: string): number {
  const idempotencyKey = decisionEscalationKey(row.decision_id)
  const stored = tx.get<{ escalated_at: string }>(
    "SELECT json_extract(payload_redacted, '$.escalated_at') AS escalated_at FROM events WHERE idempotency_key = ?",
    [idempotencyKey],
  )
  if (stored) return Date.parse(stored.escalated_at)

  // Legacy rows can have a newer revision after an operator records "continue waiting".
  const legacy = tx.get<{ occurred_at: string }>(
    "SELECT occurred_at FROM events WHERE type = 'decision.blocked' AND json_valid(payload_redacted) "
      + "AND json_extract(payload_redacted, '$.decisionId') = ? AND json_extract(payload_redacted, '$.revision') <= ? "
      + 'ORDER BY seq DESC LIMIT 1',
    [row.decision_id, row.revision],
  )
  const escalatedAt = legacy && Date.parse(legacy.occurred_at) >= Date.parse(row.created_at) ? legacy.occurred_at : now
  appendEvent(tx, {
    type: 'decision.escalation_clock_restored',
    idempotencyKey,
    payload: { decisionId: row.decision_id, revision: row.revision, escalated_at: escalatedAt },
  })
  return Date.parse(escalatedAt)
}

/**
 * 维护扫描里的决策超时：满 2 小时升级，实际升级后再等 24 小时按默认动作过期。
 * 与单个受理入口共用同一套 CAS 与事件语义；supervised 只升级不自动收口，
 * report_contradicted 满 24 小时只提醒，留给人裁决（规格 3.6）。
 */
export function sweepDecisions(tx: Tx, secret: string, opts: SweepDecisionsOptions): SweepDecisionsOutcome {
  const nowMs = Date.parse(opts.now)
  const oneDayMs = 24 * 60 * 60 * 1000
  const blockedAfterMs = opts.blockedAfterMs ?? 2 * 60 * 60 * 1000
  const expireAfterMs = opts.expireAfterMs ?? oneDayMs
  const rows = tx.all<{
    decision_id: string
    run_id: string
    kind: DecisionKind
    status: string
    revision: number
    created_at: string
    autonomy: string
    human_attention: number | null
    expiry_effect: string | null
    run_status: string | null
    node_status: string | null
    node_type: string | null
    expires_at: string | null
    node_run_id: string | null
    payload_json: string
  }>(
    'SELECT d.decision_id, d.run_id, d.kind, d.status, d.revision, d.created_at, d.node_run_id, d.human_attention, d.expiry_effect, d.expires_at, d.payload_json, '
      + 'COALESCE(t.autonomy, \'autonomous\') AS autonomy, r.status AS run_status, n.status AS node_status, n.node_type '
      + 'FROM decisions d LEFT JOIN runs r ON r.run_id = d.run_id LEFT JOIN tasks t ON t.task_id = r.task_id '
      + 'LEFT JOIN node_runs n ON n.node_run_id = d.node_run_id '
      + 'WHERE NOT EXISTS (SELECT 1 FROM memory_batches b WHERE b.decision_id = d.decision_id) '
      + 'AND NOT EXISTS (SELECT 1 FROM memory_write_recoveries m WHERE m.decision_id = d.decision_id OR m.abandon_ack_id = d.decision_id) '
      + `AND d.status IN ${ACTIVE_STATUSES}`,
  )
  const out: SweepDecisionsOutcome = { blocked: 0, expired: 0, releasedNodes: [], closedRuns: [] }
  for (const row of rows) {
    // 断链/不确定节点上的裁决卡：不自动升级、不放行（评审 P1-1）
    if (row.node_run_id && opts.skipNodeRunIds?.has(row.node_run_id)) continue
    if (opts.skipRunIds?.has(row.run_id)) continue
    // run 已终态：这张卡不再有业务含义，不自动改写也不尝试收口
    if (row.run_status !== null && (RUN_TERMINAL_STATUSES as readonly string[]).includes(row.run_status)) continue
    if (row.kind === 'abandon_ack' && row.expires_at !== null && Date.parse(row.expires_at) <= nowMs) {
      if (expireOrdinaryAbandon(tx, secret, row, opts.now)) out.expired += 1
      continue
    }
    const age = nowMs - Date.parse(row.created_at)
    const reportConflict = row.kind === 'report_contradicted'
    // blocked_post 压在人工核验上：证据门只能由人关，自动过期会留下“卡没了、节点还卡着”的死角
    const holdForHuman = reportConflict || row.kind === 'abandon_ack' || row.node_status === 'blocked_post' || (row.human_attention === null
      ? timeoutDisposition(row.autonomy) === 'hold_for_human'
      : row.expiry_effect === 'escalate_only')
    // 自主审计的静默卡不走人工升级，继续按现有的创建时间计时。
    let expiryAge = row.human_attention === 0 ? age : null
    if (!holdForHuman && row.status === 'blocked_for_human') {
      expiryAge = nowMs - decisionEscalationTime(tx, row, opts.now)
    }
    const workflowApprovalExpired = row.kind === 'pre_execution' && row.node_type === 'approval' && row.expires_at !== null
      && nowMs >= Date.parse(row.expires_at)
    if (workflowApprovalExpired || (!holdForHuman && expiryAge !== null && expiryAge >= expireAfterMs)) {
      const closed = cancelDecision(tx, secret, { decisionId: row.decision_id, now: opts.now, reason: 'expired_final' })
      // 并发的人工裁决抢先改了 revision：本轮不算自动处理成功
      if (!closed.changed) continue
      out.expired += 1
      const released = releaseBlockedPreNode(tx, secret, { decisionId: row.decision_id, now: opts.now })
      if (released) out.releasedNodes.push(released)
      if (opts.closeRunAfter !== false && !opts.skipRunIds?.has(row.run_id)) {
        if (closeRun(tx, secret, row.run_id, opts.now)) out.closedRuns.push(row.run_id)
      }
      continue
    }
    const escalationAfterMs = reportConflict ? oneDayMs : blockedAfterMs
    if (age >= escalationAfterMs && row.status !== 'blocked_for_human' && (row.human_attention !== 0 || holdForHuman)) {
      const res = tx.run(
        "UPDATE decisions SET status = 'blocked_for_human', revision = revision + 1 WHERE decision_id = ? AND revision = ? AND status IN ('pending', 'acknowledged')",
        [row.decision_id, row.revision],
      )
      if (res.changes !== 1) continue
      appendEvent(tx, {
        type: 'decision.blocked',
        ...(reportConflict && { runId: row.run_id, nodeRunId: row.node_run_id, decisionId: row.decision_id }),
        idempotencyKey: decisionEscalationKey(row.decision_id),
        payload: {
          decisionId: row.decision_id,
          revision: row.revision + 1,
          reason: 'timeout_escalated',
          blockedAfterMs: escalationAfterMs,
          escalated_at: opts.now,
        },
      })
      out.blocked += 1
    }
  }
  return out
}

// 自动过期后，压在卡上的 blocked_pre 节点必须一起放掉：否则 run 永远等一个已经关掉的卡。
function releaseBlockedPreNode(tx: Tx, secret: string, p: { decisionId: string; now: string }): string | null {
  const node = tx.get<{ node_run_id: string; attempt: number }>(
    "SELECT node_run_id, attempt FROM node_runs WHERE blocked_decision_id = ? AND status = 'blocked_pre'",
    [p.decisionId],
  )
  if (!node) return null
  try {
    applyTransition(tx, secret, {
      nodeRunId: node.node_run_id,
      from: ['blocked_pre'],
      to: 'failed',
      ruleId: 'M-41',
      attempt: node.attempt,
      now: p.now,
      patch: {
        resume_state: null,
        blocked_decision_id: null,
        lease_id: null,
        lease_expires_at: null,
        executor_session_id: null,
        executor_agent_id: null,
      },
    })
  } catch {
    return null
  }
  appendNodeRunEvent(tx, secret, node.node_run_id, 'decision.expired', {
    decision_id: p.decisionId,
    from: 'blocked_pre',
    to: 'failed',
  })
  return node.node_run_id
}

/** 兼容入口：只关心升级/过期条数的调用方用它。secret 必须是真密钥——事件哈希链要用它验。 */
export function escalateDecisions(tx: Tx, secret: string, opts: EscalateOptions): { blocked: number; expired: number } {
  const out = sweepDecisions(tx, secret, { ...opts, closeRunAfter: false })
  return { blocked: out.blocked, expired: out.expired }
}
