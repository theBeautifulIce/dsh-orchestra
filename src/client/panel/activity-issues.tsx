import { useRef } from 'react'
import type { ActivityPage } from '../../core/activity-browse.ts'
import type { ActivityItem } from '../api/resources.ts'
import type { OpenActivityTask } from './activity-explorer.tsx'
import { activityTitle } from './activity-title.ts'
import { EventDetails } from './execution-history.tsx'

function issueTitle(type:string){
  const title=activityTitle(type)
  return title==='其他活动记录'?title+' · '+type:title
}

const labels = { decision:'审批', step:'执行步骤', event:'独立事件', rework:'返工', collaboration:'协作' }
export function ActivityIssues({items, info, selected, select, stepsOnly, open, related, context, approve}: {
  items: ActivityItem[]; info: ActivityPage; selected?: number; select:(seq:number)=>void
  stepsOnly?: boolean; open?: OpenActivityTask; related: (seq:number)=>void; context:(seq:number)=>void
  approve?: (id:string, trigger:HTMLButtonElement)=>void
}) {
  const reader = useRef<HTMLElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const index = Math.max(0, items.findIndex(i=>i.seq===selected))
  const item = items[index]!
  const group = info.groups![item.seq]!
  const facts = item.details ?? []
  const step = item.node_run_id, run = item.run_id
  function move(i:number, focusList=false) {
    const next=items[i]
    if (!next) return
    select(next.seq)
    if (reader.current) reader.current.scrollTop=0
    if (focusList) list.current?.querySelector<HTMLElement>('[data-event="'+next.seq+'"]')?.focus()
  }
  return <div className="ae-pair" onKeyDown={e=>{
    if (e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!['ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault()
    move(index+(e.key==='ArrowUp'?-1:1),list.current?.contains(e.target as Node))
  }}>
    <ol ref={list} aria-label="事项列表">{items.map((entry,i)=>{
      const row=info.groups![entry.seq]!
      return <li key={entry.seq}>
        <button type="button" className="ae-choice" aria-pressed={index===i} data-event={entry.seq}
          onClick={()=>{
            move(i)
            if (reader.current && list.current && reader.current.offsetTop<list.current.offsetTop)
              reader.current.focus()
          }}>
          <strong>{issueTitle(entry.type)}</strong><b>{row.pending?'待审批':labels[row.kind]}</b>
          <span>{entry.task_title??(entry.run_id?'运行记录':'系统记录')}</span><small>{row.total} 条</small>
        </button>
      </li>
    })}</ol>
    <article className="ae-reader" ref={reader} tabIndex={-1} aria-label="事项详情">
      <div className="ae-actions">
        <span>本页 {index+1} / {items.length}</span>
        <button type="button" disabled={!index} onClick={()=>move(index-1)}>上一项</button>
        <button type="button" disabled={index===items.length-1} onClick={()=>move(index+1)}>下一项</button>
      </div>
      <div aria-live="polite">
        <h2>{issueTitle(item.type)}</h2>
        <p>{item.task_title ?? (run?'运行记录':'系统记录')}</p>
        <p>匹配 {group.total} 条 · {group.first!==item.seq&&<>最早 E{group.first} · </>}最新 E{item.seq}</p>
        <time dateTime={item.occurred_at}>{new Date(item.occurred_at).toLocaleString('zh-CN',{hour12:false})}</time>
      </div>
      <div className="ae-actions">
        {!!group.pending&&item.decision_id&&approve&&<button type="button" className="ae-primary"
          onClick={e=>{select(item.seq);approve(item.decision_id!,e.currentTarget)}}>查看审批</button>}
        {open&&(!stepsOnly||run&&step)&&item.task_id&&<button type="button" onClick={e=>{select(item.seq);open(item.task_id!,e.currentTarget,run??undefined,
          run&&step?{kind:'progress',label:'查看步骤',run_id:run,node_run_id:step}:undefined)}}>
          {run&&step?'查看执行步骤':'打开任务'}</button>}
        {group.kind!=='event'&&<button type="button" onClick={()=>related(item.seq)}>查看完整经过</button>}
        <button type="button" onClick={()=>context(item.seq)}>查看前后事件</button>
      </div>
      <EventDetails key={item.seq} disclosure entries={[...facts,{label:'事件类型',value:item.type},{label:'事件标识',value:item.event_id}]}/>
    </article>
  </div>
}
