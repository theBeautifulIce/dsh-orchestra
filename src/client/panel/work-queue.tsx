import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { operatorReason } from '../../core/operator-language.ts'

const actionNames={review:'待验收',decision:'待审批',rework:'待返工'} as const

export function WorkQueue({stale,decision,guard,resume,remember,tasks,identify,source,inspect,readOnly,children}:{
  stale?:boolean
  decision?:(id:string)=>ReactNode
  guard?:(go:()=>void)=>void
  resume?:string
  remember?:(key:string)=>void
  tasks:TaskSummary[]
  identify:(task:TaskSummary)=>string
  source?:(task:TaskSummary)=>string
  inspect:(task:TaskSummary,button:HTMLButtonElement,action:TaskNextAction)=>void
  readOnly?:(task:TaskSummary)=>boolean
  children:ReactNode
}){
  const [opened,show]=useState<string>()
  const returning=useRef(false)
  const back=useRef<HTMLButtonElement>(null)
  useEffect(()=>{if(opened)back.current?.focus()},[opened])
  const items=tasks.flatMap(task=>{
    const action=task.next_action
    if(!action||action.kind==='progress'||!action.run_id)return []
    return [{task,action,label:actionNames[action.kind],key:JSON.stringify([identify(task),action.run_id,action.kind,
      action.decision_id,action.request_id,action.node_run_id,action.artifact_id,action.sha256])}]
  })
  const [mode,change]=useState<'human'|'steps'>(()=>items.length?'human':'steps')
  const [selected,select]=useState(resume??'')
  const anchor=useRef(resume)
  const human=mode==='human'
  const index=Math.max(0,items.findIndex(item=>item.key===selected))
  const item=items[index]

  const shift=(by:number)=>select(items[index+by]?.key??item?.key??'')
  const locked=item&&readOnly?.(item.task)
  if(opened&&decision)return <section className="work-queue" aria-label="待办审批">
    <div><button type="button" className="ops-button" ref={back}
      onClick={()=>{returning.current=true;show(undefined)}}>返回人工待办</button></div>
    {decision(opened)}
  </section>
  return <section aria-label="队列分类" className="work-queue">
    <style>{styles}</style>
    <div className="ops-tabs" role="group" aria-label="队列类型">
      <button type="button" aria-pressed={human} onClick={()=>change('human')}>人工待办 · {items.length}</button>
      <button type="button" aria-pressed={!human} onClick={()=>change('steps')}>执行排队</button>
    </div>
    {!human?children:<>
      <small className="ops-meta">每项任务仅列首要待办，切换事项不会提交决定。</small>
      {stale&&<p role="alert">待办刷新失败，重试任务列表后再办理。</p>}
      {!item?<p role="status">本页暂无审批、验收或返工待办。</p>:
        <div className="wq-content">
          <nav aria-label="本页待办">{items.map(({key,task,label})=>
            <button type="button" key={key} aria-current={key===item.key?'true':undefined} onClick={()=>select(key)}>
              <b>{key===item.key?'▶ ':''}{label}</b><span>{task.title}</span>
              {source&&<small>{source(task)}</small>}
            </button>)}</nav>
          <div className="wq-detail">
            <header><b>{item.label}</b><span aria-live="polite">第 {index+1} / {items.length} 项</span></header>
            <h2>{item.task.title}</h2>
            {source&&<p className="ops-meta">{source(item.task)}</p>}
            {item.task.attention_reason&&<p>{operatorReason(item.task.attention_reason)}</p>}
            {locked&&<p>当前只读，可查看任务和审批记录。</p>}
            <div className="ops-actions">
              <button disabled={stale} type="button" className="ops-button ops-button--primary"
                ref={button=>{
                  if(button&&(returning.current||item.key===anchor.current)){anchor.current=undefined;returning.current=false;button.focus();button.scrollIntoView?.({block:'nearest'})}
                }}
                onClick={e=>{
                  const id=item.action.kind==='decision'&&item.action.decision_id
                  if(id&&!locked&&decision&&guard){
                    guard(()=>{select(item.key);show(id)})
                    return
                  }
                  remember?.(item.key)
                  inspect(item.task,e.currentTarget,item.action)
                }}>
                {locked?(item.action.kind==='decision'?'查看审批记录':'查看所属运行'):item.action.label}</button>
              <button type="button" className="ops-button" disabled={index===0} onClick={()=>shift(-1)}>上一项</button>
              <button type="button" className="ops-button" disabled={index+1===items.length} onClick={()=>shift(1)}>下一项</button>
            </div>
          </div>
        </div>}
    </>}
  </section>
}

const styles=`
.work-queue{min-width:0;overflow-wrap:anywhere;display:grid;gap:12px}
.work-queue .wq-content{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:16px}
.work-queue .wq-content nav{display:grid;gap:6px;align-content:start;max-height:55vh;overflow:auto}
.work-queue nav button,.work-queue .wq-detail{color:inherit;text-align:left;padding:14px;border:1px solid var(--orchestra-line,#ccc);background:var(--orchestra-surface,#fff);min-width:0}
.work-queue nav button{display:grid;gap:6px;cursor:pointer;white-space:normal;font:inherit}
[data-orchestra-style] .work-queue nav button[aria-current]{box-shadow:inset 4px 0 currentColor;border-inline-start:5px solid var(--orchestra-ink,#151515);font-weight:700}
.work-queue .wq-detail{align-self:start;padding:20px}
.work-queue .wq-detail button{white-space:normal;overflow-wrap:anywhere}
.work-queue .wq-detail header{display:flex;justify-content:space-between;gap:10px}
.work-queue .wq-detail h2{margin:12px 0}
.work-queue .wq-detail p{margin:8px 0 16px}
@container orchestra-panel (max-width:720px){
 .work-queue .wq-content{grid-template-columns:minmax(0,1fr)}
 .work-queue .wq-detail h2{margin:4px 0;font-size:1.15em}
 .work-queue .wq-detail p{margin:3px 0 5px}
 .work-queue .wq-detail{grid-row:1;padding:12px}
 .work-queue .wq-content nav{max-height:35vh}
}
`
