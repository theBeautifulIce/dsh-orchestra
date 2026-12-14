import { OrchError } from '../../core/errors.ts'
import type { DecisionPriority } from '../../core/decision-priority.ts'
import type { DecisionKind } from '../../core/state-machine.ts'
import { defaultApprover } from '../decision/approver.ts'
import { appendEvent } from '../../infra/db/ledger.ts'
import { decisionConfirmRequired } from './start-run.ts'
import type { Tx } from '../../infra/sqlite/driver.ts'

export const DECISION_KINDS: readonly DecisionKind[] = [
  'pre_execution',
  'action_overrun',
  'abandon_ack',
  'verify_human',
  'audit_result',
  'rule_ambiguous',
  'startup_unknown',
  'report_contradicted',
]

export const ACTIVE_STATUSES = "('pending', 'acknowledged', 'blocked_for_human')"

export type DecisionDraft = {
  decisionId: string
  runId: string
  nodeRunId: string | null
  kind: DecisionKind
  payload?: Record<string, unknown>
  createdAt?: string
  // I6：审批绑定内容哈希与有效期；内容变或过期，审批不得放行。
  contentHash?: string | null
  expiresAt?: string | null
  // 批准人档位；旧调用不传时用 either，保持既有行为
  approver?: string
  // 升级规则命中时置 1，批准动作必须带 confirm
  confirmRequired?: boolean
  priority?: { level: DecisionPriority; reason: string }
}

export function activeDecision(tx: Tx, runId: string, kind: DecisionKind, nodeRunId: string | null): { decision_id: string } | undefined {
  return tx.get<{ decision_id: string }>(
    'SELECT decision_id FROM decisions WHERE run_id = ? AND kind = ? ' +
      'AND ((node_run_id IS NULL AND ? IS NULL) OR node_run_id = ?) ' +
      `AND status IN ${ACTIVE_STATUSES} LIMIT 1`,
    [runId, kind, nodeRunId, nodeRunId],
  )
}

export function openDecision(tx: Tx, draft: DecisionDraft): void {
  if (!DECISION_KINDS.includes(draft.kind)) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '未知的 decision kind', { kind: draft.kind })
  }
  const dup = activeDecision(tx, draft.runId, draft.kind, draft.nodeRunId)
  if (dup) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '同一 kind 已有活跃 decision', {
      decisionId: dup.decision_id,
      kind: draft.kind,
      nodeRunId: draft.nodeRunId,
    })
  }
  const payload = draft.payload ?? {}
  const actionCategory = typeof payload.action_category === 'string' ? payload.action_category : undefined
  const approver = draft.approver ?? defaultApprover(draft.kind, actionCategory)
  // 任务级 escalations 在开卡时就要翻成 confirm_required，不能只写字段没人读。
  const nodeType = typeof payload.node_type === 'string' ? payload.node_type : undefined
  const confirmRequired = draft.confirmRequired ?? decisionConfirmRequired(tx, draft.runId, {
    nodeType,
    actionCategory,
    workflowId: typeof payload.workflow_id === 'string' ? payload.workflow_id : undefined,
    workflowVersion: typeof payload.workflow_version === 'string' ? payload.workflow_version : undefined,
  })
  const context = tx.get<{ side_effect_policy: string | null; node_status: string | null; autonomy: string }>(
    `SELECT n.side_effect_policy, n.status AS node_status, t.autonomy
    FROM runs r JOIN tasks t ON t.task_id = r.task_id
    LEFT JOIN node_runs n ON n.run_id = r.run_id AND n.node_run_id = ? WHERE r.run_id = ?`, [draft.nodeRunId, draft.runId],
  )
  const priority = draft.priority ?? decisionPriority(draft.kind, context?.side_effect_policy, approver, confirmRequired)
  const expiresByEscalation = context?.node_status === 'blocked_post' || (context && timeoutDisposition(context.autonomy) === 'hold_for_human')
  // Other kinds already call for an operator (execution gates, recovery, or unresolved rules).
  // An ordinary audit can wait for its existing resolution or timeout without asking a person.
  const humanAttention = context?.autonomy !== 'autonomous' || draft.kind !== 'audit_result'
    || approver === 'human' || confirmRequired || actionCategory === 'irreversible'
    || context.side_effect_policy === 'irreversible' || context.node_status === 'blocked_post'
  const workflowApproval = draft.kind === 'pre_execution' && nodeType === 'approval' && draft.expiresAt !== undefined
  const expiry = draft.kind === 'report_contradicted'
    ? { effect: 'none', reason: '报告冲突只由人工处理。' }
      : draft.kind === 'abandon_ack' && draft.expiresAt ? { effect: 'escalate_only', reason: '签字超时后暂停运行并交人工处理。' }
        : expiresByEscalation && !workflowApproval ? { effect: 'escalate_only', reason: '当前执行策略只升级给人工处理。' }
      : { effect: 'auto_resolve', reason: '超时后按已记录的默认规则处理。' }
  tx.run(
    'INSERT INTO decisions (decision_id, run_id, node_run_id, kind, status, revision, payload_json, content_hash, expires_at, approver, '
    + "confirm_required, created_at, priority, priority_reason, expiry_effect, expiry_effect_reason, human_attention) VALUES (?, ?, ?, ?, 'pending', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      draft.decisionId,
      draft.runId,
      draft.nodeRunId,
      draft.kind,
      JSON.stringify(payload),
      draft.contentHash ?? null,
      draft.expiresAt ?? null,
      approver,
      confirmRequired ? 1 : 0,
      draft.createdAt ?? new Date().toISOString(),
      priority.level, priority.reason, expiry.effect, expiry.reason, humanAttention ? 1 : 0,
    ],
  )
}

function decisionPriority(kind: DecisionKind, sideEffectPolicy: string | null | undefined, approver: string, confirmRequired: boolean): {
  level: DecisionPriority; reason: string
} {
  if (sideEffectPolicy === 'irreversible' && approver === 'human' && ['pre_execution', 'verify_human', 'action_overrun'].includes(kind)) {
    return { level: 'critical', reason: '不可逆操作需要人工审批或核实。' }
  }
  if (kind === 'report_contradicted') return { level: 'high', reason: '执行报告与已记录的处理决定冲突，需要人工核对。' }
  if (confirmRequired) return { level: 'high', reason: '任务升级规则要求二次确认。' }
  return { level: 'normal', reason: '按常规审批流程处理。' }
}

export type DecisionTimeoutDisposition = 'default_action' | 'hold_for_human'

// supervised 是唯一不允许超时自动收口的档位；其余档位按默认动作过期。
export function timeoutDisposition(autonomy: string): DecisionTimeoutDisposition {
  return autonomy === 'supervised' ? 'hold_for_human' : 'default_action'
}

const ACTIVE_STATUS_LIST = ['pending', 'acknowledged', 'blocked_for_human'] as const

export type CancelDecisionParams = {
  decisionId: string
  now: string
  // cancelled：因为 run/节点被取消而关闭；expired_final：真正超时
  reason: 'cancelled' | 'expired_final'
  resolvedBy?: string | null
}

/**
 * 关闭一张活跃裁决卡：revision CAS、resolved_by、decision.resolved 事件三件套齐活。
 * 以前取消路径直接 UPDATE，既没 CAS 也没事件，还把“取消”记成 expired_final（G3 r11 P2）。
 */
export function cancelDecision(tx: Tx, _secret: string, p: CancelDecisionParams): { changed: boolean; revision: number | null } {
  const current = tx.get<{ status: string; revision: number; run_id: string }>(
    'SELECT status, revision, run_id FROM decisions WHERE decision_id = ?',
    [p.decisionId],
  )
  if (!current) return { changed: false, revision: null }
  if (!(ACTIVE_STATUS_LIST as readonly string[]).includes(current.status)) {
    return { changed: false, revision: current.revision }
  }
  const res = tx.run(
    'UPDATE decisions SET status = ?, revision = revision + 1, closed_reason = ?, decided_at = ?, resolved_by = COALESCE(?, resolved_by) '
    + `WHERE decision_id = ? AND revision = ? AND status IN ${ACTIVE_STATUSES}`,
    ['resolved', p.reason, p.now, p.resolvedBy ?? 'system:cancel', p.decisionId, current.revision],
  )
  if (res.changes !== 1) return { changed: false, revision: null }
  appendEvent(tx, {
    type: 'decision.resolved',
    payload: {
      decisionId: p.decisionId,
      revision: current.revision + 1,
      resolution: p.reason === 'cancelled' ? 'cancelled' : 'expired',
      status: 'resolved',
      resolvedBy: p.resolvedBy ?? 'system:cancel',
    },
  })
  return { changed: true, revision: current.revision + 1 }
}
