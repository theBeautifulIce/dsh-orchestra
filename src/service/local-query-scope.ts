import { OrchError } from '../core/errors.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { localAuthorityScope } from './local-task-authority.ts'

/** Profile queries cannot default to the first source or to an unrestricted
 * view. Legacy ledgers are already isolated; retain their existing cursors. */
export function profileQueryScope(tx: Pick<ReadTx,'get'>, requested?: string): string | undefined {
  if (!isProfileLedger(tx)) return undefined
  return localAuthorityScope(tx, requested)
}

/** Native chat and other trusted run readers already have a live, authenticated
 * source. Require that source to own the requested run before projecting any
 * details, including terminal runs that do not need a decision-list query.
 * Do not infer the source from run_id or from the common local human actor.
 * Standalone/legacy ledgers keep their existing isolated read behavior. */
export function profileRunQueryScope(tx: Pick<ReadTx,'get'>, runId: string, authenticatedSource: string): {localSourceScope?: string} {
  const scope = profileQueryScope(tx, authenticatedSource)
  if (!scope) return {}
  if (!tx.get(`SELECT 1 FROM runs r JOIN local_task_sources s USING(task_id)
      WHERE r.run_id=? AND s.source_scope=?`, [runId, scope])) {
    throw new OrchError('FORBIDDEN', '运行不属于当前获准来源')
  }
  return {localSourceScope: scope}
}

// Constant, code-owned expressions. Never insert a caller's column/path in SQL.
const taskExpressions = {
  task: 'task_attention_order.task_id', run: 'r.task_id', memory: 'memory_batches.task_id',
} as const
const runExpressions = { decision: 'd.run_id', effect: 'n.run_id', event: 'events.run_id', inbox: 'human_decision_inbox.run_id' } as const
export function profileTaskPredicate(scope: string, target: keyof typeof taskExpressions): string {
  if (!scope) throw new OrchError('FORBIDDEN','缺少可信查询来源')
  return `EXISTS(SELECT 1 FROM local_task_sources lts WHERE lts.task_id=${taskExpressions[target]} AND lts.source_scope=?)`
}
export function profileRunPredicate(scope:string,target:keyof typeof runExpressions):string {
  if(!scope)throw new OrchError('FORBIDDEN','缺少可信查询来源')
  return `EXISTS(SELECT 1 FROM runs lr JOIN local_task_sources lts USING(task_id) WHERE lr.run_id=${runExpressions[target]} AND lts.source_scope=?)`
}
/** Event scope is anchored by persisted run/task identity, not an actor string
 * or arbitrary model payload. The only run-less task events exposed here are
 * service-generated reservation/archival facts, with a real bound task. */
export function profileEventPredicate(scope:string):string {
  return '('+profileRunPredicate(scope,'event')+` OR (events.run_id IS NULL AND events.type IN ('task.reserved','task.archived','task.restored','task.paused','task.resumed','task.deleted','task.recovered')
    AND EXISTS(SELECT 1 FROM local_task_sources lts WHERE lts.source_scope=? AND lts.task_id=
      CASE WHEN json_valid(events.payload_redacted) THEN json_extract(events.payload_redacted,'$.task_id') END)))`
}
export function profileCursorFilter<T extends object>(filter:T,scope:string|undefined):T & {local_source_scope?:string} {
  return scope ? {...filter,local_source_scope:scope} : filter
}
