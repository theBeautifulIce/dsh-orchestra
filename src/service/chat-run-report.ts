import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { ChatArtifactLink, ChatAttentionLink } from '../core/receipt-location.ts'
import { describeDecision, decisionReviewSubject } from '../core/decision-display.ts'
import { executionCompletionSchema } from '../core/execution-completion.ts'
import type { serveDshOrchestra } from '../index.ts'
import { completedChatTextRefs, previewPublications, readChatTextPreviews } from './chat-text-previews.ts'
import { acceptedChatResults, chatResultPresentation } from './chat-result-selection.ts'
import { chatDecisionTitle, isHumanNativeApproval } from './chat-display.ts'
import { readOutstandingFiles } from './chat-expected-files.ts'
import { listChatDeliveryReviews } from './chat-delivery-review.ts'
import { pendingReworkTree } from './rework-inbox-tree.ts'
import { isRunTerminal } from './commands/run-close.ts'
import { readStopDecisionSummary } from './queries/stop-decisions.ts'
import { isSettledPeerExchange } from './run-coordination.ts'
import { findRunArtifactIdsByName, getArtifact, listRunArtifacts } from './queries/artifacts.ts'
import { getDecisionSnapshot, listDecisions } from './queries/decisions.ts'
import { listNodes, readRunNodeDisplay } from './queries/nodes.ts'
import { withReadTx } from './queries/read-tx.ts'
import { getRun } from './queries/runs.ts'
import { getTaskSummary } from './queries/tasks.ts'
import { profileRunQueryScope } from './local-query-scope.ts'

export type Service = Awaited<ReturnType<typeof serveDshOrchestra>>
export type ReportService = Partial<Pick<Service,'coordination'|'pendingNativeApprovals'|'rework'|'recoverChatModelAssignment'>> & {
  orchestra: { db: Service['orchestra']['db']; runtime: Pick<Service['orchestra']['runtime'],'secret'> }
}
export type Binding = { identity: string; workspaceId: string; sessionId: string }

function describeBlocking(db: Service['orchestra']['db'], runId: string) {
  return withReadTx(db, ({ tx }) => {
    // Read the last state change and the verification request for that state directly.
    // Unrelated execution events and the node display limit do not bound this projection.
    const rows = tx.all<{
      node_run_id: string; node_id: string; status: string; attempt: number; reason: string | null; missing: string | null; action_required: number
    }>(`WITH blocked AS (
      SELECT n.node_run_id, n.run_id, n.node_id, n.status, n.attempt, n.seq, n.recovery_uncertain, n.hang_reason, n.blocked_decision_id,
        e.seq AS state_seq, e.type AS state_type, CASE WHEN json_valid(e.payload) AND LENGTH(e.payload) <= 512000 THEN e.payload END AS state_payload
      FROM node_runs n LEFT JOIN node_run_events e ON e.id = (
        SELECT id FROM node_run_events WHERE node_run_id = n.node_run_id
          AND type IN ('status_changed', 'recovery.startup_unknown_expired', 'recovery.confirmed') ORDER BY seq DESC LIMIT 1
      )
      WHERE n.run_id = ? AND n.status IN ('blocked_pre', 'blocked_post', 'startup_unknown', 'indeterminate_side_effect')
    ), verification AS (
      SELECT n.*, (SELECT CASE WHEN json_valid(v.payload) AND LENGTH(v.payload) <= 512000 THEN v.payload END
        FROM node_run_events v
        WHERE v.node_run_id = n.node_run_id AND v.type = 'verify_human' AND v.seq > COALESCE(n.state_seq, 0)
          AND CASE WHEN json_valid(v.payload) AND LENGTH(v.payload) <= 512000
            THEN COALESCE(json_extract(v.payload, '$.status'), n.status) = n.status END
        ORDER BY v.seq DESC LIMIT 1) AS verify_payload
      FROM blocked n
    )
    SELECT n.node_run_id, n.node_id, n.status, n.attempt,
      COALESCE(json_extract(n.verify_payload, '$.reason'),
        CASE WHEN json_extract(n.state_payload, '$.to') = n.status
          THEN COALESCE(json_extract(n.state_payload, '$.verify_human.reason'), json_extract(n.state_payload, '$.reason'),
            CASE n.state_type WHEN 'recovery.startup_unknown_expired' THEN '启动确认已超时，执行结果待核实'
              WHEN 'recovery.confirmed' THEN json_extract(n.state_payload, '$.channel') END) END,
        n.recovery_uncertain, n.hang_reason) AS reason,
      COALESCE(json_extract(n.verify_payload, '$.missing'), CASE WHEN json_extract(n.state_payload, '$.to') = n.status
        THEN json_extract(n.state_payload, '$.verify_human.missing') END) AS missing,
      CASE WHEN n.status = 'startup_unknown' OR EXISTS (
        SELECT 1 FROM decisions d WHERE d.run_id = n.run_id AND d.decision_id = COALESCE(n.blocked_decision_id,
          CASE WHEN json_extract(n.state_payload, '$.to') = n.status THEN json_extract(n.state_payload, '$.decision_id') END)
          AND d.status IN ('pending', 'acknowledged', 'blocked_for_human')
          AND NOT EXISTS (SELECT 1 FROM human_decision_inbox h WHERE h.decision_id = d.decision_id)
      ) THEN 0 ELSE 1 END AS action_required
    FROM verification n ORDER BY n.seq, n.attempt, n.node_run_id`, [runId])
    if (!rows.length) return []
    const { nodes } = readRunNodeDisplay(tx, runId)
    return rows.map(({ node_id, reason, missing, action_required, ...node }) => ({
      node_run_id: node.node_run_id, title: nodes.get(node_id)?.title ?? node_id, status: node.status, attempt: node.attempt,
      reason: typeof reason === 'string' && reason.trim() ? reason.slice(0, 1800) : null,
      action_required: action_required === 1, node_id, missing: parseMissingEvidence(missing),
    }))
  })
}

function parseMissingEvidence(value: unknown): string[] {
  if (typeof value !== 'string') return []
  try {
    const items: unknown = JSON.parse(value)
    return Array.isArray(items) ? items.filter((item): item is string => typeof item === 'string' && item.trim() !== '').slice(0, 12) : []
  } catch {
    return []
  }
}

function describeFailedSteps(db: Service['orchestra']['db'], runId: string) {
  return withReadTx(db, ({ tx }) => {
    const rows = tx.all<{ node_run_id: string; node_id: string; payload: string }>(`
      WITH recorded AS (
        SELECT node_run_id,seq,CASE WHEN json_valid(payload) AND LENGTH(payload)<=65536 THEN payload END AS body
        FROM node_run_events WHERE type='report_applied'
      )
      SELECT n.node_run_id,n.node_id,e.body AS payload FROM node_runs n
      JOIN recorded e ON e.node_run_id=n.node_run_id
      JOIN report_registry p ON p.node_run_id=n.node_run_id AND p.attempt=n.attempt
        AND p.report_id=json_extract(e.body,'$.report_id') AND p.report_seq=json_extract(e.body,'$.report_seq')
        AND p.state IN ('applied','replayed')
      WHERE n.run_id=? AND n.status IN ('failed','timeout','failed_with_unverified')
        AND json_extract(e.body,'$.attempt')=n.attempt
        AND json_extract(e.body,'$.action_generation')=n.action_generation
        AND json_extract(e.body,'$.next_status')=n.status
      ORDER BY e.seq DESC`, [runId])
    const titles = readRunNodeDisplay(tx, runId).nodes
    const seen = new Set<string>()
    return rows.flatMap(row => {
      if (seen.has(row.node_run_id)) return []
      seen.add(row.node_run_id)
      const completion = executionCompletionSchema.safeParse((JSON.parse(row.payload) as { completion?: unknown }).completion)
      if (!completion.success || completion.data.outcome === 'completed') return []
      return [{ node_run_id: row.node_run_id, node_id: row.node_id, title: titles.get(row.node_id)?.title ?? '未命名步骤',
        reason: completion.data.reason, next_action: completion.data.next_action, missing: completion.data.missing }]
    })
  })
}

export function readChatRunScope(db: Service['orchestra']['db'], runId: string, binding: Binding) {
  return withReadTx(db, ({ tx }) => profileRunQueryScope(tx, runId, binding.identity))
}
type ChatRunScope = ReturnType<typeof readChatRunScope>

export function describeRun(service: ReportService, runId: string, operator: string, scope: ChatRunScope, includeText = true) {
  const { db } = service.orchestra
  const run = getRun(db, runId, { includeAcceptanceArtifactIds: true })
  const terminal = isRunTerminal(run.status)
  const delivery_checks = run.delivery_checks?.items ?? []
  const decisions = terminal ? [] : listDecisions(db, { ...scope, run_id: runId, humanInbox: true, limit: 12, ledgerSecret: service.orchestra.runtime.secret }).items.map((decision) => ({
    decision_id: decision.decision_id, revision: decision.current_revision, kind: decision.kind,
    title: decision.target_summary, expires_at: decision.expires_at, choices: decision.allowed_resolutions,
    reason: decision.resolution_unavailable_reason, required_evidence: decision.required_evidence,
    explanation: describeDecision(decision), ...(decision.host_stop_confirmed && { host_stop_confirmed: true }),
  }))
  const blocked = terminal ? [] : describeBlocking(db, runId)
  const expected = blocked.length ? new Map(readOutstandingFiles(db, runId).map((row) => [row.node_run_id, row.file_names])) : new Map<string, string[]>()
  const blocking = blocked.map((node) => ({ ...node, outstanding_files: expected.get(node.node_run_id) }))
  const task = terminal ? getTaskSummary(db, run.task_id) : undefined
  // A mailbox read must not suppress the original task receipt or reveal another owner's data.
  const coordination = (() => { try {
    if (!terminal) return service.coordination?.attention(runId,operator) ?? []
    return service.coordination?.listHuman(runId,operator).items.filter(item => item.state === 'reported'
      || isSettledPeerExchange(item)).slice(-12) ?? []
  } catch { return [] } })()
  const partial = !terminal && (coordination.length > 0 || blocking.some(node => node.action_required))
  const presentation = partial || (terminal && delivery_checks.some(check => check.outcome === 'passed' && check.artifact_id))
    ? chatResultPresentation(db, runId) : { names: [], linksOnly: false, singleNamed: undefined }
  const completedRefs = partial && !presentation.linksOnly ? completedChatTextRefs(db, runId) : []
  const nativeApprovals = terminal ? [] : withReadTx(db, ({ tx }) => (service.pendingNativeApprovals?.(runId) ?? []).filter(isHumanNativeApproval).map(approval => {
    const node = tx.get<{ run_id: string; node_id: string }>('SELECT run_id,node_id FROM node_runs WHERE node_run_id=?', [approval.nodeRunId])
    const title = node ? readRunNodeDisplay(tx, node.run_id).nodes.get(node.node_id)?.title : undefined
    return { ...approval, ...(title ? { title } : {}) }
  }))
  return {
    run_id: runId, task_id: run.task_id, title: run.task_title, status: run.status, terminal,
    counts: run.counts, settling: run.settling, delivery_checks, presentation,
    ...(run.status==='cancelled' && {decision_summary:readStopDecisionSummary(db,runId)}),
    ...(task?.current_run_id === runId ? { acceptance: task.delivery_acceptance, goal_met: task.goal_met } : {}),
    completedRefs, text_results: !includeText || presentation.linksOnly ? [] : terminal ? readChatTextPreviews(db, runId, delivery_checks)
      : previewPublications(db, runId, completedRefs),
    ...(terminal && { failure_details: describeFailedSteps(db, runId) }),
    decisions, blocking,
    nativeApprovals, coordination,
    deliveryReviews: !terminal && service.rework ? listChatDeliveryReviews(db, runId, operator) : [],
    // 返工待授权/已升级也算“等你处理”，否则会话只报执行中（D07）。
    rework: terminal ? [] : pendingReworkTree(db, runId, operator).items,
  }
}

export function describeNodes(db: Service['orchestra']['db'], runId: string) {
  return listNodes(db, runId, 200).items.map((node) => ({
    node_run_id: node.node_run_id, node_id: node.node_id, title: node.title, status: node.status, attempt: node.attempt,
    execution_state: node.execution_state, depends_on: node.depends_on, waiting_on: node.waiting_on,
  }))
}

export function describeChatAttention(run: ReturnType<typeof describeRun>, binding: Binding): ChatAttentionLink[] {
  const scope = { workspaceId: binding.workspaceId, sessionId: binding.sessionId, taskId: run.task_id, runId: run.run_id }
  const links: ChatAttentionLink[] = run.decisions.map(decision => ({
    title: decision.explanation.title,
    location: { ...scope, kind: 'decision', decisionId: decision.decision_id },
  }))
  if (run.blocking.some(node => node.action_required) || run.nativeApprovals.length || run.deliveryReviews.length || run.rework.length || run.coordination.length) {
    links.push({ title: '查看任务与待处理事项', location: { ...scope, kind: 'task' } })
  }
  return links
}

/**
 * 会话里展示的成果：验收证据绑定的那一版优先，其次才是最近登记的。
 * 同名旧版或中间件很多时，正式交付件不会被挤出前 12 条（D09）。
 */
/** 验收证据里通过的文件版本：展示顺序以它们为准。 */
export function acceptedArtifactIds(checks: readonly { artifact_id?: string | null; kind?: string; outcome?: string }[] | undefined) {
  return (checks ?? []).flatMap((check) => check.artifact_id && check.kind === 'artifact' && check.outcome === 'passed'
    ? [check.artifact_id] : [])
}

export function describeArtifacts(db: Service['orchestra']['db'], runId: string, acceptedIds: readonly string[] = []) {
  const now = Date.now()
  const accepted = new Set(acceptedIds)
  type Shown = { artifact_id: string; file_name: string; sha256: string; bytes: number | undefined }
  // 先按验收记录逐份精确取：正式交付件在 52 个附件之后也不能被分页挤掉（D09）。
  const pinned: Shown[] = []
  for (const artifactId of accepted) {
    try {
      const item = getArtifact(db, artifactId, now)
      if (item.run_id !== runId || item.expired || !item.file_name) continue
      pinned.push({ artifact_id: item.artifact_id, file_name: item.file_name, sha256: item.sha256, bytes: item.size_bytes })
    } catch { /* 已过期或被清理的验收记录不再展示，但也不挡住其它文件。 */ }
  }
  const seen = new Set(pinned.map((item) => item.artifact_id))
  const recent = listRunArtifacts(db, runId).items
    .filter((artifact) => !artifact.expired && artifact.file_name && !seen.has(artifact.artifact_id))
  // 同名有绑定时按 id 打开：先给已验收的那一版，其余最近的补在后面。
  return [...pinned, ...recent.slice(0, Math.max(0, 12 - pinned.length))].map((artifact) => ({
    artifact_id: artifact.artifact_id, file_name: artifact.file_name, sha256: artifact.sha256,
    bytes: 'bytes' in artifact ? artifact.bytes : artifact.size_bytes,
  }))
}

/** Only accepted, exact versions become durable result links. Labels do not authorize reads. */
export function describeChatArtifacts(db: Service['orchestra']['db'], run: ReturnType<typeof describeRun>, binding: Binding) {
  return acceptedChatResults(db, run, { workspaceId: binding.workspaceId, sessionId: binding.sessionId },
    run.presentation.names, run.presentation.linksOnly, run.presentation.singleNamed)
}

/** DSH passes output.render to the model, not the private serialized output.text field. */
export function artifactReadReferences(run: ReturnType<typeof describeRun> & { artifacts: ReturnType<typeof describeArtifacts>; artifact_links: ChatArtifactLink[] }): string {
  if (run.presentation.linksOnly) return JSON.stringify({ displayed_originals: run.artifact_links.map(link => link.title) })
  const files = new Map(run.artifacts.map(item => [item.artifact_id, { ...item, title: item.file_name, truncated: true }]))
  for (const item of run.text_results ?? []) files.set(item.artifact_id, { ...item, bytes: undefined })
  return JSON.stringify({ run_id: run.run_id, task_id: run.task_id, artifacts: [...files.values()].map(item => ({
    title: item.title, file_name: item.file_name, artifact_id: item.artifact_id, sha256: item.sha256,
    truncated: item.truncated, read: { action: 'artifact', run_id: run.run_id, artifact_id: item.artifact_id },
  })) })
}

export function artifactFromName(db: Service['orchestra']['db'], runId: string, name: string): string {
  const matches = findRunArtifactIdsByName(db, runId, name, Date.now())
  if (matches.length > 1) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '请在面板选择具体的同名产物')
  if (matches.length === 0) throw new OrchError('NOT_FOUND', '没有找到对应名称的登记文件')
  return matches[0]!
}

export function decisionFromTitle(orchestra: Service['orchestra'], runId: string, title: string, scope: ChatRunScope): string {
  const { items, next_cursor } = listDecisions(orchestra.db, { ...scope, run_id: runId, humanInbox: true, limit: 100,
    ledgerSecret: orchestra.runtime.secret })
  const matches = items.filter((item) => {
    if (chatDecisionTitle(item.target_summary, item.kind) === title || describeDecision(item).title === title
      || (item.kind === 'startup_unknown' && title === '启动状态待确认')) return true
    // An already delivered title remains usable to locate the same recovery card.
    // Its current permissions and revision are read again after selecting the ID.
    return item.host_stop_confirmed && describeDecision({ ...item, host_stop_confirmed: undefined }).title === title
  })
  if (next_cursor || matches.length > 1) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '请在面板打开具体的待办')
  const decision = matches[0]
  if (!decision) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '请在面板核对对应待办及可用处理方式')
  }
  return decision.decision_id
}

export function chatReviewFields(service: Service, runId: string, decision: ReturnType<typeof getDecisionSnapshot>['item'],
  title: string, resolution: 'approved' | 'rejected') {
  const { db } = service.orchestra
  const boundNode = decision.node_run_id ? withReadTx(db, ({ tx }) => {
    const row = tx.get<{ node_id: string; node_type: string; status: string; blocked_decision_id: string | null }>(
      'SELECT node_id,node_type,status,blocked_decision_id FROM node_runs WHERE run_id=? AND node_run_id=?', [runId, decision.node_run_id])
    if (!row) return
    const name = readRunNodeDisplay(tx, runId).nodes.get(row.node_id)?.title
    return { ...row, title: name === row.node_id ? undefined : name }
  }) : undefined
  const approved = resolution === 'approved'
  const step = decision.node_run_id ? boundNode?.title || '步骤名称未记录' : '整项任务'
  let reason = '这项待办需要由你作出决定。'
  let consequence = approved ? '登记批准，由 Orchestra 按流程处理后续步骤。' : '登记拒绝，由 Orchestra 按流程处理此待办。'
  if (decision.kind === 'pre_execution' && boundNode?.node_type === 'approval') {
    reason = '流程要求你在相关步骤开始前作出人工审批。'
    consequence = approved ? '此审批步骤通过，依赖它的步骤可继续执行。' : '此审批步骤失败，依赖它的步骤无法继续。'
  } else if (decision.kind === 'pre_execution') {
    reason = '此操作需要在执行前取得你的授权。'
    if (boundNode?.status === 'blocked_pre' && boundNode.blocked_decision_id === decision.decision_id) {
      consequence = approved ? '解除这一步的审批阻塞，等待派发。' : '该步骤按审批拒绝处理。'
    }
  } else if (decision.kind === 'audit_result') {
    reason = '流程要求你审阅并确认这次结果。'
  } else if (decision.kind === 'rule_ambiguous') {
    reason = '条件规则无法自动确定后续分支，需要你判断。'
  } else if (decision.kind === 'abandon_ack') {
    reason = '跟踪已被放弃，仍有外部影响未核实，需要你签认。'
    consequence = '登记你的签认，保留影响未核实的结论。'
  }
  const workflowStep=decision.kind==='pre_execution'&&boundNode?.node_type==='approval'
  const subject=workflowStep?decisionReviewSubject(decision)??title:title
  return { task: getRun(db, runId).task_title, step, reason,
    ...(workflowStep&&!decision.confirm_required&&{workflowChoice:{resolution,subject}}),
    operation: (approved ? '批准' : '拒绝') + '「' + subject + '」', consequence }
}

export function nextReport(view: ReturnType<typeof describeRun>, previous: string | null) {
  if (view.terminal) {
    // Only the supervisor commits a pending exchange's definitive disposition. Its commit
    // wakes the report pump; an operator can still inspect results while it is settling.
    if (view.coordination.some(item => item.projected)) return
    const key = 'terminal:' + view.status
    return { key, notify: key !== previous }
  }
  // Keep existing notice IDs until the host records a new fact about this attempt.
  const decisions = view.decisions.map((decision) => decision.host_stop_confirmed
    ? [decision.decision_id, decision.revision, 'host_stopped'] : [decision.decision_id, decision.revision])
  const reviews = view.deliveryReviews.map(({ artifact, runId, nodeRunId, revised, requestedAt }) =>
    ['delivery_review', artifact?.artifact_id ?? nodeRunId, runId, revised?.revision ?? requestedAt ?? null])
  const rework = (view.rework ?? []).map((item) => ['rework', item.request_id, item.status, item.round_no])
  const nativeApprovals = (view.nativeApprovals ?? []).map(({ requestId, executorSessionId, tool, mode }) =>
    ['native_approval', requestId, executorSessionId, tool, mode])
  const blocking = view.blocking.filter((node) => node.action_required)
    .map(({ node_run_id, title, status, attempt, reason }) => ({ node_run_id, title, status, attempt, reason }))
  const coordination = view.coordination.filter(item => !item.projected).map(item => ['coordination',item.id,item.state])
  const actions = [...decisions, ...reviews, ...rework, ...blocking, ...nativeApprovals, ...coordination]
  const prefix = 'actions:v3:'
  if (!actions.length&&!previous?.startsWith('actions:')&&!previous?.startsWith('decision:')&&!previous?.startsWith('blocked:')) return
  const publications = view.completedRefs.map(item => ['completed_text', item.artifact_id, item.sha256])
  const active = [...actions, ...publications].map(action => sha256Hex(JSON.stringify(action))).sort()
  const snapshot = sha256Hex(JSON.stringify(active))
  const last = /^actions:v3:([1-9]\d{0,39}):([a-f0-9]{64})$/u.exec(previous??'')
  const generation = last ? BigInt(last[1]!) + (last[2] === snapshot ? 0n : 1n) : 1n
  // Returning to an earlier set is a new snapshot. A pending snapshot retains
  // its identity across failed flush, lost queue entries and source reload.
  return { key: `${prefix}${generation}:${snapshot}`, notify: true }
}
