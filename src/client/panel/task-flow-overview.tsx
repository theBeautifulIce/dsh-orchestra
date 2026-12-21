import { stepName } from './run-map-layout.ts'
import { RunMapButton } from './run-map.tsx'
import { useEffect, useRef, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { flowFocus, flowFocusTargets, flowGraphLayout, flowLinearWindow, flowNodeFact, type FlowStep, type TaskFlowSummary } from '../../core/task-flow-summary.ts'
import { operatorReason } from '../../core/operator-language.ts'
import { nodeExecutionPhase } from './task-node-status.ts'
import { formatTaskDate } from './task-run-steps.tsx'
import { taskCardStatus } from './task-status.ts'
import { FlowInlineDetail } from './flow-inline-detail.tsx'

function phase(step:FlowStep){
  if(step.execution_state==='skipped')return {label:'分支未选中',tone:'waiting'}
  if(step.node_type==='approval'&&['waiting','blocked_pre'].includes(step.execution_state))return {label:'等待审批',tone:'blocked'}
  const p=nodeExecutionPhase(step),fact=flowNodeFact(step)
  if(step.development?.state==='passed'&&step.status!=='done')return {label:fact??'已封存',tone:flowFocus(step)==='active'?'active':'blocked'}
  if(step.development?.state==='failed')return {label:fact??p.label,tone:step.development.failed_check?'failed':'blocked'}
  if(step.development?.state==='blocked'||step.development?.state==='unknown')return {label:fact??p.label,tone:'blocked'}
  if(step.development?.state==='repair_required')return {label:flowFocus(step)==='active'?(fact??'修复中'):'修复未完成',tone:flowFocus(step)==='active'?'active':'blocked'}
  if(step.status==='done'&&fact)return {label:fact,tone:'done'}
  const labels:Record<string,string>={leased:'已租约',dispatched:'已派发',started:'执行中',stopping:'停止中',timing_out:'超时处理中'}
  return {...p,label:labels[step.execution_state]??p.label}
}
function elapsed(step:FlowStep,at:string){
  const timing = step.observed_timing
  const end = timing?.ended_at ?? (flowFocus(step) === 'active' ? at : '')
  const n = (Date.parse(end) - Date.parse(timing?.started_at ?? '')) / 1000
  if (!Number.isFinite(n) || n < 0) return timing || step.started_at || step.ended_at ? '用时未记录' : ''
  return n < 60 ? `${n.toFixed(n < 10 ? 1 : 0)}s` : `${Math.floor(n / 60)}m${Math.floor(n % 60)}s`
}
const statusSymbol:Record<string,string>={done:'✓',active:'▶',failed:'×',blocked:'!',waiting:'○'}
function reviewLabel(step:FlowStep, capturedAt:string) {
  const r=step.last_review
  if(!r||step.execution_state!=='started')return
  const label={permission_wait:'等待 DSH 权限确认',extended:'主脑确认有进展',grace:'补充观察中',observe:'停止新操作，待核验'}[r.outcome]
  const elapsedMs=Date.parse(capturedAt)-Date.parse(r.at)
  const wait=r.waiting_ms!=null?' · 已等 '+Math.floor(r.waiting_ms/1000)+' 秒':''
  const next=r.next_ms>0&&elapsedMs>=0&&elapsedMs<r.next_ms?' · '+Math.ceil((r.next_ms-elapsedMs)/1000)+' 秒后复查':''
  return '上次复查 · '+label+wait+next
}
function StepButton({step,capturedAt,onOpen,style,labels}:{step:FlowStep;capturedAt:string;onOpen:(button:HTMLButtonElement,runId:string,action?:TaskNextAction)=>void;style?:{left:number;top:number;width:number;height:number};labels:ReadonlyMap<string,string>}){
  const p=phase(step),duration=elapsed(step,capturedAt),waits=step.waiting_on?.map(id=>labels.get(id)||id),timing=step.observed_timing,review=reviewLabel(step,capturedAt),details=[stepName(step),step.actor,p.label,duration,review,step.block_reason&&operatorReason(step.block_reason),waits?.length?'等待 '+waits.join('、'):'',step.attempt>1?'第 '+step.attempt+' 次尝试':'',step.node_run_id,timing?.started_at&&`开始 ${timing.started_at}`,timing?.ended_at&&`结束 ${timing.ended_at}`].filter(Boolean).join(' · ')
  return <button type="button" className="flow-monitor-node" style={style} data-tone={p.tone} data-flow-node={step.node_run_id} data-flow-focus={flowFocus(step)??undefined} title={details} aria-label={details} onClick={e=>onOpen(e.currentTarget,step.run_id,{kind:'progress',label:'查看步骤',run_id:step.run_id,node_run_id:step.node_run_id,node_id:step.node_id})}><span className="flow-monitor-node-main"><i aria-hidden="true">{statusSymbol[p.tone]??'○'}</i><strong>{stepName(step)}</strong>{duration&&<small>{duration}</small>}</span><span className="flow-monitor-node-fact">{step.actor && step.actor + ' · '}{review??p.label}{step.attempt>1?` · 第 ${step.attempt} 次`:''}</span></button>
}
function RunStrip({steps,title,capturedAt,onOpen,showTitle}:{steps:FlowStep[];title:string;capturedAt:string;onOpen:(button:HTMLButtonElement,runId:string,action?:TaskNextAction)=>void;showTitle:boolean}){
  const [expanded,setExpanded]=useState(false),strip=useRef<HTMLDivElement>(null)
  const window=flowLinearWindow(steps),bounded=steps.length>40,graph=flowGraphLayout(steps),labels=new Map(steps.map(s=>[s.node_id,s.title]))
  const focused=flowFocusTargets(steps),focusId=focused[0]?.node_run_id
  const lastFocus=useRef<string|undefined>(undefined),manualFocus=useRef<string|undefined>(undefined)
  function locate(id=focusId){
    const el=strip.current,target=el&&Array.from(el.querySelectorAll<HTMLElement>('[data-flow-node]')).find(n=>n.dataset.flowNode===id)
    if(!el||!target)return
    const t=target.getBoundingClientRect(),v=el.getBoundingClientRect()
    if(t.left<v.left||t.right>v.right)el.scrollLeft+=t.left-v.left-4
    if(t.top<v.top||t.bottom>v.bottom)el.scrollTop+=t.top-v.top-4
  }
  function nextFocus(){
    const i=focused.findIndex(s=>s.node_run_id===manualFocus.current)
    const id=focused[(i+1)%focused.length]?.node_run_id
    if(id){manualFocus.current=id;locate(id)}
  }
  // Only follow a newly active identity; don't reset the user's scroll every heartbeat.
  // Use useEffect so layout and folded windows are already committed.
  useEffect(()=>{
    if(focusId&&lastFocus.current!==focusId)locate(focusId)
    lastFocus.current=focusId
  },[focusId,expanded])
  return <section className="flow-monitor-run" aria-label={title}>
    {(showTitle||!graph.known)&&<header>{showTitle&&title}{!graph.known&&<small>依赖不完整 · 不推断连线</small>}</header>}
    <div className="flow-monitor-strip" ref={strip} tabIndex={0} aria-label={`${title}执行步骤`}>
      {window&&(!expanded||bounded)?<div className="flow-monitor-linear">
        {window.map((item,i)=><div className="flow-monitor-linear-item" key={item.kind==='node'?item.step.node_run_id:'gap-'+item.steps[0]!.node_run_id}>
          {i>0&&<span className="flow-monitor-arrow" aria-hidden="true">→</span>}
          {item.kind==='node'?<StepButton step={item.step} capturedAt={capturedAt} labels={labels} onOpen={onOpen}/>:bounded?<span>… {item.steps.length} 步 · 见依赖全图 …</span>:<button className="flow-monitor-gap" type="button" title={item.steps.map(s=>s.title).join('、')} onClick={()=>setExpanded(true)}>… 省略 {item.steps.length} 步 …</button>}
        </div>)}
      </div>:<div className="flow-monitor-graph" style={{width:graph.width,height:graph.height}}>
        <svg aria-hidden="true" width={graph.width} height={graph.height} className="flow-monitor-edges" focusable="false">
          {graph.edges.map(e=><g key={JSON.stringify([e.from,e.to])} data-flow-edge={`${e.from}:${e.to}`}><path d={e.path} fill="none" stroke="currentColor" strokeWidth="1.25"/>
            {(()=>{const n=graph.nodes.find(n=>n.step.node_id===e.to)!;const y=n.y+graph.nodeHeight/2;return <path d={`M ${n.x-5} ${y-3} L ${n.x} ${y} L ${n.x-5} ${y+3}`} fill="none" stroke="currentColor" strokeWidth="1.25"/>})()}</g>)}
        </svg>
        {graph.nodes.map(({step,x,y})=><StepButton key={step.node_run_id} step={step} capturedAt={capturedAt} labels={labels} onOpen={onOpen} style={{left:x,top:y,width:graph.nodeWidth,height:graph.nodeHeight}}/>)}
      </div>}
    </div>
    {(window||focused.length>0&&(graph.width>360||graph.height>160))&&<div className="flow-monitor-strip-actions">
      {window&&!bounded&&<button type="button" className="task-quiet-button" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?'收起部分步骤':`展开全部 ${steps.length} 个节点`}</button>}
      {focused.length>0&&<button type="button" className="task-quiet-button flow-monitor-focus-link" title={focused.map(s=>s.title+'：'+phase(s).label).join('、')} onClick={nextFocus}>定位当前/异常步骤{focused.length>1?` (${focused.length}，逐个查看)`:''}</button>}
      {window&&!expanded&&<small>仅折叠单链中非活跃步骤</small>}
    </div>}
  </section>
}
/** The graph already shows each node's state. Only show additional, actionable
 * information here; never repeat a node title, result or task terminal state. */
function CurrentSituation({steps,task}:{steps:FlowStep[];task:TaskSummary}){
  const attention=steps.filter(s=>s.status!=='done'&&s.execution_state!=='skipped'&&(flowFocus(s)==='attention'||s.development?.state==='passed'&&flowFocus(s)!=='active'||s.development?.state==='failed'||s.development?.state==='unknown'||s.development?.state==='blocked'))
  const top=attention[0]
  if(!top){
    // A task-level delivery/decision can still need attention when all nodes are done.
    if(task.lane==='attention'&&task.attention_reason)return <p className="flow-monitor-note" data-tone="blocked" title={task.attention_reason}>{task.attention_reason}</p>
    return null
  }
  const notes:string[]=[]
  if(attention.length>1)notes.push(`${attention.length} 步待核对`)
  if(top.development?.state==='passed'&&top.status!=='done')notes.push('收口未完成')
  const reason=top.block_reason?operatorReason(top.block_reason):top.development?.state==='blocked'||top.development?.state==='unknown'?top.development.reason:undefined
  if(reason&&!(top.development?.failed_check&&reason==='现有记录未能说明具体原因。'))notes.push(top.block_reason==='execution_report_invalid'?'完成报告无法核验':reason)
  // The recorded test failure and skipped count are already visible on the node.
  if(!notes.length&&!top.development?.failed_check&&task.lane==='attention'&&task.attention_reason)notes.push(task.attention_reason)
  if(top.actor)notes.unshift(`${top.title} · ${top.actor}`)
  if(!notes.length)return null
  const full=[...attention.map(s=>`${s.title}：${phase(s).label}${s.block_reason?' · '+operatorReason(s.block_reason):''}`),task.attention_reason].filter(Boolean).join('\n')
  return <p className="flow-monitor-note" data-tone={phase(top).tone==='failed'?'failed':'blocked'} title={full}>{notes.join(' · ')}</p>
}
function FlowMeta({flow}:{flow:TaskFlowSummary}){
  const name=flow.workflow_name??flow.workflow_id
  return name?<span className="flow-monitor-meta" title={name+(flow.workflow_version!=null?' · v'+flow.workflow_version:'')} aria-label={'固定流程 '+name+(flow.workflow_version!=null?' v'+flow.workflow_version:'')}>{flow.workflow_version!=null?'v'+flow.workflow_version:'流程'}</span>:null
}
export function TaskFlowOverview({api,tasks,reloadVersion,onOpenTask,refreshing,failed,hasMore,laneCounts,scopeLabel='当前来源会话',keyForTask,apiForTask,onOpenTaskRow,onManageTaskRow,originLabelForTask,readOnlyForTask,actions}:{
  api:ResourcesApi;tasks:TaskSummary[];reloadVersion:number;reworkEnabled?:boolean;onOpenTask?:(taskId:string,button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void;refreshing:boolean;failed:boolean;hasMore:boolean;laneCounts?:Partial<Record<string,number>>;scopeLabel?:string;keyForTask?:(task:TaskSummary)=>string;apiForTask?:(task:TaskSummary)=>ResourcesApi;onOpenTaskRow?:(task:TaskSummary,button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void;onManageTaskRow?:(task:TaskSummary,button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void;originLabelForTask?:(task:TaskSummary)=>string;readOnlyForTask?:(task:TaskSummary)=>boolean;actions?:(task:TaskSummary)=>import('react').ReactNode
}){
  // Stable task identity (global caller supplies ledger_id + task_id). A new run
  // must not close or remount the detail; the child follows or pins the run.
  const [detail,setDetail]=useState<string|null>(null)
  const order=(t:TaskSummary)=>t.lane==='running'?0:t.lane==='attention'?1:t.lane==='upcoming'?2:3
  const ordered=[...tasks].sort((a,b)=>order(a)-order(b))
  const count=(lane:string)=>laneCounts?.[lane]??tasks.filter(t=>t.lane===lane).length
  const allCount=laneCounts&&Object.keys(laneCounts).length?Object.values(laneCounts).reduce<number>((sum,n)=>sum+(n??0),0):tasks.length
  return <section className="flow-monitor" aria-label="全局流程监控">
    <header className="flow-monitor-head"><div><h2>流程监控</h2><p>{scopeLabel}</p></div><span>已加载 {tasks.length}/{allCount} 项{hasMore?' · 仍有更多任务':''}{refreshing?' · 正在刷新':''}</span></header>
    <div className="flow-monitor-counts" aria-label="当前筛选任务统计"><span>执行中 <strong>{count('running')}</strong></span><span title="含执行失败、待核对及需处理的异常；不等于待审批数">异常 / 待处理 <strong>{count('attention')}</strong></span><span>待执行 <strong>{count('upcoming')}</strong></span><span title="不含上方异常分组中的已结束任务">其他已结束 <strong>{count('finished')}</strong></span></div>
    {failed&&<p role="status" className="flow-monitor-warning" data-orchestra-motion="notice">刷新失败，保留上次成功读取的快照；状态可能已变化。</p>}
    <div className="flow-monitor-columns" aria-hidden="true"><span>任务 / 进度</span><span>执行流程</span></div>
    {ordered.map(task=>{
      const flow=task.flow?.run_id===task.current_run_id?task.flow:undefined,steps=flow?.steps??[],groups=new Map<string,FlowStep[]>()
      for(const step of steps){const group=groups.get(step.run_id)??[];group.push(step);groups.set(step.run_id,group)}
      const runs=[...groups].sort(([a],[b])=>Number(b===task.current_run_id)-Number(a===task.current_run_id)),status=taskCardStatus(task),taskKey=keyForTask?.(task)??task.task_id,key=taskKey
      const open=(button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>onOpenTaskRow?onOpenTaskRow(task,button,runId??task.current_run_id??undefined,action):onOpenTask?.(task.task_id,button,runId??task.current_run_id??undefined,action)
      const total=task.step_total??0,done=task.step_done??0
      return <article key={taskKey} className="flow-monitor-task" data-orchestra-motion="row" data-flow-task={task.task_id}>
        <div className="flow-monitor-task-main">
          <div className="flow-monitor-task-info">
            <div className="flow-monitor-task-titleline"><h3 className="flow-monitor-title" title={task.title}>{task.title||'未命名任务'}</h3>{flow&&<FlowMeta flow={flow}/>}</div>{originLabelForTask&&<small className="flow-monitor-origin">{originLabelForTask(task)}</small>}
            <div className="flow-monitor-task-state"><span style={{color:status.tone}}>{status.label??'状态待核对'}{task.delivery_acceptance==='passed'?(task.text_content_unverified?' · 交付已登记，内容待核对':' · 交付已验收'):''}</span>{total>0&&<span className="flow-monitor-fraction">{done}/{total} 步</span>}</div>
            <div className="flow-monitor-progressline">{total>0&&<progress max={total} value={Math.max(0,Math.min(total,done))} aria-label={`根流程 ${done}/${total} 步完成`}/>}<button type="button" className="flow-monitor-detail-link" aria-label={detail===key?'收起详情':'展开详情'} aria-expanded={detail===key} onClick={()=>setDetail(old=>old===key?null:key)}>{detail===key?'收起详情':'展开详情'}</button></div>
            {task.current_run_id && <RunMapButton label={runs.some(([id])=>id!==task.current_run_id)?'根流程依赖全图':undefined} api={apiForTask?.(task)??api} taskId={task.task_id} runId={task.current_run_id}
              inspect={(id,button)=>open(button,task.current_run_id!,{kind:'progress',run_id:task.current_run_id!,node_run_id:id,label:'查看步骤'})}/>}
            {actions?.(task)}
          </div>
          <div className="flow-monitor-task-body">
            <div className="flow-monitor-flow-head">{task.next_action&&!readOnlyForTask?.(task)&&<button type="button" className="task-quiet-button" onClick={e=>open(e.currentTarget,task.next_action!.run_id??undefined,task.next_action)}>{task.next_action.label}</button>}</div>
            {!task.current_run_id?<p className="flow-monitor-muted">尚未创建运行{task.next_trigger_at?` · 下次 ${formatTaskDate(task.next_trigger_at)}`:''}</p>:!flow?<p role="status" className="flow-monitor-muted">{refreshing?'正在读取流程状态…':'本次运行摘要暂不可用，请刷新或查看详情。'}</p>:<>
              {flow.omitted>0&&<p className="flow-monitor-warning" data-orchestra-motion="notice">显示 {steps.length}/{flow.total} 步 · 另有 {flow.omitted} 步未载入</p>}
              {!steps.length&&<p className="flow-monitor-muted">暂无执行步骤记录。</p>}
              {runs.map(([id,list])=><div key={id}>
                {id!==task.current_run_id && <RunMapButton label="子流程依赖全图" api={apiForTask?.(task)??api}
                  taskId={task.task_id} runId={id} inspect={(node,button)=>open(button,id,{kind:'progress',run_id:id,node_run_id:node,label:'查看步骤'})}/>}
                <RunStrip steps={list} title={id===task.current_run_id?'根流程':`子流程 · ${id.slice(-8)}`} showTitle={runs.length>1} capturedAt={flow.captured_at} onOpen={open}/></div>)}
            </>}
            <CurrentSituation steps={steps} task={task}/>
            {onManageTaskRow&&!readOnlyForTask?.(task)&&<button type="button" className="task-quiet-button" onClick={e=>onManageTaskRow(task,e.currentTarget,task.current_run_id??undefined)}>办理任务</button>}
          </div>
        </div>
        {detail===key&&<div className="flow-monitor-detail" data-orchestra-motion="detail"><FlowInlineDetail key={key} api={apiForTask?.(task)??api} task={task} reloadVersion={reloadVersion} onManage={(button,runId,action)=>onManageTaskRow?onManageTaskRow(task,button,runId,action):open(button,runId,action)} originLabel={originLabelForTask?.(task)} readOnly={readOnlyForTask?.(task)}/></div>}
      </article>
    })}
  </section>
}
