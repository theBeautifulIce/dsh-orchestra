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
import type { ReadTx } from '../queries/read-tx.ts'
import { approvedArtifactRequirements, inspectTaskRestart, prepareTaskRestart, readApprovedTaskPlanForRun, type EmbeddedRoleSkills, type TaskPlanView } from '../task-planning.ts'
import { readBoundText, textTarget } from '../text-result.ts'
import { applyReport } from './apply-report.ts'
import { loadNodeRun, releaseLease, type NodeRunRow } from './lease.ts'
import { transitionNode } from './node-state.ts'
import { evaluateRunAcceptance } from './run-acceptance.ts'
import { acquireNodeRunInTx, type RuntimeDeps } from './runtime.ts'

export type TaskRecovery = { executionModels?:import('../plan-model-options.ts').RouteSource; runtime: RuntimeDeps; embeddedRoleSkills?: EmbeddedRoleSkills; registryForRun: (runId: string) => ToolRegistry | undefined }
type Restart = {
  taskId: string; previousRunId: string; operationId: string; actor: string; now: string
  action: 'restart' | 'retry_failed'
}
const unavailable = (message: string): never => { throw new OrchError('RESOLUTION_NOT_AVAILABLE', message) }
function noReuse(): never { return unavailable('无法重新核验全部已完成步骤，未发起运行。请检查成果或选择从头重跑') }

function verifyStoppedRun(tx: ReadTx, secret: string, taskId: string, runId: string) {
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
  const proof = reuseProof(tx, secret, old, now)
  if (!proof) return noReuse()
  const { rules, prior } = proof
  const lease = acquireNodeRunInTx(tx, runtime, { nodeRunId: targetId, ownerEpoch: runtime.db.epoch, leaseTtlMs: 30000,
    now, attempt: 1, queuedGeneration: 0 })
  const target = loadNodeRun(tx, targetId)
  const op = { nodeRunId: targetId, attempt: 1, now, reason: 'verified_result_reuse' }
  transitionNode(tx, secret, { ...op, from: 'dispatched', to: 'started', revision: target.revision })
  for (const [index, rule] of rules.rules.entries()) {
    const file = prior[index]!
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

function reuseProof(tx: ReadTx, secret: string, old: NodeRunRow, now: string) {
  const rules = approvedArtifactRequirements(tx, old.run_id, old.node_id)
  const prior = verifiedCompletedArtifacts(tx, secret, old, now)
  if (!rules || !prior || rules.rules.length !== prior.length) return
  for (const [index, rule] of rules.rules.entries()) {
    if (rule.textIndex !== undefined && readBoundText(tx, old.run_id, old.node_id, rules.planId,
      rules.contentHash, rule.textIndex, now)?.artifact_id !== prior[index]!.artifact_id) return
  }
  return { rules, prior }
}

export type PreviewRequest = {
  task_id: string; run_id: string; revision: number; action: Restart['action']
}
export type RecoveryPreview = PreviewRequest & {
  allowed: boolean
  steps: Array<{ id: string; name: string; depends_on: string[]; status: 'reuse' | 'rerun' | 'blocked'; reason: string }>
}

// No mutations, leases, command receipts or user-provided node selection. A new
// assessment is made in the write transaction even if a preview was successful.
function assessRecovery(tx: ReadTx, runtime: RuntimeDeps, view: TaskPlanView, old: NodeRunRow[],
  action: Restart['action'], now: string) {
  const { proposal } = view
  const prior = new Map(old.map(n => [n.node_id, n]))
  if (prior.size !== old.length || prior.size !== proposal.steps.length ||
    proposal.steps.some(s => !prior.has(s.node_id))) return noReuse()
  const results = action === 'retry_failed' && old.some(n => n.status === 'done')
    ? evaluateRunAcceptance(tx, old[0]!.run_id, now, runtime.secret).results : []
  const order: NodeRunRow[] = []
  const pending = [...proposal.steps]
  const steps: RecoveryPreview['steps'] = []
  const visited = new Map<string, RecoveryPreview['steps'][number]>()
  while (pending.length) {
    const i = pending.findIndex(s => s.depends_on.every(id => visited.has(id)))
    if (i < 0) return noReuse()
    const step = pending.splice(i, 1)[0]!
    const row = prior.get(step.node_id)!
    const entry: RecoveryPreview['steps'][number] = {
      id: step.node_id, name: step.description.split('\n')[0]?.slice(0, 100) || step.node_id,
      depends_on: step.depends_on, status: 'rerun',
      reason: action === 'restart' ? '按原计划重新执行' : row.status === 'timeout' ? '上次超时' : '上次未完成',
    }
    if (action === 'retry_failed' && row.status === 'done') {
      const items = results.filter(r => r.node_id === row.node_id)
      const issue = step.depends_on.some(id => visited.get(id)?.status !== 'reuse') ? '依赖步骤需要重新执行'
        : step.role_binding ? '固定角色的执行报告不能沿用'
        : step.tools.length ? '需要重新执行固定命令'
        : !items.length || items.some(item => item.outcome !== 'passed') ? '原成果未通过重新验收或已过期'
        : !reuseProof(tx, runtime.secret, row, now) ? '成果内容、签名或保留期限无法核实' : undefined
      entry.status = issue ? 'blocked' : 'reuse'
      entry.reason = issue ?? '已通过验收和完整性核对'
      if (!issue) order.push(row)
    } else if (step.depends_on.some(id => visited.get(id)?.status === 'blocked')) {
      entry.status = 'blocked'
      entry.reason = '依赖步骤无法复用'
    }
    visited.set(step.node_id, entry)
    steps.push(entry)
  }
  return { allowed: !steps.some(s => s.status === 'blocked'), steps, order }
}

export function previewRecovery(tx: ReadTx, { runtime, registryForRun, embeddedRoleSkills, executionModels }: TaskRecovery, request: PreviewRequest,
  actor: string, scope: string, now: string): RecoveryPreview {
  const { task_id: taskId, run_id: runId, revision, action } = request
  if (runtime.phase !== 'S6' || !scope) throw new OrchError('FORBIDDEN', '请从原项目查看恢复预览')
  assertLocalBoundSource(tx, 'task', taskId, scope)
  if (!tx.get(`SELECT 1 FROM tasks t WHERE task_id=? AND current_run_id=? AND control_revision=?
    AND deleted_at IS NULL AND archived_at IS NULL AND operator_paused_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM task_triggers WHERE task_id=t.task_id)`, [taskId, runId, revision])) {
    throw new OrchError('STALE_GENERATION', '任务已经变化，请刷新后再操作')
  }
  const previous = verifyStoppedRun(tx, runtime.secret, taskId, runId)
  const view = inspectTaskRestart(tx, runtime.catalog, registryForRun(runId), runId, taskId, actor, scope, embeddedRoleSkills, executionModels)
  const { allowed, steps } = assessRecovery(tx, runtime, view, previous, action, now)
  return { task_id: taskId, run_id: runId, revision, action, allowed, steps }
}

export function restartTaskInTx(tx: Tx, { runtime, registryForRun, embeddedRoleSkills, executionModels }: TaskRecovery, request: Restart) {
  const { taskId, previousRunId, actor, now, action } = request
  const scope = currentProfileOperationScope(tx, request.operationId)
  if (!scope || runtime.phase !== 'S6' || runtime.db.raw !== tx.raw) throw new OrchError('FORBIDDEN', '重跑需要原项目已授权的面板操作')
  assertLocalBoundSource(tx, 'task', taskId, scope)
  const previous = verifyStoppedRun(tx, runtime.secret, taskId, previousRunId)
  const { view, planId, operationId } = prepareTaskRestart(tx, runtime.catalog, registryForRun(previousRunId),
    previousRunId, taskId, actor, scope, now, embeddedRoleSkills, executionModels)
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
  const assessment = assessRecovery(tx, runtime, view, previous, action, now)
  if (!assessment.allowed) return noReuse()
  for (const row of assessment.order) restoreResult(tx, runtime, row, targets.get(row.node_id)!, planId, now)
  const reused = assessment.order.length
  appendEvent(tx, { type: action === 'restart' ? 'task.restarted' : 'task.continued', runId: created.run_id,
    payload: { task_id: taskId, previous_run_id: previousRunId, plan_id: planId, previous_plan_id: view.plan_id, actor, reused } })
  return { run_id: created.run_id, reused }
}
