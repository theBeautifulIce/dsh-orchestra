import { useLayoutEffect, useRef, useState } from 'react'
import { measurement, type BrainMeasurement } from '../../core/brain-usage.ts'
import { globalTaskKey, type GlobalTaskRow } from '../../core/local-task-center.ts'
import { createApiClient } from '../api/client.ts'
import { createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'

type Turn = { question: string; answer: string; meter: BrainMeasurement }
type Reply = Omit<Turn, 'question'> & { source: string; task: string; run: string }
type Props = {
  progress: React.ReactNode
  filtered: boolean
  rows: GlobalTaskRow[]
  label(row: GlobalTaskRow): string
  current(row: GlobalTaskRow): string | null
  open(row: GlobalTaskRow): void
}

const keyOf = (row: GlobalTaskRow) => JSON.stringify([globalTaskKey(row), row.task.current_run_id])

export function BrainConsult({ rows, progress, filtered, label, current, open }: Props) {
  const [scope, choose] = useState('')
  const display = (row: GlobalTaskRow) => {
    const source = label(row)
    return rows.some(other => other !== row && other.task.title === row.task.title && label(other) === source)
      ? source + ' · 任务 ' + row.task_id + ' · 会话 ' + row.origin.session_id : source
  }
  const selected = rows.find(row => keyOf(row) === scope)
  useLayoutEffect(() => { if (!selected && scope) choose('') }, [selected, scope])
  return <section className="md-consult" aria-label="任务咨询">
    <div className="md-scope">
      {rows.length ? <>
        <label htmlFor="md-topic">咨询主脑</label>
        <select id="md-topic" value={selected ? scope : ''} onChange={e => choose(e.target.value)}>
          <option value="">{filtered ? '筛选结果' : '全部任务'} · 本地查询</option>
          {rows.map((row, i) => <option key={keyOf(row)} value={keyOf(row)}>
            {i+1}　{row.task.title} · {display(row)}
          </option>)}
        </select>
      </> : <strong>{filtered ? '筛选结果' : '全部任务'} · 本地查询</strong>}
      {!selected && progress}
      {selected && <button type="button" onClick={() => open(selected)}>查看任务　→</button>}
    </div>
    {selected && <Conversation key={JSON.stringify([scope, selected.origin])}
      row={selected} summary={current(selected)} sourceLabel={display(selected)}/>}
  </section>
}

function Conversation({ row, summary, sourceLabel }: {
  row: GlobalTaskRow; summary: string | null; sourceLabel: string
}) {
  const { task: item, origin } = row
  const [turns, setTurns] = useState<Turn[]>([])
  const [question, edit] = useState('')
  const [pending, setPending] = useState(false)
  const [error, warn] = useState('')
  const active = useRef<AbortController | undefined>(undefined)
  useLayoutEffect(() => () => { active.current?.abort() }, [])
  useLayoutEffect(() => {
    if (active.current) {
      active.current.abort()
      active.current = undefined
      setPending(false)
      warn('任务已更新，已停止等待。请核对最新进度，本次咨询可能已产生用量。')
    }
    setTurns([])
  }, [item.updated_at])
  async function ask() {
    const text = question.trim()
    const source = origin.ledger_id, task = row.task_id, run = item.current_run_id
    if (!text || !run || active.current) return
    const request = new AbortController()
    active.current = request
    setPending(true)
    warn('')
    try {
      const client = createApiClient(localPanelBase, createCenterFetcher('brain-consult'))
      const { data } = await client.post<Reply>('/v1/local-consult',
        { source, task, run, question: text, confirmed: true }, request.signal)
      if (request.signal.aborted) return
      if (data.source !== source || data.run !== run || data.task !== task ||
          typeof data.answer !== 'string' || !data.answer.trim() || data.answer.length > 2400) throw Error()
      setTurns(list => [{ question: text, answer: data.answer, meter: measurement(data.meter) }, ...list].slice(0,5))
      edit('')
    } catch {
      if (!request.signal.aborted) {
        setTurns([])
        warn('未能核对答复，可能已产生用量。请刷新监管记录，并检查当前运行和主脑模型设置。')
      }
    } finally {
      if (!request.signal.aborted) {
        active.current = undefined
        setPending(false)
      }
    }
  }
  return <form onSubmit={e => { e.preventDefault(); void ask() }}>
    <div><strong>{item.title}</strong>　{sourceLabel}
      <p>当前进度　{item.step_done ?? '—'} / {item.step_total ?? '—'} 步　{summary}</p>
    </div>
    <textarea rows={2} maxLength={1200} value={question} onChange={e => edit(e.target.value)}
      disabled={pending} aria-label="本次问题" placeholder="例如，当前哪些环节需要用户处理？"/>
    <div className="tm-row">
      <small>仅发送本次问题和当前运行摘要。咨询不执行操作，用量单列。<br/>
        最近 5 条仅在此处显示，切换任务、离开或任务更新后清空。</small>
      <div className="tm-actions">
        {pending && <button type="button" onClick={() => {
          active.current?.abort()
          active.current = undefined
          setPending(false)
          warn('已停止等待。本次咨询可能已产生用量。')
        }}>停止等待</button>}
        <button className="tm-primary" disabled={pending || !question.trim()}>
          {pending ? '正在咨询…' : '发送咨询 · 消耗 Token'}</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <div aria-live="polite">
      {turns.map(({ question, answer, meter }, i) => <details key={turns.length-i} open={!i}>
        <summary>{question}</summary>
        <p>{answer}</p>
        <small>咨询意见 · 未执行操作　{meter.tokens == null ? '用量未回传' : meter.tokens.toLocaleString('zh-CN')+' Token'}
           {' · '}{meter.elapsed == null ? '耗时未回传' : (meter.elapsed/1000).toFixed(1)+' 秒'}{meter.partial && ' · 记录不完整'}</small>
      </details>)}
    </div>
  </form>
}
