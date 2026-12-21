import { Supervision } from './handoff-supervision.tsx'
import { BrainConsult } from './brain-consult.tsx'
import { RunUsageChart } from './run-usage.tsx'
import { DeskReceipts, type ScopePosition } from './desk-receipts.tsx'
import { RunMapButton } from './run-map.tsx'
import { UsageFigures, useDeskUsage } from './desk-usage.tsx'
import { DeskFollow } from './trace-review.tsx'
import { useEffect, useRef, useState } from 'react'
import { flowFocus, flowFocusTargets } from '../../core/task-flow-summary.ts'
import { globalTaskKey, hasReadableTaskIndex, type GlobalTaskPage, type GlobalTaskRow, type TaskLedgerOrigin } from '../../core/local-task-center.ts'
import { matchesTaskLane, type TaskLaneFilter } from '../../core/task-workspace.ts'
import type { LocatedRecord } from '../../core/operator-records.ts'
import type { ApiClient } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskCardStatus } from './task-status.ts'
import type { RegisterFilter } from './approval-register.tsx'
import { RecordList } from './operator-records.tsx'
import { mindStyles } from './mind-styles.ts'

const lanes = {active:'在途任务',attention:'待处理',running:'执行中',upcoming:'待执行',finished:'已结束',brain:'工具审核记录'} as const
type Tab = keyof typeof lanes
export type MindView = { expanded?:string; scope?:ScopePosition; tab:Tab; query:string; pages:string[]; usage?:boolean; focus?:string; filter?:RegisterFilter }
export const firstMindView:MindView = {tab:'active',query:'',pages:[]}
type Props = {
  client:ApiClient; apiFor(id:string):ResourcesApi; view:MindView; setView(next:MindView):void
  open(row:GlobalTaskRow,act:boolean,nodeRunId?:string,runId?:string):void; record(row:LocatedRecord):void
  manageable(page:GlobalTaskPage,origin:TaskLedgerOrigin):boolean
  roles?:()=>void
  drafts?:()=>void
  settings?:()=>void
}
function recordKey(row:LocatedRecord) { return JSON.stringify([row.origin.ledger_id,row.id]) }
function count(page:GlobalTaskPage,lane:TaskLaneFilter) {
  const n=page.lane_counts
  return lane==='active'?n.running+n.upcoming+n.attention:n[lane]
}

function current(row:GlobalTaskRow) {
  const t=row.task, steps=t.flow?.run_id===t.current_run_id?t.flow?.steps:[]
  const focus=flowFocusTargets(steps??[])
  const first=focus.find(step=>step.node_run_id===t.next_action?.node_run_id)??focus[0]
  if(!first)return t.attention_reason || (t.next_action?.kind!=='progress'?t.next_action?.label:undefined) || null
  const actor=first.node_type==='approval'?'用户':first.actor
  return [actor,first.title,focus.length>1?'另有 '+(focus.length-1)+' 步进行中或需关注':''].filter(Boolean).join(' · ')
}

type LocalLane = Exclude<Tab, 'brain'>
const progressQuestions = [
  { tab:'active', title:'整体进度如何', match:/^(整体进度如何|当前进度|任务进度|进展如何|进度怎么样|有多少在途任务)$/ },
  { tab:'attention', title:'哪些任务待处理', match:/^(哪些任务待处理|哪些需要处理|有什么待办|待处理|待办|有哪些待处理的任务)$/ },
  { tab:'running', title:'谁在执行', match:/^(谁在执行|哪些任务在执行|执行中|正在执行的任务)$/ },
  { tab:'upcoming', title:'哪些任务待执行', match:/^(哪些任务待执行|待执行|哪些任务还没开始)$/ },
  { tab:'finished', title:'哪些任务已结束', match:/^(哪些任务已结束|已结束|结束了多少任务)$/ },
] as const

function ProgressQuery({page, query, visit}:{
  page:GlobalTaskPage; query:string; visit(tab:LocalLane):void
}) {
  const [input, edit] = useState('')
  const [asked, ask] = useState('')
  const target = progressQuestions.find(q=>q.match.test(asked))?.tab
  const scope = query ? '匹配「'+query+'」的任务' : '全部未归档任务'
  const n = page.lane_counts
  const actors = target==='running' ? [...new Set(page.items.flatMap(({task})=>{
    if(!task.current_run_id || task.flow?.run_id!==task.current_run_id || task.lane==='finished') return []
    return task.flow.steps.flatMap(step=>step.node_type==='agent' && step.actor && flowFocus(step)==='active' ? [step.actor] : [])
  }))] : []
  return <form className="md-progress" onSubmit={event=>{
    event.preventDefault()
    ask(input.trim().replace(/[？?。]$/,'').trim() || '整体进度如何')
  }}>
    <input aria-label="本地进度查询" list="md-questions" maxLength={120}
      placeholder="整体进度如何？哪些任务待处理？" value={input}
      onChange={event=>{edit(event.target.value);ask('')}}/>
    <datalist id="md-questions">{progressQuestions.map(q=><option key={q.tab} value={q.title}/>)}</datalist>
    <button>查询进度</button>
    {asked && <div className="md-answer" role="status">
      {!target ? <span>仅支持进度查询，例如「谁在执行」。请先选定任务再咨询，调整分工请打开「调整任务草稿」。未执行任何变更。</span>
        : <>
          <span>{scope}{page.unavailable_ledgers>0?'（仅含可读账本）':''} · {target==='active'
            ? '在途 '+count(page,target)+' 项，待处理 '+n.attention+' 项，执行中 '+n.running+' 项，待执行 '+n.upcoming+' 项。另有 '+n.finished+' 项已结束。'
            : lanes[target]+' '+count(page,target)+' 项。'}
            {target==='running' && (actors.length
              ? '本页活跃步骤涉及'+actors.slice(0,4).join('、')+(actors.length>4?'等 '+actors.length+' 个角色。':'。')
              : '本页暂无活跃步骤的角色记录。')}
          </span>
          {count(page,target)>0 && <button type="button" onClick={()=>visit(target)}>查看{lanes[target]}　→</button>}
        </>}
    </div>}
  </form>
}

/** One authoritative page. A change of query or lane discards the cursor.
 * Returning from a task restores the search and re-reads the selected page. */
export function MindDesk({client,view,setView,open,record,apiFor,manageable,settings,drafts,roles}:Props) {
  const {tab,pages,query}=view, cursor=pages.at(-1)
  const [input,setInput]=useState(query)
  const [refresh,setRefresh]=useState(0)
  const [load,setLoad]=useState<{key:string;page?:GlobalTaskPage;error?:string}>()
  const records=tab==='brain'
  const key=JSON.stringify([tab,cursor,query,refresh])
  const currentLoad=load?.key===key?load:undefined
  const page=currentLoad?.page
  const showUsage=!!view.usage&&!records&&!view.scope
  const usage=useDeskUsage(showUsage?page:undefined,apiFor)
  const list=useRef<HTMLElement>(null)
  const restore=useRef(view.focus)
  const reset=()=>setView({tab,query,pages:[]})
  useEffect(()=>{
    const abort=new AbortController()
    let timer:ReturnType<typeof setTimeout>|undefined
    async function read() {
      try {
        const result=await client.get<GlobalTaskPage>('/v1/local-task-center',{
          projection:'view',view:records?'decisions':'tasks',records:records?'brain':undefined,
          lane:records?undefined:tab,query:query||undefined,limit:5,cursor,
        },abort.signal)
        if(abort.signal.aborted)return
        const data=result.data
        if(!hasReadableTaskIndex(data) || (records?!Array.isArray(data.records):!data.items.every(row=>
          row.task.task_id===row.task_id && !!row.task.lane && matchesTaskLane(row.task.lane,tab))))
          throw Error('unknown snapshot')
        setLoad({key,page:data})
        if(!cursor&&!view.scope)timer=setTimeout(poll,20000)
      } catch {
        if(!abort.signal.aborted)setLoad({key,error:cursor?'任务列表已变化，请返回首页重新读取。':'暂时无法读取当前记录，请刷新。'})
      }
    }
    function poll() {
      if (document.hidden) timer=setTimeout(poll,20000)
      else void read()
    }
    void read()
    return ()=>{abort.abort();clearTimeout(timer)}
  },[client,key,cursor,query,records,tab,!!view.scope])
  useEffect(()=>{
    if(!page||!restore.current)return
    const buttons=Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[data-desk-id],[data-register-key]')??[])
    const target=buttons.find(b=>(b.dataset.deskId??b.dataset.registerKey)===restore.current)??list.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    target?.focus()
    restore.current=undefined
  },[page])
  const label=(origin:TaskLedgerOrigin)=>[
    page?.workspaces.find(w=>w.id===origin.workspace_id)?.label??origin.workspace_id,
    origin.source_state==='archived'?'来源已归档':origin.source_state==='unavailable'?'来源不可用':origin.read_only?'只读':'',
  ].filter(Boolean).join(' · ')
  function visit(row:GlobalTaskRow,act:boolean,nodeRunId?:string) {
    setView({...view,focus:globalTaskKey(row)})
    open(row,act,nodeRunId)
  }
  return <section ref={list} className="mdesk" aria-label="任务监管">
    <style>{mindStyles}</style>
    <div className="mdesk-bar">
      <div><h2>任务监管</h2>
        <p>{!page?'查看执行、交接与审批':records?'仅列出有主脑审核回执的工具调用。':
          count(page,'attention')>0?'有 '+count(page,'attention')+' 项任务需要处理，选择「待处理」查看原因。':
          count(page,'active')?'当前范围内没有待处理的任务。':'当前范围内暂无在途任务。'}</p>
      </div>
      <div className="tm-actions">
        {!records&&!view.scope&&<button type="button" className="tm-primary" disabled={!page||!page.items.length}
          data-desk-id="records" onClick={()=>setView({...view,scope:{order:'latest',page:1}})}>跨任务记录与用量</button>}
        {roles&&<button onClick={roles}>配置角色</button>}
        {drafts&&<button data-desk-id="drafts" onClick={drafts}>调整任务草稿</button>}
        {page?.engine_state==='active'&&<><Supervision label="交接审批与上报"/><Supervision initialFollow label="交接委托记录"/></>}
        {settings&&<button data-desk-id="settings" onClick={settings}>审批设置</button>}
        <button onClick={()=>setRefresh(n=>n+1)}>刷新监管记录</button>
      </div>
    </div>
    {page&&!records&&!view.scope&&<BrainConsult key={key} rows={page.items.filter(row=>
      page.engine_state==='active'&&manageable(page,row.origin)&&!!row.task.current_run_id)}
      filtered={!!query} progress={<ProgressQuery page={page} query={query} visit={lane=>{
        setInput(query)
        setView({tab:lane,query,pages:[]})
        list.current?.querySelector<HTMLButtonElement>('[data-lane="'+lane+'"]')?.focus()
      }}/>}
      label={row=>label(row.origin)} current={current} open={row=>visit(row,false)}/>}
    <nav className="mdesk-nav" aria-label="任务与处理记录">
      {(Object.keys(lanes) as Tab[]).map(v=><button key={v} data-lane={v} aria-pressed={tab===v}
        onClick={()=>{setInput('');setView({tab:v,query:'',pages:[]})}}>
        {lanes[v]}{page&&!records&&v!=='brain'&&<b>{count(page,v)}</b>}
      </button>)}
    </nav>
    <form className="mdesk-search" onSubmit={e=>{e.preventDefault();setView({tab,query:input.trim(),pages:[]})}}>
      <input type="search" value={input} maxLength={500} aria-label="搜索监管记录" placeholder={records?'任务、工具或模型':'按任务名称查找'} onChange={e=>setInput(e.target.value)}/>
      <button>查找</button>{(query||input)&&<button type="button" onClick={()=>{setInput('');setView({tab,query:'',pages:[]})}}>清除</button>}
    </form>
    {!currentLoad?<p role="status">正在读取任务…</p>:!page?<p role="alert">{currentLoad.error}
      <button onClick={()=>{reset();setRefresh(n=>n+1)}}>{cursor?'返回首页':'重试'}</button></p>:<>
      {page.unavailable_ledgers>0&&<p role="alert">有 {page.unavailable_ledgers} 个账本暂不可读。当前统计仅含可读取的任务。</p>}
      {view.scope&&tab!=='brain'?<DeskReceipts key={key} apiFor={apiFor} client={client} lane={tab} query={query}
        label={row=>label(row.origin)} select={(row,id,run)=>run?open(row,false,id,run):visit(row,false,id)}
        position={view.scope} change={scope=>setView({...view,scope})}
        close={()=>{setView({...view,scope:undefined});requestAnimationFrame(()=>list.current?.querySelector<HTMLButtonElement>('[data-desk-id="records"]')?.focus())}}/>:<>
      {!records && page.items.length > 0 && <div className="md-usage-bar">
        <button type="button" aria-expanded={showUsage} onClick={()=>setView({...view,usage:!showUsage})}>
          {showUsage?'收起本页用量':'查看本页用量'}</button>
        {showUsage && <div role="status">
          <UsageFigures entry={usage?.total} summary/>
          <small>仅含本页各任务的当前运行，主脑用量已计入。
            {!!usage?.unavailable && <b>{usage.unavailable} 项暂不可读，未计入。请刷新监管记录。</b>}</small>
        </div>}
      </div>}
      {records?<RecordList key={key} kind="brain" items={page.records??[]} apiFor={r=>apiFor(r.origin.ledger_id)}
        identify={recordKey} origin={r=>label(r.origin)}
        filter={{value:view.filter,change:filter=>setView({...view,filter})}}
        onOpen={r=>{setView({...view,focus:recordKey(r)});record(r)}}/>:<>
        {page.items.map(row=>{
          const t=row.task,a=t.next_action,summary=current(row)
          const runKey=JSON.stringify([globalTaskKey(row),t.current_run_id])
          const expanded=view.expanded===runKey
          return <div key={runKey}><article className="mdesk-row">
            <div>
              <small>{label(row.origin)}　·　{taskCardStatus(t).label}{t.step_total?'　'+(t.step_done??'—')+' / '+t.step_total+' 步':''}</small>
              <h3>{t.title}</h3>
              {summary&&<p>{summary}</p>}
              {showUsage&&<UsageFigures entry={usage?.row(row)}/>}
              {t.current_run_id&&<DeskFollow key={t.current_run_id} api={apiFor(row.origin.ledger_id)} run={t.current_run_id}
                task={row.task_id} updated={page} open={id=>visit(row,false,id)}/>}
              {t.attention_reason && t.attention_reason!==summary&&<p>{t.attention_reason}</p>}
            </div>
            <div className="tm-actions">
              {a&&a.kind!=='progress'&&manageable(page,row.origin)&&<button className="tm-primary" onClick={()=>visit(row,true)}>{a.label}</button>}
              {t.current_run_id&&<button aria-expanded={expanded} onClick={()=>setView({...view,expanded:expanded?undefined:runKey})}>
                {expanded?'收起主脑记录':'主脑记录'}</button>}
              {t.current_run_id&&<RunMapButton api={apiFor(row.origin.ledger_id)} taskId={row.task_id}
                runId={t.current_run_id} inspect={id=>visit(row,false,id)}/>}
              <button data-desk-id={globalTaskKey(row)} onClick={()=>visit(row,false)}>查看任务　→</button>
            </div>
          </article>
          {expanded&&t.current_run_id&&<RunUsageChart compact journalOpen api={apiFor(row.origin.ledger_id)} taskId={row.task_id} runId={t.current_run_id} reload={refresh}/>}</div>
        })}
        {!page.items.length&&<p className="mdesk-empty">{query?'没有匹配结果，请调整关键词。':'此分类暂无任务。'}</p>}
      </>}
      <footer className="tm-row">
        <small>更新于 {new Date(page.captured_at).toLocaleTimeString('zh-CN',{hour12:false})}　查看记录不会调用模型</small>
        {(cursor||page.next_cursor)&&<div className="tm-actions">
          <button disabled={!cursor} onClick={()=>setView({query,tab,pages:pages.slice(0,-1)})}>上一页</button>
          <span>第 {pages.length+1} 页</span>
          <button disabled={!page.next_cursor} onClick={()=>setView({query,tab,pages:[...pages,page.next_cursor!]})}>下一页</button>
        </div>}
      </footer></>}
    </>}
  </section>
}
