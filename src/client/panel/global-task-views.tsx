import { globalTaskKey, type GlobalTaskPage, type GlobalTaskRow, type TaskLedgerOrigin } from '../../core/local-task-center.ts'
import { TASK_LANES } from '../../core/task-workspace.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { TASK_VIEWS, updateDisplayPreferences, useDisplayPreferences } from './display-preferences.ts'
import { TaskCard, TaskTable } from './tasks-screen.tsx'
import { TaskFlowOverview } from './task-flow-overview.tsx'
import { TaskFlowView } from './task-flow-view.tsx'

type Props = {
  page:GlobalTaskPage; api:ResourcesApi; apiFor:(ledgerId:string)=>ResourcesApi
  archived:boolean; refreshing:boolean; version:number
  label:(origin:TaskLedgerOrigin)=>string; canManage:(origin:TaskLedgerOrigin)=>boolean
  onOpen:(row:GlobalTaskRow,runId?:string,action?:TaskNextAction)=>void
  onManage:(row:GlobalTaskRow,runId?:string)=>void
}

export function GlobalTaskViews({page,api,apiFor,archived,refreshing,version,label,canManage,onOpen,onManage}:Props) {
  const {preferences}=useDisplayPreferences()
  const rows=new Map(page.items.map(row=>[row.task,row]))
  const tasks=page.items.map(row=>row.task)
  const rowFor=(task:TaskSummary)=>rows.get(task)!
  const keyForTask=(task:TaskSummary)=>globalTaskKey(rowFor(task))
  const originLabel=(task:TaskSummary)=>label(rowFor(task).origin)
  const apiForTask=(task:TaskSummary)=>apiFor(rowFor(task).origin.ledger_id)
  const readOnly=(task:TaskSummary)=>!canManage(rowFor(task).origin)
  const open=(task:TaskSummary,_button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>
    onOpen(rowFor(task),runId??task.current_run_id??undefined,action)
  const manage=(task:TaskSummary,runId?:string)=>onManage(rowFor(task),runId??task.current_run_id??undefined)
  const actions=(task:TaskSummary)=>readOnly(task)?null:<button type="button" className="task-quiet-button" onClick={()=>manage(task)}>办理任务</button>
  const view=preferences.taskView
  return <>
    <div className="task-toolbar task-viewbar"><div role="group" aria-label="任务视图" className="task-view-group">
      {TASK_VIEWS.map(({id,label})=><button key={id} type="button" aria-pressed={view===id}
        onClick={()=>updateDisplayPreferences({taskView:id})}>{label}</button>)}
    </div></div>
    {!tasks.length ? <p className="local-center-empty">{archived?'没有符合条件的已归档任务。':'没有符合条件的任务。'}</p>
      : view==='flow' ? <TaskFlowOverview api={api} tasks={tasks} reloadVersion={version} onOpenTaskRow={open}
        onManageTaskRow={(task,_button,runId)=>manage(task,runId)} apiForTask={apiForTask} keyForTask={keyForTask}
        originLabelForTask={originLabel} readOnlyForTask={readOnly} refreshing={refreshing} failed={false}
        hasMore={!!page.next_cursor} laneCounts={page.lane_counts} scopeLabel="全部获授权任务"/>
      : view==='list' ? <TaskTable tasks={tasks} archived={archived} keyForTask={keyForTask} originLabel={originLabel}
        readOnly={readOnly} onSelect={open} actions={actions}/>
      : view==='queue' ? <TaskFlowView queue api={api} tasks={tasks} reloadVersion={version} keyForTask={keyForTask}
        apiForTask={apiForTask} originLabel={originLabel} actions={task=><><button type="button" className="task-quiet-button" onClick={()=>onOpen(rowFor(task),task.current_run_id??undefined)}>查看任务</button>{actions(task)}</>}/>
      : <div className="task-board-scroll" role="region" aria-label="任务看板"><div className="task-board">
        {TASK_LANES.map(({id,label})=>{
          const visible=page.items.filter(row=>row.task.lane===id)
          return <section className="task-column" data-task-column={id} key={id}>
            <h2 className="task-column-title">{label}<span>{page.lane_counts[id]}</span></h2>
            {!visible.length&&<p className="task-column-empty">{page.lane_counts[id]?'本页暂无':'暂无任务'}</p>}
            {visible.map(row=><TaskCard key={globalTaskKey(row)} task={row.task} selected={false} compact={false}
              originLabel={originLabel(row.task)} readOnly={readOnly(row.task)} actions={actions(row.task)}
              onSelect={(_button,action)=>onOpen(row,action?.run_id??row.task.current_run_id??undefined,action)}/>)}
          </section>
        })}
      </div></div>}
  </>
}
