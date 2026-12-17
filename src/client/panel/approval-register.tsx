import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { formatTaskDate } from './task-run-steps.tsx'
import { THEMED_COLOR as c } from './tokens.ts'

type Summary = { title: string; context?: string; status: string; at: string; note?: string; keywords?: string }
export type RegisterFilter = {day:string; focus:string; keyword:string}
export type RegisterFilterControl = { value?:RegisterFilter; change(next:RegisterFilter):void }
type RegisterProps<T> = {
  filter?: RegisterFilterControl
  label: string
  rows: readonly T[]
  identify: (row: T) => string
  summarize: (row: T) => Summary
  detail: (row: T, close: () => void, opener: HTMLButtonElement) => ReactNode
  empty: ReactNode
  prefix?: (row: T) => ReactNode
  action?: (row: T) => ReactNode
  onDismiss?: () => void
}

function ApprovalDrawer({ id, title, onDismiss, children }: { id: string; title: string; onDismiss: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof el.showModal === 'function') el.showModal()
    else el.setAttribute('open', '')
    closeButton.current?.focus({ preventScroll: true })
    return () => { if (el.open && typeof el.close === 'function') el.close() }
  }, [])
  return <dialog id={id} ref={ref} className="approval-drawer" data-wide={wide} aria-labelledby={titleId}
    onCancel={e => { e.preventDefault(); onDismiss() }}
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onDismiss() } }}
    onClick={e => {
      if (e.target !== e.currentTarget) return
      const box = e.currentTarget.getBoundingClientRect()
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onDismiss()
    }}>
    <header className="approval-drawer-head"><h2 id={titleId}>{title}</h2>
      <button type="button" className="ops-button drawer-resize" aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? '恢复宽度' : '展开宽度'}</button>
      <button type="button" ref={closeButton} className="ops-button" onClick={onDismiss}>关闭</button>
    </header>
    <div className="approval-drawer-body">{children}</div>
  </dialog>
}

export function ApprovalRegister<T>({ label, rows:page, identify, summarize, detail, empty, prefix, action, onDismiss, filter }: RegisterProps<T>) {
  const [local,setLocal]=useState<RegisterFilter>({day:'',focus:'',keyword:''})
  const {day,focus,keyword}=filter?.value??local
  const change=filter?.change??setLocal
  const localDay=(date:string)=>{
    const time=new Date(date)
    return [time.getFullYear(),String(time.getMonth()+1).padStart(2,'0'),String(time.getDate()).padStart(2,'0')].join('-')
  }
  const rows=day||focus||keyword?page.filter(row=>{
    const card=summarize(row)
    return (!day||localDay(card.at)===day)&&(!focus||card.status===focus||card.note?.split(' · ').includes(focus))
      &&(!keyword||[card.title,card.note,card.context,card.keywords].some(value=>value?.toLowerCase().includes(keyword.trim().toLowerCase())))
  }):page
  const [selection, setSelection] = useState<{ key: string; opener: HTMLButtonElement }>()
  const selected = selection && rows.find(row => identify(row) === selection.key)
  const openers=useRef(new Map<string,HTMLButtonElement>())
  const index=selected?rows.indexOf(selected):-1
  function move(next:number){
    const row=rows[next]
    if(!row)return
    const key=identify(row),opener=openers.current.get(key)
    if(opener)setSelection({key,opener})
  }
  const drawerId = useId()
  function close() {
    const trigger = selection?.opener
    setSelection(undefined)
    onDismiss?.()
    if (trigger?.isConnected) queueMicrotask(() => trigger.focus({ preventScroll: true }))
  }
  useEffect(() => {
    if (selection && !selected) setSelection(undefined)
  }, [selection, selected])
  return <section className="approval-register" aria-label={label}>
    <style>{approvalCss}</style>
    {(page.length>1||day||focus||keyword)&&<details className="approval-filter">
      <summary>筛选本页 · {rows.length} / {page.length}</summary>
      <div className="approval-steps">
        <input className="ops-field" aria-label="本页日期" type="date" value={day} onChange={e=>change({day:e.target.value,focus,keyword})}/>
        <select className="ops-field" aria-label="本页处理状态" value={focus} onChange={e=>change({day,focus:e.target.value,keyword})}>
          <option value="">全部状态与影响</option>
          {[...new Set([...page.flatMap(row=>{const s=summarize(row);return [s.status,...(s.note?.split(' · ')??[])]}),focus])].filter(Boolean).map(s=><option key={s}>{s}</option>)}
        </select>
        <input className="ops-field" aria-label="本页关键词" placeholder="事项或所属任务" value={keyword} onChange={e=>change({day,focus,keyword:e.target.value})}/>
        <button type="button" className="ops-button" onClick={()=>change({day:'',focus:'',keyword:''})}>清除筛选</button>
      </div>
    </details>}
    {!rows.length ? (page.length?<p>本页没有匹配项，可清除筛选或翻页。</p>:empty) : <div className="approval-rows">
      <div className="approval-column-head" aria-hidden="true"><span>事项 / 所属任务</span><span>状态</span><span>记录时间</span></div>
      {rows.map(row => {
        const key = identify(row)
        const summary = summarize(row)
        return <article className="approval-row" key={key}>
          {prefix?.(row)}
          <button className="approval-row-open" data-register-key={filter?key:undefined} ref={element=>{if(element)openers.current.set(key,element);else openers.current.delete(key)}} type="button" aria-haspopup="dialog" aria-expanded={selection?.key === key}
            aria-controls={selected && selection?.key === key ? drawerId : undefined}
            onClick={e => setSelection({ key, opener: e.currentTarget })}>
            <span className="approval-subject"><strong title={summary.title}>{summary.title}</strong>
              {summary.context && <small title={summary.context}>{summary.context}</small>}</span>
            <span className="approval-state" title={summary.status}>{summary.status}</span>
            <span className="approval-at"><time dateTime={summary.at}>{formatTaskDate(summary.at)}</time>{summary.note && <small>{summary.note}</small>}</span>
          </button>
          {action?.(row)}
        </article>
      })}
    </div>}
    {selected && selection && <ApprovalDrawer id={drawerId} title={summarize(selected).title} onDismiss={close}>
      {rows.length>1&&<nav aria-label="本页审批" className="approval-steps">
        <button className="ops-button" type="button" disabled={index<=0} onClick={()=>move(index-1)}>上一项</button>
        <span aria-live="polite">本页 {index+1} / {rows.length}</span>
        <button className="ops-button" type="button" disabled={index+1>=rows.length} onClick={()=>move(index+1)}>下一项</button>
      </nav>}
      <div key={selection.key}>{detail(selected, close, selection.opener)}</div>
    </ApprovalDrawer>}
  </section>
}

const approvalCss = `
.approval-filter{margin-block:6px;font-size:13px}.approval-filter summary{cursor:pointer;margin-bottom:6px}.approval-filter .ops-field{flex:1 1 140px;min-width:0;max-width:100%}
.approval-steps{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap;font-size:13px;margin-bottom:12px}
.approval-register{container:approval-list / inline-size;min-width:0;color:${c.ink}}
.local-center.approval-center{gap:12px}.approval-center .local-center-header h1{font-size:24px;margin:2px 0}.approval-center .local-center-header p{margin-block:3px}
.approval-center .local-center-tools{padding:8px}.approval-center .local-center-source-summary{margin:0}.approval-center .record-tabs{padding:0;gap:4px}
.approval-center .record-tabs .ops-button{min-height:34px;padding:5px 9px}
.approval-rows{display:grid;grid-template-columns:auto minmax(0,1fr) auto;border-block:1px solid ${c.line};background:${c.sidebar}}
.approval-column-head,.approval-row-open{display:grid;grid-template-columns:minmax(0,1fr) minmax(78px,16%) minmax(106px,20%);align-items:center;gap:12px}
.approval-column-head{grid-column:2;padding:7px 14px;color:${c.inkMuted};font-size:12px}
.approval-row{display:grid;grid-column:1/-1;grid-template-columns:subgrid;align-items:center;min-width:0;border-bottom:1px solid ${c.line};background:${c.surface}}
.approval-row:last-child{border-bottom:0}
.approval-row:hover,.approval-row:focus-within{background:${c.sidebar}}
.approval-row>label{grid-area:1/1;margin-inline:8px 6px;display:inline-flex;align-items:center}
.approval-row .approval-row-open{grid-area:1/2;min-width:0;padding:7px 14px;min-height:46px;background:transparent;border:0;border-radius:0;color:inherit;font:inherit;text-align:start;cursor:pointer}
.approval-row-open:focus-visible{outline:2px solid ${c.link};outline-offset:-2px}
.approval-subject,.approval-at{display:grid;gap:2px;min-width:0}
.approval-subject strong,.approval-subject small,.approval-at small,.approval-state{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.approval-subject strong{font-size:14px;line-height:1.35}
.approval-row small,.approval-at time{font-size:12px;color:${c.inkMuted};line-height:1.3}
.approval-at time{font-variant-numeric:tabular-nums}
.approval-state{color:${c.ink};font-size:12px;line-height:1.5;justify-self:start;max-width:100%}
.approval-row .approval-action{grid-area:1/3;margin-inline:6px 8px;font-size:12px;padding:4px 8px;min-height:30px}
.approval-drawer{box-sizing:border-box;position:fixed;inset:0 0 0 auto;width:min(560px,94vw);max-width:100vw;height:100dvh;max-height:100dvh;margin:0;padding:0;border:0;border-inline-start:1px solid ${c.line};background:${c.surface};color:${c.ink};box-shadow:-8px 0 28px #13213826;overflow:hidden}
.approval-drawer[open]{display:flex;flex-direction:column}
.approval-drawer[data-wide=true]{width:min(900px,96vw)}
.approval-drawer::backdrop{background:#14223c52}
.approval-drawer-head{display:flex;align-items:center;gap:8px;padding:13px 18px;border-bottom:1px solid ${c.line};flex:none}
.approval-drawer-head h2{flex:1;min-width:0;margin:0;font-size:18px;line-height:1.4;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.approval-drawer-body{padding:16px 18px;overflow:auto;min-width:0;min-height:0;overscroll-behavior:contain;overflow-wrap:anywhere}
.approval-details{display:grid;gap:0;margin:10px 0 16px}
.approval-details>div{display:grid;grid-template-columns:minmax(6em,27%) minmax(0,1fr);gap:10px;padding:7px 0;border-bottom:1px solid ${c.line}}
.approval-details dt{color:${c.inkMuted}}.approval-details dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
.approval-drawer-body .record-trace summary{cursor:pointer}
.approval-drawer-body .record-actions{margin-block:12px}
@container approval-list (max-width:570px){.approval-column-head,.approval-row-open{grid-template-columns:minmax(0,1fr) minmax(74px,27%);gap:8px}.approval-column-head{padding-inline:8px}.approval-column-head span:last-child{display:none}.approval-at{grid-row:2;grid-column:1/-1;display:flex;gap:8px}.approval-row .approval-row-open{padding:6px 8px;row-gap:2px}.approval-subject small{font-size:12px}.approval-row .approval-action{margin-inline-end:3px}}
@media(max-width:600px){.approval-drawer,.approval-drawer[data-wide=true]{width:100vw}.approval-drawer .drawer-resize{display:none}.approval-drawer-head,.approval-drawer-body{padding:12px}}
`
