import { useState } from 'react'
import { workLanes, type RunWork, type WorkLane } from '../../core/run-trace.ts'

export function WorkQueue({work,open,busy,onShow,jump}:{
  work:RunWork; open:boolean; busy:boolean; onShow:(lane?:WorkLane,page?:number)=>void; jump:(id:string)=>void
}){
  const {lane,counts,items,page,pages}=work
  const first=items[0]
  const lanes=(Object.keys(workLanes) as WorkLane[]).filter(key=>counts[key]||open&&key===lane)
  return <section className="rt-work" aria-label="执行与排队">
    <div className="rt-line rt-work-title">
      <strong>执行与排队</strong>
      {lanes.map(key=><button className="rt-lane" key={key} type="button" disabled={busy} aria-pressed={open&&key===lane}
        onClick={()=>onShow(open&&key===lane?undefined:key)}>{workLanes[key]} <b>{counts[key]}</b></button>)}
      {!open && first && <span className="rt-hint">{first.actor} · 第 {first.step} 步 {first.title}</span>}
      <button type="button" disabled={busy} className="rt-link rt-toggle" aria-expanded={open}
        onClick={()=>onShow(open?undefined:lane)}>{open?'收起队列':'查看队列'}</button>
    </div>
    {open&&<>
      {lane==='pending'&&<p>{!work.live?'当前入口无法核实实时排队情况。':''}包含等待前置或尚未取得名额的步骤，点击可查看依赖。</p>}
      {lane==='role'&&<p>上次派发时角色不可用，下一次派发会重新核对。</p>}
      {lane==='capacity'&&<p>已进入调度队列，取得执行名额后仍需核对权限。按步骤顺序列出。</p>}
      {!items.length && <p role="status">该组步骤已更新，当前没有{workLanes[lane]}的步骤。</p>}
      <div className="rt-line rt-jobs">
        {items.map(item=><button className="rt-job" data-job={item.id} type="button" key={item.id} disabled={busy} onClick={()=>jump(item.id)}>
          <span>第 {item.step} 步</span><b>{item.title}</b><strong>{item.actor}</strong>
          <span>{item.status==='verifying'?'核验中':workLanes[lane]} ›</span>
        </button>)}
      </div>
      {pages>1&&<div className="rt-line rt-work-pager">
        <button type="button" disabled={busy||page===1} onClick={()=>onShow(lane,page-1)}>上一页</button>
        <span>第 {page} / {pages} 页</span>
        <button type="button" disabled={busy||page===pages} onClick={()=>onShow(lane,page+1)}>下一页</button>
        {pages>3&&<PageJump key={lane+page} pages={pages} busy={busy} jump={n=>onShow(lane,n)}/>}
      </div>}
    </>}
  </section>
}

function PageJump({pages,busy,jump}:{pages:number;busy:boolean;jump:(page:number)=>void}){
  const [value,setValue]=useState('')
  const valid=/^[1-9]\d*$/.test(value)&&Number(value)<=pages
  return <span className="rt-line">
    <input aria-label="队列页码" inputMode="numeric" maxLength={4} value={value} placeholder="页码"
      onChange={e=>setValue(e.target.value)} onKeyDown={e=>{
        if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();if(valid&&!busy)jump(Number(value))}
      }}/>
    <button type="button" className="rt-jump" disabled={!valid||busy} onClick={()=>jump(Number(value))}>跳转</button>
  </span>
}
