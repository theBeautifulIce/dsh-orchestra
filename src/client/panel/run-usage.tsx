import { recordedUsage } from './usage-totals.ts'
import { BrainLog } from './brain-journal.tsx'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { usageSort, usagePageSize, usageCallPage, type RunUsage, type UsageRow, type UsageQuery } from '../../core/run-usage.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { metricStyles, ModelCall, Time, Tokens } from './role-metrics.tsx'
import { usageStyles } from './run-usage-styles.ts'

const missing = { measured: '未回传', queued: '未开始', pending: '待回传', unreported: '未回传', system: '无需调用', skipped: '未选中', cancelled: '已取消' }
const fmt = (n: number | null) => n === null ? '未回传' : n.toLocaleString('zh-CN')
type Props = { journalOpen?:boolean; compact?:boolean; api: ResourcesApi; taskId: string; runId: string; reload: number }
type Selection = Pick<UsageQuery, 'detail' | 'attempt' | 'call_page' | 'operation'>

function Track({ row, time, calls, peak }: { row: UsageRow; time?: boolean; calls?: boolean; peak: number }) {
  const value = calls ? row.calls : time ? row.elapsed : row.tokens
  const partial = calls ? row.calls_partial : time ? row.elapsed_partial : row.token_partial
  return <span className={'ru-track' + (time ? ' ru-duration' : '')}>
    <span className="ru-unit">{calls ? '调用' : time ? '耗时' : 'Token'}</span>
    <span className="ru-rail" aria-hidden="true" data-peak={value!==null&&value>0&&value===peak}>{value !== null && value > 0 && peak > 0 && <i style={{ width: value / peak * 100 + '%' }} />}</span>
    <span className="ru-value">{value === null ? <small>{missing[row.state]}</small> :
      <>{time ? <Time value={value}/> : fmt(value)}{calls && ' 次'}{partial && <small> · 部分</small>}</>}</span>
  </span>
}

function Execution({ row, detail, select }: { row: UsageRow; detail: RunUsage['detail']; select: (q: Selection) => void }) {
  if (!detail) return <p>{row.attempts ? '执行记录已变化，请重新选择。' : missing[row.state]}</p>
  const { attempt: a, call_page, available_calls } = detail
  const pages = Math.ceil(available_calls / usageCallPage)
  const change = (p: number) => select({ detail: row.id, attempt: a.attempt, call_page: p, operation:detail.operation })
  return <div className="ru-detail">
    <div className="ru-line"><strong>{row.title}</strong><span>{row.actor}</span>
      {row.attempts > 1 && <button type="button" disabled={!detail.previous} onClick={() => select({ detail: row.id, attempt: detail.previous })}>上次执行</button>}
      <span>第 {a.attempt} 次执行</span>
      {row.attempts > 1 && <button type="button" disabled={!detail.next} onClick={() => select({ detail: row.id, attempt: detail.next })}>下次执行</button>}
      <span>{operatorStatus(a.status)}</span><strong>{fmt(a.tokens.total_tokens)} Token</strong>
      <span>耗时 <Time value={a.elapsed_ms}/></span>
    </div>
    {a.usage_state !== 'reported' && <p>{a.usage_state === 'partial' ? '仅统计已回传的用量。' : '本次执行尚无用量回执。'}</p>}
    <Tokens tokens={a.tokens}/>
    {detail.attempts && detail.attempts.length>1 && <div className="ru-attempts" aria-label="逐次执行">
      {detail.attempts.map(entry=><button type="button" key={entry.attempt} aria-pressed={entry.attempt===a.attempt}
        onClick={()=>select({detail:row.id,attempt:entry.attempt})}>
        <b>第 {entry.attempt} 次</b>　{operatorStatus(entry.status)}　{fmt(entry.total)} Token　<Time value={entry.elapsed_ms}/>
      </button>)}
    </div>}
    <label>模型调用　<select aria-label="筛选调用" value={detail.operation??''}
      onChange={e=>select({detail:row.id,attempt:a.attempt,operation:(e.target.value||undefined) as UsageQuery['operation']})}>
      <option value="">全部操作</option><option value="execution">任务执行</option>
      <option value="compaction">上下文压缩</option><option value="other">辅助调用</option>
      <option value="tools">含工具定义或结果</option>
    </select></label>
    {detail.operation && !a.calls.length && <p>已记录的调用中没有匹配项。</p>}
    {detail.operation==='tools' && <p>展开调用查看工具输入估算。估算不加入实际用量。</p>}
    {a.calls.map((call, i) => <ModelCall key={a.attempt + '/' + call.call_id} call={call} index={detail.indices?.[i] ?? i + (call_page - 1) * usageCallPage}/>)}
    {a.omitted_calls > 0 && <p>另有 {a.omitted_calls} 次调用仅保留汇总。</p>}
    {pages > 1 && <div className="ru-line"><button type="button" disabled={call_page === 1} onClick={() => change(call_page - 1)}>上一组调用</button>
      {call_page} / {pages}<button type="button" disabled={call_page === pages} onClick={() => change(call_page + 1)}>下一组调用</button></div>}
  </div>
}

function Pages({ size, value, count, change }: { size:number; value: number; count: number; change: (page: number) => void }) {
  const pages = Math.ceil(count / size)
  const [input, setInput] = useState(String(value))
  useEffect(() => setInput(String(value)), [value])
  function submit() {
    const next = Math.max(1, Math.min(pages, Math.trunc(Number(input)) || value))
    setInput(String(next))
    if (next !== value) change(next)
  }
  return <div className="ru-line ru-pages">
    <span>{(value - 1) * size + 1}–{Math.min(value * size, count)} / {count}</span>
    <select aria-label="用量范围" value={value} onChange={e=>change(Number(e.target.value))}>
      {Array.from({length:pages},(_,i)=><option key={i} value={i+1}>{i*size+1}–{Math.min(count,(i+1)*size)}</option>)}
    </select>
    <button type="button" aria-label="用量上一页" disabled={value === 1} onClick={() => change(value - 1)}>‹</button>
    <input aria-label="用量页码" type="number" min={1} max={pages} value={input} onChange={e => setInput(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}/>
    <span>/ {pages}</span><button type="button" onClick={submit}>跳转</button>
    <button type="button" aria-label="用量下一页" disabled={value >= pages} onClick={() => change(value + 1)}>›</button>
  </div>
}

/** Mounted per selected run. Background refresh never cancels an interactive read. */
export function RunUsageChart({ journalOpen=false, compact=false, api, taskId, runId, reload }: Props) {
  const [query, setQuery] = useState<UsageQuery>({ run_id: runId, group: 'steps', order: 'sequence', page: 1 })
  const [result, setResult] = useState<{ api: ResourcesApi; data?: RunUsage; error?: string; query: UsageQuery }>()
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(reload)
  const [highlight,mark]=useState<string>()
  const [fullOpen,setFullOpen]=useState(true)
  const [compactOpen,setCompactOpen]=useState(false)
  const open=compact?compactOpen:fullOpen, setOpen=compact?setCompactOpen:setFullOpen
  const id = useId()
  const root = useRef<HTMLElement>(null)
  const roleOrigin = useRef<{ size:number; page: number; index: number; order: UsageQuery['order'] } | undefined>(undefined)
  const focus = useRef<string | null>(null)
  const view = result?.api === api ? result : undefined
  const data = view?.data
  const size = data?.size ?? usagePageSize
  const changing = Boolean(data && (view?.query.size !== query.size || data.group !== query.group || data.order !== query.order || view?.query.role !== query.role || view?.query.page !== query.page))
  useEffect(() => { if (!loading && (open || data?.brain) && version !== reload) setVersion(reload) }, [reload, version, loading, open, data?.brain])
  useEffect(() => {
    const abort = new AbortController()
    setLoading(true)
    void taskDetailRead('执行统计', signal => api.runUsage(query, signal), abort.signal).then(({ data: d }) => {
      if (abort.signal.aborted) return
      if (d.run_id !== runId || d.task_id !== taskId || d.order !== query.order || d.group !== query.group ||
        !Array.isArray(d.items) || !d.total || (d.detail && (d.detail.id !== query.detail || d.detail.attempt.run_id !== runId ||
          !d.items.some(r => r.id === d.detail!.id && r.node_id === d.detail!.attempt.node_id)))) throw Error('用量与所选运行不匹配')
      setResult({ api, data: d, query })
    }).catch(() => { if (!abort.signal.aborted) setResult({ api, query, error: '无法核对本次执行统计' }) })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [api, taskId, runId, query, version])
  useEffect(() => {
    if (!loading && !changing && focus.current) {
      const target = root.current?.querySelector<HTMLElement>(focus.current)
      mark(target?.dataset.usageId)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView?.({ block: 'nearest' })
      focus.current = null
    }
  }, [loading, data, changing])
  useEffect(()=>{
    if(!root.current || typeof ResizeObserver==='undefined')return
    const observer = new ResizeObserver(entries=>{
      const width=entries[0]?.contentRect.width
      if(!width)return
      const next=width<566?4:width<1050?8:12
      setQuery(q=>{
        if(q.size===next||q.detail)return q
        return {...q,size:next,page:1+Math.floor((q.page-1)*(q.size??usagePageSize)/next)}
      })
    })
    observer.observe(root.current)
    return ()=>observer.disconnect()
  },[query.detail,query.role])
  const base = { run_id: runId, size:query.size, brain_page:query.brain_page, order: query.order, group: query.group, role: query.role }
  const update = (next: UsageQuery, target?: string) => {
    mark(undefined)
    focus.current = target ?? null
    setQuery(next)
  }
  const select = (selection: Selection) => update({ ...base, page: data?.page ?? 1, ...selection })
  const roles = data?.group === 'roles'
  const byCalls = data?.order === 'calls'
  const rowSelector = (index: number) => '[data-usage-index="' + index + '"]'
  const back = () => {
    const dest = roleOrigin.current
    const rank=dest?(dest.page-1)*dest.size+dest.index:0
    update({ ...base, group: 'roles', role: undefined, order: dest?.order ?? base.order, page: Math.floor(rank/size)+1 }, rowSelector(rank%size))
  }
  const total = data?.total
  const recorded = data?.brain?.count ? recordedUsage(data) : undefined
  return <section className="run-usage" aria-label="执行统计" ref={root} onKeyDown={e=>{
    if(e.key!=='Escape'||e.nativeEvent.isComposing||(!query.detail&&!query.role))return
    e.preventDefault()
    e.stopPropagation()
    if(query.detail)update({...base,page:data?.page??query.page},rowSelector(data?.items.findIndex(r=>r.id===query.detail)??0))
    else back()
  }}>
    <style>{usageStyles}</style>
    {data?.brain && <BrainLog initiallyExpanded={journalOpen} journal={data.brain} loading={loading || changing}
      change={page=>update({...query,brain_page:page},'.bj-overview')}
      locate={row=>{
        if (!row.number || !row.usage_id || !row.attempt) return
        const index=row.number-1
        setOpen(true)
        update({...base,group:'steps',order:'sequence',role:undefined,page:Math.floor(index/size)+1,
          detail:row.usage_id,attempt:row.attempt},rowSelector(index%size))
      }}/>}
    {journalOpen&&data&&!data.brain&&<p role="status">本次运行未提供主脑记录。</p>}
    <div className="ru-line ru-heading">
      <button type="button" className="ru-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '−' : '+'}</span> 执行统计</button>
      {recorded && <span>本次已记录 <strong>{recorded.tokens === null ? '未回传' : fmt(recorded.tokens) + ' Token'}</strong>
        {recorded.partial && recorded.tokens !== null && ' · 部分'}</span>}
      {total && <><span>步骤用量 <strong>{fmt(total.tokens)}</strong> Token{total.tokens !== null && total.token_partial && ' · 部分'}</span>
        <span>执行耗时 <strong><Time value={total.elapsed}/></strong>{total.elapsed !== null && total.elapsed_partial && ' · 部分'}</span></>}
      {view?.error && <span role="status">{view.error} <button type="button" onClick={() => update({ ...query }, query.detail ? '.ru-row[aria-expanded=true]' : '.ru-toggle')}>重试</button>
        {(query.role || query.detail) && <button type="button" onClick={() => update({ ...base, group: 'steps', role: undefined, page: 1 }, '.ru-toggle')}>返回全部步骤</button>}</span>}
      {!data && !view?.error && <span role="status">正在读取用量与耗时…</span>}
      {open && data && <div className="ru-line ru-options">
        <div role="group" aria-label="统计分组">{(['steps','roles'] as const).map(group =>
          <button key={group} type="button" aria-pressed={group === query.group && !query.role}
            onClick={() => update({ ...base, role: undefined, group, page: 1 })}>{group === 'steps' ? '步骤' : '角色'}</button>)}</div>
        <select aria-label="用量排序" value={query.order} onChange={e => update({ ...base, order: e.target.value as UsageQuery['order'], page: 1 })}>
          {Object.entries(usageSort).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>}
    </div>
    <div hidden={!open} id={id} aria-busy={loading || changing} ref={el => { if (el) el.inert = changing }}>
      {data && <>
        {data.overview && <div className="ru-summary" aria-label="用量分布">
        {data.overview.map((row,i)=>{
          const page=Math.floor(i/size)+1
          const title=row.title+' · '+fmt(row.tokens)+' Token · '+(row.elapsed===null?'耗时未回传':(row.elapsed/1000).toFixed(2)+' 秒')
          return <button key={i} type="button" title={title} aria-label={title} aria-current={data.page===page?'page':undefined}
            onClick={()=>update({...base,page},rowSelector(i%size))}>
            <i data-unknown={row.tokens===null} style={{height:row.tokens?Math.max(2,28*row.tokens/Math.max(1,data.peak_tokens)):0}}/>
            <i data-unknown={row.elapsed===null} style={{height:row.elapsed?Math.max(2,28*row.elapsed/Math.max(1,data.peak_elapsed)):0}}/>
            <small>{roles?i+1:row.sequence}</small>
          </button>
        })}
      </div>}
      {roles && data.brain && data.brain.count>0 && <button type="button" className="ru-row ru-brain" onClick={()=>{
        const button=root.current?.querySelector<HTMLButtonElement>('.bj-overview')
        if(button?.getAttribute('aria-expanded')==='false')button.click()
        button?.focus()
      }}>
        <span className="ru-item"><strong>主脑</strong><small>单列 · {data.brain.count} 条记录</small></span>
        <span>{fmt(data.brain.tokens)} Token{data.brain.partial?' · 部分':''}</span>
        <span>耗时 <Time value={data.brain.elapsed}/></span><span>›</span>
      </button>}
      {data.role_name && <div className="ru-line ru-filter"><button type="button" onClick={back}>‹ 返回角色</button>
          <strong>{data.role_name}</strong> · {data.count} 个步骤</div>}
        {!data.count && <p>当前运行暂无步骤。</p>}
        {data.items.map((row, index) => {
          const expanded = data.detail?.id === row.id
          return <Fragment key={row.id}>
            <button type="button" data-usage-index={index} data-usage-id={row.id} data-marked={highlight===row.id} className={byCalls ? 'ru-row ru-calls' : 'ru-row'} aria-expanded={roles || !row.attempts ? undefined : expanded}
              disabled={changing} onClick={() => {
                if(!roles&&!row.attempts){mark(row.id);return}
                if (!roles) return select(expanded ? {} : { detail: row.id })
                roleOrigin.current = { size, page: data.page, order: data.order, index }
                update({ ...base, page: 1, group: 'steps', role: row.id }, '.ru-filter button')
              }}>
              <span className="ru-item">
                {!roles && <span className="ru-no">{String(row.sequence).padStart(2, '0')}</span>}
                <strong title={row.title}>{row.title}</strong>
                <small title={row.actor}>{roles ? row.step_count + ' 个步骤' : row.actor}</small>
              </span>
              {byCalls && <Track row={row} calls peak={data.peak_calls}/>}
              <Track row={row} peak={data.peak_tokens}/><Track row={row} time peak={data.peak_elapsed}/>
              <span aria-hidden="true">{roles ? '›' : expanded ? '−' : row.attempts ? '+' : ''}</span>
            </button>
            {!roles && !row.attempts && highlight===row.id && <p role="status">{missing[row.state]} · 暂无执行明细</p>}
            {expanded && <><style>{metricStyles}</style>
            <div className="ru-line ru-filter">
              {!row.token_partial && !data.total.token_partial && row.tokens!==null && data.total.tokens!==null && data.total.tokens>0 &&
                <span>占步骤用量 {(row.tokens/data.total.tokens*100).toFixed(1)}%</span>}
              <button type="button" onClick={()=>update({...base,page:data.page},rowSelector(index))}>收起明细</button>
            </div><Execution row={row} detail={data.detail} select={select}/></>}
          </Fragment>
        })}
        {data.count > 0 && <div className="ru-line ru-footer">
          <div className="ru-line ru-peaks">
            <span>{roles ? '选择角色查看步骤' : '选择条形查看执行明细'} · 并行时段合并计时</span>
            {(byCalls ? (['calls'] as const) : (['tokens','elapsed'] as const)).map(key => {
              const peak = data.highlights?.[key]
              if (!peak) return null
              return <button key={key} type="button" title={peak.title}
                onClick={() => update({ ...base, page: peak.page }, rowSelector(peak.index))}>
                {key === 'elapsed' ? '耗时最长' : key === 'calls' ? '调用最多' : '用量最高'} · {peak.title}
              </button>
            })}
          </div>
          {data.count > size && <Pages size={size} value={data.page} count={data.count} change={page => update({ ...base, page }, '.ru-row:not(:disabled)')}/>}
        </div>}
      </>}
    </div>
  </section>
}
