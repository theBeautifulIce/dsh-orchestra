import { WorkQueue } from './work-queue.tsx'
import { globalTaskKey, type GlobalTaskPage, type GlobalTaskRow, type TaskLedgerOrigin } from '../../core/local-task-center.ts'
import { TASK_LANES } from '../../core/task-workspace.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { TaskQuickActions } from './task-quick-actions.tsx'
import { newOperationId } from '../api/workflow-commands.ts'
import { createApiClient } from '../api/client.ts'
import { createCenterFetcher,localPanelBase } from '../dsh-task-center-api.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import { TASK_VIEWS, updateDisplayPreferences, useDisplayPreferences } from './display-preferences.ts'
import { TaskCard, TaskTable } from './tasks-screen.tsx'
import { TaskFlowOverview } from './task-flow-overview.tsx'
import { TaskFlowView } from './task-flow-view.tsx'

type Props = {
  queued?:string; remember?:(key:string)=>void
  lane?: 'attention'
  page:GlobalTaskPage; api:ResourcesApi; apiFor:(ledgerId:string)=>ResourcesApi
  archived:boolean | 2; refreshing:boolean; version:number
  label:(origin:TaskLedgerOrigin)=>string; canManage:(origin:TaskLedgerOrigin)=>boolean
  commandsFor:(id:string)=>TaskCommands; onChanged:(message:string)=>void
  onOpen:(row:GlobalTaskRow,runId?:string,action?:TaskNextAction)=>void
  onManage:(row:GlobalTaskRow,runId?:string,action?:TaskNextAction)=>void
}

export function GlobalTaskViews({queued,remember,page,lane,api,apiFor,archived,refreshing,version,label,canManage,onOpen,onManage,commandsFor,onChanged}:Props) {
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
  const manage=(task:TaskSummary,runId?:string,action?:TaskNextAction)=>onManage(rowFor(task),runId??task.current_run_id??undefined,action)
  const quick=(task:TaskSummary)=>{
    const {filing,origin}=rowFor(task)
    if(filing && page.engine_state==='active' && page.management_available!==false) return <TaskQuickActions key={keyForTask(task)} task={task} onChanged={onChanged}
      filing={{...filing,move:folder=>createApiClient(localPanelBase,createCenterFetcher('task-library',origin.ledger_id)).post('/v1/local-task-library',
        {task_id:task.task_id,folder,expected_revision:filing.revision,operation_id:newOperationId()})}}/>
    return readOnly(task)?null:<TaskQuickActions key={keyForTask(task)} task={task} commands={commandsFor(origin.ledger_id)} onChanged={onChanged}/>
  }
  const actions=(task:TaskSummary)=>readOnly(task)||task.controls?quick(task):<><button type="button" className="task-quiet-button" onClick={()=>manage(task)}>办理任务</button>{quick(task)}</>
  const view=preferences.taskView
  return <>
    <div className="task-toolbar task-viewbar"><div role="group" aria-label="任务视图" className="task-view-group">
      {TASK_VIEWS.map(({id,label})=><button key={id} type="button" aria-pressed={view===id}
        onClick={()=>updateDisplayPreferences({taskView:id})}>{label}</button>)}
    </div></div>
    {!tasks.length ? <p className="local-center-empty">{archived===2?'回收站没有符合条件的任务。':archived?'没有符合条件的已归档任务。':'没有符合条件的任务。'}</p>
      : view==='flow' ? <TaskFlowOverview api={api} tasks={tasks} reloadVersion={version} onOpenTaskRow={open}
        onManageTaskRow={(task,_button,runId,action)=>manage(task,runId,action)} apiForTask={apiForTask} keyForTask={keyForTask}
        actions={quick} originLabelForTask={originLabel} readOnlyForTask={readOnly} refreshing={refreshing} failed={false}
        hasMore={!!page.next_cursor} laneCounts={page.lane_counts} scopeLabel={lane?'待处理任务':'全部获授权任务'}/>
      : view==='list' ? <TaskTable tasks={tasks} archived={Boolean(archived)} trash={archived===2} filedAt={task=>rowFor(task).filing?.changed_at} keyForTask={keyForTask} originLabel={originLabel}
        readOnly={readOnly} onSelect={open} actions={actions}/>
      : view==='queue' ? <WorkQueue resume={queued} remember={remember} tasks={tasks} identify={keyForTask} source={originLabel} readOnly={readOnly}
        inspect={(task,button,action)=>open(task,button,action.run_id??undefined,action)}>
        <TaskFlowView queue api={api} tasks={tasks} reloadVersion={version} keyForTask={keyForTask}
        apiForTask={apiForTask} originLabel={originLabel} actions={task=><><button type="button" className="task-quiet-button" onClick={()=>onOpen(rowFor(task),task.current_run_id??undefined)}>查看任务</button>{actions(task)}</>}/>
        </WorkQueue>
      : <div className="task-board-scroll" role="region" aria-label="任务看板"><div className="task-board">
        {TASK_LANES.filter(item=>!lane||lane===item.id).map(({id,label})=>{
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
