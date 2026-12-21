import { ReviewSource, Supervision } from './panel/handoff-supervision.tsx'
import { GlobalWorkflows, type CatalogBookmark } from './panel/global-workflows.tsx'
import { leavePlan } from './panel/team-plan-context.ts'
import { ResourcePicker, type ResourceSource } from './panel/resource-picker.tsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PluginUpdates } from './panel/plugin-updates.tsx'
import { DisplayPreferenceSettings } from './panel/display-preference-settings.tsx'
import { centerClient, createCenterFetcher, localPanelBase, resolveCenterOrigin } from './dsh-task-center-api.ts'
import { TeamPlanContext, type TeamPlanHint } from './panel/team-plan-context.ts'
import { MindDesk, firstMindView, type MindView } from './panel/mind-desk.tsx'
import { TeamWorkbench } from './panel/team-workbench.tsx'
import { RoleManager } from './panel/role-manager.tsx'
import { taskDetailRead } from './api/task-detail-read.ts'
import { EffectEvidenceReview } from './panel/effect-evidence-review.tsx'
import { ApiError, createApiClient } from './api/client.ts'
import { createTaskCommands } from './api/task-commands.ts'
import { createResourcesApi } from './api/resources.ts'
import type { GlobalTaskPage, GlobalTaskRow, TaskLedgerOrigin, GlobalDecisionRow, GlobalEffectRow } from '../core/local-task-center.ts'
import { canManageGlobalDecision, hasReadableTaskIndex, isGlobalTaskView, type GlobalTaskView } from '../core/local-task-center.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'
import type { TaskSummary, TaskNextAction } from './api/types.ts'
import { TaskFolders } from './panel/task-folders.tsx'
import { GlobalTaskViews } from './panel/global-task-views.tsx'
import { FlowInlineDetail } from './panel/flow-inline-detail.tsx'
import { LegacyArchive } from './panel/legacy-archive.tsx'
import { PanelHost } from './panel-host.tsx'
import { PanelShell, type PanelRoute } from './panel/shell.tsx'
import { TASK_WORKSPACE_CSS } from './panel/task-workspace-styles.ts'
import { TASK_CENTER_CSS } from './panel/task-center-layout.ts'
import { useDisplayPreferences } from './panel/display-preferences.ts'
import { PANEL_THEME_CSS } from './panel/panel-theme.ts'
import { ApprovalRegister } from './panel/approval-register.tsx'
import { RecordTabs, RecordList, type ReadingPosition, resultTabs, approvalTabs, type ApprovalTab } from './panel/operator-records.tsx'
import { DecisionInbox } from './panel/decision-inbox.tsx'
import { GlobalOverview, type OverviewMark } from './panel/global-overview.tsx'
import { describeDecision } from '../core/decision-display.ts'
import { operatorStatus } from '../core/operator-language.ts'
import { formatTaskDate } from './panel/task-run-steps.tsx'
import type { FetchLike } from './api/client.ts'
import type { ClientCommandReservations } from './dsh-command-reservations.ts'
type Target={origin:TaskLedgerOrigin;taskId:string;runId?:string;decisionId?:string;nodeRunId?:string;focusHandoff?:boolean;result?:boolean;action?:TaskNextAction}
const EMPTY:GlobalTaskPage={items:[],decisions:[],next_cursor:null,decision_next_cursor:null,lane_counts:{running:0,attention:0,upcoming:0,finished:0},total:0,pending_decisions:0,workspaces:[],ledger_count:0,unavailable_ledgers:0,captured_at:''}
const css = TASK_CENTER_CSS
function focusLocation(t:Target):PanelReceiptLocation|undefined{
 if(!t.runId)return undefined
 const scope={workspaceId:t.origin.workspace_id,sessionId:t.origin.session_id,taskId:t.taskId,runId:t.runId}
 return t.decisionId?{...scope,kind:'decision',decisionId:t.decisionId}:{...scope,kind:'task'}
}
type ManagementStatus=Pick<GlobalTaskPage,'engine_state'|'management_available'>
function executionReady(status: ManagementStatus) {
 // Older hosts report only the cutover state; draining still permits existing legacy work.
 return status.management_available ?? (status.engine_state === undefined || status.engine_state === 'active' || status.engine_state === 'draining')
}
function sourceCanManage(origin: TaskLedgerOrigin) {
 return origin.source_state === 'available' && !origin.read_only
}
function ReadTarget({target,backLabel,onBack,onManage,stale=false}:{stale?:boolean;target:Target;backLabel:string;onBack:()=>void;onManage:(runId?:string,action?:TaskNextAction)=>void}){
 const client=useMemo(()=>centerClient(target.origin.ledger_id),[target.origin.ledger_id])
 const api=useMemo(()=>createResourcesApi(client),[client])
 const [canManage,setCanManage]=useState(false)
 useEffect(()=>{
  setCanManage(false)
  if(!sourceCanManage(target.origin))return
  let current:AbortController|undefined
  let timer:ReturnType<typeof setTimeout>|undefined
  function stop(){
   clearTimeout(timer)
   current?.abort()
   current=undefined
  }
  // The read port reports runtime changes without opening an executor or rescanning any ledger.
  async function refresh(){
   stop()
   if(document.hidden){setCanManage(false);return}
   const probe=new AbortController()
   current=probe
   try{
    const {data}=await taskDetailRead('执行状态',signal=>
     client.get<ManagementStatus & {ok:boolean;scope:string}>('/health',{},signal),probe.signal,4000)
    if(current===probe)setCanManage(data.ok===true&&data.scope==='task-center'&&executionReady(data))
   }catch{
    if(current===probe)setCanManage(false)
   }finally{
    if(current===probe)timer=setTimeout(refresh,4000)
   }
  }
  void refresh()
  document.addEventListener('visibilitychange',refresh)
  return ()=>{document.removeEventListener('visibilitychange',refresh);stop()}
 },[client,target.origin])
 const [task,setTask]=useState<TaskSummary>(),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 useEffect(()=>{let live=true;const abort=new AbortController();setError('');setTask(undefined);void taskDetailRead('任务',signal=>api.getTask(target.taskId,signal),abort.signal).then(({data})=>{if(data.task_id!==target.taskId)throw Error('任务归属不匹配');if(live)setTask(data)}).catch(e=>{if(live)setError(e instanceof Error?e.message:'任务读取失败')});return()=>{live=false;abort.abort()}},[api,target.taskId,retry])
 return <section className="local-center"><button className="center-action" type="button" onClick={onBack}>{backLabel}</button>{error?<p role="alert" data-orchestra-motion="notice">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>:!task?<p role="status">正在读取任务…</p>:<><h2>{task.title}</h2>{target.decisionId?<DecisionInbox api={api} decisionId={target.decisionId} scopeLabel="只读审批记录" onManageDecision={canManage&&!stale?d=>{if(d.decision_id===target.decisionId&&(!target.runId||d.run_id===target.runId))onManage(d.run_id)}:undefined}/>:<ReviewSource.Provider value={canManage&&!stale?target.origin.ledger_id:undefined}><FlowInlineDetail api={api} task={task} initialRunId={target.runId} initialNodeRunId={target.nodeRunId} focusHandoff={target.focusHandoff} initialTab={target.result?'成果':undefined} reloadVersion={retry} readOnly={!canManage||stale} onManage={(_button,runId,action)=>onManage(runId,action)}/></ReviewSource.Provider>}</>}</section>
}
function GlobalEffectCard({ row, label, manageable, onRead, onResolved }: {
  row: GlobalEffectRow; label: string; manageable: boolean; onRead: () => void; onResolved: () => void
}) {
  const client = useMemo(() => createApiClient(localPanelBase, createCenterFetcher('task-manage', row.origin.ledger_id)), [row.origin.ledger_id])
  const api = useMemo(() => createResourcesApi(client), [client])
  return <article className="local-center-approval">
    <div><strong>{row.title}</strong><p>{operatorStatus(row.status)} · {row.node_id}</p>
      <small>{label} · {formatTaskDate(row.sort_at)}</small>
      {manageable && <EffectEvidenceReview client={client} api={api} nodeId={row.node_run_id} runId={row.run_id} onResolved={onResolved} />}
    </div>
    <button type="button" className="center-action" onClick={onRead}>查看所属运行</button>
  </article>
}
function ManageTarget({target,backLabel,onBack,onRead,clientCommands}:{target:Target;backLabel:string;onBack:()=>void;onRead:()=>void;clientCommands?:ClientCommandReservations}){
 const { preferences }=useDisplayPreferences()
 const fetcher=useMemo(()=>createCenterFetcher('task-manage',target.origin.ledger_id),[target.origin.ledger_id]);const location=focusLocation(target)
 return <div className="local-center-focus" data-orchestra-style={preferences.panelStyle} data-density={preferences.density}><style>{css}</style><style>{PANEL_THEME_CSS}</style><div className="local-center-back"><button type="button" onClick={onBack}>{backLabel}</button><button type="button" onClick={onRead}>查看只读记录</button><span>办理指定任务 · 原执行授权不变</span></div><ReviewSource.Provider value={target.origin.ledger_id}><PanelHost key={JSON.stringify([target.origin.ledger_id,target.taskId,target.runId,target.decisionId])} baseUrl={localPanelBase} fetcher={fetcher} initialLocation={location} initialTaskId={target.taskId} initialTaskAction={target.action} focusOnly onExitFocus={onBack} workflowLaunchRequiresPlan scopeLabel="任务所属账本" clientCommands={clientCommands}/></ReviewSource.Provider></div>
}
export function DshTaskCenter({landing='tasks',sourceFetcher,resourceSources=[],initialLocation,clientCommands,receiptNavigation}:{landing?:'mind'|'tasks'|'overview';sourceFetcher?:FetchLike;resourceSources?:ResourceSource[];initialLocation?:PanelReceiptLocation;clientCommands?:ClientCommandReservations;receiptNavigation?:import('./dsh-panel-navigation.ts').ReceiptNavigationControl}){
 const { preferences }=useDisplayPreferences()
 const startMind=useRef(!initialLocation&&landing==='mind')
 const client=useMemo(()=>centerClient(),[]),api=useMemo(()=>createResourcesApi(client),[client]);const [page,setPage]=useState<GlobalTaskPage>(EMPTY),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[workspace,setWorkspace]=useState(''),[archived,setArchived]=useState<boolean | 2>(false),[cursor,setCursor]=useState<string>(),[decisionCursor,setDecisionCursor]=useState<string>(),[route,setRoute]=useState<GlobalTaskView>(!initialLocation&&landing==='overview'?'overview':'tasks'),[pending,setPending]=useState(true),[error,setError]=useState(''),[version,setVersion]=useState(0),[readTarget,setReadTarget]=useState<Target>(),[manage,setManage]=useState<Target>(),[receiptError,setReceiptError]=useState(''),[pageNotice,setPageNotice]=useState('')
 const [overviewMark,saveOverview]=useState<OverviewMark>()
 const [queued,saveQueue]=useState<string>()
 const [reading,saveReading]=useState<{list:string;position:ReadingPosition}>()
 const [catalogBookmark,saveCatalog]=useState<CatalogBookmark>()
 const roleLeave=useRef<((go:()=>void,keep?:()=>void)=>void)|undefined>(undefined)
 const [hidden,setHidden]=useState(false)
 useEffect(()=>{
   const changed=()=>setHidden(document.visibilityState==='hidden')
   document.addEventListener('visibilitychange',changed)
   return ()=>document.removeEventListener('visibilitychange',changed)
 },[])
 const [taskLane,setTaskLane]=useState<'attention'>()
 const [filterOpen,setFilterOpen]=useState(false)
 const [directory,setDirectory]=useState<'roles'|'teams'|'mind'|'pick-team'>()
 const pickTeamButton=useRef<HTMLButtonElement>(null)
 const [startAssistant,setStartAssistant]=useState(false)
 const [member,selectMember]=useState<string>()
 const [teamFilter,filterTeams]=useState<import('./panel/team-records.tsx').TeamFilter>()
 const [mindView,setMindView]=useState<MindView>(firstMindView)
 const [teamPlan,setTeamPlan]=useState<TeamPlanHint>()
 const showRoles=!!directory
 const [approvalTab,setApprovalTab]=useState<ApprovalTab>('pending')
 const [resultTab,setResultTab]=useState<'results'|'deliveries'>('results')
 const records=route==='results'?resultTab:route==='decisions'&&approvalTab!=='pending'?approvalTab:undefined
 const recordKey=JSON.stringify([records,search,workspace,cursor])
 function changeRecordTab(tab:ApprovalTab|'results'|'deliveries'){
   if(tab===(route==='results'?resultTab:approvalTab))return
   setPage(EMPTY);setPending(true);setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')
   if(tab==='results'||tab==='deliveries')setResultTab(tab);else setApprovalTab(tab)
 }
 const [sourceRoute,setSourceRoute]=useState<{route:PanelRoute; fetcher:FetchLike}>()
 const [resourceRoute,setResourceRoute]=useState<'memory'|'workflows'|'settings'|'activity'|'collaboration'>(),[chosenSource,setChosenSource]=useState('')
 const resourceSource=resourceSources.find(s=>s.id===chosenSource)
 const sourceLabel=resourceSources.find(s=>s.active)?.label ?? '当前选定会话'
 const receiptRequest=useRef<AbortController | null>(null)
 const [refreshNonce,setRefreshNonce]=useState(0),[showArchive,setShowArchive]=useState(false)
 useEffect(()=>{setTeamPlan(undefined);setSourceRoute(undefined);setResourceRoute(old=>old==='workflows'?old:undefined);setChosenSource('')},[sourceFetcher])
 useEffect(()=>{setPage(old=>({...EMPTY,workspaces:old.workspaces}));setError('')},[search,workspace,archived,taskLane,cursor,decisionCursor,route])
 const apis=useRef(new Map<string,ReturnType<typeof createResourcesApi>>())
 const apiFor=useCallback((id:string)=>{
    let api=apis.current.get(id)
    if(!api){api=createResourcesApi(centerClient(id));apis.current.set(id,api)}
    return api
  },[])
 const commandsByLedger=useRef(new Map<string,ReturnType<typeof createTaskCommands>>())
 function commandsFor(id:string) {
  let commands=commandsByLedger.current.get(id)
  if(!commands){commands=createTaskCommands(createApiClient(localPanelBase,createCenterFetcher('task-manage',id)));commandsByLedger.current.set(id,commands)}
  return commands
 }
 // Only the visible list owns the active cursor. Pause global scans while a
 // detail/management surface is open; resume the current list on return.
 useEffect(()=>{
   if(!readTarget&&!manage&&page.captured_at){saveReading(undefined);saveOverview(undefined);saveQueue(undefined)}
 },[readTarget,manage,page])
 useEffect(()=>{if(hidden||resourceRoute||showRoles||manage||sourceRoute||readTarget||showArchive)return;let live=true;let timer:ReturnType<typeof setTimeout>|undefined;const abort=new AbortController()
  async function load(){setPending(true);let failed=false
   const params = route === 'overview' ? {view:route} : {view:route,projection:'view',records,lane:route==='tasks'?taskLane:undefined,query:search||undefined,workspace:workspace||undefined,archived:route==='tasks'&&archived?(archived===2?'2':'1'):undefined,cursor:route==='decisions'&&!records?undefined:cursor,decision_cursor:route==='decisions'&&!records?decisionCursor:undefined}
   try{const r=await client.get<GlobalTaskPage>('/v1/local-task-center',params,abort.signal);if(live){
     const startup=startMind.current
     startMind.current=false
     setPage(r.data);setError('');setVersion(n=>n+1)
     if(startup&&hasReadableTaskIndex(r.data)&&r.data.engine_state==='active')setDirectory('mind')
   }}
   catch(e){failed=true;if(live){
     startMind.current=false
     const status=e instanceof ApiError?e.httpStatus??(e.details as {status?:number}|undefined)?.status:undefined
     const transient=e instanceof ApiError && e.retryable && (status===undefined||status===200||status>=500)
       && (e.code==='SERVICE_UNAVAILABLE'||e.code==='OPERATION_TIMEOUT')
     if(!transient)setPage(EMPTY)
     if(e instanceof ApiError&&(e.code==='CURSOR_EXPIRED'||e.code==='CURSOR_FILTER_MISMATCH')&&(cursor||decisionCursor)){setPageNotice('列表已变化，已返回第一页。');setCursor(undefined);setDecisionCursor(undefined);setError('')}else setError(e instanceof Error?e.message:'全局索引读取失败')}}
   finally{if(live){setPending(false);if(failed||(!cursor&&!decisionCursor))timer=setTimeout(load,failed?10000:4000)}}}
  void load();return()=>{live=false;abort.abort();if(timer)clearTimeout(timer)}
 },[client,search,workspace,archived,taskLane,cursor,decisionCursor,route,records,manage,sourceRoute,readTarget,refreshNonce,showArchive,showRoles,hidden,resourceRoute])
 useEffect(()=>{
   if(!initialLocation)return
   startMind.current=false
   const abort=new AbortController()
   const follow=()=>{
   if(abort.signal.aborted)return
   setTeamPlan(undefined)
   setDirectory(undefined)
   receiptRequest.current=abort
   setShowArchive(false);setManage(undefined);setReadTarget(undefined);setSourceRoute(undefined);setResourceRoute(undefined);setReceiptError('')
   void resolveCenterOrigin(initialLocation,abort.signal).then(origin=>{
     if(!abort.signal.aborted)setReadTarget({origin,taskId:initialLocation.taskId,runId:initialLocation.runId,decisionId:initialLocation.kind==='decision'?initialLocation.decisionId:undefined})
   }).catch(e=>{if(!abort.signal.aborted)setReceiptError(e instanceof Error?e.message:'通知来源不可用')}).finally(()=>{
     if(!abort.signal.aborted)receiptNavigation?.consume(initialLocation)
   })
   }
   if(roleLeave.current)roleLeave.current(follow,()=>{if(!abort.signal.aborted)receiptNavigation?.consume(initialLocation)})
   else follow()
   return ()=>abort.abort()
 },[initialLocation,receiptNavigation])
 const originLabel=(o:TaskLedgerOrigin)=>`${page.workspaces.find(w=>w.id===o.workspace_id)?.label??o.workspace_id}${o.source_state==='archived'?' · 来源已归档':o.source_state==='unavailable'?' · 来源不可用':''}${o.read_only?' · 历史只读':''}`
 const confirmedIndex=hasReadableTaskIndex(page) && !error
 const unreadableIndex=Boolean(page.captured_at) && !hasReadableTaskIndex(page)
 const coverageNotice=unreadableIndex
   ? <div role="alert" className="flow-monitor-warning">账本无法读取或确认归属，任务与审批数量暂无法确认。 <button type="button" className="center-action" onClick={()=>setRefreshNonce(n=>n+1)}>重试</button></div>
   : page.unavailable_ledgers>0 && <p role="status" className="flow-monitor-warning">{page.unavailable_ledgers} 个账本无法读取或确认归属，列表可能不完整。请检查原工作区授权或账本凭据。</p>
 const managementAvailable=confirmedIndex&&executionReady(page)
 const archiveAvailable=page.legacy_archive_available??(page.engine_state==='active'&&Boolean(page.engine_message))
 const archiveLink=archiveAvailable&&<button type="button" className="ops-button" onClick={()=>leavePlan(roleLeave,()=>{
   dismissReceipt();setResourceRoute(undefined);setSourceRoute(undefined);setShowArchive(true)
 })}>查看历史迁移记录</button>
 const engineNotice=page.engine_message||(page.engine_state&&page.engine_state!=='active'?'统一任务引擎正在准备，历史查询仍可用。':'')
 const canManageRow=(origin:TaskLedgerOrigin)=>managementAvailable&&sourceCanManage(origin)
 function dismissReceipt() { receiptRequest.current?.abort(); receiptNavigation?.dismiss(); setReceiptError('') }
 function read(target:Target) { dismissReceipt(); setManage(undefined); setReadTarget(target) }
 function beginManage(target:Target) {
   const action=target.action
   if(action && action.run_id && target.runId!==action.run_id)return
   if(action?.kind==='decision' && (!target.runId || !action.decision_id))return
   const decisionId=action?.kind==='decision'?action.decision_id!:target.decisionId
   dismissReceipt()
   setReadTarget(undefined)
   setManage({...target,decisionId})
 }
 function open(row:GlobalTaskRow,runId?:string,action?:TaskNextAction){const target={origin:row.origin,taskId:row.task_id,runId,nodeRunId:action?.node_run_id??undefined,decisionId:action?.kind==='decision'?action.decision_id??undefined:undefined,action};if(canManageRow(row.origin)&&((route==='tasks'&&row.task.controls)||(action&&action.kind!=='progress')))beginManage(target);else read(target)}
 function decisionTarget(row:GlobalDecisionRow):Target {
  return {origin:row.origin,taskId:row.task_id,runId:row.run_id,decisionId:row.decision_id}
 }
 const backLabel = resourceRoute==='workflows'?'返回运行记录':directory==='mind'?'返回主脑':directory==='pick-team'?'返回团队选择':directory==='teams'?'返回团队管理':showRoles?'返回角色管理':route === 'results' ? '返回结果管理' : route === 'overview' ? '返回总览' : route === 'decisions' ? '返回审批中心' : route === 'effects' ? '返回操作核验' : taskLane ? '返回待处理任务' : '返回全部任务'
 function openSource(next: PanelRoute) {
   dismissReceipt()
   if(next==='collaboration'){
     setSourceRoute(undefined)
     setResourceRoute(next)
     setChosenSource(resourceSources.find(s=>s.active)?.id??'')
     return
   }
   if (sourceFetcher) setSourceRoute({route:next, fetcher:sourceFetcher})
   else if(next==='memory'||next==='settings'||next==='activity'){setResourceRoute(next);setChosenSource('')}
   else setReceiptError('此来源工具需要活动会话；全局总览、任务及审批查询仍可使用。')
 }
 function navigate(next: PanelRoute, lane?: 'attention') {
   startMind.current=false
   if(roleLeave.current && (teamPlan || next!==directory)){roleLeave.current(()=>navigateNow(next,lane));return}
   navigateNow(next,lane)
 }
 function navigateNow(next: PanelRoute, lane?: 'attention') {
   saveOverview(undefined)
   saveQueue(undefined)
   saveCatalog(undefined)
   saveReading(undefined)
   setFilterOpen(false)
   setReadTarget(undefined); setShowArchive(false);setResourceRoute(undefined);setManage(undefined)
   setTeamPlan(undefined)
   setStartAssistant(false);selectMember(undefined);filterTeams(undefined)
   setDirectory(next==='roles'||next==='mind'?next:undefined)
   if(next==='workflows'){dismissReceipt();setSourceRoute(undefined);setResourceRoute(next);return}
   if(next==='roles'||next==='mind'){dismissReceipt();setSourceRoute(undefined);return}
   if (!isGlobalTaskView(next)) { openSource(next); return }
   dismissReceipt()
   setSourceRoute(undefined)
   if (next !== route || taskLane !== lane) {
     setTaskLane(next === 'tasks' ? lane : undefined)
     if(lane){setWorkspace('');setArchived(false)}
     setQuery(''); setSearch('')
     setPage(EMPTY); setPending(true); setError(''); setPageNotice('')
     setCursor(undefined); setDecisionCursor(undefined); setRoute(next)
   }
 }
 function navigateFromOverview(next: PanelRoute, lane?: 'attention') {
   if (next === 'tasks' || next === 'decisions' || next === 'effects') {
     setWorkspace(''); setArchived(false)
   }
   navigate(next,lane)
 }
 function clearTaskLane() {
   setTaskLane(undefined)
   setCursor(undefined)
   setPageNotice('')
 }
 const back=()=>{dismissReceipt();setManage(undefined);setSourceRoute(undefined);setReadTarget(undefined)}
 if(teamPlan&&directory&&!readTarget&&!manage){
   const fetcher=sourceFetcher??resourceSource?.fetcher
   const leave=(go:()=>void)=>{if(roleLeave.current)roleLeave.current(go);else go()}
   return <div className="local-center-focus" data-orchestra-style={preferences.panelStyle} data-density={preferences.density}>
     <style>{css}{PANEL_THEME_CSS}</style>
     <div className="local-center-back">
       <button type="button" onClick={()=>leave(()=>setTeamPlan(undefined))}>{directory==='mind'?'返回主脑':directory==='roles'?'返回角色详情':'返回团队目录'}</button>
       <span>{teamPlan.mode==='mind-drafts'?'主脑 · 调整任务草稿':teamPlan.mode==='team-drafts'||teamPlan.mode==='role-drafts'?teamPlan.name+' · 关联草稿':'用「'+teamPlan.name+'」新建任务'}</span>
       {!sourceFetcher&&<ResourcePicker sources={resourceSources} selected={resourceSource} onChange={id=>leave(()=>setChosenSource(id))}/>}
     </div>
     {fetcher?<TeamPlanContext.Provider value={{...teamPlan,leaveGuard:roleLeave}}>
       <PanelHost key={sourceFetcher?'active':chosenSource} baseUrl={localPanelBase} fetcher={fetcher} initialRoute="tasks"
         onGlobalNavigate={navigate} workflowLaunchRequiresPlan scopeLabel={resourceSource?.label??'当前来源会话'} clientCommands={clientCommands}/>
     </TeamPlanContext.Provider>:<p role="status">{resourceSources.length?'请选择本次使用的工作区与会话。':'请先在 DSH 打开工作区会话，原团队不会改变。'}</p>}
   </div>
 }
 if(directory&&!readTarget&&!manage&&!(sourceRoute&&sourceRoute.fetcher===sourceFetcher))return <PanelShell sectionConnectionStatus rolesEnabled collaborationEnabled activeRoute={directory==='mind'?'mind':directory==='pick-team'?'tasks':'roles'} onNavigate={navigate} serviceConnected={confirmedIndex}>
   {directory==='roles'?<RoleManager startAssistant={startAssistant} leaveGuard={roleLeave} initialRole={member} onDrafts={(id,name)=>{
     selectMember(id);setStartAssistant(false);setChosenSource(resourceSources.find(s=>s.active)?.id??'')
     setTeamPlan({mode:'role-drafts',id,name})
   }} onTeams={id=>{
     if(id||!member)filterTeams(id?{filter:'',limit:10,status:'',id}:undefined)
     setStartAssistant(false);selectMember(undefined);setDirectory('teams')
   }} openTask={(origin,taskId,runId)=>{
     const go=()=>read({origin,taskId,runId})
     if(roleLeave.current)roleLeave.current(go);else go()
   }}/>:<TeamWorkbench key={directory} mode={directory==='pick-team'?'teams':directory} leaveGuard={roleLeave} initialFilter={teamFilter}
      backToTasks={directory==='pick-team'?()=>{
        setDirectory(undefined)
        filterTeams(undefined)
        requestAnimationFrame(()=>pickTeamButton.current?.focus())
      }:undefined}
      openRun={({origin,taskId,runId},scope)=>{filterTeams(scope);read({origin,taskId,runId})}}
      onRole={(id,scope)=>{selectMember(id);filterTeams(scope);setDirectory('roles')}}
      navigate={next=>{selectMember(undefined);filterTeams(undefined);setDirectory(next)}}
      supervision={directory==='mind'&&<MindDesk client={client} view={mindView} setView={setMindView} apiFor={apiFor}
        roles={()=>roleLeave.current?.(()=>{selectMember(undefined);setStartAssistant(true);setDirectory('roles')})}
        drafts={()=>roleLeave.current?.(()=>{
          setMindView({...mindView,focus:'drafts'})
          setChosenSource('');setTeamPlan({mode:'mind-drafts'})
        })}
        settings={sourceFetcher?()=>roleLeave.current?.(()=>{
          setMindView({...mindView,focus:'settings'})
          openSource('settings')
        }):undefined}
        manageable={(snapshot,origin)=>executionReady(snapshot)&&sourceCanManage(origin)}
        record={row=>roleLeave.current?.(()=>read({origin:row.origin,taskId:row.task_id,runId:row.run_id,nodeRunId:row.node_run_id??undefined}))}
        open={(row,act,nodeRunId,runId)=>roleLeave.current?.(()=>{
          const action=act?row.task.next_action:undefined
          const target={origin:row.origin,taskId:row.task_id,runId:action?.run_id??runId??row.task.current_run_id??undefined,
            action,focusHandoff:!!nodeRunId,nodeRunId:nodeRunId??action?.node_run_id??undefined,decisionId:action?.kind==='decision'?action.decision_id??undefined:undefined}
          if(action)beginManage(target)
          else read(target)
        })}/>}
      onPlan={(entry,mode)=>{setChosenSource('');setTeamPlan({mode,id:entry.id,revision:entry.revision,name:entry.definition.name})}}/>}
 </PanelShell>
 if(resourceRoute==='workflows'&&!readTarget&&!manage)return <GlobalWorkflows resume={catalogBookmark} onNavigate={navigate}
   sources={resourceSources} clientCommands={clientCommands} onOpenRun={(origin,taskId,runId,bookmark)=>{saveCatalog(bookmark);read({origin,taskId,runId})}}/>
 if(resourceRoute==='settings'&&!sourceFetcher)return <PanelShell sectionConnectionStatus rolesEnabled collaborationEnabled activeRoute="settings" onNavigate={navigate} serviceConnected={confirmedIndex}>
   <section className="ops-page ops-settings-page"><header className="ops-page-header"><div><h1>设置</h1>
     <p className="ops-meta">打开工作区会话后可配置该会话的模型和执行方式。</p>
   </div></header><div className="ops-settings-section"><PluginUpdates/><DisplayPreferenceSettings/>{archiveLink}</div></section>
 </PanelShell>
 if(resourceRoute==='collaboration'||((resourceRoute==='memory'||resourceRoute==='activity')&&!sourceFetcher))return <PanelShell sectionConnectionStatus rolesEnabled collaborationEnabled activeRoute={resourceRoute} onNavigate={navigate} serviceConnected={confirmedIndex} streamStatus="polling">
   <section className="ops-page ops-resource-page">{resourceRoute==='collaboration'?(resourceSource?null:<><h1>协作核验</h1><p>选择一个来源会话，查看核验请求或建立协作范围。不同来源的步骤不能合并。</p></>):<h1>{resourceRoute==='memory'?'记忆管理':'事件日志'}</h1>}
     {resourceRoute==='activity'&&<Supervision label="全局交接审批记录"/>}
     <ResourcePicker sources={resourceSources} selected={resourceSource} onChange={id=>leavePlan(roleLeave,()=>setChosenSource(id))} />
     {!resourceSources.length&&<p>在 DSH 打开一个工作区会话后，即可查看该来源的记录。</p>}
     {resourceSource&&<PanelHost key={resourceRoute+resourceSource.id} baseUrl={localPanelBase} fetcher={resourceSource.fetcher} initialRoute={resourceRoute}
       focusOnly embeddedResource leaveGuard={roleLeave} onExitFocus={()=>setResourceRoute(undefined)} scopeLabel={resourceSource.label} workflowLaunchRequiresPlan clientCommands={clientCommands}/>}
   </section></PanelShell>
 if(manage)return <ManageTarget target={manage} backLabel={backLabel} onBack={back} onRead={()=>read(manage)} clientCommands={clientCommands}/>
 if(sourceRoute && sourceRoute.fetcher===sourceFetcher)return <div className="local-center-focus" data-orchestra-style={preferences.panelStyle} data-density={preferences.density}>
   <style>{css}</style><style>{PANEL_THEME_CSS}</style>
   <div className="local-center-back">
     <button type="button" onClick={()=>leavePlan(roleLeave,back)}>{backLabel}</button>
     <span style={{overflowWrap:'anywhere',minWidth:0}}>{directory==='mind'?'本机共享设置':'来源工具 · '+sourceLabel+'（仅此区域）'}</span>
     {sourceRoute.route==='activity'&&<Supervision label="全局交接审批记录"/>}
     {sourceRoute.route==='settings'&&directory!=='mind'&&archiveLink}
   </div>
   <PanelHost baseUrl={localPanelBase} fetcher={sourceRoute.fetcher} key={sourceRoute.route} initialRoute={sourceRoute.route}
     focusOnly={directory==='mind'} onGlobalNavigate={navigate} scopeLabel={sourceLabel} leaveGuard={roleLeave}
     workflowLaunchRequiresPlan clientCommands={clientCommands}/>
 </div>
 return <PanelShell rolesEnabled collaborationEnabled activeRoute={directory==='mind'?'mind':route} onNavigate={navigate} serviceConnected={confirmedIndex} snapshotStale={!!error || unreadableIndex} streamStatus="polling">
 <style>{TASK_WORKSPACE_CSS}</style><style>{css}</style>
 {showArchive?<LegacyArchive backLabel={backLabel} onClose={()=>{dismissReceipt();setShowArchive(false)}}/>:readTarget?<ReadTarget backLabel={backLabel} key={JSON.stringify([readTarget.origin.ledger_id,readTarget.taskId,readTarget.runId,readTarget.decisionId,readTarget.nodeRunId])} target={readTarget} onBack={()=>{dismissReceipt();setReadTarget(undefined)}} onManage={(runId,action)=>beginManage({...readTarget,runId:runId??readTarget.runId,action:action??readTarget.action})}/>:route==='overview'?<GlobalOverview resume={overviewMark} remember={mark=>{saveOverview(mark);setPage(EMPTY);setPending(true)}} apiFor={apiFor} page={page} error={error} pending={pending} hasSource={!!sourceFetcher} onRetry={()=>setRefreshNonce(n=>n+1)} onNavigate={navigateFromOverview} onOpen={open} originLabel={originLabel}>
   {receiptError && <p role="alert">{receiptError}</p>}
   {engineNotice && <p role="status">{engineNotice}</p>}
   {coverageNotice}
 </GlobalOverview>:<div onFocusCapture={()=>{startMind.current=false}} onPointerDownCapture={()=>{startMind.current=false}} className={'local-center task-list'+(route==='decisions'?' approval-center':'')}>
 <header className="local-center-header"><div><p className="local-center-eyebrow">ORCHESTRA · 全局工作台</p><h1 data-orchestra-motion="title">{route==='results'?'结果管理':route==='tasks'?'我的任务':route==='effects'?'操作核验':'统一审批中心'}</h1><p>{route==='results'?'按工作区查找交付文件、查看正文或下载原件。':route==='decisions'?'按审批人和工具分配记录追溯每一次决定。':route==='effects'?'核对各工作区尚未确认的外部操作。每项按原任务的授权和证据办理。':'在任意会话通过 /orc 交办，在这里统一查看全部获授权工作区的任务与审批。'}</p></div>
   {route==='tasks'&&<button type="button" ref={pickTeamButton} className="center-action" onClick={()=>{
     dismissReceipt()
     filterTeams(undefined)
     setDirectory('pick-team')
   }}>选择团队新建任务</button>}
   {sourceFetcher&&<button className="center-action" type="button" onClick={()=>openSource('tasks')}>补充交办 / 新建任务 / 来源工具</button>}</header>
 {route==='decisions'&&managementAvailable&&<div><Supervision label="交接审批与上报"/></div>}
 {route==='results'&&<RecordTabs values={resultTabs} current={resultTab} onChange={changeRecordTab}/>}
 {route==='decisions'&&<RecordTabs values={approvalTabs} current={approvalTab} onChange={changeRecordTab}/>}
 <div className="local-center-tools" data-open={filterOpen}><form onSubmit={e=>{e.preventDefault();setCursor(undefined);setDecisionCursor(undefined);setPageNotice('');setSearch(query.trim())}}><input aria-label={records?'搜索记录':route==='decisions'?'搜索审批事项':'搜索全部任务'} placeholder={route==='decisions'?(records?'事项、角色、工具、影响、模型或编号':'事项、任务或编号'):records?'名称、任务或编号':'任务名称或编号'} maxLength={256} value={query} onChange={e=>setQuery(e.target.value)}/><button className="center-action" type="submit">搜索</button></form><button type="button" className="center-action center-filter" aria-expanded={filterOpen} onClick={()=>setFilterOpen(!filterOpen)}>{filterOpen?'收起':workspace||route==='tasks'&&archived?'筛选中':'筛选'}</button><select aria-label="工作区筛选" value={workspace} onChange={e=>{setWorkspace(e.target.value);setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}><option value="">全部工作区</option>{page.workspaces.map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</select>{route==='tasks'&&<TaskFolders current={archived===2?'trash':archived?'archive':'active'} onChange={folder=>{setTaskLane(undefined);setArchived(folder==='trash'?2:folder==='archive');setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}/>}<button className="center-action" type="button" onClick={()=>{setPageNotice('');setRefreshNonce(n=>n+1)}}>刷新</button></div>
 {route==='tasks'&&taskLane&&<div className="task-toolbar">
   <strong>待处理任务</strong>
   <button type="button" className="center-action" onClick={clearTaskLane}>清除状态筛选</button>
 </div>}
 {confirmedIndex && <p className="local-center-source-summary"><span>{page.workspaces.length} 个可见工作区{!records&&route!=='effects'&&` · ${page.pending_decisions} 项待审批`}</span><time dateTime={page.captured_at}>更新于 {formatTaskDate(page.captured_at)}</time></p>}
 {engineNotice&&<div className="flow-monitor-warning" data-orchestra-motion="notice">
  {engineNotice&&<span role="status">{engineNotice}</span>}
  {archiveAvailable&&<button className="center-action" type="button" onClick={()=>{dismissReceipt();setShowArchive(true)}}>查看历史迁移记录</button>}
 </div>}{pageNotice&&<p role="status">{pageNotice}</p>}{receiptError&&<p role="alert" data-orchestra-motion="notice">{receiptError}</p>}{error&&<p role="alert" data-orchestra-motion="notice">{error} · 本次索引未能确认，刷新后再办理。</p>}{coverageNotice}
 {pending&&!page.captured_at? <p role="status" data-orchestra-loading="true">正在读取任务索引…</p>:!hasReadableTaskIndex(page)?null:records?(page.records?<RecordList key={recordKey} resume={reading?.list===recordKey?reading.position:undefined} kind={records} items={page.records}
    identify={row=>JSON.stringify([row.origin.ledger_id,row.origin.workspace_id,row.origin.session_id,
      row.origin.source_state,!!row.origin.read_only,row.id])} origin={row=>originLabel(row.origin)} apiFor={row=>apiFor(row.origin.ledger_id)}
    onOpen={(row,_button,position)=>{
      if(position){
        saveReading({list:recordKey,position})
        setPage(EMPTY)
        setPending(true)
      }
      read({origin:row.origin,taskId:row.task_id,runId:row.run_id,decisionId:row.decision_id,nodeRunId:row.node_run_id??undefined,result:route==='results'})
    }}/>:<p role="status">当前服务未提供记录索引。</p>):route==='tasks'?<GlobalTaskViews queued={queued} remember={key=>{saveQueue(key);setPage(EMPTY);setPending(true)}} lane={taskLane} api={api} page={page} archived={archived} refreshing={pending} version={version} apiFor={apiFor} label={originLabel} canManage={canManageRow} commandsFor={commandsFor} onChanged={message=>{setPageNotice(message);setRefreshNonce(n=>n+1)}} onOpen={open} onManage={(row,runId,action)=>canManageRow(row.origin)&&beginManage({origin:row.origin,taskId:row.task_id,runId,action})}/>:route==='effects'?<div className="local-center-approvals">
   {page.effects?.map(row=><GlobalEffectCard key={JSON.stringify([row.origin.ledger_id,row.node_run_id])}
     row={row} label={originLabel(row.origin)} manageable={canManageRow(row.origin)}
     onRead={()=>read({origin:row.origin,taskId:row.task_id,runId:row.run_id})} onResolved={()=>{setRefreshNonce(n=>n+1)}} />)}
   {!page.effects?.length&&<p className="local-center-empty">{!page.effects?'当前服务尚未提供全局核验记录，请检查插件版本。':page.unavailable_ledgers?'已读取的账本中没有待核验操作，其他账本待核对。':'没有待核验的外部操作。'}</p>}
 </div>:<ApprovalRegister label="人工待办" rows={page.decisions} identify={d=>JSON.stringify([d.origin.ledger_id,d.decision_id])}
   summarize={d=>{
     const review=describeDecision(d)
     return {title:review.summary+(d.summary_truncated&&!d.host_stop_confirmed?'…（查看完整事项）':''),
       context:[review.title,d.title,originLabel(d.origin)].join(' · '),status:operatorStatus(d.status),at:d.created_at,
       note:[d.priority==='critical'?'最高优先级':d.priority==='urgent'?'紧急':d.priority==='high'?'高优先级':'',d.confirm_required?'需要二次确认':''].filter(Boolean).join(' · ')}
   }}
   onDismiss={()=>setRefreshNonce(n=>n+1)}
   action={d=>canManageGlobalDecision(d,!managementAvailable||pending)&&<button type="button" className="ops-button approval-action" onClick={()=>beginManage(decisionTarget(d))}>办理审批</button>}
   detail={(d,close)=><ReadTarget key={JSON.stringify([d.origin.ledger_id,d.task_id,d.run_id,d.decision_id])} stale={!managementAvailable} target={decisionTarget(d)} backLabel="返回审批中心" onBack={close}
     onManage={()=>beginManage(decisionTarget(d))}/>}
   empty={!pending&&!error&&<p className="local-center-empty">{page.unavailable_ledgers?'已读取的账本中没有待审批事项，其他账本待核对。':'没有待审批事项。'}</p>}/>}

 <div className="local-center-paging">{(cursor||decisionCursor)&&<button className="center-action" type="button" disabled={pending} onClick={()=>{setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}>返回第一页</button>}{(route==='decisions'&&!records?page.decision_next_cursor:page.next_cursor)&&<button className="center-action" type="button" disabled={pending||!!error} onClick={()=>{setPageNotice('');if(route!=='decisions'||records){setDecisionCursor(undefined);setCursor(page.next_cursor??undefined)}else{setCursor(undefined);setDecisionCursor(page.decision_next_cursor??undefined)}}}>下一页</button>}</div>
 </div>}
 </PanelShell>
}
