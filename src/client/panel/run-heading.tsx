import { TaskSupervision } from './handoff-supervision.tsx'
import type { ResourcesApi } from '../api/resources.ts'
import type { RunSummary, TaskSummary } from '../api/types.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'
import { flowFocusTargets } from '../../core/task-flow-summary.ts'
import { RunReview } from './run-review.tsx'
import { RunMapButton } from './run-map.tsx'

export function RunHeading({task,run,api,inspect,onOpenDecision,handle,model}:{
  task: TaskSummary; run:RunSummary; api:ResourcesApi
  inspect:(node:string)=>void
  onOpenDecision?:(decision:string)=>void
  model?:(id:string,trigger:HTMLButtonElement)=>void
  handle?:(button:HTMLButtonElement)=>void
}) {
  const current=task.current_run_id===run.run_id
  const scoped=run.task_id===task.task_id
  if(!scoped)return null
  const action=current && task.next_action?.run_id===run.run_id ? task.next_action : undefined
  const steps=task.flow?.run_id===run.run_id ? task.flow.steps.filter(step=>step.run_id===run.run_id) : []
  const focus=flowFocusTargets(steps)
  const point=action?.kind==='progress'&&action.node_run_id
  const reason=current && task.attention_reason ? operatorReason(task.attention_reason) : ''
  const status=operatorStatus(run.display_status||run.status)
  return <section aria-label="运行摘要" className="orc-run-summary">
    <style>{styles}</style>
    <div>
      <strong>{current?'当前运行':'所选运行'}　{status}</strong>
      {current && !!task.step_total && <span>{task.step_done??'—'} / {task.step_total} 步完成</span>}
      {run.workflow_version!=null && <span>流程 v{run.workflow_version}</span>}
      {reason && <p>{reason}</p>}
      {focus.length>0&&<div className="ors-who">
        {focus.slice(0,3).map(step=><button type="button" key={step.node_run_id} onClick={()=>inspect(step.node_run_id)}>
          <b>{step.node_type==='approval'?'用户':step.actor??'未记录负责人'}</b>　{step.title} · {operatorStatus(step.status)} ›
        </button>)}
        {focus.length>3 && <small>另有 {focus.length-3} 步</small>}
      </div>}
    </div>
    <div className="ors-actions">
      {point && !focus.some(s=>s.node_run_id===point) && <button type="button" onClick={()=>inspect(point)}>定位当前步骤</button>}
      {action && handle && action.kind!=='progress' && <button type="button" className="ors-primary" onClick={e=>handle(e.currentTarget)}>{action.label}</button>}
      {current&&run.status==='running'&&<TaskSupervision task={task.task_id} run={run.run_id}/>}
      <RunReview api={api} current={current} taskId={task.task_id} runId={run.run_id} model={model} inspect={inspect}/>
      <RunMapButton api={api} label="执行流程 · 全图" taskId={task.task_id} runId={run.run_id}
        onOpenDecision={onOpenDecision} inspect={inspect}/>
    </div>
  </section>
}

const styles=`
.orc-run-summary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-left:4px solid currentColor;background:var(--orchestra-surface,#fff);color:var(--orchestra-ink,#1d1d21);margin:0 0 10px;font-size:14px;overflow-wrap:anywhere}
.orc-run-summary>div:first-child{min-width:0;flex:1 1 300px}
.orc-run-summary>div:first-child>span{display:inline-block;margin-inline-start:12px;font-size:13px}
.orc-run-summary>div:first-child>p{font-size:16px;font-weight:650;margin:6px 0 0}
.orc-run-summary .ors-who,.orc-run-summary .ors-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.orc-run-summary .ors-who{margin-top:6px}
.orc-run-summary :is(.ors-who,.ors-actions)>button{background:transparent;color:inherit;font:inherit;cursor:pointer;border:1px solid var(--orchestra-line,#c7c7ca);padding:6px 10px;overflow-wrap:anywhere;white-space:normal;text-align:left}
.orc-run-summary :is(.ors-who,.ors-actions)>button:hover{border-color:currentColor}
.orc-run-summary .ors-actions>button{font-weight:bold;min-height:38px}
.orc-run-summary .ors-primary{background:#ffeb00;color:#19191b;border-color:transparent}
`
