import { useEffect, useRef, useState } from 'react'
import type { GlobalTaskRow } from '../../core/local-task-center.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { actionLabels, outcome } from './brain-journal.tsx'
import { readDeskHistory, type DeskHistory } from './desk-history.ts'
import type { DeskScope } from './desk-scope.ts'
import { RunMapButton } from './run-map.tsx'

export type TimelinePosition={history:boolean;page:number;filter:string;focus?:string}
type Props={
  data:DeskScope;apiFor:(id:string)=>ResourcesApi;label:(row:GlobalTaskRow)=>string
  view:TimelinePosition;change:(view:TimelinePosition)=>void;close:()=>void
  visit:(row:GlobalTaskRow,run:string,node?:string)=>void
}
export function DeskTimeline({data,apiFor,label,view,change,close,visit}:Props){
  const {history,page,filter}=view
  const [count,progress]=useState(0)
  const [snapshot,set]=useState<{history:boolean;data:DeskScope;value:DeskHistory|'error'}>()
  const root=useRef<HTMLElement>(null)
  const position=useRef(view.focus)
  const record=snapshot?.history===history&&snapshot.data===data?snapshot.value:undefined
  useEffect(()=>{
    const controller=new AbortController()
    progress(0)
    set(undefined)
    void readDeskHistory(data,apiFor,history,controller.signal,progress).then(value=>{
      if(!controller.signal.aborted)set({history,data,value})
    }).catch(()=>{if(!controller.signal.aborted)set({history,data,value:'error'})})
    return ()=>controller.abort()
  },[data,apiFor,history])
  useEffect(()=>{
    if(!record)return
    const button=Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[data-journal]')??[])
      .find(b=>b.dataset.journal===position.current)
    if(button)button.focus()
    else root.current?.focus()
    position.current=undefined
  },[record,page])
  const valid=record&&record!=='error'?record:undefined
  const rows=valid?.actions.filter(({action:a})=>!filter||filter===a.kind||filter==='human'&&(a.escalation||a.resolution))??[]
  const pages=Math.max(1,Math.ceil(rows.length/5)),n=Math.min(page,pages)
  return <section ref={root} tabIndex={-1} aria-label="主脑时间线" className="ds-scope">
    <div className="tm-row">
      <h3>主脑处理时间线</h3>
      <div className="tm-actions">
        <button type="button" aria-pressed={history} onClick={()=>change({history:!history,page:1,filter})}>
          {history?'仅看当前运行':'包含历史运行'}</button>
        <select aria-label="筛选主脑动作" value={filter} onChange={e=>change({history,page:1,filter:e.target.value})}>
          <option value="">全部动作</option>
          <option value="human">上报与决定</option>
          {Object.entries(actionLabels).map(([k,v])=><option value={k} key={k}>{v}</option>)}
        </select>
        <button type="button" onClick={close}>返回任务汇总</button>
      </div>
    </div>
    {!record?<p role="status">已读取 {count} 次运行，可随时返回汇总。</p>:!valid?
      <p role="alert">处理记录暂不可用，请重新核对。</p>:<>
      <small>{history?'当前与历史运行':'当前运行'} · 已读 {valid.runs} 次运行 · 匹配 {rows.length} 条，按发生时间倒序。仅含任务回执，团队和角色调整单独留档。</small>
      {!!(valid.skipped||valid.limited||data.unavailable)&&<p role="alert">部分记录未列出。{valid.limited?'本次查询达到上限，请缩小范围。':'请核对来源或刷新后重试。'}</p>}
      {!rows.length&&<p>当前范围没有匹配的处理记录。</p>}
      {rows.slice((n-1)*5,n*5).map(({action:a,row,run,key})=>{
        const open=(id?:string)=>{
          change({...view,focus:key})
          visit(row,run,id)
        }
        return <article key={key} className="mdesk-row">
          <div>
            <small>{new Date(a.at).toLocaleString('zh-CN',{hour12:false})} · {label(row)} · {row.task.current_run_id===run?'当前':'历史'}运行 {run}</small>
            <h3>{row.task.title} · {actionLabels[a.kind]}</h3>
            <p><b>{outcome(a)}</b>{a.step&&'　'+(a.number?'第 '+a.number+' 步 · ':'')+a.step}{a.actor&&' · '+a.actor}</p>
            <p>{a.tool&&<><b>工具 · {a.tool}</b>　</>}{a.basis}</p>
          </div>
          <div className="tm-actions">
            <button type="button" data-journal={key} onClick={()=>open(a.node_run_id)}>{a.node_run_id?'定位关联步骤':'查看该次运行'}</button>
            <RunMapButton api={apiFor(row.origin.ledger_id)} taskId={row.task_id} runId={run} selected={a.node_run_id}
              label="完整依赖全图" inspect={id=>open(id)}/>
          </div>
        </article>
      })}
      {pages>1&&<div className="tm-actions">
        <button type="button" disabled={n===1} onClick={()=>change({history,page:n-1,filter})}>上一组</button>
        <span>{n} / {pages}</span>
        <button type="button" disabled={n===pages} onClick={()=>change({history,page:n+1,filter})}>下一组</button>
      </div>}
    </>}
  </section>
}
