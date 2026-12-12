import { restartTaskInTx, type TaskRecovery } from './task-restart.ts'
import { OrchError } from '../../core/errors.ts'
import { canPauseTask, terminalRunStatuses, type TaskControlAction } from '../../core/task-controls.ts'
import { appendEvent } from '../../infra/db/ledger.ts'
import { withTx, type Db } from '../../infra/sqlite/driver.ts'
import { UNVERIFIED_EFFECT_OCCURRED } from '../../infra/db/unverified-effects.ts'
import { nextDailyFire } from '../task-triggers.ts'
import { assertOperationId, requestHashOf, runIdempotentCommand } from './idempotency.ts'

export type TaskControlInput = {
  task_id: string; action: TaskControlAction; expected_revision: number; expected_run_id: string | null
  expected_archived_at: string | null; operation_id: string
}

const events = { pause: 'task.paused', resume: 'task.resumed', trash: 'task.deleted', recover: 'task.recovered' } as const

export function controlTask(db: Db, input: TaskControlInput, actor: string, now: string, recovery?: TaskRecovery) {
  const { operation_id, ...request } = input
  const { task_id, action } = request
  const kind = 'task.' + action
  return withTx(db, tx => runIdempotentCommand(tx, {
    kind, operationId: assertOperationId(operation_id), requestHash: requestHashOf(kind, { ...request, actor }), now,
  }, () => {
    const task = tx.get<{ control_revision: number; current_run_id: string | null; operator_paused_at: string | null
      archived_at: string | null; deleted_at: string | null; workflow_id: string | null; run_status: string | null
      cancel_requested_at: string | null; enabled: number | null; daily_time: string | null; time_zone: string | null; next_fire_at: string | null }>(
      `SELECT t.control_revision,t.current_run_id,t.operator_paused_at,t.archived_at,t.deleted_at,t.workflow_id,
        r.status AS run_status,r.cancel_requested_at,a.enabled,a.daily_time,a.time_zone,a.next_fire_at FROM tasks t
        LEFT JOIN runs r ON r.run_id=t.current_run_id LEFT JOIN task_triggers a ON a.task_id=t.task_id WHERE t.task_id=?`, [task_id])
    if (!task) throw new OrchError('NOT_FOUND', '找不到这项任务')
    if (task.control_revision !== request.expected_revision || task.current_run_id !== request.expected_run_id
      || task.archived_at !== request.expected_archived_at) throw new OrchError('STALE_GENERATION', '任务已经变化，请刷新后再操作')
    if (Boolean(task.deleted_at) !== (action === 'recover')) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '任务所在列表已经变化')
    if (action === 'restart' || action === 'retry_failed') {
      if (!recovery || !task.current_run_id || task.run_status !== 'failed' || task.cancel_requested_at
        || task.archived_at || task.operator_paused_at || task.enabled !== null) {
        throw new OrchError('RESOLUTION_NOT_AVAILABLE', '只可重跑已结束、未归档的手动失败任务')
      }
      const result = restartTaskInTx(tx, recovery, { taskId: task_id, previousRunId: task.current_run_id,
        action, actor, operationId: operation_id, now })
      return { task_id, action, revision: task.control_revision + 1, ...result }
    }
    if (action === 'pause' || action === 'resume') {
      if ((action === 'resume') !== Boolean(task.operator_paused_at)) throw new OrchError('STALE_GENERATION', '暂停状态已经变化')
      if (action === 'pause' && ((task.cancel_requested_at && !terminalRunStatuses.some(status=>status===task.run_status)) || !canPauseTask(task.workflow_id, task.run_status, task.enabled === 1))) {
        throw new OrchError('RESOLUTION_NOT_AVAILABLE', '这项任务当前没有可以暂停的执行')
      }
      tx.run('UPDATE tasks SET operator_paused_at=?,control_revision=control_revision+1 WHERE task_id=?', [action === 'pause' ? now : null, task_id])
      if (action === 'resume' && task.enabled && task.daily_time && task.time_zone && task.next_fire_at && task.next_fire_at <= now) {
        tx.run('UPDATE task_triggers SET next_fire_at=? WHERE task_id=?', [nextDailyFire(task.daily_time,task.time_zone,now), task_id])
      }
    } else {
      if (action === 'trash') {
        const active = tx.get(`SELECT 1 FROM runs r WHERE r.task_id=? AND r.status NOT IN (${terminalRunStatuses.map(() => '?').join(',')}) LIMIT 1`, [task_id, ...terminalRunStatuses])
        const pending = tx.get('SELECT 1 FROM human_decision_inbox h JOIN runs r USING(run_id) WHERE r.task_id=? LIMIT 1', [task_id])
        const effect = tx.get(`SELECT 1 FROM runs r JOIN node_runs n USING(run_id) WHERE r.task_id=? AND ${UNVERIFIED_EFFECT_OCCURRED} LIMIT 1`, [task_id])
        if (active || pending || effect) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '请先结束运行并处理待审批或待核验事项，再删除任务')
      }
      // Restores go to the archive so an enabled schedule cannot restart as a side effect.
      tx.run('UPDATE tasks SET deleted_at=?,archived_at=COALESCE(archived_at,?),control_revision=control_revision+1 WHERE task_id=?',
        [action === 'trash' ? now : null, now, task_id])
    }
    appendEvent(tx, { type: events[action], runId: task.current_run_id, payload: { task_id, actor } })
    return { task_id, action, revision: task.control_revision + 1 }
  }).result)
}
