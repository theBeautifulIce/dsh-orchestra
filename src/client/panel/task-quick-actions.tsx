import { RecoveryDialog } from './recovery-preview.tsx'
import type { RecoveryPreview } from '../../service/commands/task-restart.ts'
import { useEffect, useRef, useState } from 'react'
import { canPauseTask, terminalRunStatuses, type TaskControlAction } from '../../core/task-controls.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import type { TaskSummary } from '../api/types.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton } from './shell.tsx'

type RestartAction = 'restart' | 'retry_failed'
type Action = Exclude<TaskControlAction, RestartAction> | 'archive' | 'unarchive'

export function TaskRecoveryActions({task, commands, onChanged}: {
  task: TaskSummary; commands?: Pick<TaskCommands, 'control' | 'previewRecovery'>; onChanged: (message:string) => void
}) {
  const [choice,setChoice] = useState<{ snapshot:string; action:RestartAction; id:string }>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const lock = useRef(false)
  const [preview, setPreview] = useState<RecoveryPreview>()
  const read = useRef<AbortController | undefined>(undefined)
  const {controls} = task
  const snapshot = JSON.stringify([task.task_id, task.current_run_id, controls?.revision])
  useEffect(() => {
    setChoice(undefined)
    return () => read.current?.abort()
  }, [snapshot])
  if(!commands || !controls || !task.current_run_id || controls.deleted_at || task.archived_at
    || !['failed','failed_with_unverified','cancelled'].includes(task.current_run_status??''))return null
  const blocked=task.unverified_count?'先在操作核验中核对外部操作，避免重复执行。'
    :task.open_decision_count?'先处理本次运行的待审批事项。'
    :controls.paused_at?'请先解除任务暂停，再核对恢复选项。'
    :task.trigger_kind!=='manual'||task.trigger_enabled!=null||task.autonomy!=='supervised'?'仅手动交办、人工监督的任务支持原地恢复。'
    :task.max_side_effect_level&&task.max_side_effect_level!=='pure'?'包含可能改变外部数据的步骤，请先核对已执行的操作。'
    :task.status!=='failed'||task.current_run_status!=='failed'?'本次运行已停止，不能直接复用原执行授权。':''
  if(blocked)return <details className="task-recovery-help" onClick={e=>e.stopPropagation()}>
    <summary>如何恢复</summary><p>{blocked}</p>
    <p>可从任务简报核对原目标和材料，在原项目重新交办。请保留原任务以便追溯。</p>
  </details>
  const cancel = () => { read.current?.abort(); setChoice(undefined); setPreview(undefined); setError('') }
  const choose = (action:RestartAction) => {
    cancel()
    const controller = new AbortController()
    read.current = controller
    setChoice({ snapshot, action, id:newOperationId() })
    void commands.previewRecovery(task, action, controller.signal).then(data => {
      if (!controller.signal.aborted) setPreview(data)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '恢复预览暂不可用')
    })
  }
  async function confirm() {
    if (!commands || !choice || !preview?.allowed || preview.action !== choice.action || choice.snapshot !== snapshot || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await commands.control(task, choice.action, choice.id)
      setChoice(undefined)
      onChanged(task.title + ' · 已启动新运行，原记录保留在运行历史')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作结果未确认，请刷新任务')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return <div role="group" aria-label="恢复失败任务" className="task-quick-actions">
    {choice?.snapshot === snapshot ? <RecoveryDialog title={task.title} restart={choice.action==='restart'} preview={preview}
      error={error} busy={busy} confirm={()=>void confirm()} cancel={cancel}/> : <>
      {!!task.step_done && <PanelCommandButton disabled={busy} onClick={()=>choose('retry_failed')}>从失败步骤继续</PanelCommandButton>}
      <PanelCommandButton disabled={busy} onClick={()=>choose('restart')}>从头重跑</PanelCommandButton>
    </>}
  </div>
}

export function TaskQuickActions({ task, commands, filing, onChanged }: {
  task: TaskSummary; commands?: Pick<TaskCommands, 'setArchived' | 'control' | 'previewRecovery'>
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
      {!filing && <TaskRecoveryActions task={task} commands={commands} onChanged={onChanged} />}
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
