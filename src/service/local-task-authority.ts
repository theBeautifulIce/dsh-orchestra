import { assertProfileSourceIdentity, hasLocalExecutionAuthority } from './local-profile-authority.ts'
import { OrchError } from '../core/errors.ts'
import { makeTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { ledgerOwnerRecord, OWNER_KEY, type LedgerOrigin } from './local-task-ownership.ts'

type SourceRow = { source_scope: string; workspace_id: string; workspace_path: string; source_session_id: string }
const selectSource = 'SELECT source_scope,workspace_id,workspace_path,source_session_id FROM local_execution_sources WHERE source_scope=?'
function sameSource(row: SourceRow | undefined, origin: LedgerOrigin): boolean {
  return !!row && row.source_scope === origin.identity && row.workspace_id === origin.workspaceId
    && row.workspace_path === origin.workspacePath && row.source_session_id === origin.sessionId
}
function sourceOf(row: SourceRow): LedgerOrigin {
  return { identity: row.source_scope, workspaceId: row.workspace_id, workspacePath: row.workspace_path, sessionId: row.source_session_id }
}
/** Trusted internal binding, not a grant. Live host authorization is checked again before execution. */
export function registerLocalExecutionSource(tx: Tx, origin: LedgerOrigin): void {
  if (!/^[a-f0-9]{64}$/u.test(origin.identity) || !origin.workspaceId || !origin.workspacePath || !origin.sessionId) {
    throw new OrchError('FORBIDDEN', '任务来源身份无效')
  }
  assertProfileSourceIdentity(tx,origin)
  tx.run('INSERT INTO local_execution_sources VALUES (?,?,?,?) ON CONFLICT(source_scope) DO NOTHING',
    [origin.identity, origin.workspaceId, origin.workspacePath, origin.sessionId])
  if (!sameSource(tx.get<SourceRow>(selectSource, [origin.identity]), origin)) {
    throw new OrchError('FORBIDDEN', '任务来源身份与持久化记录不一致')
  }
}
function bind(tx: Tx, table: 'local_task_sources' | 'local_plan_sources', id: string, scope: string): void {
  const key = table === 'local_task_sources' ? 'task_id' : 'plan_id'
  tx.run(`INSERT INTO ${table}(${key},source_scope) VALUES(?,?) ON CONFLICT(${key}) DO NOTHING`, [id, scope])
  if (tx.get<{ source_scope: string }>(`SELECT source_scope FROM ${table} WHERE ${key}=?`, [id])?.source_scope !== scope) {
    throw new OrchError('FORBIDDEN', '任务或计划已经绑定不同来源')
  }
}
export const bindLocalTaskSource = (tx: Tx, taskId: string, sourceScope: string) => bind(tx, 'local_task_sources', taskId, sourceScope)
export const bindLocalPlanSource = (tx: Tx, planId: string, sourceScope: string) => bind(tx, 'local_plan_sources', planId, sourceScope)

/** Resolve an authenticated source for a creation transaction. Standalone
 * services keep their original API; a shared Desktop DB has no implicit scope. */
export function localAuthorityScope(tx: Pick<Tx,'get'>, sourceScope?: string): string | undefined {
  if (!hasLocalExecutionAuthority(tx)) return undefined
  const legacy=tx.get<{source_scope:string}>('SELECT source_scope FROM local_legacy_source WHERE singleton=1')?.source_scope
  if(legacy&&sourceScope!==undefined&&sourceScope!==legacy)throw new OrchError('FORBIDDEN','旧账本不接受其他任务来源')
  const scope = sourceScope ?? legacy
  if (!scope || !tx.get(selectSource,[scope])) throw new OrchError('FORBIDDEN','缺少已登记的可信任务来源')
  return scope
}
/** Old single-source commands keep their byte-identical request hashes even
 * when the newer host supplies the same scope explicitly. Shared authority
 * must distinguish different sources before looking up an operation receipt. */
export function scopedOperationFields(tx:Pick<Tx,'get'>,sourceScope?:string):{source_scope?:string} {
  const scope=localAuthorityScope(tx,sourceScope)
  if(scope===undefined||tx.get('SELECT source_scope FROM local_legacy_source WHERE singleton=1'))return {}
  return {source_scope:scope}
}
export function localBoundSource(tx: Pick<Tx,'get'>, kind: 'task'|'plan', id: string): string | undefined {
  if (!hasLocalExecutionAuthority(tx)) return undefined
  const table=kind==='task'?'local_task_sources':'local_plan_sources'
  const column=kind==='task'?'task_id':'plan_id'
  const row=tx.get<{source_scope:string}>(`SELECT source_scope FROM ${table} WHERE ${column}=?`,[id])
  if (!row || !tx.get(selectSource,[row.source_scope])) throw new OrchError('FORBIDDEN','任务或计划没有可信来源')
  return row.source_scope
}
export function assertLocalBoundSource(tx: Pick<Tx,'get'>, kind: 'task'|'plan', id: string, sourceScope?: string): void {
  const scope=localAuthorityScope(tx,sourceScope)
  if (scope!==undefined && localBoundSource(tx,kind,id)!==scope) throw new OrchError('FORBIDDEN','任务或计划不属于该来源会话')
}

/** The original single-source writer lock/epoch has already been established.
 * Verify signed provenance again inside the adoption transaction; no filename,
 * task.session_id or model-supplied data is accepted as a grant. */
export function adoptProvenLocalLegacyAuthority(tx: Tx, origin: LedgerOrigin, secret: string): void {
  if (tx.get<{value: string}>('SELECT value FROM service_meta WHERE key=?', [OWNER_KEY])?.value !== ledgerOwnerRecord(origin, secret)) {
    throw new OrchError('FORBIDDEN', '缺少可信旧账本归属证明')
  }
  if (tx.get('SELECT 1 FROM local_execution_sources WHERE source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM local_legacy_source WHERE source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM local_task_sources WHERE source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM local_plan_sources WHERE source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM local_workflow_sources WHERE source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM chat_task_receipts WHERE source_scope IS NULL OR source_scope<>? LIMIT 1', [origin.identity])
      || tx.get('SELECT 1 FROM chat_planning_progress WHERE scope<>? LIMIT 1', [origin.identity])) {
    throw new OrchError('FORBIDDEN', '旧账本包含不同来源或未证明的会话记录')
  }
  registerLocalExecutionSource(tx, origin)
  const adopted = tx.get('SELECT 1 FROM local_legacy_source WHERE singleton=1')
  if (adopted) {
    if (tx.get('SELECT 1 FROM tasks t LEFT JOIN local_task_sources s USING(task_id) WHERE s.source_scope IS NULL LIMIT 1')
      || tx.get('SELECT 1 FROM task_plans p LEFT JOIN local_plan_sources s USING(plan_id) WHERE s.source_scope IS NULL LIMIT 1')
      || tx.get('SELECT 1 FROM workflows w LEFT JOIN local_workflow_sources s USING(workflow_id) WHERE s.source_scope IS NULL LIMIT 1')) {
      throw new OrchError('FORBIDDEN', '已绑定账本缺少任务来源记录，不允许自动补写')
    }
  } else {
    tx.run('INSERT OR IGNORE INTO local_task_sources SELECT task_id,? FROM tasks', [origin.identity])
    tx.run('INSERT OR IGNORE INTO local_plan_sources SELECT plan_id,? FROM task_plans', [origin.identity])
    tx.run('INSERT OR IGNORE INTO local_workflow_sources SELECT workflow_id,? FROM workflows', [origin.identity])
  }
  // Reject malformed historical references rather than repairing facts silently.
  if (tx.get(`SELECT 1 FROM task_plans p LEFT JOIN local_task_sources t ON t.task_id=p.owner_task_id
      WHERE p.owner_task_id IS NOT NULL AND (t.task_id IS NULL OR t.source_scope<>?) LIMIT 1`, [origin.identity])) {
    throw new OrchError('FORBIDDEN', '旧计划预留任务与来源不一致')
  }
  if (tx.get(`SELECT 1 FROM task_plans p JOIN start_run_operations o ON p.launch_operation_id=o.operation_id
      LEFT JOIN runs r ON r.run_id=o.run_id AND r.task_id=o.task_id
      LEFT JOIN tasks t ON t.task_id=o.task_id
      WHERE r.run_id IS NULL OR t.task_id IS NULL OR (p.owner_task_id IS NOT NULL AND p.owner_task_id<>o.task_id) LIMIT 1`)) {
    throw new OrchError('FORBIDDEN', '旧计划启动记录与任务归属不一致')
  }
  tx.run('INSERT INTO local_legacy_source VALUES(1,?) ON CONFLICT(singleton) DO NOTHING', [origin.identity])
}

/** Before a task exists, planning still resolves an authenticated registered
 * source. It cannot use a selected UI session as a default in a shared DB. */
export function resolveRegisteredLocalSource(db:Pick<Db,'raw'>,sourceScope:string):LedgerOrigin {
  const tx=makeTx(db.raw),scope=localAuthorityScope(tx,sourceScope)
  const row=scope&&tx.get<SourceRow>(selectSource,[scope])
  if(!row)throw new OrchError('FORBIDDEN','规划缺少可信任务来源')
  return sourceOf(row)
}
/** A scoped planning facade cannot accept a different caller-supplied source. */
export function selectBoundPlanningScope(bound:string|undefined,requested:string|undefined):string|undefined {
  if(bound!==undefined&&requested!==undefined&&requested!==bound)throw new OrchError('FORBIDDEN','规划来源与受信上下文不一致')
  return bound??requested
}
export type LocalRunAuthority = LedgerOrigin & { taskId: string; runId: string }
export type LocalNodeAuthority = LocalRunAuthority & { nodeRunId: string; attempt: number }
export function sameLedgerOrigin(a:LedgerOrigin,b:LedgerOrigin):boolean {
  return a.identity===b.identity&&a.workspaceId===b.workspaceId&&a.workspacePath===b.workspacePath&&a.sessionId===b.sessionId
}
/** Run-level routing is used by the automatic dispatch pump, before any tool
 * specifications are selected. The caller cannot supply a different task. */
export function resolveLocalRunAuthority(db:Pick<Db,'raw'>,runId:string):LocalRunAuthority {
  const row=makeTx(db.raw).get<SourceRow & {task_id:string;run_id:string}>(
    `SELECT s.*,r.task_id,r.run_id FROM runs r JOIN local_task_sources t ON t.task_id=r.task_id
     JOIN local_execution_sources s USING(source_scope) WHERE r.run_id=?`,[runId])
  if(!row)throw new OrchError('FORBIDDEN','运行缺少可信任务来源')
  return {...sourceOf(row),taskId:row.task_id,runId:row.run_id}
}
/** Stable node -> run -> task -> source lookup. Subworkflows and replacement
 * attempts inherit the task, never the currently selected UI session. */
export function resolveLocalNodeAuthority(db: Pick<Db, 'raw'>, nodeRunId: string): LocalNodeAuthority {
  const tx = makeTx(db.raw)
  const row = tx.get<SourceRow & { task_id: string; run_id: string; node_run_id: string; attempt: number }>(
    `SELECT s.*,r.task_id,n.run_id,n.node_run_id,n.attempt FROM node_runs n JOIN runs r USING(run_id)
     JOIN local_task_sources t ON t.task_id=r.task_id JOIN local_execution_sources s USING(source_scope)
     WHERE n.node_run_id=?`, [nodeRunId])
  if (!row) throw new OrchError('FORBIDDEN', '执行节点缺少可信任务来源')
  return { ...sourceOf(row), taskId: row.task_id, runId: row.run_id, nodeRunId: row.node_run_id, attempt: row.attempt }
}
export function assertLocalNodeAuthority(db: Pick<Db, 'raw'>, nodeRunId: string, expected: LedgerOrigin, attempt?: number): LocalNodeAuthority {
  const origin = resolveLocalNodeAuthority(db, nodeRunId)
  if (!sameLedgerOrigin(origin,expected)) {
    throw new OrchError('FORBIDDEN', '执行节点与当前受信执行来源不一致')
  }
  if (attempt !== undefined && origin.attempt !== attempt) throw new OrchError('STALE_GENERATION', '执行尝试已变化')
  return origin
}
