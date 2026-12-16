import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { makeTx, withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { beginPlanningProgress, type ProgressKey } from './chat-planning-progress.ts'
import type { ChatTaskOrigin } from './chat-task-receipts.ts'
import type { Binding, Service } from './chat-run-report.ts'
import type { ChatOutcome } from './chat-display.ts'
import { findChatPlan, findChatReceipt } from './chat-task-receipts.ts'

type Identity = Pick<ChatTaskOrigin, 'sourceScope' | 'messageKey' | 'requestKey' | 'inputHash'>
type Receipt = { proof: string; received: number; expires: number; snapshot: string }
// An active writer never retries its own incomplete transaction. A fresh
// writer must have observed this exact request during startup reconciliation.
const interrupted = new WeakMap<Tx['raw'], Set<string>>()
const messageKey = (o: Identity) => 'orc:received:' + o.messageKey
const resumeKey = (o: Identity) => 'orc:resumed:' + o.requestKey
const proof = (o: Identity, actor: string) =>
  sha256Hex(JSON.stringify([actor, o.sourceScope, o.requestKey, o.messageKey, o.inputHash]))

function conflict(): never {
  throw new OrchError('OPERATION_ID_CONFLICT', '原命令的来源、内容或处理状态已变化')
}

export function intakeReceipt(tx: Tx, o: Identity, actor: string): Receipt | undefined {
  const row = tx.get<{payload_redacted:string; type:string}>(
    'SELECT payload_redacted,type FROM events WHERE idempotency_key=?', [messageKey(o)])
  if (row?.type !== 'chat.intake_received') return
  let data: Receipt
  try { data = JSON.parse(row.payload_redacted) as Receipt } catch { return }
  if (!data || data.proof !== proof(o, actor) || !Number.isSafeInteger(data.received)
    || !Number.isSafeInteger(data.expires) || typeof data.snapshot !== 'string') return
  return data
}

function pending(tx: Tx, o: Identity, actor: string) {
  return tx.get(`SELECT 1 FROM chat_planning_progress WHERE request_key=? AND actor=? AND scope=? AND input_hash=?
    AND stage='planning' AND plan_id IS NULL AND run_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM chat_task_receipts WHERE request_key=? OR message_key=?)
    AND NOT EXISTS(SELECT 1 FROM events WHERE idempotency_key=?)`,
  [o.requestKey, actor, o.sourceScope, o.inputHash, o.requestKey, o.messageKey, resumeKey(o)])
}

/** An unclaimed, interrupted planning call can continue only on exact native redelivery.
 * A historical progress row alone is never authority to resurrect a command. */
export function canResumeIntake(db: Db, o: Identity, actor: string, now: number): boolean {
  const tx = makeTx(db.raw)
  const saved = intakeReceipt(tx, o, actor)
  return Boolean(interrupted.get(tx.raw)?.has(o.requestKey) && saved && saved.received <= now && now < saved.expires && pending(tx, o, actor))
}

/** Single-writer transaction. The host owns the original message. Store only its
 * bound reference, never another copy of command text or attachment contents. */
export function claimIntake(db: Db, origin: ChatTaskOrigin, actor: string, snapshot: string,
  title: string, requestBudget: number, now: number, replayOnly = false) {
  const progress: ProgressKey = { request: origin.requestKey, actor, scope: origin.sourceScope, hash: origin.inputHash }
  return withTx(db, tx => {
    origin.assertCurrent()
    if (findChatReceipt(db, origin)) conflict()
    const saved = intakeReceipt(tx, origin, actor)
    if (saved) {
      if (!interrupted.get(tx.raw)?.has(origin.requestKey) || !pending(tx, origin, actor) || saved.snapshot !== snapshot || now < saved.received || now >= saved.expires) conflict()
      appendEvent(tx, { type: 'chat.intake_resumed', idempotencyKey: resumeKey(origin),
        payload: { request_key: progress.request, elapsed_ms: now - saved.received } })
      return { progress, expires: Math.min(now + requestBudget, saved.expires), resumed: true }
    }
    if (replayOnly || tx.get('SELECT 1 FROM events WHERE idempotency_key=?', [messageKey(origin)])
      || tx.get('SELECT 1 FROM chat_planning_progress WHERE request_key=?', [progress.request])) conflict()
    beginPlanningProgress(tx, progress, now)
    tx.run('UPDATE chat_planning_progress SET title=? WHERE request_key=? AND actor=?',
      [title.slice(0, 200), progress.request, actor])
    appendEvent(tx, { type: 'chat.intake_source', idempotencyKey: 'orc:source:' + origin.requestKey,
      payload: { message_key: origin.messageKey, expires: now + requestBudget } })
    appendEvent(tx, { type: 'chat.intake_received', idempotencyKey: messageKey(origin),
      payload: { request_key: progress.request, proof: proof(origin, actor), snapshot, received: now, expires: now + requestBudget } })
    return { progress, expires: now + requestBudget, resumed: false }
  })
}

export function replayIntake(service: Service, binding: Binding, operator: string, origin: ChatTaskOrigin,
  command?: string): ChatOutcome | undefined {
  const db = service.orchestra.db
  const receipt = findChatReceipt(db, origin)
  const progress = db.raw.prepare('SELECT actor,scope,input_hash,stage FROM chat_planning_progress WHERE request_key=?').get(origin.requestKey)
  // Older explicit commands hashed their body. Accept that exact legacy input for replay only.
  const storedHash = receipt?.input_hash ?? progress?.input_hash
  if (command !== undefined && storedHash === sha256Hex(command)) origin.inputHash = String(storedHash)
  if (progress && (progress.actor !== operator || progress.scope !== binding.identity || progress.input_hash !== origin.inputHash)) {
    throw new OrchError('OPERATION_ID_CONFLICT', '这条请求已经绑定了不同的规划内容')
  }
  const planId = findChatPlan(db, origin)
  if (!planId) {
    if (progress && !canResumeIntake(db, origin, operator, Date.now())) {
      return {state:'clarification_required',message:'这条命令已登记，暂时没有可启动的计划。请查看原任务的处理结果。'}
    }
    return
  }
  const { view } = (service.planningForSource?.(binding.identity)??service.planning).get(planId, operator,binding.identity)
  if (view.launch) {
    const replay = { state: 'started' as const, title: view.proposal.title, ...view.launch, replayed: true,
      steps: view.proposal.steps.map(step => ({ node_id: step.node_id, depends_on: step.depends_on, description: step.description })).slice(0, 12),
      deliverables: view.proposal.deliverables.map(item => item.title).slice(0, 12) }
    return replay
  }
  if (db.raw.prepare('SELECT 1 FROM task_plan_draft_end WHERE plan_id=? AND successor_id IS NULL').get(view.plan_id)) {
    return { state: 'draft_discarded', message: '这份草稿已放弃。发送新的 /orc 可以提出新任务。' }
  }
  if (!view.quality.ready) return { state: 'quality_blocked', plan_id: view.plan_id, title: view.proposal.title,
    issues: view.quality.checks.flatMap(check => check.issues).slice(0, 12) }
  if (progress?.stage === 'declined') return { state: 'launch_declined', plan_id: view.plan_id, title: view.proposal.title }
  return { state: 'plan_ready', plan_id: view.plan_id, title: view.proposal.title, ...(view.brief.requirements_contract?.workflow_references?.length&&{workflow_reference_review:true}) }
}

/** At boot only the new, still valid, unclaimed receipts survive. The indexed
 * source pointer avoids scanning the event history for every interrupted row. */
export function restoreInterruptedIntakes(tx: Tx, now = Date.now()) {
  const eligible = new Set<string>()
  const rows = tx.all<{ request_key: string; actor: string; scope: string; input_hash: string; message_key: string | null }>(
    `SELECT p.request_key,p.actor,p.scope,p.input_hash,json_extract(e.payload_redacted,'$.message_key') AS message_key
     FROM chat_planning_progress p LEFT JOIN events e ON e.idempotency_key='orc:source:'||p.request_key
       AND e.type='chat.intake_source' AND json_valid(e.payload_redacted) WHERE p.stage='planning'`)
  for (const row of rows) {
    if (row.message_key) {
      const o = { requestKey:row.request_key, sourceScope:row.scope, inputHash:row.input_hash, messageKey:row.message_key }
      const saved = intakeReceipt(tx, o, row.actor)
      if (saved && saved.received <= now && now < saved.expires && pending(tx, o, row.actor)) {
        eligible.add(row.request_key)
        continue
      }
    }
    tx.run("UPDATE chat_planning_progress SET stage='failed' WHERE request_key=? AND stage='planning'", [row.request_key])
  }
  interrupted.set(tx.raw, eligible)
}

export function stopUnplannedIntake(db: Db, k: ProgressKey, stage: 'blocked' | 'cancelled' | 'failed') {
  interrupted.get(db.raw)?.delete(k.request)
  try {
    withTx(db, tx => tx.run(`UPDATE chat_planning_progress SET stage=?,updated_ms=?
       WHERE request_key=? AND actor=? AND scope=? AND input_hash=? AND stage='planning'
         AND plan_id IS NULL AND run_id IS NULL`, [stage,Date.now(),k.request,k.actor,k.scope,k.hash]))
  } catch { /* The caller reports write_failed. No in-process retry is permitted. */ }
}
