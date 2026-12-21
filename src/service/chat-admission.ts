import { safePlanningTimeout } from '../core/diagnostic-fields.ts'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import { sha256Hex } from '../core/canonical.ts'
import { ORCHESTRA_MESSAGE_SOURCE, INTAKE_PROGRESS } from '../core/dsh-message-source.ts'
import { OrchError } from '../core/errors.ts'
import {
  chatArtifactLink,
  type PanelReceiptLocation,
  type ChatArtifactLink,
  type ChatAttentionLink,
  type ChatAttentionOrder,
} from '../core/receipt-location.ts'
import { uuidv7 } from '../core/ids.ts'
import { chatRun, latestDeliveredChatRun } from './chat-task-receipts.ts'
import { safeOrcFields, safeOrcIssueCodes, type OrcFailure, type OrcFailurePhase } from '../core/command-handoff.ts'
import {
  chatText,
  describeChatOutcome,
  describeChatRun,
  isChatErrorReason,
  isChatPlanningIssue,
  type ChatOutcome,
} from './chat-display.ts'
import { isRunTerminal } from './commands/run-close.ts'
import { getRun } from './queries/runs.ts'
import { planInputSchema } from './task-planning.ts'
import type { Service, Binding } from './chat-run-report.ts'

export type Agent = AgentHandle['agent']
export type Message = Parameters<Agent['followup']>[0]
export type ManagedTask = { outcome?: ChatOutcome; runId?: string; receiptNote?: string }
export type Turn = { number: number; signal: AbortSignal; human?: Message; noticeRun?: string; managed?: ManagedTask;
  excerptReceiptRun?: string;
  reportOnly?: boolean; deferredInput?: boolean; deniedNativeCalls?: number; declined?: Set<string>; lastStatusRun?: string;
  notesOnly?: boolean; brainNotesOnly?: boolean; brainReviewStarted?: boolean; reportReminderSent?: boolean;
  artifactRead?: { runId?: string; targets: Map<string, ChatArtifactLink>; consumed: Set<string> };
  commandPhase?: OrcFailurePhase; commandLedgerPersistence?: OrcFailure['ledger_persistence'] }

export function messageText(message: Message) {
  return message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('\n')
}

/** Publish a checkpoint only after claimIntake commits. No steer/followup:
 * this must not wake a second model or grant a fresh command identity. */
export function planningCheckpoint(agent: Agent, human: Message, resumed: boolean) {
  const display = { heading: resumed ? 'Orchestra · 已恢复交办' : 'Orchestra · 交办已登记',
    body: '主脑已收到任务要求。可在 Orchestra 的「任务」中查看规划进度。' }
  const message = noticeMessage(uuidv7() as Message['id'], display)
  agent.session.append('user/message', { ...message,
    source: { ...message.source, form: INTAKE_PROGRESS, commandId: human.id } } as unknown as Message, { surfaceOp: 'append' })
}

/** A failed handoff ends before a native model request, even for a
 * text-only task. Keep the original and receipt in the source conversation. */
export function closeAdmission(agent: Agent, human: Message | undefined, outcome: ChatOutcome, receiptNote?: string) {
  const notice = admissionNotice(outcome, receiptNote)
  if (human) agent.session.append('user/message', human, { surfaceOp: 'append' })
  agent.session.append('user/message', { ...notice,
    source: { ...notice.source, directReceipt: true, admission: true } } as unknown as Message, { surfaceOp: 'append' })
  return { kind: 'reject' as const }
}

export function nativeOwnerRequest(message: Message): string | undefined {
  // rc.5 emits rpcId only for native prompt admission; non-owner gateway
  // principals are retained and the empty retry request has a distinct source.
  const source = message.source as { kind: string; rpcId?: unknown; principal?: unknown }
  if (message.role === 'user' && source.kind === 'user' && source.principal === undefined
    && typeof source.rpcId === 'string' && source.rpcId.length > 0) return source.rpcId
}

export function intakeKeys(scope: string, message: Message) {
  const rpc = nativeOwnerRequest(message)
  if (!rpc) throw new OrchError('FORBIDDEN', '这条命令缺少原会话身份')
  return {
    sourceScope: scope,
    messageKey: sha256Hex(JSON.stringify([scope, message.id])),
    requestKey: sha256Hex(JSON.stringify([scope, rpc])),
    inputHash: sha256Hex(JSON.stringify(message.content)),
  }
}

export function fingerprint(message: Message): string {
  return sha256Hex(JSON.stringify([message.source, message.content]))
}

export function reportMessageId(identity: string, runId: string, key: string): Message['id'] {
  const digest = sha256Hex(JSON.stringify([identity, runId, key]))
  return (digest.slice(0, 8) + '-' + digest.slice(8, 12) + '-5' + digest.slice(13, 16)
    + '-8' + digest.slice(17, 20) + '-' + digest.slice(20, 32)) as Message['id']
}

/** The most recent result the operator saw may precede another, still-running task. */
export function lastDeliveredRun(agent: Agent, binding: Binding, db: Service['orchestra']['db'], operator: string,legacy=false) {
  const events = agent.session.snapshotEvents()
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!
    if (event.type !== 'user/message') continue
    const source = event.data.source as { kind?: string; form?: string; final?: boolean; artifacts?: unknown[] } | undefined
    if (source?.kind !== ORCHESTRA_MESSAGE_SOURCE || source.form !== 'notice' || !source.final || !Array.isArray(source.artifacts)) continue
    const link = chatArtifactLink.safeParse(source.artifacts[0])
    if (!link.success) continue
    const loc = link.data.location
    if (loc.sessionId !== binding.sessionId || loc.workspaceId !== binding.workspaceId || !chatRun(db, operator, binding.identity, loc.runId,legacy)) continue
    const run = getRun(db, loc.runId)
    if (isRunTerminal(run.status) && run.task_id===loc.taskId && event.data.id === reportMessageId(binding.identity, loc.runId, 'terminal:' + run.status)) return {runId:loc.runId,seq:event.seq}
  }
  const runId=latestDeliveredChatRun(db, operator, binding.identity,legacy)
  if(runId) {
    const bookmark=db.raw.prepare("SELECT json_extract(value,'$.seq') AS seq FROM service_meta WHERE key=? AND json_valid(value) AND json_extract(value,'$.runId')=?").get('chat_last_original/'+binding.identity,runId)
    return {runId,seq:typeof bookmark?.seq==='number'?bookmark.seq:undefined}
  }
}

export function validatedTaskText(text: string): string {
  const result = planInputSchema.safeParse({ goal: text })
  if (!result.success) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', text.trim() ? '任务目标超过长度上限' : '这条消息没有任务目标',
      { reason: text.trim() ? 'goal_too_long' : 'goal_empty' })
  }
  return result.data.goal
}

export function errorReceipt(error: unknown): Extract<ChatOutcome, { state: 'error' }> {
  if (!(error instanceof OrchError)) return { state: 'error', code: 'SERVICE_UNAVAILABLE', retryable: true }
  const { planning_issue, reason } = error.details
  const validation_fields=safeOrcFields(error.details.fields)
  const validation_codes=safeOrcIssueCodes(error.details.validation_codes)
  const planning_timeout=error.code==='OPERATION_TIMEOUT'?safePlanningTimeout(error.details):undefined
  return { state: 'error', code: error.code, retryable: error.retryable,
    ...(validation_fields.length&&{validation_fields}),
    ...(validation_codes.length&&{validation_codes}),
    ...(planning_timeout&&{planning_timeout}),
    ...(isChatPlanningIssue(planning_issue) && { planning_issue }),
    ...(isChatErrorReason(reason) && { reason }) }
}

export function noticeMessage(id: Message['id'], display: ReturnType<typeof describeChatRun>, {
  artifacts = [], attentionLinks = [], final, mailboxReceipt, directReceipt, taskLocation, attentionOrder, blockedPlanId,
}: { artifacts?: ChatArtifactLink[]; attentionLinks?: ChatAttentionLink[]; final?: boolean; mailboxReceipt?: boolean;
  directReceipt?: boolean; taskLocation?: Extract<PanelReceiptLocation,{kind:'task'}>; attentionOrder?: ChatAttentionOrder; blockedPlanId?: string } = {}): Message {
  // The peer types predate producer-defined message sources.
  return {
    id, role: 'user', source: { kind: ORCHESTRA_MESSAGE_SOURCE, form: 'notice', summary: display.heading.slice(0, 120),
      ...(mailboxReceipt && { mailboxReceipt: true }), ...(directReceipt && { directReceipt: true }), ...(taskLocation&&{taskLocation}),
      ...(attentionOrder && { attentionOrder }), ...(blockedPlanId && { blockedPlanId }), ...(display.stepExcerpts && { stepExcerpts: display.stepExcerpts }),
      ...(artifacts.length && { artifacts }), ...(attentionLinks.length && { attentionLinks }), ...(final && { final: true }) },
    content: [{ type: 'text', text: chatText(display) }],
  } as unknown as Message
}

type BlockedAdmission = Extract<ChatOutcome, { state: 'error' | 'clarification_required' }>

function isFinalAdmission(outcome: ChatOutcome) {
  if (outcome.state === 'clarification_required') return true
  return outcome.state === 'error' && (outcome.diagnostic
    ? outcome.diagnostic.run_state === 'not_started' : outcome.reason?.startsWith('semantic_') === true)
}

export function failedAdmission(turn: Turn | undefined): BlockedAdmission | undefined {
  if (!turn?.human || turn.noticeRun || turn.reportOnly || turn.deferredInput || turn.managed?.runId) return
  const outcome = turn.managed?.outcome
  if (outcome?.state === 'clarification_required') return outcome
  if (outcome?.state === 'error' && (outcome.diagnostic || isFinalAdmission(outcome))) return outcome
}

const ADMISSION_FAILED_REMINDER = '本次任务理解失败，尚未启动任何新运行。请直接向用户说明已有通知中的具体原因和下一步。不要调用任何工具、查询不存在的运行或猜测 start 参数。只有新的真人 /orc 命令才能重试。不要声称已有草稿，除非有实际草稿回执。'

const ADMISSION_UNCERTAIN_REMINDER = '本次请求的状态需要核验。请向用户说明已返回的真实原因、请求编号和核验方式；不要假定没有运行，不要调用工具猜测旧任务或重复启动。'
export function admissionFailureReminder(outcome: BlockedAdmission) {
  if (outcome.state === 'clarification_required') {
    if(outcome.question)return '任务尚未启动。只转述问题并指向 Orchestra 面板原问题下的输入框。不要调用任何工具，不要让用户重发命令。'
    // A replay can have a progress row without the original diagnosis.
    return outcome.diagnostic?.run_state === 'not_started'
      ? '已收到交办，任务尚未启动。不要重复询问交办意愿。请准确转述待核对条件和下一步，保留具体授权和范围问题。交接未检查工具，不要推断工具是否可用。不要调用任何工具、查询运行状态或自行执行。'
      : '请转述登记回执，提醒用户核对原请求。不要调用任何工具、推断运行状态或重复启动。'
  }
  return outcome.diagnostic?.run_state === 'check_receipt' ? ADMISSION_UNCERTAIN_REMINDER : ADMISSION_FAILED_REMINDER
}

// Queued input and notices from other runs must keep their own receipts.
// Neither gives the unresolved handoff a run that can be queried.
export function mixedHandoffReminder(turn: Turn) {
  if (turn.managed?.outcome?.state !== 'clarification_required') return
  return '本次交接待核对。不要重复询问交办意愿。请分别说明已有回执，不要把其他任务的状态当作本次结果。不要调用任何工具或自行执行。'
}

export function admissionNotice(outcome: ChatOutcome, receiptNote?: string, binding?: Binding): Message {
  // Show a failed admission immediately, even if the source model never finishes.
  const display = describeChatOutcome(outcome, 'start')
  if (receiptNote) display.body += '\n' + receiptNote
  return noticeMessage(uuidv7() as Message['id'], display, {
    directReceipt: outcome.state === 'started',
    taskLocation: outcome.state === 'started' && binding && outcome.task_id ? {
      kind: 'task', workspaceId: binding.workspaceId, sessionId: binding.sessionId,
      taskId: outcome.task_id, runId: outcome.run_id,
    } : undefined,
    final: isFinalAdmission(outcome) || (outcome.state === 'plan_ready' && outcome.approval_channel === 'panel'),
    blockedPlanId: outcome.state === 'quality_blocked' ? outcome.plan_id : undefined,
  })
}
