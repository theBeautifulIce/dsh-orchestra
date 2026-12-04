import { useRef, useState } from 'react'
import { canPauseTask, terminalRunStatuses, type TaskControlAction } from '../../core/task-controls.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import type { TaskSummary } from '../api/types.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton } from './shell.tsx'

type Action = TaskControlAction | 'archive' | 'unarchive'

export function TaskQuickActions({ task, commands, filing, onChanged }: {
  task: TaskSummary; commands?: Pick<TaskCommands, 'setArchived' | 'control'>
  filing?: { folder:0|1|2; revision:number; move:(folder:0|1|2)=>Promise<unknown> }
  onChanged: (message: string) => void
}) {
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locked = useRef(false)
  const state = commands ? task.controls : undefined
  const snapshot = JSON.stringify([task.task_id, task.current_run_id, task.archived_at, state?.revision, filing?.revision])
  const paused = Boolean(state?.paused_at)
  const archived = filing ? filing.folder===1 : Boolean(task.archived_at)
  const canDelete = !!filing || ((!task.current_run_id || terminalRunStatuses.some(status => status === task.current_run_status))
    && !task.open_decision_count && !task.unverified_count)
  const disabledReason = '结束运行并处理待审批或待核验事项后可删除'
  async function submit(action: Action) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      if (filing) {
        const folders = {archive:1,unarchive:0,trash:2,recover:1} as const
        if (action==='pause' || action==='resume') throw new Error('历史任务只能整理分组')
        await filing.move(folders[action])
      } else if (!commands) throw new Error('任务操作不可用')
      else if (action === 'archive' || action === 'unarchive') await commands.setArchived(task.task_id, action === 'archive', task.archived_at)
      else await commands.control(task, action, newOperationId())
      const message = { pause: '已暂停派发，已开始的步骤会继续收尾', resume: '已解除暂停，后续步骤仍按原有的依赖和审批条件执行',
        archive: '已归档', unarchive: '已取回', trash: '已移入回收站', recover: '已恢复到归档箱' }[action]
      onChanged(task.title + ' · ' + message)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '任务操作未能确认，请刷新')
      onChanged('')
    } finally {
      setConfirm(null)
      setBusy(false)
      locked.current = false
    }
  }
  return <div className="task-quick-actions" role="group" aria-label={task.title + '的快捷操作'}>
    {state?.deleted_at || filing?.folder===2 ? <PanelCommandButton disabled={busy} onClick={()=>void submit('recover')}>恢复到归档箱</PanelCommandButton> : <>
      {state && (paused || canPauseTask(task.workflow_id,task.current_run_status ?? null,task.trigger_enabled)) &&
        <PanelCommandButton disabled={busy} title={paused ? '按原流程继续派发步骤' : '停止派发新步骤与触发新运行，已开始的步骤会继续收尾'}
          onClick={()=>void submit(paused ? 'resume' : 'pause')}>{paused ? '继续' : '暂停'}</PanelCommandButton>}
      <PanelCommandButton disabled={busy} onClick={()=>void submit(archived ? 'unarchive' : 'archive')}>{archived ? '取回' : '归档'}</PanelCommandButton>
      {(state || filing) && <PanelCommandButton disabled={busy || !canDelete} title={canDelete ? '移入回收站' : disabledReason}
        data-task-danger="true" onClick={()=>{setConfirm(snapshot);setError('')}}>删除</PanelCommandButton>}
      {(state || filing) && confirm === snapshot && <div className="task-trash-confirm" role="group" aria-label="确认删除任务">
        <span>将「{task.title}」移入回收站？运行记录和结果会保留。</span>
        <PanelCommandButton disabled={busy || !canDelete} data-task-danger="true" onClick={()=>void submit('trash')}>确认删除</PanelCommandButton>
        <button type="button" disabled={busy} onClick={()=>setConfirm(null)}>取消</button>
      </div>}
    </>}
    {error && <span role="alert">{error}</span>}
  </div>
}
