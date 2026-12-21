import { PersonalNote } from './personal-note.tsx'
import { RunHeading } from './run-heading.tsx'
import { RunUsageChart } from './run-usage.tsx'
import { useEffect, useRef, useState } from 'react'
import { taskDetailRead } from '../api/task-detail-read.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { NodeRunView, TaskNextAction, RunSummary, TaskSummary, RunArtifact, DecisionView } from '../api/types.ts'
import { RepairRegister } from './rework-register.tsx'
import { PackageButton } from './package-reader.tsx'
import { ArtifactContent } from './artifact-content.tsx'
import { nodeExecutionLabel, nodeExecutionPhase } from './task-node-status.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'
import { describeDecision } from '../../core/decision-display.ts'
import { flowNodeFact } from '../../core/task-flow-summary.ts'
import { RunNotes } from './run-notes.tsx'
import { RunCoordination } from './run-coordination.tsx'
import { TaskEventTimeline } from './task-event-timeline.tsx'
import { ExecutionHistory } from './execution-history.tsx'
import { TaskRunSteps, formatTaskDate, runDuration } from './task-run-steps.tsx'

type Tab='步骤'|'成果'|'待办与返工'|'技术信息'|'协作'|'便条'
const TABS:Tab[]=['步骤','成果','待办与返工','协作','便条','技术信息']
type Data={key?:string;run?:RunSummary;nodes?:NodeRunView[];artifacts?:RunArtifact[];decisions?:DecisionView[];next?:string|null;error?:string}
/** One task, one detail surface. The graph stays above this component. The detail
 * reads only its selected tab and never mounts the legacy task picker or another graph. */
type Props={api:ResourcesApi;task:TaskSummary;reloadVersion:number;onManage?:(button:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void;initialRunId?:string;initialNodeRunId?:string;focusHandoff?:boolean;originLabel?:string;readOnly?:boolean;initialTab?:Tab}
// A task's identity is stable across its runs. A different API/ledger, task or
// explicit receipt target is a different surface, so reset before rendering.
// Do not issue even one request with a previous ledger's selected run.
export function FlowInlineDetail(props:Props){
 const {api,task,initialRunId,initialTab}=props
 const [source,setSource]=useState({api,taskId:task.task_id,initialRunId,initialTab,generation:0})
 if(source.api!==api||source.taskId!==task.task_id||source.initialRunId!==initialRunId||source.initialTab!==initialTab){
  setSource({api,taskId:task.task_id,initialRunId,initialTab,generation:source.generation+1})
  return null
 }
 return <FlowInlineDetailContent key={source.generation} {...props}/>
}
function FlowInlineDetailContent({api,task,reloadVersion,onManage,initialRunId,initialNodeRunId,focusHandoff,originLabel,readOnly,initialTab='步骤'}:Props){
 const [tab,setTab]=useState<Tab>(initialTab),[runs,setRuns]=useState<RunSummary[]>([]),[runsNext,setRunsNext]=useState<string|null>(null),[runsError,setRunsError]=useState(false),[selectedRun,setRunId]=useState(initialRunId??''),[loadedData,setData]=useState<Data>({}),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0),[paging,setPaging]=useState<{scope:string;cursor:string}>(),[artifactSelection,setArtifactSelection]=useState<{scope:string;id:string}>()
 const [runsLoading,setRunsLoading]=useState(true)
 const [target,point]=useState<{run:string;id:string;epoch:number}>()
 const [stepView,setStepView]=useState<'map'|'table'>('map')
 const [verified,setVerified]=useState<RunSummary>()
 // A heartbeat must not invalidate the response to an in-flight detail read.
 const [refreshVersion,setRefreshVersion]=useState(reloadVersion)
 useEffect(()=>{if(!loading&&refreshVersion!==reloadVersion)setRefreshVersion(reloadVersion)},[loading,refreshVersion,reloadVersion])
 const runId=selectedRun||task.current_run_id||runs[0]?.run_id||''
 const pageScope=JSON.stringify([task.task_id,runId,tab])
 const cursor=paging?.scope===pageScope?paging.cursor:undefined
 const setCursor=(value?:string)=>setPaging(value?{scope:pageScope,cursor:value}:undefined)
 const detailKey=JSON.stringify([pageScope,cursor])
 const data=loadedData.key===detailKey?loadedData:{}
 const selectedArtifact=artifactSelection?.scope===detailKey?artifactSelection.id:undefined
 const setSelectedArtifact=(id?:string)=>setArtifactSelection(id?{scope:detailKey,id}:undefined)
 const focusRequest=useRef(focusHandoff?initialNodeRunId:undefined)
 const runListGeneration=useRef(0)
 useEffect(()=>{let active=true;const abort=new AbortController();const g=++runListGeneration.current;setRunsLoading(true);setLoadingRuns(false);setRunsError(false);void taskDetailRead('运行记录',signal=>api.listRuns({task_id:task.task_id,limit:50},signal),abort.signal).then(({data})=>{if(active&&g===runListGeneration.current){setRuns(data.items.filter(r=>r.task_id===task.task_id));setRunsNext(data.next_cursor??null)}}).catch(()=>{if(active){setRunsError(true);setRunsNext(null)}}).finally(()=>{if(active)setRunsLoading(false)});return()=>{active=false;abort.abort();runListGeneration.current++}},[api,task.task_id,retry,task.current_run_id,task.run_count])
 useEffect(()=>{let live=true;const abort=new AbortController();setLoading(true);if(!runId){setData({key:detailKey});setVerified(undefined);setLoading(false);return}
  let identityVerified=false
  const get=async():Promise<Data>=>{
   const run=(await taskDetailRead('运行详情',signal=>api.getRun(runId,signal),abort.signal)).data;if(run.task_id!==task.task_id||run.run_id!==runId)throw Error('运行归属不匹配')
   identityVerified=true
   if(live)setVerified(run)
   if(tab==='步骤'){const r=await taskDetailRead('步骤',signal=>api.listNodes(runId,50,cursor,undefined,signal),abort.signal);if(r.data.items.some(n=>n.run_id!==runId)){identityVerified=false;throw Error('步骤归属不匹配')};return {run,nodes:r.data.items,next:r.data.next_cursor??null}}
   if(tab==='成果'){const r=await taskDetailRead('成果',signal=>api.listRunArtifacts(runId,{cursor},signal),abort.signal);if(r.data.items.some(a=>a.run_id!==runId)){identityVerified=false;throw Error('成果归属不匹配')};return {run,artifacts:r.data.items,next:r.data.next_cursor??null}}
   if(tab==='待办与返工'){
     const d=await taskDetailRead('待办与返工',signal=>api.listDecisions({run_id:runId,inbox:'human',limit:6,cursor},signal),abort.signal)
     if(d.data.items.some(item=>item.run_id!==runId)){identityVerified=false;throw Error('待办归属不匹配')}
     return {run,decisions:d.data.items,next:d.data.next_cursor??null}
   }
   return {run}
  };void get().then(value=>{if(live)setData({...value,key:detailKey})}).catch(e=>{if(live){if(!identityVerified)setVerified(undefined);setData({key:detailKey,error:e instanceof Error?e.message:'详情读取失败'})}}).finally(()=>{if(live)setLoading(false)});return()=>{live=false;abort.abort()}
 },[api,task.task_id,runId,tab,refreshVersion,retry,cursor])
 const changeTab=(t:Tab)=>{if(t===tab)return;setTab(t);setCursor(undefined);setData({});setSelectedArtifact(undefined)}
 const steps=task.flow?.run_id===runId?task.flow.steps:[],facts=new Map(steps.map(s=>[s.node_run_id,flowNodeFact(s)])),run=verified?.run_id===runId&&verified.task_id===task.task_id?verified:undefined
 const manageButton=useRef<HTMLButtonElement>(null)
 const openDecision=onManage&&!readOnly&&run ? (id:string)=>{
   if(manageButton.current)onManage(manageButton.current,runId,{kind:'decision',run_id:runId,decision_id:id,label:'查看审批'})
 }:undefined
 const duration = runDuration(run)
 const [loadingRuns,setLoadingRuns]=useState(false)
 async function moreRuns(){if(!runsNext||loadingRuns||runsLoading)return;const generation=runListGeneration.current;setLoadingRuns(true);try{const r=await taskDetailRead('历史运行',signal=>api.listRuns({task_id:task.task_id,limit:50,cursor:runsNext},signal));if(generation!==runListGeneration.current)return;setRuns(old=>[...new Map([...old,...r.data.items.filter(x=>x.task_id===task.task_id)].map(x=>[x.run_id,x])).values()]);setRunsNext(r.data.next_cursor??null)}catch{if(generation===runListGeneration.current)setRunsError(true)}finally{if(generation===runListGeneration.current)setLoadingRuns(false)}}
 return <section className="flow-inline" aria-label="单任务流程详情">
  {run && !data.error && <RunHeading onOpenDecision={openDecision} api={api} task={task} run={run}
    model={onManage&&!readOnly?(id,button)=>onManage(button,runId,{kind:'progress',run_id:runId,node_run_id:id,focus:'model',label:'调整本步骤模型'}):undefined}
    handle={onManage&&!readOnly ? button=>onManage(button,runId,task.next_action??undefined):undefined}
    inspect={id=>{changeTab('步骤');setStepView('map');point(v=>({run:runId,id,epoch:(v?.epoch??0)+1}))}}/>}
  <div className="flow-inline-bar"><div className="flow-inline-tabs" role="group" aria-label="详情视图">{TABS.map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>changeTab(t)}>{t}</button>)}</div><div className="flow-inline-actions">{runId&&<label>运行 <select aria-label="选择运行" value={runId} onChange={e=>{if(e.target.value===runId)return;setRunId(e.target.value===task.current_run_id?'':e.target.value);setCursor(undefined);setData({});setSelectedArtifact(undefined)}}>{!runs.some(r=>r.run_id===runId)&&<option value={runId}>{runId===task.current_run_id?'当前运行':'已选历史运行'} · {runId.slice(-8)}</option>}{runs.map((r,i)=><option key={r.run_id} value={r.run_id}>{r.run_id===task.current_run_id?'当前运行':`历史运行 ${i+1}`} · {formatTaskDate(r.started_at??r.created_at)}</option>)}</select></label>}{selectedRun&&task.current_run_id&&<button type="button" onClick={()=>{setRunId('');setCursor(undefined);setData({});setSelectedArtifact(undefined)}}>跟随当前运行</button>}{runsNext&&<button type="button" disabled={loadingRuns||runsLoading} onClick={()=>void moreRuns()}>更多运行</button>}{onManage&&!readOnly&&<button type="button" ref={manageButton} className="flow-inline-manage" disabled={Boolean(runId&&!run)} onClick={e=>onManage(e.currentTarget,runId||undefined)}>办理任务</button>}</div></div>
  <div className="flow-inline-facts">{originLabel&&<span>{originLabel}</span>}{readOnly&&<span>当前仅可查看</span>}{run&&<><span>{operatorStatus(run.display_status||run.status)}</span>{duration&&<span>用时 {duration}</span>}<span>{run.workflow_version!=null?`固定版本 v${run.workflow_version}`:'固定版本未记录'}</span></>}{runsError&&<button type="button" onClick={()=>setRetry(n=>n+1)}>运行记录读取失败 · 重试</button>}</div>
  {run && !data.error && <RunUsageChart compact={tab!=='步骤'} key={run.run_id} api={api} taskId={task.task_id} runId={run.run_id} reload={refreshVersion}/>}
  {loading&&loadedData.key===detailKey&&runId&&<small role="status" className="flow-monitor-muted">正在刷新详情…</small>}
  {(loadedData.key!==detailKey||(!runId&&runsLoading))?<p role="status" className="flow-monitor-muted">正在读取详情…</p>:data.error?<p role="alert" data-orchestra-motion="notice" className="flow-monitor-warning">{data.error} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>:!runId?<p className="flow-monitor-muted">{runsError?'运行记录未能确认。':'尚未创建运行。'}</p>:<>
   {tab==='步骤'&&<><div role="group" aria-label="步骤展示" className="flow-inline-tabs">
     <button type="button" aria-pressed={stepView==='map'} onClick={()=>setStepView('map')}>步骤图与时间线</button>
     <button type="button" aria-pressed={stepView==='table'} onClick={()=>setStepView('table')}>步骤表</button>
   </div>{stepView==='map'?<TaskRunSteps onOpenDecision={openDecision} api={api} handoffRequest={runId===initialRunId?focusRequest:undefined} reloadVersion={refreshVersion} key={JSON.stringify([runId,target?.epoch])} initialNodeRunId={target?.run===runId?target.id:runId===initialRunId?initialNodeRunId:undefined} nodes={data.nodes??[]} run={run} renderEvidence={node=>
     <>{onManage&&!readOnly&&task.current_run_id===runId&&node.node_type==='agent'&&node.status==='queued'&&
       <button type="button" className="ops-button" onClick={e=>onManage(e.currentTarget,runId,{kind:'progress',run_id:runId,node_run_id:node.node_run_id,focus:'model',label:'调整本步骤模型'})}>调整本步骤模型</button>}
       <ExecutionHistory key={node.node_run_id} api={api} nodeId={node.node_run_id} reloadVersion={refreshVersion}/></>}/>:<div className="flow-inline-table">
    <table aria-label="执行步骤详情">
     <thead><tr><th scope="col">步骤 / 尝试</th><th scope="col">状态</th><th scope="col">说明</th><th scope="col">开始</th></tr></thead>
     <tbody>{data.nodes?.map(n=><tr key={n.node_run_id} data-orchestra-motion="row">
      <td className="flow-inline-step-name" data-label="步骤 / 尝试"><strong>{n.title??n.node_id}</strong>{n.attempt>1&&<small>第 {n.attempt} 次</small>}{n.replacement_node_run_id&&<small>已被替换</small>}</td>
      <td className="flow-inline-step-status" data-label="状态"><span data-tone={nodeExecutionPhase(n).tone}>{nodeExecutionLabel(n)}</span></td>
      <td className="flow-inline-step-description" data-label="说明">{facts.get(n.node_run_id)??(n.hang_reason?operatorReason(n.hang_reason):n.recovery_uncertain?operatorReason(n.recovery_uncertain):'—')}</td>
      <td className="flow-inline-step-started" data-label="开始">{n.started_at?formatTaskDate(n.started_at):'—'}</td>
     </tr>)}</tbody>
    </table>
    {!data.nodes?.length&&<p className="flow-monitor-muted">没有步骤记录。</p>}
   </div>}</>}
   {tab==='成果'&&<div className="flow-inline-results">
    {!!data.artifacts?.length&&<PackageButton api={api} task={task.task_id} run={runId}
      review={!readOnly&&onManage&&task.current_run_id===runId?file=>{
        if(!manageButton.current||!file.source_node_run_id)return '无法确认办理入口，请重新打开任务。'
        onManage(manageButton.current,runId,{kind:'review',label:'办理本版验收或返工',run_id:runId,
          node_run_id:file.source_node_run_id,artifact_id:file.artifact_id,sha256:file.sha256})
        return undefined
      }:undefined}/>}
    {run?.delivery_checks?.items.map(c=><div className="flow-inline-check" data-orchestra-motion="row" key={c.result_id}>
     <span>{c.title??c.planned_title??c.file_name??(c.kind==='artifact'?'文件交付':c.kind==='tool_evidence'?'工具核验':'会话正文交付')}</span>
     <strong className="flow-inline-result-status">{c.outcome==='failed'?'验收未通过':operatorStatus(c.outcome)}</strong>
     {c.outcome!=='passed'&&c.reason&&<small className="flow-inline-result-note">{operatorReason(c.reason)}</small>}
    </div>)}
    {data.artifacts?.map(a=><div className="flow-inline-artifact" data-orchestra-motion="row" key={a.artifact_id}>
     <button type="button" aria-expanded={selectedArtifact===a.artifact_id} onClick={()=>setSelectedArtifact(selectedArtifact===a.artifact_id?undefined:a.artifact_id)}>{a.title??a.file_name??'已登记成果'}</button>
     <small>{a.size_bytes!=null?`${a.size_bytes} B`:''}{a.expired?' · 已过期':''}</small>
     {selectedArtifact===a.artifact_id&&<div className="flow-inline-artifact-content" data-orchestra-motion="detail"><ArtifactContent api={api} artifact={a}/></div>}
    </div>)}
    {!data.artifacts?.length&&<p className="flow-monitor-muted">没有成果原件记录。</p>}
   </div>}
   {tab==='待办与返工'&&<div className="flow-inline-results">
    {data.decisions?.map(d=><div className="flow-inline-check" data-orchestra-motion="row" key={d.decision_id}>
     <span>{describeDecision(d).summary}</span><strong className="flow-inline-result-status">{operatorStatus(d.status)}</strong>
     {onManage&&!readOnly&&!d.resolution_unavailable_reason&&<button type="button" onClick={e=>onManage(e.currentTarget,runId,{kind:'decision',run_id:runId,decision_id:d.decision_id,label:'查看审批'})}>查看审批</button>}
     {d.resolution_unavailable_reason&&<small className="flow-inline-result-note">{d.resolution_unavailable_reason}</small>}
    </div>)}
    {!data.decisions?.length&&<p className="flow-monitor-muted">没有待处理的审批。</p>}
    {run&&<RepairRegister key={runId} api={api} runId={run.run_id} reload={refreshVersion} compact/>}
   </div>}
   {tab==='协作'&&<RunCoordination api={api} client={api.reader} runId={runId} reloadVersion={refreshVersion} readOnly/>}
   {tab==='便条'&&run&&<PersonalNote api={api} runId={runId} taskId={task.task_id}/>}
   {tab==='便条'&&<RunNotes client={api.reader} runId={runId} reloadVersion={refreshVersion} readOnly/>}
   {tab==='技术信息'&&<><TaskEventTimeline api={api} scope={{runId}} reloadVersion={refreshVersion}/><details><summary>运行编号与固定流程</summary><dl className="flow-monitor-technical"><div><dt>任务编号</dt><dd>{task.task_id}</dd></div><div><dt>运行编号</dt><dd>{runId}</dd></div><div><dt>固定流程</dt><dd>{[task.flow?.run_id===runId?task.flow.workflow_name:undefined,run?.workflow_id,run?.workflow_version!=null?`v${run.workflow_version}`:null].filter(Boolean).join(' · ')||'未记录'}</dd></div><div><dt>启动时间</dt><dd>{run?.started_at?formatTaskDate(run.started_at):'未启动'}</dd></div></dl></details></>}
   {!(tab==='步骤'&&stepView==='map') && <>{data.next&&<button type="button" className="flow-inline-more" onClick={()=>{setCursor(data.next??undefined);setSelectedArtifact(undefined)}}>下一页</button>}{cursor&&<button type="button" className="flow-inline-more" onClick={()=>setCursor(undefined)}>返回第一页</button>}</>}
  </>}
 </section>
}
