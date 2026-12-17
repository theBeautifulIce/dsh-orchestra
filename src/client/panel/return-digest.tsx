import {useState} from 'react'
import type {ReturnDigest} from '../../core/run-trace.ts'
import {activityTitle} from './activity-title.ts'

const key=(scope:string)=>'dsh-orchestra:read-position:'+scope
export function savedCursor(scope:string) {
  try {
    const value=window.localStorage.getItem(key(scope))
    return value && /^(0|[1-9][0-9]{0,15})\.[0-9a-f]{64}$/.test(value)?value:undefined
  } catch { return undefined }
}

export function ReturnSummary({digest:d,busy,jump,refresh}:{digest:ReturnDigest;busy:boolean;jump(id:string):void;refresh():void}) {
  const [failed,setFailed]=useState(false)
  function mark() {
    try {
      window.localStorage.setItem(key(d.scope),d.cursor)
      setFailed(false)
      refresh()
    } catch {setFailed(true)}
  }
  const changed=d.state==='changed'
  const current=d.state==='current'
  const title=changed?'上次标记后新增 '+d.total+' 条动态':current?'上次标记后暂无新动态':
    d.state==='reset'?'原阅读位置已失效，已重新读取本次运行':'本次运行 · '+d.total+' 条动态'
  return <section className="rt-digest" aria-label="运行动态">
    <div className="rt-line">
      <strong role="status">{title}</strong>
      {!current&&<span>{[d.reviews&&'审批 '+d.reviews,d.rework&&'返工 '+d.rework,d.outputs&&'原件 +'+d.outputs].filter(Boolean).join('  ·  ')}</span>}
      {!current&&<button type="button" disabled={busy} onClick={mark}>标记为已读</button>}
    </div>
    {failed&&<p role="alert">此窗口无法保存阅读位置。允许本地存储后可重试。</p>}
    {!!d.recent.length&&<details key={d.state} open={changed}>
      <summary>最近 {d.recent.length} 条动态</summary>
      {d.recent.map((e,i)=>{
        const at=new Date(e.at)
        return <div className="rt-line" key={i}>
          <time dateTime={e.at}>{Number.isFinite(at.getTime())?at.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'时间未知'}</time>
          <b>{activityTitle(e.type)}</b>
          {e.id&&<button className="rt-link" type="button" onClick={()=>jump(e.id!)}>第 {e.step} 步 · {e.title}　{e.actor} ›</button>}
        </div>
      })}
    </details>}
  </section>
}
