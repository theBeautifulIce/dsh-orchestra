import { useEffect, useMemo, useRef, useState } from 'react'
import { centerClient, createCenterFetcher, localPanelBase, resolveCenterOrigin } from './dsh-task-center-api.ts'
import { taskDetailRead } from './api/task-detail-read.ts'
import { ApiError } from './api/client.ts'
import { createResourcesApi } from './api/resources.ts'
import type { GlobalTaskPage, GlobalTaskRow, TaskLedgerOrigin, GlobalDecisionRow } from '../core/local-task-center.ts'
import { canManageGlobalDecision, globalTaskKey } from '../core/local-task-center.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'
import type { TaskSummary, TaskNextAction } from './api/types.ts'
import { TaskFlowOverview } from './panel/task-flow-overview.tsx'
import { FlowInlineDetail } from './panel/flow-inline-detail.tsx'
import { LegacyArchive } from './panel/legacy-archive.tsx'
import { PanelHost } from './panel-host.tsx'
import { PanelShell, type PanelRoute } from './panel/shell.tsx'
import { TASK_WORKSPACE_CSS } from './panel/task-workspace-styles.ts'
import { TASK_CENTER_CSS } from './panel/task-center-layout.ts'
import { useDisplayPreferences } from './panel/display-preferences.ts'
import { PANEL_THEME_CSS } from './panel/panel-theme.ts'
import { DecisionInbox } from './panel/decision-inbox.tsx'
import { describeDecision } from '../core/decision-display.ts'
import { operatorStatus } from '../core/operator-language.ts'
import { formatTaskDate } from './panel/task-run-steps.tsx'
import type { FetchLike } from './api/client.ts'
import type { ClientCommandReservations } from './dsh-command-reservations.ts'
type Target={origin:TaskLedgerOrigin;taskId:string;runId?:string;decisionId?:string;action?:TaskNextAction}
const EMPTY:GlobalTaskPage={items:[],decisions:[],next_cursor:null,decision_next_cursor:null,lane_counts:{running:0,attention:0,upcoming:0,finished:0},total:0,pending_decisions:0,workspaces:[],ledger_count:0,unavailable_ledgers:0,captured_at:''}
const css = TASK_CENTER_CSS
function focusLocation(t:Target):PanelReceiptLocation|undefined{
 if(!t.runId)return undefined
 const scope={workspaceId:t.origin.workspace_id,sessionId:t.origin.session_id,taskId:t.taskId,runId:t.runId}
 return t.decisionId?{...scope,kind:'decision',decisionId:t.decisionId}:{...scope,kind:'task'}
}
function ReadTarget({target,onBack,onManage}:{target:Target;onBack:()=>void;onManage:(runId?:string)=>void}){
 const api=useMemo(()=>createResourcesApi(centerClient(target.origin.ledger_id)),[target.origin.ledger_id]);const [task,setTask]=useState<TaskSummary>(),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 useEffect(()=>{let live=true;const abort=new AbortController();setError('');setTask(undefined);void taskDetailRead('任务',signal=>api.getTask(target.taskId,signal),abort.signal).then(({data})=>{if(data.task_id!==target.taskId)throw Error('任务归属不匹配');if(live)setTask(data)}).catch(e=>{if(live)setError(e instanceof Error?e.message:'任务读取失败')});return()=>{live=false;abort.abort()}},[api,target.taskId,retry])
 return <section className="local-center"><button className="center-action" type="button" onClick={onBack}>返回全部任务</button>{error?<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>:!task?<p role="status">正在读取任务…</p>:<><h2>{task.title}</h2>{target.decisionId?<DecisionInbox api={api} decisionId={target.decisionId} scopeLabel="只读审批记录" onManageDecision={target.origin.source_state==='available'&&!target.origin.read_only?d=>{if(d.decision_id===target.decisionId&&(!target.runId||d.run_id===target.runId))onManage(d.run_id)}:undefined}/>:<FlowInlineDetail api={api} task={task} initialRunId={target.runId} reloadVersion={retry} readOnly={target.origin.source_state!=='available'||target.origin.read_only===true} onManage={(_button,runId)=>onManage(runId)}/>}</>}</section>
}
function ManageTarget({target,onBack,clientCommands}:{target:Target;onBack:()=>void;clientCommands?:ClientCommandReservations}){
 const { preferences }=useDisplayPreferences()
 const fetcher=useMemo(()=>createCenterFetcher('task-manage',target.origin.ledger_id),[target.origin.ledger_id]);const location=focusLocation(target)
 return <div className="local-center-focus" data-orchestra-style={preferences.panelStyle}><style>{css}</style><style>{PANEL_THEME_CSS}</style><div className="local-center-back"><button type="button" onClick={onBack}>返回全部任务</button><span>办理指定任务 · 原执行授权不变</span></div><PanelHost key={JSON.stringify([target.origin.ledger_id,target.taskId,target.runId,target.decisionId])} baseUrl={localPanelBase} fetcher={fetcher} initialLocation={location} initialTaskId={target.taskId} initialTaskAction={target.action} focusOnly onExitFocus={onBack} workflowLaunchRequiresPlan scopeLabel="任务所属账本" clientCommands={clientCommands}/></div>
}
export function DshTaskCenter({sourceFetcher,initialLocation,clientCommands}:{sourceFetcher?:FetchLike;initialLocation?:PanelReceiptLocation;clientCommands?:ClientCommandReservations}){
 const client=useMemo(()=>centerClient(),[]),api=useMemo(()=>createResourcesApi(client),[client]);const [page,setPage]=useState<GlobalTaskPage>(EMPTY),[query,setQuery]=useState(''),[search,setSearch]=useState(''),[workspace,setWorkspace]=useState(''),[archived,setArchived]=useState(false),[cursor,setCursor]=useState<string>(),[decisionCursor,setDecisionCursor]=useState<string>(),[route,setRoute]=useState<'tasks'|'decisions'>('tasks'),[pending,setPending]=useState(true),[error,setError]=useState(''),[version,setVersion]=useState(0),[readTarget,setReadTarget]=useState<Target>(),[manage,setManage]=useState<Target>(),[sourceRoute,setSourceRoute]=useState<PanelRoute>(),[receiptError,setReceiptError]=useState(''),[pageNotice,setPageNotice]=useState('')
 const [refreshNonce,setRefreshNonce]=useState(0),[showArchive,setShowArchive]=useState(false)
 const { preferences }=useDisplayPreferences()
 useEffect(()=>{setSourceRoute(undefined)},[sourceFetcher])
 useEffect(()=>{setPage(old=>({...EMPTY,workspaces:old.workspaces}));setError('')},[search,workspace,archived,cursor,decisionCursor,route])
 const apis=useRef(new Map<string,ReturnType<typeof createResourcesApi>>())
 const apiFor=(id:string)=>{let a=apis.current.get(id);if(!a){a=createResourcesApi(centerClient(id));apis.current.set(id,a)}return a}
 // Only the visible list owns the active cursor. Pause global scans while a
 // detail/management surface is open; resume the current list on return.
 useEffect(()=>{if(manage||sourceRoute||readTarget||showArchive)return;let live=true;let timer:ReturnType<typeof setTimeout>|undefined;const abort=new AbortController()
  async function load(){setPending(true);let failed=false
   try{const r=await client.get<GlobalTaskPage>('/v1/local-task-center',{view:route,query:search||undefined,workspace:workspace||undefined,archived:archived?'1':undefined,cursor:route==='tasks'?cursor:undefined,decision_cursor:route==='decisions'?decisionCursor:undefined},abort.signal);if(live){setPage(r.data);setError('');setVersion(n=>n+1)}}
   catch(e){failed=true;if(live){setPage(old=>({...EMPTY,workspaces:old.workspaces}));if(e instanceof ApiError&&(e.code==='CURSOR_EXPIRED'||e.code==='CURSOR_FILTER_MISMATCH')&&(cursor||decisionCursor)){setPageNotice('列表已变化，已返回第一页。');setCursor(undefined);setDecisionCursor(undefined);setError('')}else setError(e instanceof Error?e.message:'全局索引读取失败')}}
   finally{if(live){setPending(false);if(!cursor&&!decisionCursor)timer=setTimeout(load,failed?10000:4000)}}}
  void load();return()=>{live=false;abort.abort();if(timer)clearTimeout(timer)}
 },[client,search,workspace,archived,cursor,decisionCursor,route,manage,sourceRoute,readTarget,refreshNonce,showArchive])
 useEffect(()=>{if(!initialLocation)return;let live=true;const abort=new AbortController();setShowArchive(false);setManage(undefined);setReadTarget(undefined);setSourceRoute(undefined);setReceiptError('');void resolveCenterOrigin(initialLocation,abort.signal).then(origin=>{if(live)setReadTarget({origin,taskId:initialLocation.taskId,runId:initialLocation.runId,decisionId:initialLocation.kind==='decision'?initialLocation.decisionId:undefined})}).catch(e=>{if(live)setReceiptError(e instanceof Error?e.message:'通知来源不可用')});return()=>{live=false;abort.abort()}},[initialLocation])
 const map=new Map<TaskSummary,GlobalTaskRow>(page.items.map(row=>[row.task,row]))
 const originLabel=(o:TaskLedgerOrigin)=>`${page.workspaces.find(w=>w.id===o.workspace_id)?.label??o.workspace_id}${o.source_state==='archived'?' · 来源已归档':o.source_state==='unavailable'?' · 来源不可用':''}${o.read_only?' · 历史只读':''}`
 function open(row:GlobalTaskRow,runId?:string,action?:TaskNextAction){const target={origin:row.origin,taskId:row.task_id,runId,decisionId:action?.kind==='decision'?action.decision_id??undefined:undefined,action};if(action&&action.kind!=='progress'&&!error&&row.origin.source_state==='available'&&!row.origin.read_only)setManage(target);else setReadTarget(target)}
 function openDecision(row:GlobalDecisionRow){const target={origin:row.origin,taskId:row.task_id,runId:row.run_id,decisionId:row.decision_id};if(canManageGlobalDecision(row,!!error||pending))setManage(target);else setReadTarget(target)}
 const back=()=>{setManage(undefined);setSourceRoute(undefined);setReadTarget(undefined);setCursor(undefined);setDecisionCursor(undefined)}
 if(manage)return <ManageTarget target={manage} onBack={back} clientCommands={clientCommands}/>
 if(sourceRoute&&sourceFetcher)return <div className="local-center-focus" data-orchestra-style={preferences.panelStyle}><style>{css}</style><style>{PANEL_THEME_CSS}</style><div className="local-center-back"><button type="button" onClick={back}>返回全部任务</button><span>来源工具 · 当前选定会话（仅此区域）</span></div><PanelHost baseUrl={localPanelBase} fetcher={sourceFetcher} key={sourceRoute} initialRoute={sourceRoute} scopeLabel="当前来源会话" workflowLaunchRequiresPlan clientCommands={clientCommands}/></div>
 return <PanelShell activeRoute={route} onNavigate={next=>{setReadTarget(undefined);setShowArchive(false);if(next==='tasks'||next==='overview'||next==='decisions'){const target=next==='decisions'?'decisions':'tasks';if(target!==route){setCursor(undefined);setDecisionCursor(undefined);setPageNotice('');setRoute(target)}return}if(sourceFetcher)setSourceRoute(next);else setReceiptError('此来源工具需要活动会话；全部任务、历史及审批查询不受影响。')}} serviceConnected={!error||!!page.captured_at} snapshotStale={!!error} streamStatus="polling">
 <style>{TASK_WORKSPACE_CSS}</style><style>{css}</style>
 {showArchive?<LegacyArchive onClose={()=>setShowArchive(false)}/>:readTarget?<ReadTarget key={JSON.stringify([readTarget.origin.ledger_id,readTarget.taskId,readTarget.runId,readTarget.decisionId])} target={readTarget} onBack={()=>setReadTarget(undefined)} onManage={runId=>setManage({...readTarget,runId:runId??readTarget.runId})}/>:<div className="local-center task-list">
 <header className="local-center-header"><div><p className="local-center-eyebrow">ORCHESTRA · 全局工作台</p><h1>{route==='tasks'?'我的任务':'统一审批中心'}</h1><p>在任意会话通过 /orc 交办，在这里统一查看全部获授权工作区的任务与审批。</p></div>{sourceFetcher&&<button className="center-action" type="button" onClick={()=>setSourceRoute('tasks')}>新建任务 / 来源工具</button>}</header>
 <div className="local-center-tools"><form onSubmit={e=>{e.preventDefault();setCursor(undefined);setDecisionCursor(undefined);setPageNotice('');setSearch(query.trim())}}><input aria-label="搜索全部任务" placeholder="任务名称或编号" value={query} onChange={e=>setQuery(e.target.value)}/><button className="center-action" type="submit">搜索</button></form><select aria-label="工作区筛选" value={workspace} onChange={e=>{setWorkspace(e.target.value);setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}><option value="">全部工作区</option>{page.workspaces.map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</select>{route==='tasks'&&<label><input type="checkbox" checked={archived} onChange={e=>{setArchived(e.target.checked);setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}/> 已归档任务</label>}<button className="center-action" type="button" onClick={()=>{setCursor(undefined);setDecisionCursor(undefined);setPageNotice('');setRefreshNonce(n=>n+1)}}>刷新</button></div>
 <p className="local-center-source-summary"><span>{page.workspaces.length} 个可见工作区 · {page.pending_decisions} 项待审批</span>{page.captured_at&&<time dateTime={page.captured_at}>更新于 {formatTaskDate(page.captured_at)}</time>}</p>
 {page.engine_state&&page.engine_state!=='active'&&<p role="status" className="flow-monitor-warning">{page.engine_message||'统一任务引擎正在准备，历史查询仍可用。'}</p>}{page.engine_state==='active'&&page.engine_message&&<p role="status" className="flow-monitor-warning">{page.engine_message} <button className="center-action" type="button" onClick={()=>setShowArchive(true)}>查看历史迁移记录</button></p>}{pageNotice&&<p role="status">{pageNotice}</p>}{receiptError&&<p role="alert">{receiptError}</p>}{error&&<p role="alert">{error} · 本次索引未能确认，刷新后再办理。</p>}{page.unavailable_ledgers>0&&<p role="status" className="flow-monitor-warning">{page.unavailable_ledgers} 个账本无法读取或确认归属，列表可能不完整。请检查原工作区授权或账本凭据。</p>}
 {pending&&!page.captured_at?<p role="status">正在读取任务索引…</p>:route==='tasks'?<TaskFlowOverview api={api} tasks={page.items.map(row=>row.task)} reloadVersion={version} onOpenTask={()=>{}} onOpenTaskRow={(task,_button,runId,action)=>{const row=map.get(task);if(row)open(row,runId,action)}} onManageTaskRow={(task,_button,runId)=>{const row=map.get(task);if(row&&!error&&row.origin.source_state==='available'&&!row.origin.read_only)setManage({origin:row.origin,taskId:row.task_id,runId})}} apiForTask={task=>apiFor(map.get(task)!.origin.ledger_id)} keyForTask={task=>globalTaskKey(map.get(task)!)} originLabelForTask={task=>originLabel(map.get(task)!.origin)} readOnlyForTask={task=>map.get(task)!.origin.source_state!=='available'||map.get(task)!.origin.read_only===true} refreshing={pending} failed={!!error} hasMore={!!page.next_cursor} laneCounts={page.lane_counts} scopeLabel="全部获授权任务"/>:<div className="local-center-approvals">{page.decisions.map(d=>{const review=describeDecision(d);return <div className="local-center-approval" data-priority={d.priority} key={JSON.stringify([d.origin.ledger_id,d.decision_id])}><div><span className="approval-type">{review.title} · {operatorStatus(d.status)}</span><p><strong>{review.summary}{d.summary_truncated?'…（查看完整事项）':''}</strong></p><small>{d.title} · {originLabel(d.origin)}</small><small>{d.priority==='critical'?'最高优先级 · ':d.priority==='urgent'?'紧急 · ':d.priority==='high'?'高优先级 · ':''}{d.confirm_required?'需要二次确认 · ':''}{d.expires_at?`期限 ${formatTaskDate(d.expires_at)}`:`提出 ${formatTaskDate(d.created_at)}`}</small></div><button className="center-action" type="button" onClick={()=>openDecision(d)}>{canManageGlobalDecision(d,!!error||pending)?'办理审批':'查看事项'}</button></div>})}{!pending&&!error&&!page.decisions.length&&<p className="local-center-empty">{page.unavailable_ledgers?'已读取的账本中没有待审批事项，其他账本待核对。':'没有待审批事项。'}</p>}</div>}
 <div className="local-center-paging">{(cursor||decisionCursor)&&<button className="center-action" type="button" disabled={pending} onClick={()=>{setCursor(undefined);setDecisionCursor(undefined);setPageNotice('')}}>返回第一页</button>}{(route==='tasks'?page.next_cursor:page.decision_next_cursor)&&<button className="center-action" type="button" disabled={pending} onClick={()=>{setPageNotice('');if(route==='tasks'){setDecisionCursor(undefined);setCursor(page.next_cursor??undefined)}else{setCursor(undefined);setDecisionCursor(page.decision_next_cursor??undefined)}}}>下一页</button>}</div>
 </div>}
 </PanelShell>
}
