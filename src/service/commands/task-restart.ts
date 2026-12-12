import { OrchError } from '../../core/errors.ts'
import { uuidv7 } from '../../core/ids.ts'
import { terminalRunStatuses } from '../../core/task-controls.ts'
import { nativeToolEffect } from '../../executor/dsh-execution-capabilities.ts'
import type { ToolRegistry } from '../../executor/tools.ts'
import { appendEvent, appendNodeRunEvent, chainIsIntact, readChain, readChainHead } from '../../infra/db/ledger.ts'
import { UNVERIFIED_EFFECT_OCCURRED } from '../../infra/db/unverified-effects.ts'
import type { Tx } from '../../infra/sqlite/driver.ts'
import { recordArtifactPublication, verifiedCompletedArtifacts } from '../artifact-completion.ts'
import { registerRunArtifactInTx } from '../artifact-store.ts'
import { ordinaryHostStop } from '../decision/ordinary-recovery.ts'
import { currentProfileOperationScope } from '../local-profile-operations.ts'
import { assertLocalBoundSource } from '../local-task-authority.ts'
import { createRunInTx } from '../runs.ts'
import { approvedArtifactRequirements, prepareTaskRestart, readApprovedTaskPlanForRun, type TaskPlanView } from '../task-planning.ts'
import { readBoundText, textTarget } from '../text-result.ts'
import { applyReport } from './apply-report.ts'
import { loadNodeRun, releaseLease, type NodeRunRow } from './lease.ts'
import { transitionNode } from './node-state.ts'
import { evaluateRunAcceptance } from './run-acceptance.ts'
import { acquireNodeRunInTx, type RuntimeDeps } from './runtime.ts'

export type TaskRecovery = { runtime: RuntimeDeps; registryForRun: (runId: string) => ToolRegistry | undefined }
type Restart = {
  taskId: string; previousRunId: string; operationId: string; actor: string; now: string
  action: 'restart' | 'retry_failed'
}
const unavailable = (message: string): never => { throw new OrchError('RESOLUTION_NOT_AVAILABLE', message) }
function noReuse(): never { return unavailable('无法重新核验全部已完成步骤，未发起运行。请检查成果或选择从头重跑') }

function verifyStoppedRun(tx: Tx, secret: string, taskId: string, runId: string) {
  if (!tx.get(`SELECT 1 FROM runs r JOIN tasks t USING(task_id) WHERE r.task_id=? AND r.run_id=?
      AND r.root_run_id=r.run_id AND r.status='failed' AND r.cancel_requested_at IS NULL
      AND t.current_run_id=r.run_id AND t.status='failed' AND t.trigger_kind='manual' AND t.autonomy='supervised'`, [taskId, runId])
    || tx.get(`SELECT 1 FROM runs WHERE task_id=? AND status NOT IN (${terminalRunStatuses.map(() => '?').join(',')}) LIMIT 1`, [taskId, ...terminalRunStatuses])
    || tx.get('SELECT 1 FROM human_decision_inbox h JOIN runs r USING(run_id) WHERE r.task_id=? LIMIT 1', [taskId])
    || tx.get(`SELECT 1 FROM runs r JOIN node_runs n USING(run_id) WHERE r.task_id=? AND ${UNVERIFIED_EFFECT_OCCURRED} LIMIT 1`, [taskId])
    || tx.get('SELECT 1 FROM runs WHERE root_run_id=? AND run_id<>? LIMIT 1', [runId, runId])) {
    unavailable('当前任务还有运行、审批、核验或独立子流程，无法直接重跑')
  }
  const nodes = tx.all<NodeRunRow & {replacement_node_run_id: string | null}>('SELECT * FROM node_runs WHERE run_id=?', [runId])
  for (const row of nodes) {
    const chain = readChain(tx, row.node_run_id)
    if (row.node_type !== 'agent' || row.side_effect_policy !== 'pure' || !['done','failed','timeout'].includes(row.status)
      || row.hang_reason || row.fence_state === 'armed' || row.parent_node_run_id || row.replacement_node_run_id
      || row.lease_expires_at || row.attempt !== 1
      || !chainIsIntact(secret, chain, readChainHead(tx, row.node_run_id), true)
      || (row.executor_agent_id && !ordinaryHostStop(tx, secret, row))
      || (!row.executor_agent_id && row.executor_session_id)
      || tx.get('SELECT 1 FROM tool_executions WHERE node_run_id=? LIMIT 1', [row.node_run_id])) {
      unavailable('原步骤缺少安全停止凭据，或涉及特殊操作，无法自动重跑')
    }
    for (const event of chain) {
      if (event.type !== 'bridge.tool.start') continue
      const tool = JSON.parse(event.payload)?.payload?.tool
      if (tool !== 'orchestra_public_read' && nativeToolEffect(tool) !== 'read') {
        unavailable('有工具可能已经写入或发送内容，不能自动重复操作')
      }
    }
  }
  if (!nodes.some(n => n.status !== 'done')) unavailable('没有可以重试的失败步骤')
  return nodes
}

/** No completion status is copied. Prove the old bytes and acceptance again,
 * then require a fresh normal report against the new attempt and dependencies. */
function restoreResult(tx: Tx, runtime: RuntimeDeps, old: NodeRunRow, targetId: string, planId: string, now: string) {
  const { secret } = runtime
  const rules = approvedArtifactRequirements(tx, old.run_id, old.node_id)
  const prior = verifiedCompletedArtifacts(tx, secret, old, now)
  if (!rules || !prior || rules.rules.length !== prior.length) return noReuse()
  const lease = acquireNodeRunInTx(tx, runtime, { nodeRunId: targetId, ownerEpoch: runtime.db.epoch, leaseTtlMs: 30000,
    now, attempt: 1, queuedGeneration: 0 })
  const target = loadNodeRun(tx, targetId)
  const op = { nodeRunId: targetId, attempt: 1, now, reason: 'verified_result_reuse' }
  transitionNode(tx, secret, { ...op, from: 'dispatched', to: 'started', revision: target.revision })
  for (const [index, rule] of rules.rules.entries()) {
    const file = prior[index]!
    if (rule.textIndex !== undefined && readBoundText(tx, old.run_id, old.node_id, rules.planId,
      rules.contentHash, rule.textIndex, now)?.artifact_id !== file.artifact_id) return noReuse()
    const stored = tx.get<{bytes: Uint8Array; retain_until: string | null}>(`SELECT c.bytes,a.retain_until
      FROM artifacts a JOIN artifact_contents c USING(artifact_id) WHERE a.artifact_id=? AND c.node_run_id=? AND a.run_id=?`,
    [file.artifact_id, old.node_run_id, old.run_id])
    if (!stored) return noReuse()
    const next = rule.textIndex !== undefined ? textTarget(planId, rules.contentHash, rule.textIndex, target)
      : { artifactId: 'reuse_' + uuidv7(), fileName: file.file_name, evidenceIndex: { previous_artifact_id: file.artifact_id } }
    const receipt = registerRunArtifactInTx(tx, { ...next, nodeRunId: targetId, runId: target.run_id, bytes: stored.bytes,
      retainUntil: stored.retain_until ?? undefined }, now)
    if (receipt.sha256 !== file.sha256) return noReuse()
    recordArtifactPublication(tx, secret, target, target, next.fileName, receipt)
  }
  appendNodeRunEvent(tx, secret, targetId, 'executor.result_reused', {
    previous_run_id: old.run_id, previous_node_run_id: old.node_run_id, previous_plan_id: rules.planId,
    artifacts: prior.map(f => ({ artifact_id: f.artifact_id, sha256: f.sha256 })),
  })
  transitionNode(tx, secret, { ...op, from: 'started', to: 'verifying', revision: loadNodeRun(tx, targetId).revision,
    verifyAnchor: runtime.clock.sample() })
  const outcome = applyReport(tx, secret, { nodeRunId: targetId, attempt: 1, generation: lease.action_generation,
    expectedStatus: 'verifying', now, report: { report_id: uuidv7(), node_run_id: targetId, attempt: 1, status: 'done',
      output: { summary: '已重新核验原运行成果', completion: { outcome: 'completed' } } } }, runtime.catalog, true)
  if (!outcome.accepted || outcome.next_status !== 'done') return noReuse()
  releaseLease(tx, { nodeRunId: targetId, now })
}

function restoreCompleted(tx: Tx, runtime: RuntimeDeps, request: Restart, view: TaskPlanView, planId: string,
  old: NodeRunRow[], targets: Map<string, string>) {
  const queue = old.filter(row => row.status === 'done')
  if (!queue.length) return 0
  const { results } = evaluateRunAcceptance(tx, request.previousRunId, request.now, runtime.secret)
  const completed = new Set<string>()
  while (queue.length) {
    const index = queue.findIndex(row => view.proposal.steps.find(s => s.node_id === row.node_id)?.depends_on.every(id => completed.has(id)))
    if (index === -1) return noReuse()
    const row = queue.splice(index, 1)[0]!
    const step = view.proposal.steps.find(s => s.node_id === row.node_id)!
    const items = results.filter(r => r.node_id === row.node_id)
    if (step.role_binding || step.tools.length || !items.length || items.some(item => item.outcome !== 'passed')) return noReuse()
    restoreResult(tx, runtime, row, targets.get(row.node_id)!, planId, request.now)
    completed.add(row.node_id)
  }
  return completed.size
}

export function restartTaskInTx(tx: Tx, { runtime, registryForRun }: TaskRecovery, request: Restart) {
  const { taskId, previousRunId, actor, now, action } = request
  const scope = currentProfileOperationScope(tx, request.operationId)
  if (!scope || runtime.phase !== 'S6' || runtime.db.raw !== tx.raw) throw new OrchError('FORBIDDEN', '重跑需要原项目已授权的面板操作')
  assertLocalBoundSource(tx, 'task', taskId, scope)
  const previous = verifyStoppedRun(tx, runtime.secret, taskId, previousRunId)
  const { view, planId, operationId } = prepareTaskRestart(tx, runtime.catalog, registryForRun(previousRunId),
    previousRunId, taskId, actor, scope, now)
  const { proposal } = view
  const created = createRunInTx(tx, runtime.catalog, {
    taskId, ownerTaskId: taskId, taskTitle: proposal.title, workflowId: proposal.workflow_id, workflowVersion: proposal.workflow_version,
    autonomy: 'supervised', triggerKind: 'manual', operationId, startedBy: actor, localSourceScope: scope, now,
  }, undefined, { ownerTaskId: taskId, restartFrom: previousRunId })
  const targets = new Map(created.nodes.map(n => [n.node_id, n.node_run_id]))
  const next = readApprovedTaskPlanForRun(tx, created.run_id)
  if (next?.plan_id !== planId || next.content_hash !== view.content_hash || previous.length !== targets.size
    || new Set(previous.map(n => n.node_id)).size !== targets.size || previous.some(n => !targets.has(n.node_id))) {
    throw new OrchError('CONFIRMATION_MISMATCH', '重跑的计划或步骤与原运行不一致')
  }
  const reused = action === 'retry_failed' ? restoreCompleted(tx, runtime, request, view, planId, previous, targets) : 0
  appendEvent(tx, { type: action === 'restart' ? 'task.restarted' : 'task.continued', runId: created.run_id,
    payload: { task_id: taskId, previous_run_id: previousRunId, plan_id: planId, previous_plan_id: view.plan_id, actor, reused } })
  return { run_id: created.run_id, reused }
}
