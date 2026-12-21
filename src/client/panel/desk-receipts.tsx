import { DeskTimeline, type TimelinePosition } from './desk-timeline.tsx'
import { useEffect, useRef, useState } from 'react'
import { globalTaskKey, type GlobalTaskRow } from '../../core/local-task-center.ts'
import type { TaskLaneFilter } from '../../core/task-workspace.ts'
import type { ApiClient } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { deskScope, type DeskScope } from './desk-scope.ts'
import { RunUsageChart } from './run-usage.tsx'
import { RunMapButton } from './run-map.tsx'
import { actionLabels, outcome } from './brain-journal.tsx'

export type ScopePosition={order:'latest'|'brain'|'total';page:number;selected?:string;timeline?:TimelinePosition}
type Props={
  client:ApiClient; apiFor:(id:string)=>ResourcesApi; lane:TaskLaneFilter; query:string
  label:(row:GlobalTaskRow)=>string; select:(row:GlobalTaskRow,node?:string,run?:string)=>void
  position:ScopePosition; change:(p:ScopePosition)=>void; close:()=>void
}
const quantity=(n?:number|null,partial=false)=>n==null?'未回传':(partial?'≥\u00a0':'')+n.toLocaleString('zh-CN')
const size=5
export function DeskReceipts({client,apiFor,lane,query,label,select,position,change,close}:Props){
  const [revision,reload]=useState(0)
  const [completed,report]=useState(0)
  const [result,finish]=useState<DeskScope|'failed'>()
  const title=useRef<HTMLHeadingElement>(null)
  const detail=useRef<HTMLButtonElement>(null)
  const trigger=useRef<HTMLButtonElement|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    finish(undefined);report(0)
    title.current?.focus()
    void deskScope(client,apiFor,lane,query,abort.signal,report).then(value=>{
      if(!abort.signal.aborted)finish(value)
    }).catch(()=>{if(!abort.signal.aborted)finish('failed')})
    return ()=>abort.abort()
  },[client,apiFor,lane,query,revision])
  const data=result==='failed'?undefined:result
  const {order,selected}=position
  const rows=data?[...data.items]:[]
  const score=(item:typeof rows[number])=>order==='latest'?Date.parse(item.journal?.items[0]?.at??'')||-1:
    (order==='brain'?item.usage?.brain:item.usage?.tokens)??-1
  rows.sort((a,b)=>score(b)-score(a))
  const pages=Math.max(1,Math.ceil(rows.length/size))
  const page=Math.min(position.page,pages)
  const visible=rows.slice((page-1)*size,page*size)
  const chosen=selected?rows.find(i=>key(i.row)===selected)?.row:undefined
  function key(row:GlobalTaskRow){return JSON.stringify([globalTaskKey(row),row.task.current_run_id])}
  useEffect(()=>{
    if(selected)detail.current?.focus()
    else if(trigger.current){
      if(trigger.current.isConnected)trigger.current.focus()
      else title.current?.focus()
      trigger.current=null
    }
  },[selected,data])
  const missing=data&&[
    data.unavailable&&data.unavailable+' 个来源不可读',
    data.unreadable&&data.unreadable+' 项读取失败',
    data.idle&&data.idle+' 项暂无运行',
    data.total.partial&&data.items.some(item=>item.usage?.partial)&&'部分用量未回传',
  ].filter(Boolean).join('，')
  return <section className="ds-scope" aria-label="监管范围核算">
    <div className="tm-row"><h3 tabIndex={-1} ref={title}>主脑处理记录与用量</h3>
      <div className="tm-actions">
        {result&&<button onClick={()=>reload(n=>n+1)}>重新核对</button>}
        <button onClick={close}>{result?'返回监管列表':'取消核对'}</button>
      </div>
    </div>
    {!result?<p role="status">正在核对当前筛选范围 · 已读取 {completed} 项任务</p>:!data?
      <p role="alert">任务范围有变或读取失败，请重新核对。</p>:<>
      <div className="ds-stats">
        <span>筛选范围 <b>{rows.length} 项任务</b></span>
        <span>任务总用量（Token）<b>{quantity(data.total.tokens,!!missing)}</b></span>
        <span>主脑用量（Token）<b>{quantity(data.total.brain,!!missing)}</b></span>
      </div>
      <small>仅统计各任务当前运行，任务总用量已含主脑。按次读取，未计入历史运行及独立团队操作。</small>
      {missing&&<p role="status">统计不完整 · {missing}。</p>}
      {position.timeline?<DeskTimeline data={data} view={position.timeline} label={label} apiFor={apiFor}
        change={timeline=>change({order,page,timeline})} visit={(row,run,node)=>select(row,node,run)}
        close={()=>{change({order,page});requestAnimationFrame(()=>title.current?.parentElement?.parentElement?.querySelector<HTMLButtonElement>('[data-time]')?.focus())}}/>:<>
      <div hidden={!!selected}>
        <div className="tm-row"><h3>每项任务的最近处理</h3>
          <button type="button" data-time="" onClick={()=>change({order,page,timeline:{history:false,page:1,filter:''}})}>按时间查看全部动作</button>
          <select aria-label="处理记录排序" value={order} onChange={e=>change({order:e.target.value as ScopePosition['order'],page:1})}>
            <option value="latest">最近处理优先</option><option value="brain">主脑用量降序</option><option value="total">任务用量降序</option>
          </select>
        </div>
        {visible.map(({row,usage,journal})=>{
          const action=journal?.items[0]
          return <article className="mdesk-row" key={key(row)}>
            <div><small>{label(row)}{action&&' · '+new Date(action.at).toLocaleString('zh-CN',{hour12:false})}</small>
              <h3>{row.task.title}</h3>
              {action?<><p><b>{actionLabels[action.kind]}</b>　{outcome(action)}</p><p>{action.basis}</p>{action.node_run_id&&<button type="button" onClick={()=>select(row,action.node_run_id)}>定位关联步骤</button>}</>:
                <p>{!row.task.current_run_id?'尚未运行':!journal?'处理记录暂不可读':'当前运行暂无主脑回执'}</p>}
              {usage&&<small>用量（Token） · 任务 {quantity(usage.tokens,usage.partial)}　主脑 {quantity(usage.brain,usage.partial)}</small>}
            </div>
            <div className="tm-actions">
              {row.task.current_run_id&&<button onClick={e=>{trigger.current=e.currentTarget;change({order,page,selected:key(row)})}}>处理明细与用量</button>}
              <button onClick={()=>select(row)}>查看任务</button>
            </div>
          </article>
        })}
        {pages>1&&<div className="tm-actions">
          <button disabled={page===1} onClick={()=>change({order,page:page-1})}>上一组</button>
          <span>{page} / {pages}</span>
          <button disabled={page===pages} onClick={()=>change({order,page:page+1})}>下一组</button>
        </div>}
      </div>
      {selected&&<>
        <div className="tm-row"><button ref={detail} onClick={()=>change({order,page})}>‹ 返回处理记录</button>
          {chosen?.task.current_run_id&&<RunMapButton api={apiFor(chosen.origin.ledger_id)} taskId={chosen.task_id} runId={chosen.task.current_run_id}
            label="完整依赖全图" inspect={id=>select(chosen,id)}/>}</div>
        {!chosen?.task.current_run_id?<p role="alert">原任务或运行已不在当前范围。</p>:<>
          <h3>{chosen.task.title} · {label(chosen)}</h3>
          <RunUsageChart journalOpen api={apiFor(chosen.origin.ledger_id)} taskId={chosen.task_id} runId={chosen.task.current_run_id} reload={revision}/>
        </>}
      </>}
      </>}
    </>}
  </section>
}
