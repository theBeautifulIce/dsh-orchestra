import { useEffect, useState, useRef, type ReactNode } from 'react'
import type { ActivityItem, ResourcesApi } from '../api/resources.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { ActivityExplorer, type OpenActivityTask } from './activity-explorer.tsx'
import { activityTitle } from './activity-title.ts'
export { activityTitle } from './activity-title.ts'

type Props = { api: ResourcesApi; reloadVersion: number; onSnapshot: (seq: number) => void; onOpen?: OpenActivityTask; decision?: (id:string)=>ReactNode }
export function ActivityScreen({decision,...props}: Props) {
  const [target,setTarget]=useState<{id:string;api:ResourcesApi;trigger:HTMLButtonElement}>()
  const back=useRef<HTMLButtonElement>(null)
  const active=target?.api===props.api&&decision?target:undefined
  useEffect(()=>{
    if(active)back.current?.focus()
    else if(target)setTarget(undefined)
  },[active,target])
  return <section aria-labelledby="activity-title" className="ops-page">
    {active&&<><button type="button" className="ops-button" ref={back} onClick={()=>{
      setTarget(undefined)
      requestAnimationFrame(()=>active.trigger.isConnected?active.trigger.focus():document.getElementById('activity-title')?.focus())
    }}>‹ 返回日志事项</button>{decision?.(active.id)}</>}
    <div hidden={!!active}>
    <header className="ops-page-header"><div><h1 data-orchestra-motion="title" tabIndex={-1} id="activity-title">事件日志</h1>
      <p className="ops-meta">按任务或事件号追溯处理过程。「需关注」也包含已处理的历史事件。</p>
    </div></header>
    <ActivityExplorer grouped {...props} onApprove={decision?(id,trigger)=>setTarget({id,trigger,api:props.api}):undefined}/></div>
  </section>
}

export function ActivityList({ api, reloadVersion }: { api: ResourcesApi; reloadVersion: number; compact: true }) {
  const [items, setItems] = useState<ActivityItem[]>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const ctl = new AbortController()
    setFailed(false)
    void api.listActivity({ limit: 5 }, ctl.signal).then(({ data }) => {
      if (!ctl.signal.aborted) setItems(data.items)
    }).catch(() => { if (!ctl.signal.aborted) setFailed(true) })
    return () => ctl.abort()
  }, [api, retry, reloadVersion])
  return <section aria-label="账本活动" style={{ display: 'grid', gap: 9 }}>
    {failed ? <p role="alert" data-orchestra-motion="notice">活动记录读取失败。 <button type="button" className="ops-button" onClick={() => setRetry(value => value + 1)}>重试</button></p>
      : !items ? <p role="status" style={muted}>正在读取活动…</p> : !items.length ? <p style={muted}>当前没有活动记录。</p>
      : <ol style={timeline}>{items.map(event => <li key={event.seq} data-orchestra-motion="row" style={row}>
        <strong>{activityTitle(event.type)}</strong>
        <time dateTime={event.occurred_at} style={muted}>{new Date(event.occurred_at).toLocaleString()}</time>
      </li>)}</ol>}
  </section>
}

const muted = { color: COLOR.inkMuted, fontSize: FONT_PX.helper, margin: '4px 0' }
const timeline = { display: 'grid', gap: 0, padding: 0, margin: 0, listStyle: 'none', border: `1px solid ${COLOR.line}`, borderRadius: 12, background: COLOR.surface, overflow: 'hidden' } as const
const row = { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, padding: '16px 20px', borderBottom: `1px solid ${COLOR.line}`, overflowWrap: 'anywhere', minWidth: 0 } as const
