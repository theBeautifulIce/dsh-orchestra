// 恢复不确定的节点：宿主确认后收口（评审 P2-4）
// 扫描对 recovery_uncertain 的节点一律不推进；这里给出唯一的合法出口，
// 纯事件等待没有执行器；已确认其计时无法恢复时，按控制步骤失败收口。
import { OrchError } from '../../core/errors.ts'
import type { NodeStatus } from '../../core/state-machine.ts'
import type { Tx } from '../../infra/sqlite/driver.ts'
import { appendNodeRunEvent } from '../../infra/db/ledger.ts'
import { applyTransition } from './nodes.ts'
import { cancelWait } from './wait.ts'
import { closeRun } from './run-close.ts'
import { RECOVERY_CHANNEL_COLUMNS } from '../queries/recovery.ts'
import { retireOrdinaryStartupDecision } from '../decision/ordinary-recovery.ts'

export type RecoveryResolution = 'mark_indeterminate_side_effect'

export type RecoveryResolveRequest = {
  nodeRunId: string
  revision: number
  resolution: RecoveryResolution
  now: string
}

export type RecoveryResolveResult = {
  node_run_id: string
  from: string
  to: 'indeterminate_side_effect' | 'failed'
  channel: string | null
}

type Row = {
  status: string
  attempt: number
  revision: number
  recovery_uncertain: string | null
  run_id: string
  node_type: string
  side_effect_policy: string
  tool_start_at: string | null
}

export function resolveRecoveryUncertain(tx: Tx, secret: string, req: RecoveryResolveRequest): RecoveryResolveResult {
  const row = tx.get<Row>(
    'SELECT status, attempt, revision, recovery_uncertain, run_id, node_type, side_effect_policy, tool_start_at FROM node_runs WHERE node_run_id = ?',
    [req.nodeRunId],
  )
  if (!row) throw new OrchError('NOT_FOUND', '节点不存在', { nodeRunId: req.nodeRunId })
  if (row.recovery_uncertain === null) {
    throw new OrchError('STALE_GENERATION', '这个节点没有待处理的恢复不确定状态', { nodeRunId: req.nodeRunId })
  }
  if (row.revision !== req.revision) {
    throw new OrchError('STALE_GENERATION', 'revision 已过期，先重新读取节点', {
      nodeRunId: req.nodeRunId, expected: req.revision, actual: row.revision,
    })
  }
  // 等待登记必须一起收掉：残留 active 登记会让这个 run 之后每次 wakeOnEvent 整笔回滚（S3 r19 P2-3）
  const activeWait = cancelWait(tx, req.nodeRunId, req.now)
  const controlWait = activeWait && row.node_type === 'wait' && row.side_effect_policy === 'pure'
    && !row.tool_start_at && row.status === 'waiting' && row.recovery_uncertain === 'wait_timer'
  const target = controlWait ? 'failed' : 'indeterminate_side_effect'
  const cols = RECOVERY_CHANNEL_COLUMNS[row.recovery_uncertain]
  // 通道锚点一起清掉：留着的话下一次重启扫描还会按同一通道把它标回不确定
  const patch: Record<string, string | number | null> = {
    recovery_uncertain: null,
    recovery_uncertain_at: null,
  }
  if (cols) {
    patch[cols.deadline] = null
    patch[cols.boot] = null
    patch[cols.monotonic] = null
    patch[cols.checkpoint] = null
  }
  applyTransition(tx, secret, {
    nodeRunId: req.nodeRunId,
    from: [row.status as NodeStatus],
    to: target,
    attempt: row.attempt,
    now: req.now,
    ruleId: controlWait ? 'M-64' : 'M-50',
    context: { controlCompletion: controlWait, hasToolCall: false, sideEffectVerifiedNone: controlWait, hangReason: null, cancelResult: null },
    expectedRevision: req.revision,
    bumpRearm: true,
    patch,
  })
  appendNodeRunEvent(tx, secret, req.nodeRunId, 'recovery.confirmed', {
    from: row.status,
    to: target,
    channel: row.recovery_uncertain,
    resolution: req.resolution,
  })
  if (row.status === 'startup_unknown') retireOrdinaryStartupDecision(tx, secret, req.nodeRunId, req.now, 'cancelled')
  if (controlWait) closeRun(tx, secret, row.run_id, req.now)
  return { node_run_id: req.nodeRunId, from: row.status, to: target, channel: row.recovery_uncertain }
}

/** Older releases recorded the human confirmation but left a pure control node awaiting side-effect review. */
export function closeConfirmedLegacyWaits(tx: Tx, secret: string, now: string, skip: ReadonlySet<string>) {
  const candidates = tx.all<{ node_run_id: string; attempt: number; revision: number; payload: string }>(`
    SELECT n.node_run_id, n.attempt, n.revision, e.payload FROM node_runs n
    JOIN wait_registrations w ON w.node_run_id=n.node_run_id AND w.run_id=n.run_id AND w.state='cancelled'
    JOIN node_run_events e ON e.node_run_id=n.node_run_id AND e.seq=(SELECT MAX(last.seq) FROM node_run_events last WHERE last.node_run_id=n.node_run_id)
    WHERE n.status='indeterminate_side_effect' AND n.node_type='wait' AND n.side_effect_policy='pure'
      AND n.tool_start_at IS NULL AND n.recovery_uncertain IS NULL AND n.hang_reason IS NULL
      AND n.blocked_decision_id IS NULL AND n.contradiction_decision_id IS NULL AND e.type='recovery.confirmed' AND json_valid(e.payload)
      AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.node_run_id=n.node_run_id AND d.status IN ('pending','acknowledged','blocked_for_human'))`)
  for (const row of candidates) {
    if (skip.has(row.node_run_id)) continue
    const evidence = JSON.parse(row.payload)
    if (evidence?.from !== 'waiting' || evidence.to !== 'indeterminate_side_effect' || evidence.channel !== 'wait_timer'
      || evidence.resolution !== 'mark_indeterminate_side_effect') continue
    applyTransition(tx, secret, {
      nodeRunId: row.node_run_id, from: ['indeterminate_side_effect'], to: 'failed', ruleId: 'M-52',
      attempt: row.attempt, expectedRevision: row.revision, now, bumpRearm: true,
    })
    appendNodeRunEvent(tx, secret, row.node_run_id, 'wait.recovery_closed', { reason: 'confirmed_timer_unavailable' })
  }
}
