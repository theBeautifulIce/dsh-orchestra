import { TaskSupervision } from './handoff-supervision.tsx'
import { DeliveryFollow } from './trace-review.tsx'
import { WorkQueue } from './run-queue.tsx'
import { useEffect, useRef, useState } from 'react'
import { traceSections, traceSize, traceGroupSize, type RunTrace, type TraceQuery, type TraceRef, type TraceSection } from '../../core/run-trace.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import type { NodeRunView, RunSummary } from '../api/types.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { ArtifactContent } from './artifact-content.tsx'
import { ReturnSummary, savedCursor } from './return-digest.tsx'
import { traceStyles } from './trace-styles.ts'

type Trace = RunTrace<NodeRunView>
type Local = Omit<TraceQuery, 'run_id'>
type Hit = { query: string; match: number; matches: number }
type Bookmark = { here: Local; hit?: Hit; job?:string }
type Location = Bookmark & { origin?: Bookmark }
type Position = Location & { recovery?: Location }
type Result = { api: ResourcesApi; runId: string; taskId: string; data?: Trace; error?: string }

export function useRunTrace(api?: ResourcesApi, run?: RunSummary, reload = 0, initial?: string) {
  const [position, setPosition] = useState<Position>({ here: { node_run_id: initial } })
  const [result, setResult] = useState<Result>()
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(reload)
  const [retry, setRetry] = useState(0)
  const nav = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(Boolean(initial))
  const previous = useRef<{api:ResourcesApi;runId:string;taskId:string;scope:string}|undefined>(undefined)
  const runId = run?.run_id, taskId = run?.task_id
  const view = result?.api === api && result?.runId === runId && result?.taskId === taskId ? result : undefined
  const data = view?.data
  const hit = position.here.query && data
    ? { query: position.here.query, match: data.match, matches: data.matches } : position.hit
  const queue=position.here.lane && data?.work ? {lane:data.work.lane,work_page:data.work.page} : {}
  const bookmark: Bookmark | undefined = data && {
    here: { node_run_id: data.selected, section: data.section, page: data.page, ...queue }, hit,
  }
  useEffect(() => { if (!busy && revision !== reload) setRevision(reload) }, [busy, reload, revision])
  useEffect(() => {
    if (!api || !runId || !taskId) return
    const ctl = new AbortController()
    setBusy(true)
    const last=previous.current
    const scope=last?.api===api && last.runId===runId && last.taskId===taskId ? last.scope : undefined
    const since=scope?savedCursor(scope):undefined
    const read=(since?:string)=>taskDetailRead('步骤关系', signal => api.runTrace({ ...position.here, run_id: runId, since }, signal), ctl.signal)
    void read(since).then(async result=>{
      const digest=result.data.digest
      if(!digest || ctl.signal.aborted || result.data.run_id!==runId || result.data.task_id!==taskId)return result
      previous.current={api,runId,taskId,scope:digest.scope}
      const saved=savedCursor(digest.scope)
      if(saved && saved!==since)return read(saved)
      return result
    }).then(({ data: d }) => {
      if (ctl.signal.aborted) return
      if (d.run_id !== runId || d.task_id !== taskId || !d.items?.some(i => i.node_run_id === d.selected) ||
        d.items.some(n => n.run_id !== runId) || d.links.some(link => link.file && link.file.run_id !== runId) ||
        (position.here.lane && d.work && d.work.lane!==position.here.lane) ||
        (position.here.node_run_id && d.selected !== position.here.node_run_id)) throw Error('步骤身份不符')
      setResult({ api, runId, taskId, data: d })
    }).catch(e => {
      if (!ctl.signal.aborted) setResult({ api, runId, taskId, error: e?.code === 'NOT_FOUND' ? '没有找到对应步骤' : '暂时无法核对步骤关系' })
    }).finally(() => { if (!ctl.signal.aborted) setBusy(false) })
    return () => ctl.abort()
  }, [api, runId, taskId, position, retry, revision])
  useEffect(() => {
    if (busy || !moveFocus.current || !view) return
    moveFocus.current = false
    const root=nav.current?.closest('.task-run-steps')
    const job=position.job && view.data?.work ? Array.from(root?.querySelectorAll<HTMLElement>('[data-job]')??[])
      .find(el=>el.dataset.job===position.job) : undefined
    const target = job ?? (view.data && root?.querySelector<HTMLElement>('.task-step-head')) ?? nav.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: target===nav.current?'nearest':'center' })
  }, [busy, view])
  const navigate = (next: Position) => {
    moveFocus.current = true
    setPosition(next)
  }
  // A single recovery point retains the source, never another chain of recoveries.
  const recovery = bookmark ? { ...bookmark, origin:position.origin } : position.recovery
  const move = (here: Local) => navigate({ here, recovery })
  const jump = (node_run_id: string) => navigate({
    here: { node_run_id }, origin: position.origin ?? bookmark, recovery,
  })
  const pickWork = (node_run_id:string) => navigate({
    here:{node_run_id},origin:bookmark && {...bookmark,job:node_run_id},recovery,
  })
  const show = (section: TraceSection, page = 1) => {
    if (data) setPosition({ ...position, hit, recovery, here: { node_run_id: data.selected, section, page, ...queue } })
  }
  const showWork = (lane?:TraceQuery['lane'],work_page=1) => {
    if(bookmark)setPosition({...position,hit,recovery,here:{...bookmark.here,lane,work_page:lane?work_page:undefined}})
  }
  const goStep=(step:number)=>navigate({here:{step},origin:position.origin??bookmark,recovery})
  return { data, pickWork, showWork, goStep, error: view?.error, busy, nav, hit, position, jump, move, show, navigate, retry: () => setRetry(n => n + 1) }
}
type Controller = ReturnType<typeof useRunTrace>

export function TraceNavigation({ trace }: { trace: Controller }) {
  const { data, busy, position, move, error, hit } = trace
  const [term, setTerm] = useState('')
  function restore(source: Location) {
    setTerm(source.hit?.query ?? '')
    trace.navigate(source)
  }
  function search() {
    const v = term.trim()
    if (/^\d+$/.test(v)) move({ step: Number(v) })
    else if (v) move({ query: v, match: hit?.query === v ? hit.match + 1 : 1 })
    else move({})
  }
  return <>
    <style>{traceStyles}</style>
    {data?.digest&&<ReturnSummary key={data.digest.scope} digest={data.digest} busy={busy} jump={trace.jump} refresh={trace.retry}/>}
    {data?.work&&<WorkQueue work={data.work} open={!!position.here.lane} busy={busy} onShow={trace.showWork} jump={trace.pickWork}/>}
    <div className="rt-line rt-nav" tabIndex={-1} ref={trace.nav}>
    <input aria-label="定位步骤" type="search" value={term} maxLength={100} placeholder="步骤号、标题或角色"
      onChange={e => setTerm(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); search() }
      }}/>
    <button type="button" disabled={!term.trim()} onClick={search}>
      {data && hit?.query === term.trim() && hit.matches > 1 ? '下一个 ' + hit.match + '/' + hit.matches : '定位步骤'}
    </button>
    <button type="button" onClick={() => { setTerm(''); move({}) }}>当前步骤</button>
    {position.origin && <button type="button" onClick={() => restore(position.origin!)}>返回来源步骤</button>}
    {!busy && error && position.recovery && <button type="button" onClick={() => restore(position.recovery!)}>返回上次定位</button>}
    {data && data.total > traceSize && <div className="rt-line rt-window">
      <button type="button" disabled={data.start === 1} onClick={() => move({ step: data.start - traceSize })}>上一组</button>
      <span>{data.start}–{Math.min(data.start + traceSize - 1, data.total)} / {data.total}</span>
      <button type="button" disabled={data.start + traceSize > data.total} onClick={() => move({ step: data.start + traceSize })}>下一组</button>
    </div>}
    {busy && <span role="status">正在核对…</span>}
    {!busy && error && <span role="status">{error} <button type="button" onClick={trace.retry}>重试</button></span>}
  </div></>
}

const deliveryLabels={
  complete:'宿主已完整返回原件',partial:'仅取得部分返回回执',unknown:'仅有输入绑定，缺少返回回执',unverified:'回执签名或内容无法核验',
} as const

const evidenceLabels: Record<TraceRef['evidence'], string> = {
  consumed: '已绑定此版本', indirect: '间接影响', dependency: '流程依赖', unknown: '缺少交接记录',
  input: '输入版本', output: '产出版本', history: '执行记录',
}
const empty: Record<TraceSection, string> = {
  upstream: '没有已记录的直接前置。', downstream: '没有已记录的后续步骤。', inputs: '输入清单中没有原件。',
  outputs: '本次执行尚无可核对的原件。', impact: '没有查到关联的下游记录。', attempts: '没有历史记录。',
}

export function TraceRelations({ api, trace, handoffRequest }: { api: ResourcesApi; trace: Controller; handoffRequest?:{current:string|undefined} }) {
  const d = trace.data
  if (!d) return null
  const pages = Math.ceil(d.counts[d.section] / traceGroupSize)
  const selected = d.items.find(i => i.node_run_id === d.selected)!
  return <section className="rt-panel" aria-label="步骤协作关系">
    <div className="rt-line rt-handoff">
      <strong>第 {d.step} 步{selected.attempt > 1 && ` · 第 ${selected.attempt} 次尝试`}</strong>
      {d.handoff && <span>{d.handoff.actor} · {d.handoff.current?'当前执行':'历史执行'}{d.handoff.pending?' · '+d.handoff.pending+' 项返工未结':''}</span>}
      {d.returned && !d.handoff?.pending && <span>返工执行</span>}
      {d.current !== d.selected && <button type="button" onClick={() => trace.jump(d.current)}>历史版本 · 查看当前执行</button>}
      {d.prior && <button type="button" onClick={() => trace.jump(d.prior!)}>上次执行</button>}
      {d.later && <button type="button" onClick={() => trace.jump(d.later!)}>下次执行</button>}
    </div>
    {d.delivery&&d.work&&d.delivery.state!=='uncertain'&&d.current===d.selected&&
      <TaskSupervision task={d.task_id} run={d.run_id} node={d.selected}/>}
    <DeliveryFollow handoffRequest={handoffRequest} key={JSON.stringify([d.digest?.scope,d.selected])} trace={d} go={trace.goStep} busy={trace.busy}/>
    <div className="rt-line rt-tabs" role="group" aria-label="交接记录分类">
      {(Object.keys(traceSections) as TraceSection[]).map(k =>
        <button key={k} type="button" aria-pressed={k === d.section} onClick={() => trace.show(k)}>
          {traceSections[k]} {d.counts[k]}
        </button>)}
    </div>
    {(!d.topology || d.incomplete) && <p>部分依赖或原件版本无法核验，影响范围可能不完整。</p>}
    {d.section==='inputs' && d.input_recorded && d.counts.inputs>0 && <p>仅列本次执行获准的输入版本。返回回执不代表执行者已采纳内容。</p>}
    {d.section === 'impact' && <p>输入快照记录了绑定的版本，无法证明执行者已经读过。查看影响范围不会发起返工。</p>}
    {d.section === 'inputs' && !d.input_recorded ? <p>缺少本次执行的普通输入快照，无法确认全部原件。</p> :
      !d.links.length && <p>{empty[d.section]}</p>}
    {d.links.map((link, index) => {
      const file = link.file
      return <div key={JSON.stringify([d.selected,d.section,link.id,file?.artifact_id,index])} className="rt-reference">
        <div className="rt-line">
          {link.id === d.selected ? <strong>{link.title}</strong> : <button type="button" className="rt-link"
            onClick={() => trace.jump(link.id)}>第 {link.step} 步 · {link.title} ›</button>}
          <span>{link.actor}</span><span>{link.attempt > 1 && `第 ${link.attempt} 次 · `}{operatorStatus(link.status)}</span>
          <strong>{link.revision==='revise'?'返工原件 · 修改':link.revision==='keep'?'返工原件 · 保留':evidenceLabels[link.evidence]}</strong>
        </div>
        {link.delivery && <div className="rt-line rt-receipt"><b>{deliveryLabels[link.delivery]}</b>
          {file?.retain_until&&!file.expired&&<span>有效至 {new Date(file.retain_until).toLocaleString('zh-CN',{hour12:false})}</span>}
        </div>}
        {file && <details><summary>{file.file_name} · <code title={file.sha256}>{file.sha256.slice(0, 12)}</code>{file.expired && ' · 已过期'}</summary>
          <p>SHA-256 <code>{file.sha256}</code></p><ArtifactContent api={api} artifact={file}/>
        </details>}
      </div>
    })}
    {pages > 1 && <div className="rt-line rt-pages">
      <button type="button" disabled={d.page <= 1} onClick={() => trace.show(d.section, d.page - 1)}>上一页</button>
      <span>{d.page} / {pages}</span>
      <button type="button" disabled={d.page >= pages} onClick={() => trace.show(d.section, d.page + 1)}>下一页</button>
    </div>}
  </section>
}
