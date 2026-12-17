import { isTerminal } from '../../core/state-machine.ts'
import type { TaskLedgerOrigin } from '../../core/local-task-center.ts'
import type { RoleMetricCounter, RoleMetricsResponse, RoleTaskMetrics } from '../../core/role-metrics.ts'
import { OrchError } from '../../core/errors.ts'
import { verifiedAttempts, flags, validTime, elapsed, intervalUnion, type Attempt } from './attempt-metrics.ts'
export { intervalUnion } from './attempt-metrics.ts'
import { metricCount as count, emptyUsageTokens as emptyTokens, TOKEN_KEYS } from '../../core/role-metrics.ts'
import { roleConfigDirectory, roleProjectKey, resolveRole, acceptedRoleContribution } from '../fixed-roles.ts'
import { readApprovedTaskPlanForRun } from '../task-planning.ts'
import { resolvePinnedNodeId } from '../rework-extra-steps.ts'
import type { ReadCtx } from './read-tx.ts'

const MAX_NODES = 2000
type Options = { role_id: string; project?: string; task_id?: string; offset: number; limit: number }
type NodeRow = {
  origin_node_run_id: string | null; node_run_id: string; node_id: string; run_id: string; task_id: string; title: string; task_status: string;
  source_scope: string; workspace_id: string; workspace_path: string; attempt: number; status: string;
  task_created_at: string; task_updated_at: string; started_at: string | null; run_started_at: string | null; run_ended_at: string | null;
}
/** Sum available samples and expose their denominator. Unknown is never zero. */
function counter(values: readonly (number | null)[], complete = true): RoleMetricCounter {
  const measured = values.filter((v): v is number => v !== null)
  const total = measured.length ? count(measured.reduce((a, b) => a + b, 0)) : null
  return { total, mean: total === null ? null : total / measured.length, measured: measured.length, samples: values.length,
    complete: complete && measured.length === values.length && values.length > 0 && total !== null }
}
/** Authenticated profile-only projection; scope selection comes from live source authorization. */
export function roleMetrics(ctx: ReadCtx, secret: string, sources: Map<string, TaskLedgerOrigin>, workspaces: readonly { id: string; path: string }[], options: Options): RoleMetricsResponse {
  const { tx } = ctx
  const directory = roleConfigDirectory(tx, workspaces)
  if (!directory.roles.some(r => r.id === options.role_id)) throw new OrchError('NOT_FOUND', '角色当前不可见')
  if (options.project && !directory.projects.some(p => p.id === options.project)) throw new OrchError('FORBIDDEN', '统计项目当前未获授权')
  const allowed = workspaces.filter(w => !options.project || roleProjectKey(w.id, w.path) === options.project)
  const sourceKeys = [...sources].filter(([, s]) => allowed.some(w => w.id === s.workspace_id)).map(([key]) => key)
  const nodes = tx.all<NodeRow>(`SELECT n.origin_node_run_id,n.node_run_id,n.node_id,n.run_id,n.attempt,n.status,n.started_at,
    t.task_id,t.title,t.status AS task_status,(SELECT MIN(started_at) FROM runs WHERE task_id=t.task_id) AS task_created_at,current_run.ended_at AS task_updated_at,
    r.started_at AS run_started_at,r.ended_at AS run_ended_at,s.source_scope,e.workspace_id,e.workspace_path
    FROM local_task_sources s JOIN local_execution_sources e USING(source_scope) JOIN tasks t USING(task_id) JOIN runs r USING(task_id)
    LEFT JOIN runs current_run ON current_run.run_id=t.current_run_id
    JOIN start_run_operations o ON o.run_id=r.run_id AND o.task_id=t.task_id JOIN task_plans p ON p.launch_operation_id=o.operation_id
    JOIN local_plan_sources ps ON ps.plan_id=p.plan_id AND ps.source_scope=s.source_scope
    JOIN node_runs n ON n.run_id=r.run_id AND n.node_type='agent'
    LEFT JOIN rework_extra_steps x ON x.node_run_id=n.node_run_id
    JOIN json_each(p.proposal_json,'$.steps') j ON json_extract(j.value,'$.node_id')=COALESCE(x.before_node_id,n.node_id)
    WHERE s.source_scope IN (SELECT value FROM json_each(?)) AND json_extract(j.value,'$.role_binding.role_id')=?
      ${options.task_id ? 'AND t.task_id=?' : ''}
    ORDER BY t.updated_at DESC,t.task_id,n.run_id,n.seq,n.node_run_id LIMIT ?`, [JSON.stringify(sourceKeys), options.role_id, ...(options.task_id ? [options.task_id] : []), MAX_NODES + 1])
  const truncated = nodes.length > MAX_NODES
  const plans = new Map<string, ReturnType<typeof readApprovedTaskPlanForRun>>()
  const tasks = new Map<string, { task: RoleTaskMetrics; attempts: Attempt[] }>()
  const completedTasks = new Set(tx.all<{ task_id: string }>(`SELECT DISTINCT t.task_id FROM fixed_role_contributions c
    JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt JOIN runs r USING(run_id) JOIN tasks t USING(task_id)
    JOIN local_task_sources s USING(task_id) WHERE c.role_id=? AND s.source_scope IN (SELECT value FROM json_each(?)) AND ${acceptedRoleContribution}`,
  [options.role_id, JSON.stringify(sourceKeys)]).map(t => t.task_id))
  const readAttempts = verifiedAttempts(tx, secret)
  let omittedCalls = 0
  for (const node of nodes.slice(0, MAX_NODES)) {
    if (!plans.has(node.run_id)) plans.set(node.run_id, readApprovedTaskPlanForRun(tx, node.run_id))
    const plan = plans.get(node.run_id)
    const pinnedNodeId = resolvePinnedNodeId(tx, node.node_run_id)
    const binding = plan?.proposal.steps.find(s => s.node_id === pinnedNodeId)?.role_binding
    if (!binding || binding.role_id !== options.role_id) throw new OrchError('CONFIRMATION_MISMATCH', '角色统计的历史任务绑定无法核验')
    const role = resolveRole(tx, binding, node.source_scope)
    if (options.project && role.project !== options.project) continue
    const { attempts } = readAttempts(node, binding.version)
    omittedCalls += attempts.reduce((a, v) => a + v.omitted_calls, 0)
    let entry = tasks.get(node.task_id)
    if (!entry) {
      entry = { task: { task_id: node.task_id, title: node.title, status: node.task_status, origin: sources.get(node.source_scope)!, project: role.project,
        role_versions: [], started_at: validTime(node.task_created_at), ended_at: validTime(node.task_updated_at),
        wall_ms: null, active_ms: null, attempts_count: 0, attempts_with_usage: 0, calls_count: 0, tokens: emptyTokens(), token_complete: flags(false) }, attempts: [] }
      tasks.set(node.task_id, entry)
    }
    if (!entry.task.role_versions.includes(binding.version)) entry.task.role_versions.push(binding.version)
    entry.attempts.push(...attempts)
  }
  const allAttempts: Attempt[] = []
  for (const { task, attempts } of tasks.values()) {
    allAttempts.push(...attempts)
    task.attempts_count = attempts.length
    task.attempts_with_usage = attempts.filter(a => a.usage_state !== 'historical_gap').length
    task.calls_count = attempts.length ? counter(attempts.map(a => a.call_count)).total : 0
    task.calls_complete = attempts.every(a => a.call_count !== null)
    task.wall_ms = elapsed(task.started_at, task.ended_at)
    task.active_ms = intervalUnion(attempts.flatMap(a => a.started_at && a.ended_at ? [[Date.parse(a.started_at), Date.parse(a.ended_at)] as [number, number]] : []))
    task.active_complete = attempts.length > 0 && attempts.every(a => a.elapsed_ms !== null)
    for (const key of TOKEN_KEYS) {
      task.tokens[key] = counter(attempts.map(a => a.tokens[key])).total
      task.token_complete[key] = attempts.length > 0 && attempts.every(a => a.complete[key])
    }
    if (options.task_id === task.task_id) task.attempts = attempts.map(({ complete: _complete, incomplete: _incomplete, detail: _detail, ...a }) => a)
  }
  const all = [...tasks.values()].map(t => t.task)
  if (options.task_id && !tasks.has(options.task_id)) throw new OrchError('NOT_FOUND', truncated ? '此任务不在当前统计范围，请缩小项目范围' : '角色统计中没有可见的此任务')
  const selected = options.task_id ? all.filter(t => t.task_id === options.task_id) : all
  return { role_id: options.role_id, as_of_seq: ctx.as_of_seq, project: options.project ?? null,
    summary: { tasks: all.length, completed_tasks: all.filter(t => completedTasks.has(t.task_id)).length,
      attempts: allAttempts.length, calls: allAttempts.length ? counter(allAttempts.map(a => a.call_count)).total : 0,
      calls_complete: allAttempts.every(a => a.call_count !== null),
      attempts_with_usage: allAttempts.filter(a => a.usage_state !== 'historical_gap').length, attempts_with_call_detail: allAttempts.filter(a => a.detail).length,
      active_ms: counter(all.map(t => t.active_ms), allAttempts.every(a => a.elapsed_ms !== null)), task_wall_ms: counter(all.map(t => t.wall_ms)),
      attempt_ms: counter(allAttempts.map(a => a.elapsed_ms)),
      tokens: Object.fromEntries(TOKEN_KEYS.map(k => [k, counter(all.map(t => t.tokens[k]), all.every(t => t.token_complete[k]))])) as RoleMetricsResponse['summary']['tokens'],
    }, tasks: selected.slice(options.offset, options.offset + options.limit),
    page: { offset: options.offset, limit: options.limit, total: selected.length, has_more: options.offset + options.limit < selected.length },
    coverage: { scope: 'authorized_sources', historical_gaps: allAttempts.filter(a => a.usage_state === 'historical_gap' && (isTerminal(a.status) || a.status === 'unknown')).length,
      incomplete_attempts: allAttempts.filter(a => a.usage_state === 'partial' || a.usage_state === 'historical_gap' && !isTerminal(a.status) && a.status !== 'unknown').length,
      omitted_calls: omittedCalls, truncated, scanned_nodes: Math.min(nodes.length, MAX_NODES) },
  }
}
