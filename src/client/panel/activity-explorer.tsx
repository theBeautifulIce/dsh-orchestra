import { useEffect, useRef, useState } from 'react'
import { activityKinds, type ActivityKind, type ActivityPage, type ActivitySearch } from '../../core/activity-browse.ts'
import type { ActivityItem, ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction } from '../api/types.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { activityTitle } from './activity-title.ts'
import { EventDetails } from './execution-history.tsx'
import { activityStyles } from './activity-styles.ts'

export type OpenActivityTask = (id: string, trigger: HTMLButtonElement, run?: string, action?: TaskNextAction) => void
type Props = {
  api: ResourcesApi; reloadVersion: number; taskId?: string; runId?: string
  onSnapshot?: (seq: number) => void; onOpen?: OpenActivityTask
  initialCategory?: ActivityKind
}
type Search = ActivitySearch & { page: number; category: ActivityKind }
type View = { query: Search; selected?: number }
type Read = { api: ResourcesApi; key: string; items: ActivityItem[]; info?: ActivityPage; newer?: boolean; error?: boolean }
const size = 7
const initial = (category: ActivityKind = 'all'): View => ({ query: { category, page: 1 } })
const kinds = Object.keys(activityKinds) as ActivityKind[]
const time = (value: string) => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { hour12: false }) : '时间未记录'
}

function EventPageNav({ info, change }: { info: ActivityPage; change: (n: number) => void }) {
  const [input, setInput] = useState(String(info.page))
  useEffect(() => setInput(String(info.page)), [info.page])
  const jump = () => {
    const page = Math.min(info.pages, Math.max(1, Math.trunc(Number(input)) || info.page))
    setInput(String(page))
    if (page !== info.page) change(page)
  }
  return <nav aria-label="日志翻页" className="ae-actions">
    <button type="button" disabled={info.page === 1} onClick={() => change(1)}>首页</button>
    <button type="button" disabled={info.page === 1} onClick={() => change(info.page - 1)}>上一页</button>
    <input aria-label="日志页码" type="number" min={1} max={info.pages} value={input} onChange={e => setInput(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); jump() } }}/>
    <span>/ {info.pages}</span>
    <button type="button" onClick={jump}>跳转</button>
    <button type="button" disabled={info.page === info.pages} onClick={() => change(info.page + 1)}>下一页</button>
    <button type="button" disabled={info.page === info.pages} onClick={() => change(info.pages)}>末页</button>
  </nav>
}

function Entry({ item, expanded, toggle, context, open }: {
  item: ActivityItem; expanded: boolean; toggle: () => void; context?: () => void; open?: OpenActivityTask
}) {
  const facts = item.details ?? []
  const conclusion = facts.find(f => ['审核结论','业务结果','执行结果','审核主体','承接角色'].includes(f.label))
  const label = activityTitle(item.type)
  return <li data-orchestra-motion="row">
    <button type="button" className="ae-entry" data-event={item.seq} aria-expanded={expanded} onClick={toggle}>
      <span className="ae-id">E{item.seq}</span>
      <strong>{label}{label === '其他活动记录' && <span> · {item.type}</span>}{item.attention && <small>需关注</small>}</strong>
      <span className="ae-subject">{item.task_title ?? (item.run_id ? '运行记录' : '系统记录')}
        {conclusion && <span> · {conclusion.value}</span>}</span>
      <time dateTime={item.occurred_at}>{time(item.occurred_at)}</time><span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    {expanded && <div className="ae-detail">
      <div className="ae-actions">
        {open && item.task_id && <button type="button" onClick={e => open(item.task_id!, e.currentTarget, item.run_id ?? undefined,
          item.run_id && item.node_run_id ? { kind: 'progress', label: '查看步骤', run_id: item.run_id, node_run_id: item.node_run_id } : undefined)}>打开任务{item.run_id && item.node_run_id && '步骤'}</button>}
        {context && <button type="button" onClick={context}>查看前后事件</button>}
        <button type="button" onClick={toggle}>收起详情</button>
      </div>
      <EventDetails disclosure entries={[...facts, { label: '事件类型', value: item.type }, { label: '事件标识', value: item.event_id },
        ...[item.run_id, item.node_run_id, item.decision_id].flatMap((value, i) => value ? [{ label: ['运行 ID', '步骤 ID', '审批 ID'][i]!, value }] : [])]}/>
    </div>}
  </li>
}

export function ActivityExplorer(props: Props) {
  const { api, taskId, runId } = props
  const [scope, setScope] = useState({ api, taskId, runId, revision: 0 })
  if (scope.api !== api || scope.taskId !== taskId || scope.runId !== runId)
    setScope({ api, taskId, runId, revision: scope.revision + 1 })
  return <SearchView key={scope.revision} {...props}/>
}

function SearchView({ api, taskId, runId, reloadVersion, onSnapshot, onOpen, initialCategory }: Props) {
  const [view, setView] = useState<View>(() => initial(initialCategory))
  const [origin, setOrigin] = useState<View>()
  const [draft, setDraft] = useState('')
  const [read, setRead] = useState<Read>()
  const [refresh, setRefresh] = useState(0)
  const anchor = useRef<number | undefined>(undefined)
  const section = useRef<HTMLElement>(null)
  const focus = useRef<number | 'list' | null>(null)
  const { query, selected } = view
  const key = JSON.stringify([query, refresh])
  const current = read?.api === api && read.key === key ? read : undefined
  const info = current?.info
  useEffect(() => {
    const ctl = new AbortController()
    const through = query.through ?? anchor.current
    void taskDetailRead('事件日志', signal => api.listActivity({ ...query, through, run_id: runId, task_id: taskId, limit: size }, signal), ctl.signal)
      .then(({ data, as_of_seq }) => {
        if (ctl.signal.aborted) return
        if (anchor.current !== undefined && through === undefined && data.page_info?.through !== anchor.current) return
        if (!data.page_info || data.items.length > size || data.items.some(i => (runId && i.run_id !== runId) ||
          (i.task_id && taskId && i.task_id !== taskId) || i.seq > data.page_info!.through)) throw Error('无法确认日志范围')
        setRead({ api, key, items: data.items, info: data.page_info, newer: as_of_seq > data.page_info.through })
        onSnapshot?.(as_of_seq)
      }).catch(() => { if (!ctl.signal.aborted) setRead({ api, key, items: [], error: true }) })
    return () => ctl.abort()
  }, [api, taskId, runId, key, query, reloadVersion, onSnapshot])
  useEffect(() => {
    if (!current || !focus.current) return
    const button = typeof focus.current === 'number' ? section.current?.querySelector<HTMLElement>('[data-event="' + focus.current + '"]') : null
    const target = button ?? section.current?.querySelector<HTMLElement>('.ae-status')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
    focus.current = null
  }, [current, selected])
  function move(next: View, returnTo?: number) {
    focus.current = returnTo ?? 'list'
    setView(next)
  }
  function search(q: string, category: ActivityKind) {
    setOrigin(undefined)
    anchor.current = undefined
    setDraft(q)
    move({ query: { category, page: 1, query: q.trim() || undefined } })
    setRefresh(n => n + 1)
  }
  function context(seq: number) {
    setOrigin({ ...view, query: { ...query, through: info?.through }, selected: seq })
    setDraft('')
    move({ query: { category: 'all', page: 1, locate: seq, through: info?.through }, selected: seq }, seq)
  }
  function back() {
    if (!origin) return
    setDraft(origin.query.query ?? '')
    move(origin, origin.selected)
    setOrigin(undefined)
  }
  function toggle(seq: number) {
    const close = selected === seq
    if (close) focus.current = seq
    anchor.current = info?.through
    setView({ query, selected: close ? undefined : seq })
  }
  return <section className="activity-explorer" aria-label="账本活动" ref={section}>
    <style>{activityStyles}</style>
    <div className="ae-actions ae-tools">
      {origin && <button type="button" onClick={back}>‹ 返回检索结果</button>}
      <input type="search" aria-label="搜索日志" placeholder="任务名称、事件号 E987 或事件类型" maxLength={100}
        value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); search(draft, query.category) }
        }}/>
      <button type="button" className="ae-primary" onClick={() => search(draft, query.category)}>搜索</button>
      {(query.query || query.category !== 'all' || draft) && <button type="button" onClick={() => search('', 'all')}>清除筛选</button>}
      <button type="button" onClick={() => search(query.query ?? '', query.category)}>{current?.newer && '账本已更新 · '}刷新到最新</button>
    </div>
    <div className="ae-actions ae-filters" role="group" aria-label="事件分类">
      {kinds.map(kind => <button type="button" key={kind} aria-pressed={kind === query.category}
        onClick={() => search(query.query ?? '', kind)}>{activityKinds[kind]} <b>{info?.counts[kind] ?? '·'}</b></button>)}
    </div>
    <div className="ae-actions ae-head">
      <div className="ae-status" role="status" tabIndex={-1}>
        {current?.error ? '事件读取失败' : !info ? '正在查询事件…' :
          info.located === false ? '当前范围无法定位此事件' : !info.count ? '当前范围没有匹配的事件' :
            <><strong>{info.count.toLocaleString('zh-CN')}</strong> 条{query.category === 'all' ? '记录' : activityKinds[query.category]}
              {query.query && <> · “{query.query}”</>} · 第 {info.page} 页{(query.through ?? anchor.current) !== undefined && ' · 已固定阅读位置'}</>}
      </div>
      {current?.error && <button type="button" onClick={() => setRefresh(n => n + 1)}>重试本页</button>}
      {info && info.pages > 1 && <EventPageNav info={info}
        change={page => move({ query: { ...query, page, locate: undefined, through: info.through } })}/>}
    </div>
    {current && current.items.length > 0 && <ol>{current.items.map(item =>
      <Entry key={item.seq} item={item} expanded={selected === item.seq} toggle={() => toggle(item.seq)}
        context={origin ? undefined : () => context(item.seq)} open={onOpen}/>)}</ol>}
  </section>
}
