import { FONT_PX } from './tokens.ts'
import { useEffect, useRef, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { flowFocusTargets, type FlowStep } from '../../core/task-flow-summary.ts'
import { operatorReason } from '../../core/operator-language.ts'
import { RunMapButton } from './run-map.tsx'
import { RunUsageChart } from './run-usage.tsx'
import { formatTaskDate } from './task-run-steps.tsx'

type Select = (taskId:string,trigger:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void
export type HistoryMark = {run:string;cursor?:string}
type Props = {resume?:HistoryMark; remember?:(mark:HistoryMark)=>void;task:TaskSummary; api:ResourcesApi; runId:string; select:Select; reload:number}

function History({task,select,api,resume,remember}:Props) {
  const [cursor,page]=useState(resume?.cursor)
  const anchor=useRef(resume?.run)
  const [missing,setMissing]=useState(false)
  const [runs,setRuns]=useState<Awaited<ReturnType<ResourcesApi['listRuns']>>['data']>()
  const [error,fail]=useState(false)
  const [retry,again]=useState(0)
  useEffect(()=>{
    const abort=new AbortController()
    setRuns(undefined)
    fail(false)
    setMissing(false)
    void api.listRuns({task_id:task.task_id,limit:5,cursor},abort.signal).then(({data})=>{
      if(abort.signal.aborted)return
      if(data.items.some(run=>run.task_id!==task.task_id))throw Error()
      if(anchor.current&&!data.items.some(run=>run.run_id===anchor.current)){
        anchor.current=undefined
        setMissing(true)
      }
      setRuns(data)
    }).catch(()=>{if(!abort.signal.aborted)fail(true)})
    return ()=>abort.abort()
  },[api,task.task_id,cursor,retry])
  return <div className="of-history" aria-label="运行历史">
    {missing&&<p role="status">原运行已不在此页，请重新选择。</p>}
    {error?<p role="alert">运行记录读取失败 <button type="button" onClick={()=>{anchor.current=undefined;page(undefined);again(v=>v+1)}}>重新读取</button></p>
      :!runs?<p role="status">正在读取运行记录…</p>:!runs.items.length?(!missing&&<p>此页暂无运行记录</p>)
      :runs.items.map(run=><button type="button" key={run.run_id} ref={button=>{
          if(button&&run.run_id===anchor.current){anchor.current=undefined;button.focus();button.scrollIntoView?.({block:'nearest'})}
        }} onClick={e=>{
          remember?.({run:run.run_id,cursor})
          select(task.task_id,e.currentTarget,run.run_id)
        }}>
        <span>{run.run_id===task.current_run_id?'当前运行':'历史运行'} · {formatTaskDate(run.started_at??run.created_at)}</span>
        <b>{run.workflow_version!=null?'流程 v'+run.workflow_version:'版本未记录'}　›</b>
      </button>)}
    {cursor&&<button type="button" onClick={()=>page(undefined)}>返回最新运行</button>}
    {runs?.next_cursor&&<button type="button" onClick={()=>page(runs.next_cursor!)}>更早运行</button>}
  </div>
}

const owner=(step:FlowStep)=>step.node_type==='approval'?'用户':step.actor||'负责人未记录'

export function FocusRun(props:Props){
  const {api,task,runId,select,reload}=props
  const [tab,setTab]=useState<'brain'|'history'|undefined>(props.resume?'history':undefined)
  const flow=task.flow?.run_id===runId?task.flow:undefined
  const steps=flow?.steps.filter(s=>s.run_id===runId)??[]
  const focus=flowFocusTargets(steps)
  const inspect=(id:string,button:HTMLButtonElement)=>select(task.task_id,button,runId,{
    kind:'progress',run_id:runId,node_run_id:id,label:'定位步骤'
  })
  function stepLink(step:FlowStep) {
    return <button type="button" key={step.node_run_id} onClick={e=>inspect(step.node_run_id,e.currentTarget)}>
      <b>{owner(step)}</b> · {step.title}
    </button>
  }
  return <div className="overview-focus">
    <style>{styles}</style>
    <div className="of-tools">
      <RunMapButton label="执行流程 · 全图" taskId={task.task_id} runId={runId} api={api} inspect={inspect}/>
      <button type="button" aria-expanded={tab==='brain'} onClick={()=>setTab(tab==='brain'?undefined:'brain')}>主脑记录</button>
      <button type="button" aria-expanded={tab==='history'} onClick={()=>setTab(tab==='history'?undefined:'history')}>运行历史</button>
      {focus.length>3&&<small>还有 {focus.length-3} 步待查看</small>}
      {!!flow?.omitted&&<small>仅显示部分步骤</small>}
    </div>
    {tab==='history'&&<History {...props}/>}
    {tab==='brain'&&<RunUsageChart compact journalOpen api={api} taskId={task.task_id} runId={runId} reload={reload}/>}
    {focus.slice(0,3).map(step=>{
      const next=steps.filter(other=>other.depends_on?.includes(step.node_id))
      return <div className="of-path" key={step.node_run_id}>
        <strong>{step.status_label}{step.attempt>1?' · 第 '+step.attempt+' 次执行':''}</strong>
        {stepLink(step)}
        {!!next.length&&<><span>→ 后续</span>{next.slice(0,2).map(stepLink)}
          {next.length>2&&<small>另有 {next.length-2} 步</small>}</>}
        {step.block_reason&&<span>{operatorReason(step.block_reason)}</span>}
      </div>
    })}
  </div>
}
const styles=`
.overview-focus{font-size:${FONT_PX.body}px;min-width:0;overflow-wrap:anywhere;grid-column:1/-1}
.overview-focus .of-path,.overview-focus .of-tools{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px}
.overview-focus .of-path{padding:10px 0;border-top:1px solid var(--orchestra-line,#d0d0d4)}
.overview-focus .of-path>strong{min-width:4em}
.overview-focus>:is(.of-path,.of-history,.of-tools)>button{color:inherit;font:inherit;cursor:pointer;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.overview-focus .of-path button{padding:5px 9px;background:none;border:0;border-bottom:1px dashed currentColor;text-align:left}
.overview-focus .of-tools{padding:0 0 10px;gap:6px}
.overview-focus .of-tools>button,.overview-focus .of-history button{background:var(--orchestra-surface,#fff);padding:7px 12px;border:1px solid var(--orchestra-line,#c7c7ca);font-weight:650;min-height:37px}
.overview-focus .of-tools>button:first-child,.overview-focus .of-tools>button[aria-expanded=true]{background:var(--orchestra-ink,#18181a);color:var(--orchestra-surface,#fff)}
.overview-focus .of-history{display:grid;margin-top:10px;gap:6px}
.overview-focus .of-history button{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;text-align:left}
.overview-focus .of-tools>button:hover,.overview-focus .of-path button:hover,.overview-focus .of-history button:hover{outline:2px solid currentColor;outline-offset:-3px}
.overview-priority{padding:16px 20px;border:1px solid var(--orchestra-line,#ddd);border-inline-start:5px solid var(--orchestra-ink,#17171a);background:var(--orchestra-surface,#fff);min-width:0}
.overview-priority>.ops-overview-task{padding:0 0 12px;border:0}
.ops-panel-viewport .overview-priority .ops-overview-task-title{font-size:clamp(${FONT_PX.section}px,2vw,${FONT_PX.titleMobile}px);font-weight:750}
@container orchestra-panel (max-width:560px){
  .overview-focus .of-path {display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px}
  .overview-focus .of-path strong{grid-column:1/-1}
  .overview-focus .of-path button:first-of-type{grid-column:1/-1}
  .overview-focus .of-path button:not(:first-of-type){grid-column:2}
  .overview-focus .of-tools>button{font-size:${FONT_PX.menu}px;padding:7px}
}
@media(max-width:560px){.overview-priority{padding:12px}.overview-focus .of-tools>button{padding:6px 9px}.overview-focus .of-path{gap:5px}}
`
