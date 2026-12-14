import { terminalRunSql } from '../../infra/db/terminal-status.ts'
// src/service/commands/run-close.ts —— 运行终态收口（规格 4.8 行 403）
import { hasUnresolvedRework } from '../rework-guards.ts'
import { sha256Hex } from '../../core/canonical.ts'
import { OrchError } from '../../core/errors.ts'
import { hasDeliveryReviewHold } from '../delivery-hold.ts'
import type { Tx } from '../../infra/sqlite/driver.ts'
import { appendEvent } from '../../infra/db/ledger.ts'
import { UNVERIFIED_EFFECT } from '../../infra/db/unverified-effects.ts'
import { assertRunCanTerminal, refreshRunSettling } from './parallel.ts'
import { applyRunAcceptance } from './run-acceptance.ts'
import { finishSubworkflowChild, nodeRunChainIsIntact } from './subworkflow.ts'
import { parallelToleratesMember } from '../parallel-membership.ts'
import { reconcileParallelGroups, type GroupStop } from '../parallel-settlement.ts'
import type { ClockProvider } from '../../core/clock.ts'
import { canCloseLegacyStoppedAck, closeTerminalOrdinaryRecoveryCards, hasUnfinishedOrdinaryAbandon } from '../decision/ordinary-recovery.ts'

import { isRunTerminal, type RunTerminal } from '../../core/task-controls.ts'
import { isTerminal } from '../../core/state-machine.ts'
export { terminalRunStatuses as RUN_TERMINAL, isRunTerminal, type RunTerminal } from '../../core/task-controls.ts'

// 父运行与子运行在同一个事务里依次收口，子运行仍走完整的 closeRun 检查。
export function refreshWorkflowParallelGroups(
  tx: Tx, secret: string, runId: string, now: string, clock?: ClockProvider,
): GroupStop[] {
  return reconcileParallelGroups(tx, secret, runId, now, closeRun, clock)
}

type NodeRow = {
  node_run_id: string
  status: string
  unverified: number
  replacement_node_run_id: string | null
  parent_node_run_id: string | null
}

// 诊断不能写正在检查的账本，也不能让同一事务内其他运行失去收口机会。
const warnings = new WeakMap<Tx['raw'], { until: number; seen: Set<string> }>()

function warnCloseCheck(tx: Tx, runId: string): void {
  try {
    const now = performance.now()
    let window = warnings.get(tx.raw)
    if (!window || now >= window.until) {
      window = { until: now + 60_000, seen: new Set() }
      warnings.set(tx.raw, window)
    }
    if (window.seen.size >= 32) return
    const digest = sha256Hex(runId)
    if (window.seen.has(digest)) return
    window.seen.add(digest)
    process.emitWarning('Orchestra 运行结束检查异常，保留当前状态。运行摘要 ' + digest, 'ORCHESTRA_RUN_CLOSE_CHECK')
  } catch { /* 日志通道故障不能改变事务结果 */ }
}

/**
 * 一轮执行结束后收口 run：
 * - 先按账本重算 settling / pending，再检查未终态节点、活跃 decision 与子 run；
 * - 业务结果优先级严格按 §4.8：失败/超时 > 未替换 orphaned > 未验证副作用 > succeeded；
 * - `cancelled` 只表示“停止意图已生效”，不代表副作用都已核实：
 *   run.terminal 事件同时写 outcome（业务结果，忽略取消意图）与 failed/unverified 节点清单，
 *   调用方判定业务成败要看 outcome，不能只看 runs.status。
 * - 已有终态或条件未满足时返回 null，不写半截。
 */
export function closeRun(tx: Tx, secret: string, runId: string, now: string): RunTerminal | null {
  const run = tx.get<{ status: string; cancel_requested_at: string | null; cancel_result: string | null }>(
    'SELECT status, cancel_requested_at, cancel_result FROM runs WHERE run_id = ?',
    [runId],
  )
  if (!run || isRunTerminal(run.status) || (run.status === 'paused'
    && (!run.cancel_requested_at || !canCloseLegacyStoppedAck(tx,secret,runId)))) {
    return null
  }
  if (!run.cancel_requested_at && (hasUnresolvedRework(tx,runId) || hasDeliveryReviewHold(tx,runId))) return null
  refreshWorkflowParallelGroups(tx, secret, runId, now)
  refreshRunSettling(tx, runId, now)
  const nodes = tx.all<NodeRow>(
    `SELECT node_run_id, status, replacement_node_run_id, parent_node_run_id, (${UNVERIFIED_EFFECT}) AS unverified FROM node_runs n WHERE run_id = ?`,
    [runId],
  )
  if (nodes.length === 0 || nodes.some(node => !isTerminal(node.status))) return null
  closeTerminalOrdinaryRecoveryCards(tx, secret, runId, now)
  const openDecisions = tx.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM decisions WHERE (node_run_id IN (SELECT node_run_id FROM node_runs WHERE run_id = ?)"
    + " OR (run_id=? AND node_run_id IS NULL AND kind='abandon_ack'"
    + " AND json_type(CASE WHEN json_valid(payload_json) THEN payload_json END,'$.affected')='array'))"
    + " AND status IN ('pending','acknowledged','blocked_for_human')",
    [runId, runId],
  )
  if (Number(openDecisions?.n ?? 0) > 0) return null
  if (hasUnfinishedOrdinaryAbandon(tx, secret, runId)) return null
  try {
    assertRunCanTerminal(tx, runId)
  } catch (error) {
    if (!(error instanceof OrchError && error.code === 'RESOLUTION_NOT_AVAILABLE')) warnCloseCheck(tx, runId)
    return null
  }
  // 断链闸门：run 里只要有一个节点的链断了，就不按它的状态收口。
  // 放在所有早退之后：只有真要收口时才做整链校验，不给每轮扫描加固定开销（S3 r19 P1-1）
  for (const node of nodes) {
    if (!nodeRunChainIsIntact(tx, secret, node.node_run_id)) return null
  }

  const unverified = (node: NodeRow) => node.unverified === 1
  const isTolerated = (node: NodeRow) => !!node.parent_node_run_id && !unverified(node)
    && parallelToleratesMember(tx, undefined, node.parent_node_run_id, node.node_run_id)
  const isFailed = (node: NodeRow) => ['failed', 'timeout', 'failed_with_unverified'].includes(node.status) && !isTolerated(node)
  const failed = nodes.some(isFailed)
  const orphaned = nodes.some((node) => node.status === 'orphaned' && !node.replacement_node_run_id && !isTolerated(node))
  const hasUnverified = nodes.some(unverified)
  // 业务结果：不看取消意图，只按节点事实算，供调用方与面板区分“停了”和“成了/败了”
  const outcome: RunTerminal = failed
    ? (nodes.some((node) => node.status === 'failed_with_unverified') || hasUnverified ? 'failed_with_unverified' : 'failed')
    : orphaned ? 'orphaned'
      : hasUnverified ? 'succeeded_with_unverified'
        : 'succeeded'
  const terminalStatus: RunTerminal = run.cancel_requested_at ? 'cancelled' : outcome

  const res = tx.run(
    `UPDATE runs SET status = ?, ended_at = ?, revision = revision + 1, updated_at = ? WHERE run_id = ? AND status NOT IN (${terminalRunSql})`,
    [terminalStatus, now, now, runId],
  )
  if (res.changes !== 1) return null
  // 任务状态跟着当前 run 走：根 run 仍是任务的当前 run 才写，不看有没有触发规则
  // （普通手动任务也要同步）；current_run_id 谓词保证旧 run 迟到收口不会覆盖后启动
  // run 的任务状态（审计 P1-04）
  tx.run(
    'UPDATE tasks SET status = ?, display_status = NULL, updated_at = ?, revision = revision + 1 '
    + 'WHERE current_run_id = ?',
    [terminalStatus, now, runId],
  )
  // 交付验收是独立阶段：只读执行事实、只写验收结论与任务展示状态，不改 run 终态
  applyRunAcceptance(tx, runId, now, secret)
  // cancelled 只说明“按要求停了”，不说明副作用都已核实：
  // 把失败与未核实节点一并写进终态事件，调用方不必再去翻节点账本才能发现风险。
  appendEvent(tx, {
    type: 'run.terminal',
    runId,
    payload: {
      status: terminalStatus,
      // cancelled 下的真实业务结果：这是唯一能区分“取消时已经失败了”的字段
      outcome,
      cancel_result: run.cancel_result,
      cancel_requested: run.cancel_requested_at !== null,
      failed_nodes: nodes.filter(isFailed).map((node) => node.node_run_id),
      unverified_nodes: nodes.filter(unverified).map((node) => node.node_run_id),
      orphaned_nodes: nodes.filter((node) => node.status === 'orphaned' && !node.replacement_node_run_id).map((node) => node.node_run_id),
      superseded_nodes: nodes.filter((node) => node.status === 'superseded').map((node) => node.node_run_id),
    },
  })
  // A superseded control node cannot keep an open parent from closing. Settle it before this child commit becomes visible.
  if (tx.get("SELECT 1 FROM runs child JOIN node_runs n ON n.node_run_id=child.parent_node_run_id AND n.run_id=child.parent_run_id WHERE child.run_id=? AND n.node_type='subworkflow' AND n.status='superseded'", [runId])) {
    finishSubworkflowChild(tx, secret, { childRunId: runId, now, closeHealthyChild: true })
  }
  return terminalStatus
}
