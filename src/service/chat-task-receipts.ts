import { OrchError } from '../core/errors.ts'
import type { PlanningTimeoutSnapshot } from './planning-settings.ts'
import type { HandoffMaterial } from '../core/handoff-materials.ts'
import { withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { terminalRunStatuses as RUN_TERMINAL } from '../core/task-controls.ts'

export type ChatTaskOrigin = {
  assignment?: ReturnType<typeof import('./worker-assignment.ts').boundAssignment>
  sourceScope: string
  messageKey: string
  requestKey: string
  inputHash: string
  signal: AbortSignal
  planningBudget?: PlanningTimeoutSnapshot
  materials?: readonly HandoffMaterial[]
  consumeAnswer?(tx:Tx):void
  assertCurrent(): void
}

function assertScope(scope: string): void {
  if (typeof scope !== 'string' || !scope.length || scope.length > 256) {
    throw new OrchError('FORBIDDEN', '缺少可信来源会话身份')
  }
}

export function bindChatPlan(tx: Tx, origin: ChatTaskOrigin | undefined, planId: string): void {
  if (!origin) return
  origin.assertCurrent()
  assertScope(origin.sourceScope)
  origin.consumeAnswer?.(tx)
  tx.run('INSERT INTO chat_task_receipts (message_key, request_key, input_hash, plan_id, source_scope) VALUES (?, ?, ?, ?, ?)',
    [origin.messageKey, origin.requestKey, origin.inputHash, planId, origin.sourceScope])
}

/** Only call for a separately authenticated, legacy SINGLE-source ledger. Never for a shared ledger. */
export function bindProvenLegacyChatScopes(tx: Tx, sourceScope: string): void {
  assertScope(sourceScope)
  if (tx.get('SELECT 1 FROM chat_task_receipts WHERE source_scope IS NOT NULL AND source_scope<>? LIMIT 1', [sourceScope])
    || tx.get('SELECT 1 FROM chat_planning_progress WHERE scope<>? LIMIT 1', [sourceScope])) {
    throw new OrchError('FORBIDDEN', '旧账本存在不一致的来源绑定')
  }
  tx.run('UPDATE chat_task_receipts SET source_scope=? WHERE source_scope IS NULL', [sourceScope])
}

type ChatReceipt = { plan_id: string; input_hash: string; source_scope: string | null }
/** Scope is authenticated by the caller, never taken from model tool arguments. */
export function findChatReceipt(db: Db, origin: ChatTaskOrigin): ChatReceipt | undefined {
  assertScope(origin.sourceScope)
  const receipts = db.raw.prepare('SELECT plan_id,input_hash,source_scope FROM chat_task_receipts WHERE message_key=? OR request_key=?')
    .all(origin.messageKey, origin.requestKey) as ChatReceipt[]
  const receipt = receipts[0]
  if (!receipt) return
  if (receipts.length > 1 || receipt.source_scope !== origin.sourceScope) {
    throw new OrchError('OPERATION_ID_CONFLICT', '这条会话消息的来源绑定不一致')
  }
  return receipt
}

export function findChatPlan(db: Db, origin: ChatTaskOrigin): string | undefined {
  const receipt = findChatReceipt(db, origin)
  if (!receipt) return
  if (receipt.input_hash !== origin.inputHash) {
    throw new OrchError('OPERATION_ID_CONFLICT', '这条会话消息已绑定了不同的任务内容')
  }
  return receipt.plan_id
}

const RUN_RECEIPTS = ' FROM chat_task_receipts c JOIN task_plans p USING(plan_id)'
  + ' JOIN start_run_operations o ON p.launch_operation_id=o.operation_id'
const SOURCE_FILTER = ' WHERE p.created_by=? AND c.source_scope=?'
// Only the host may select this path after checking single-ledger ownership,
// schema and source bindings. Pre-082 receipts have no source_scope column.
function receiptFilter(db:Db,verifiedLegacy:boolean) {
  if(!verifiedLegacy)return SOURCE_FILTER
  const scoped=db.raw.prepare('PRAGMA table_info(chat_task_receipts)').all().some(row=>row.name==='source_scope')
  return scoped?' WHERE p.created_by=? AND COALESCE(c.source_scope,?)=?':' WHERE p.created_by=?'
}
function receiptParams(filter:string,actor:string,scope:string) {
  return filter===SOURCE_FILTER?[actor,scope]:filter.includes('COALESCE')?[actor,scope,scope]:[actor]
}

export function chatRun(db: Db, actor: string, sourceScope: string, runId?: string,verifiedLegacy=false): string | undefined {
  assertScope(sourceScope)
  const filter=receiptFilter(db,verifiedLegacy)
  return db.raw.prepare('SELECT o.run_id' + RUN_RECEIPTS + filter
    + (runId ? ' AND o.run_id=?' : ' ORDER BY o.rowid DESC') + ' LIMIT 1')
    .get(...receiptParams(filter,actor,sourceScope),...(runId?[runId]:[]))?.run_id as string | undefined
}

export function chatRunByTitle(db: Db, actor: string, sourceScope: string, title: string,verifiedLegacy=false): string | undefined {
  assertScope(sourceScope)
  const filter=receiptFilter(db,verifiedLegacy)
  const rows = db.raw.prepare('SELECT DISTINCT o.run_id' + RUN_RECEIPTS
    + ' JOIN tasks t ON t.task_id=o.task_id' + filter + ' AND t.title=? LIMIT 2')
    .all(...receiptParams(filter,actor,sourceScope),title)
  if (rows.length > 1) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '请在面板选择具体的同名任务')
  return rows[0]?.run_id as string | undefined
}

/** Older transcripts may have been compacted. Only use an acknowledged terminal receipt. */
export function latestDeliveredChatRun(db: Db, actor: string, identity: string, verifiedLegacy=false): string | undefined {
  assertScope(identity)
  const filter=receiptFilter(db,verifiedLegacy),params=receiptParams(filter,actor,identity)
  const eligible = 'SELECT DISTINCT o.run_id' + RUN_RECEIPTS + filter
    + " AND c.reported_key LIKE 'delivered:terminal:%'"
    + " AND EXISTS(SELECT 1 FROM run_acceptance_results r WHERE r.run_id=o.run_id AND r.outcome='passed' AND r.kind IN ('artifact','chat/text_result'))"
  const last = db.raw.prepare("SELECT json_extract(value,'$.runId') AS run_id FROM service_meta WHERE key=? AND json_valid(value)")
    .get('chat_last_original/' + identity)?.run_id
  if (typeof last === 'string') return db.raw.prepare(eligible + ' AND o.run_id=?').get(...params, last)?.run_id as string | undefined
  // Historical receipts have no delivery sequence. Ambiguity needs a title instead of guessing by start time.
  const rows = db.raw.prepare(eligible + ' LIMIT 2').all(...params)
  if (rows.length === 1) return String(rows[0]!.run_id)
}

export type ChatRunReceipt = { run_id: string; reported_key: string | null; cursor: number }

export function pendingChatReports(db: Db, actor: string, sourceScope: string, after: number, limit: number, terminalOnly = false): ChatRunReceipt[] {
  assertScope(sourceScope)
  return db.raw.prepare('SELECT o.run_id,c.reported_key,o.rowid AS cursor' + RUN_RECEIPTS + SOURCE_FILTER
    + (terminalOnly ? ` AND EXISTS(SELECT 1 FROM runs r WHERE r.run_id=o.run_id AND r.status IN (${RUN_TERMINAL.map(()=>'?').join(',')}))` : '')
    + " AND o.rowid>? AND COALESCE(c.reported_key,'') NOT LIKE 'delivered:terminal:%' ORDER BY o.rowid LIMIT ?")
    .all(actor, sourceScope, ...(terminalOnly ? RUN_TERMINAL : []), after, limit) as ChatRunReceipt[]
}

/** The write uses exactly the same source restriction as selection. A stale/cross-source ack cannot mutate receipts. */
export function reportChatRun(db: Db, actor: string, sourceScope: string, runId: string, reportKey: string, deliveredSeq?: number): void {
  assertScope(sourceScope)
  withTx(db, (tx) => {
    const rows = tx.all<{ plan_id: string }>(
      'SELECT c.plan_id' + RUN_RECEIPTS + SOURCE_FILTER + ' AND o.run_id=? LIMIT 2', [actor, sourceScope, runId])
    if (rows.length !== 1) throw new OrchError('FORBIDDEN', '通知回执不属于当前来源会话或绑定不唯一')
    tx.run('UPDATE chat_task_receipts SET reported_key=? WHERE plan_id=? AND source_scope=?', [reportKey, rows[0]!.plan_id, sourceScope])
    if (deliveredSeq !== undefined && reportKey.startsWith('delivered:terminal:') && Number.isSafeInteger(deliveredSeq) && deliveredSeq >= 0) {
      tx.run(`INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET
        value=excluded.value,updated_at=excluded.updated_at WHERE
        CASE WHEN json_valid(service_meta.value) THEN coalesce(json_extract(service_meta.value,'$.seq'),-1) ELSE -1 END < ?`,
      ['chat_last_original/' + sourceScope, JSON.stringify({ runId, seq: deliveredSeq }), new Date().toISOString(), deliveredSeq])
    }
  })
}
