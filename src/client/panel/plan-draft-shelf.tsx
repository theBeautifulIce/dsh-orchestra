import { useEffect, useRef, useState } from 'react'
import type { TaskPlanView } from '../../service/task-plan-schema.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { PanelCommandButton } from './shell.tsx'
import { assignmentStyles } from './plan-assignment-styles.ts'

type ShelfPage = { items: TaskPlanView[]; next_cursor?: string|null; total?:number }
type ShelfProps = {
  api: ResourcesApi; refresh: number; team?:string; role?:string; disabled:boolean; selected?:string
  resume(draft:TaskPlanView):void; browse:boolean
}

export function DiscardDraft({draft,disabled,discard}:{disabled:boolean; draft:TaskPlanView; discard(draft:TaskPlanView):void}) {
  const [confirm,setConfirm]=useState(false)
  const cancel=useRef<HTMLButtonElement>(null)
  const start=useRef<HTMLButtonElement>(null)
  const touched=useRef(false)
  useEffect(()=>{
    if(touched.current)(confirm?cancel:start).current?.focus()
    touched.current=true
  },[confirm])
  return confirm?<div className="pa-line">
    <span>放弃「{draft.proposal.title}」后无法继续这份草稿。团队和已启动任务保持不变。</span>
    <button ref={cancel} className="ops-button" type="button" onClick={()=>setConfirm(false)}>保留草稿</button>
    <PanelCommandButton disabled={disabled} onClick={()=>{setConfirm(false);discard(draft)}}>确认放弃</PanelCommandButton>
  </div>:<button ref={start} type="button" className="ops-button" disabled={disabled} onClick={()=>setConfirm(true)}>放弃这份计划</button>
}

function assignedSteps(draft:TaskPlanView,role:string){
  const steps=draft.proposal.steps.flatMap((step,i)=>step.role_binding?.role_id===role?[i+1]:[])
  return steps.length>6?steps.slice(0,5).join('、')+' 等 '+steps.length+' 步':steps.join('、')
}

export function PlanDraftShelf({api,refresh,team,role,selected,disabled,resume,browse}:ShelfProps) {
  const [input,setInput]=useState('')
  const [query,setQuery]=useState('')
  const [pages,setPages]=useState<string[]>([])
  const [retry,setRetry]=useState(0)
  const [data,setData]=useState<ShelfPage>()
  const [error,setError]=useState(false)
  const [open,setOpen]=useState(!selected)
  const heading=useRef<HTMLElement>(null)
  const focus=useRef(false)
  const cursor=pages.at(-1)
  useEffect(()=>{setOpen(!selected)},[selected])
  useEffect(()=>{setPages([])},[refresh,team,role])
  useEffect(()=>{
    let current=true
    setData(undefined);setError(false)
    void api.listPlanDrafts(undefined,cursor,{limit:5,team,role,query:query||undefined})
      .then(({data})=>{
        if(!current)return
        if(role&&data.items.some(d=>!assignedSteps(d,role)))setError(true)
        else setData(data)
      })
      .catch(()=>{if(current)setError(true)})
    return ()=>{current=false}
  },[api,cursor,team,role,query,refresh,retry])
  useEffect(()=>{
    if(focus.current&&(data||error)){heading.current?.focus();focus.current=false}
  },[data,error])
  function filter(value:string) {
    focus.current=true
    setInput(value);setQuery(value.trim());setPages([]);setRetry(n=>n+1)
  }
  if(!browse&&!team&&!query&&!input&&data?.total===0)return null
  const total=data?.total??data?.items.length
  return <details open={open} className="plan-assign draft-shelf" onToggle={e=>setOpen(e.currentTarget.open)}>
    <style>{assignmentStyles}{shelfStyles}</style>
    <summary ref={heading}>{role?'使用该角色的草稿':team?'关联草稿':'未启动的计划'}{total!==undefined&&' · '+ total+' 份'}</summary>
    {role&&<small>仅查当前来源会话。打开草稿后，在「选择团队与分工」中重新分配步骤。</small>}
    <form className="pa-line" onSubmit={e=>{e.preventDefault();filter(input)}}>
      <input type="search" value={input} aria-label="搜索计划草稿" placeholder="搜索标题或原团队" maxLength={120}
        onChange={e=>setInput(e.target.value)}/>
      <button type="submit">搜索草稿</button>
      {(input||query)&&<button type="button" onClick={()=>filter('')}>清空</button>}
    </form>
    {query&&<small>当前搜索「{query}」</small>}
    {error?<p role="alert">未能读取计划。<button type="button" onClick={()=>filter(query)}>重新读取首页</button></p>:
      !data?<p role="status">正在读取未启动的计划…</p>:<>
      {!data.items.length&&<p role="status">{query||role?'没有匹配的草稿。':'当前会话没有可继续的草稿。'}可切换来源会话查看。</p>}
      <ol>{data.items.map(d=>{
        const pin=d.brief.assignment_stamp?.team
        return <li key={d.plan_id} className="pa-line">
          <div><button className="draft-title" type="button" disabled={disabled} onClick={()=>resume(d)}>{d.proposal.title}</button>
            <small>{pin?pin.name+' · v'+pin.revision:'项目分工'}　{d.proposal.steps.length} 步　{d.team_notice?'分工待更新':d.quality.ready?'待核对':'待补充'}
              </small></div>
          {role&&<small>负责步骤　{assignedSteps(d,role)}</small>}
          {d.created_at&&<time dateTime={d.created_at}>{new Date(d.created_at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</time>}
          {d.team_notice&&<small><b>{d.team_notice} · 请重新核对分工</b></small>}
        </li>
      })}</ol>
      {(cursor||data.next_cursor)&&<div className="pa-line">
        <button type="button" disabled={!cursor||disabled} onClick={()=>{focus.current=true;setPages(pages.slice(0,-1))}}>上一页</button>
        <small>第 {pages.length+1} 页{data.total!==undefined&&' / 共 '+Math.max(1,Math.ceil(data.total/5))+' 页'}</small>
        <button type="button" disabled={!data.next_cursor||disabled} onClick={()=>{focus.current=true;setPages([...pages,data.next_cursor!])}}>加载更早的计划</button>
      </div>}
    </>}
  </details>
}
const shelfStyles=`
.draft-shelf summary{font-weight:700;cursor:pointer;line-height:2}
.draft-shelf form{margin:8px 0}
.draft-shelf input{flex:1 1 140px;min-width:0;width:8rem}
@container plan-assign (max-width:280px){.draft-shelf form input{flex-basis:100%}}
.draft-shelf ol{list-style:none;padding:0;margin:0}
.draft-shelf li{padding:10px 0;border-top:1px solid var(--pa-line)}
.draft-shelf li>div:first-child{flex:1 1 175px}
@container plan-assign (max-width:390px){.draft-shelf li{gap:0!important}.draft-shelf time{font-size:11px}.draft-shelf input{flex-basis:98px}}
.draft-shelf .draft-title{border:none;border-bottom:1px solid var(--pa-line);padding:2px 0;display:block;text-align:start;font-weight:650;overflow-wrap:anywhere}
.draft-shelf time{font-size:12px;color:var(--pa-low);font-variant-numeric:tabular-nums}
.draft-shelf small{display:block;color:var(--pa-low);font-variant-numeric:tabular-nums;margin-top:4px}
.draft-shelf button:focus-visible,.draft-shelf summary:focus-visible{outline:2px solid var(--pa-ink);outline-offset:2px}
`
