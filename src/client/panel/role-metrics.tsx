import { Fragment, useEffect, useState } from 'react'
import type { ApiClient } from '../api/client.ts'
import type { TaskLedgerOrigin } from '../../core/local-task-center.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import type { InputCategory, ModelCallMetrics, RoleAttemptMetrics, RoleMetricCounter, RoleMetricsResponse, RoleTaskMetrics, UsageTokens } from '../../core/role-metrics.ts'

export const metricStyles = `.role-metrics{margin-block:24px;border:1px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:10px;padding:14px 16px}.role-metrics>summary{font-size:1.15em;font-weight:650;cursor:pointer}.role-metrics p{line-height:1.65}.role-metrics .metric-muted{font-size:12px;color:var(--orchestra-inkMuted,#607066)}.role-metric-toolbar{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-block:18px}.role-metric-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.role-metric-card{background:color-mix(in srgb,currentColor 4%,transparent);border-radius:8px;padding:14px;min-width:0}.role-metric-card h3{font-size:13px;font-weight:500;margin:0 0 10px}.role-metric-card strong{display:block;font-size:clamp(20px,2.8cqi,29px);font-weight:650;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}.role-metric-card p{margin:6px 0 0;font-size:12px}.role-metric-table-wrap{overflow-x:auto}.role-metric-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}.role-metric-table :is(th,td){text-align:left;padding:10px 8px;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent);vertical-align:top}.role-metric-table th{font-weight:500;color:var(--orchestra-inkMuted,#607066)}.role-metric-table td:first-child{min-width:100px}.role-metric-table .metric-value{white-space:nowrap}.role-metric-table .metric-link{display:block;text-align:left;font-weight:600}.role-task-detail{margin:4px 0 16px;padding:16px;background:color-mix(in srgb,currentColor 3%,transparent);border-radius:8px;min-width:0}.role-task-detail h4{margin:0 0 12px}.role-task-detail>p{margin:8px 0}.role-attempt{margin-block:12px;border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:7px;padding:10px 12px}.role-attempt>summary,.role-model-call>summary{cursor:pointer;line-height:1.8;overflow-wrap:anywhere}.role-attempt-summary{display:flex;gap:10px;flex-wrap:wrap;margin-block:10px}.role-model-call{padding-block:10px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}.role-call-meta{display:flex;gap:12px;flex-wrap:wrap;font-size:12px}.role-token-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px;margin:10px 0}.role-token-grid>div{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid color-mix(in srgb,currentColor 8%,transparent)}.role-token-grid dt{font-size:12px}.role-token-grid dd{margin:0;font-variant-numeric:tabular-nums;white-space:nowrap}.role-input-bar{display:flex;gap:2px;height:9px;border-radius:8px;overflow:hidden;margin:12px 0}.role-input-bar span{min-width:2px}.role-input-key{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:7px}.role-input-composition{max-width:640px}.role-metric-pages{display:flex;align-items:center;justify-content:flex-end;gap:12px;margin-top:12px}.role-metrics .metric-note{border-left:2px solid #8d9099;padding-left:10px;font-size:12px}.role-metrics .metric-empty{padding-block:14px}.role-metric-total-pairs{display:flex;flex-wrap:wrap;gap:10px 20px;margin-block:14px;font-size:13px}.role-metric-total-pairs span{white-space:nowrap}@container(max-width:580px){.role-metric-cards{grid-template-columns:1fr}.role-metric-card strong{font-size:24px}.role-token-grid{grid-template-columns:1fr}.role-metrics{padding:12px}.role-task-detail{padding:12px}.role-task-table,.role-task-table>tbody,.role-task-table>tbody>tr,.role-task-table>tbody>tr>td{display:block;width:auto}.role-task-table>thead{display:none}.role-task-table>tbody>tr:not(.role-task-expanded){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:14px 0;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent)}.role-task-table>tbody>tr>td{padding:0;border:0;min-width:0}.role-task-table>tbody>tr:not(.role-task-expanded)>td:first-child,.role-task-table>tbody>tr:not(.role-task-expanded)>td:last-child{grid-column:1/-1}.role-task-table>tbody>tr:not(.role-task-expanded)>td:not(:first-child):not(:last-child):before{content:attr(data-label);display:block;font-size:11px;color:var(--orchestra-inkMuted,#607066);margin-bottom:2px}.role-task-table>tbody>tr:not(.role-task-expanded)>td:last-child button{width:100%}.role-input-composition .role-metric-table{font-size:12px}.role-input-composition .role-metric-table td:first-child{min-width:0}.role-input-composition .role-metric-table :is(th,td){padding:8px 3px}.role-input-composition .role-input-key{margin-right:4px}.role-metric-table-wrap{overflow-x:visible}}`
const tokenLabels: Record<keyof UsageTokens, string> = {
  input_tokens: '输入合计', uncached_input_tokens: '未缓存输入', cache_read_tokens: '缓存读取', cache_write_tokens: '缓存写入',
  output_tokens: '输出合计', reasoning_output_tokens: '思考', non_reasoning_output_tokens: '正文及工具调用', total_tokens: '输入 + 输出',
}
const inputLabels: Record<InputCategory, string> = {
  system: '系统设定', role: '角色设定', workflow: '工作流', history: '会话历史', tool_schemas: '工具定义',
  tool_results: '工具结果', memory: '记忆', files: '文件', other: '其他输入',
}
const inputColors: Record<InputCategory, string> = {
  system: '#385387', role: '#9a7da9', workflow: '#a78b60', history: '#7089b5', tool_schemas: '#af7327',
  tool_results: '#774fa5', memory: '#bc8499', files: '#7f88a1', other: '#8c8c90',
}
const callStatus: Record<ModelCallMetrics['status'], string> = { completed: '已完成', failed: '失败', interrupted: '已中断', unknown: '状态未报告' }
const number = (value: number | null) => value === null ? '未报告' : value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })
const callsLabel = (value: number | null, complete?: boolean) => value === null ? '调用次数未记录' : `${number(value)} 次模型调用${complete === false ? ' · 部分已记录' : ''}`
function elapsed(value: number | null) {
  if (value === null) return '未记录'
  if (value < 1000) return `${Math.round(value)} 毫秒`
  if (value < 60000) return `${(value / 1000).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 秒`
  const seconds = Math.floor(value / 1000)
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
  return `${Math.floor(seconds / 3600)} 时 ${Math.floor(seconds % 3600 / 60)} 分 ${seconds % 60} 秒`
}
export function Time({ value }: { value: number | null }) {
  return <span title={value === null ? '没有可核验的耗时记录' : `${value.toLocaleString('zh-CN')} 毫秒`}>{elapsed(value)}</span>
}
function stamp(value: string | null) {
  if (!value) return '未记录'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '未记录' : date.toLocaleString('zh-CN', { hour12: false })
}
function Counter({ title, counter, duration = false }: { title: string; counter: RoleMetricCounter; duration?: boolean }) {
  return <article className="role-metric-card"><h3>{title} · 总计</h3><strong>{duration ? <Time value={counter.total} /> : number(counter.total)}</strong>
    <p>平均每项任务 {duration ? <Time value={counter.mean} /> : number(counter.mean)}{duration ? '' : ' Token'}</p>
    <p className="metric-muted">{counter.measured} / {counter.samples} 项任务有记录{!counter.complete && counter.measured > 0 ? ' · 部分数据' : ''}</p></article>
}
function InlineCounter({ label, counter }: { label: string; counter: RoleMetricCounter }) {
  return <span title={`${counter.measured} / ${counter.samples} 项任务有记录`}>{label} {number(counter.total)} Token{counter.total !== null && !counter.complete ? <small> · 部分</small> : null}</span>
}
export function Tokens({ tokens, complete }: { tokens: UsageTokens; complete?: RoleTaskMetrics['token_complete'] }) {
  return <dl className="role-token-grid">{(Object.keys(tokenLabels) as (keyof UsageTokens)[]).map(key => <div key={key}><dt>{tokenLabels[key]}</dt><dd>{number(tokens[key])}{tokens[key] !== null && complete && !complete[key] ? <small title="部分执行未报告该项计数"> · 部分</small> : null}</dd></div>)}</dl>
}
function InputSources({ call }: { call: ModelCallMetrics }) {
  const composition = call.input_composition
  if (!composition) return <p className="metric-muted">这次调用没有输入来源记录。</p>
  const total = composition.parts.reduce((sum, item) => sum + item.utf8_bytes, 0)
  return <section className="role-input-composition"><h5>输入来源 · 结构估算</h5>
    <p className="metric-muted">按模型可见内容的 UTF-8 字节 ÷ 4 估算，服务商没有逐项精确 Token 回执。此处用于比较输入组成，与上方实际 Token 计数口径不同。{!composition.complete ? ' 部分输入未能归类。' : ''}</p>
    {total > 0 && <div className="role-input-bar" aria-label="输入来源比例，按 UTF-8 字节估算">{composition.parts.filter(item => item.utf8_bytes > 0).map(item => <span key={item.category} title={`${inputLabels[item.category]} ${Math.round(item.utf8_bytes / total * 100)}%`} style={{ flexGrow: item.utf8_bytes, background: inputColors[item.category] }} />)}</div>}
    <table className="role-metric-table"><thead><tr><th>输入来源</th><th>UTF-8 字节</th><th>估算 Token</th></tr></thead><tbody>{composition.parts.map(item => <tr key={item.category}><td><i className="role-input-key" style={{ background: inputColors[item.category] }} />{inputLabels[item.category]}</td><td>{number(item.utf8_bytes)}</td><td>≈ {number(item.estimated_tokens)}</td></tr>)}</tbody></table>
  </section>
}
export function ModelCall({ call, index }: { call: ModelCallMetrics; index: number }) {
  const [open, setOpen] = useState(false)
  const purpose = call.kind === 'compaction' ? '上下文压缩' : call.kind === 'other' ? '辅助模型调用' : '任务执行'
  return <details className="role-model-call" open={open} onToggle={e => setOpen(e.currentTarget.open)}><summary>调用 {index + 1} · {purpose} · {call.model ?? '模型未报告'} · <Time value={call.elapsed_ms} /> · 输入 {number(call.tokens.input_tokens)} / 输出 {number(call.tokens.output_tokens)} · {callStatus[call.status]}</summary>
    {open && <><div className="role-call-meta"><span>轮次 {call.turn} · 步骤 {call.step} · 重试 {call.retry}</span><span>{call.provider ?? '服务商未报告'}</span>{call.purpose && <span>用途标记 {call.purpose}</span>}<span title={call.started_at ?? undefined}>开始 {stamp(call.started_at)}</span><span title={call.ended_at ?? undefined}>结束 {stamp(call.ended_at)}</span></div>
    {call.timing === 'dispatch_to_stream_settlement' && <p className="metric-muted">耗时从模型请求发出到流式响应结束，不含后续工具执行。</p>}
    {call.timing === 'session_step_to_settlement' && <p className="metric-muted">耗时从会话步骤开始到本次模型调用结束，含调用准备，不含后续工具执行。</p>}
    <Tokens tokens={call.tokens} /><p className="metric-muted">“正文及工具调用”包含文本和工具参数；仅在服务商报告思考 Token 时拆分，未报告的部分保留为空。</p>
    <InputSources call={call} /></>}
  </details>
}
function Attempt({ attempt, index }: { attempt: RoleAttemptMetrics; index: number }) {
  const [open, setOpen] = useState(index === 0)
  const state = attempt.usage_state === 'historical_gap' ? '此执行暂无用量回执' : attempt.usage_state === 'partial' ? '用量记录不完整' : '已记录用量'
  return <details className="role-attempt" open={open} onToggle={e => setOpen(e.currentTarget.open)}><summary>执行 {index + 1} · {attempt.node_id} · 第 {attempt.attempt} 次 · {operatorStatus(attempt.status)} · <Time value={attempt.elapsed_ms} /> · {state}</summary>
    {open && <><div className="role-attempt-summary metric-muted"><span>角色版本 {attempt.role_version === null ? '未记录' : `v${attempt.role_version}`}</span><span>{attempt.call_count === null ? '调用次数未记录' : `${attempt.call_count} 次模型调用`}</span><span title={attempt.started_at ?? undefined}>开始 {stamp(attempt.started_at)}</span><span title={attempt.ended_at ?? undefined}>结束 {stamp(attempt.ended_at)}</span></div>
    <Tokens tokens={attempt.tokens} />
    {attempt.calls.map((call, callIndex) => <ModelCall key={call.call_id} call={call} index={callIndex} />)}
    {!attempt.calls.length && <p className="metric-muted">没有逐次模型调用明细；历史记录不会补成 0。</p>}
    {attempt.omitted_calls > 0 && <p className="metric-note">另有 {attempt.omitted_calls} 次调用未保存明细，汇总仍按已报告的计数统计。</p>}</>}
  </details>
}
type OpenTask = (origin: TaskLedgerOrigin, task: string, run: string) => void
function TaskDetails({ client, roleId, project, task, openTask }: { client: ApiClient; roleId: string; project: string; task: RoleTaskMetrics; openTask: OpenTask }) {
  const [value, setValue] = useState<RoleTaskMetrics>(), [error, setError] = useState(''), [retry, setRetry] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setValue(undefined); setError('')
    void client.get<RoleMetricsResponse>('/v1/local-role-metrics', { role_id: roleId, project: project || undefined, task_id: task.task_id, offset: 0, limit: 20 }, abort.signal).then(response => {
      if (abort.signal.aborted) return
      const selected = response.data.tasks.find(item => item.task_id === task.task_id && item.origin.ledger_id === task.origin.ledger_id)
      if (!selected) { setError('该任务已不在当前可访问的统计范围内。'); return }
      setValue(selected)
    }).catch(e => { if (!abort.signal.aborted) setError(e instanceof Error ? e.message : '读取执行明细失败') })
    return () => abort.abort()
  }, [client, roleId, project, task.task_id, task.origin.ledger_id, retry])
  return <div className="role-task-detail" role="region" aria-label={`${task.title} 执行明细`}>
    {error ? <p role="alert">{error} <button onClick={() => setRetry(v => v + 1)}>重试明细</button></p> : !value ? <p role="status">正在读取执行明细…</p> : <>
      <h4>{value.title}</h4><div className="role-metric-total-pairs"><span>角色实际执行 <Time value={value.active_ms} />{value.active_ms !== null && value.active_complete === false ? ' · 部分' : ''}</span><span>任务完整周期 <Time value={value.wall_ms} /></span><span>执行 {value.attempts_count} 次 · {callsLabel(value.calls_count, value.calls_complete)}</span></div>
      <p className="metric-muted">角色实际执行将同一任务内并行的时间重叠合并；任务完整周期另含等待和其他角色执行。</p>
      <Tokens tokens={value.tokens} complete={value.token_complete} />
      {value.attempts?.map((attempt, index) => <Attempt key={`${attempt.run_id}:${attempt.node_run_id}:${attempt.attempt}`} attempt={attempt} index={index} />)}
      {!value.attempts?.length && <p className="metric-muted">没有可展示的执行记录。</p>}
      <button onClick={() => openTask(value.origin, value.task_id, '')}>打开任务与交付结果</button>
    </>}
  </div>
}

/** Read metrics only when requested; list and drilldown are independently abortable. */
export function RoleMetrics({ initiallyOpen=false, client, roleId, projects, initialProject = '', openTask }: {
  initiallyOpen?:boolean; client: ApiClient; roleId: string; projects: { id: string; label: string }[]; initialProject?: string; openTask: OpenTask
}) {
  const [open, setOpen] = useState(initiallyOpen), [project, setProject] = useState(initialProject), [offset, setOffset] = useState(0), [revision, setRevision] = useState(0)
  const [expanded, setExpanded] = useState('')
  const [result, setResult] = useState<{ key: string; data?: RoleMetricsResponse; error?: string }>()
  const key = `${roleId}:${project}:${offset}:${revision}`
  const data = result?.key === key ? result.data : undefined
  const error = result?.key === key ? result.error : undefined
  useEffect(() => {
    if (!open) return
    const abort = new AbortController()
    void client.get<RoleMetricsResponse>('/v1/local-role-metrics', { role_id: roleId, project: project || undefined, offset, limit: 10 }, abort.signal).then(response => {
      if (!abort.signal.aborted) setResult({ key, data: response.data })
    }).catch(e => { if (!abort.signal.aborted) setResult({ key, error: e instanceof Error ? e.message : '读取角色统计失败' }) })
    return () => abort.abort()
  }, [client, open, roleId, project, offset, revision, key])
  function scope(value: string) { setProject(value); setOffset(0); setExpanded('') }
  return <details open={open} className="role-metrics" onToggle={e => setOpen(e.currentTarget.open)}><summary>执行分析 · 耗时与 Token</summary><style>{metricStyles}</style>
    {open && <><div className="role-metric-toolbar"><label>统计项目 <select value={project} onChange={e => scope(e.target.value)}><option value="">所有可访问项目</option>{projects.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><button onClick={() => { setRevision(v => v + 1); setOffset(0); setExpanded('') }}>刷新统计</button></div>
      {error ? <p role="alert">{error}</p> : !data ? <p role="status">正在读取执行统计…</p> : <>
        <p>{data.summary.tasks} 项关联任务 · {data.summary.completed_tasks} 项完成 · {data.summary.attempts} 次执行 · {callsLabel(data.summary.calls, data.summary.calls_complete)}</p>
        <div className="role-metric-cards"><Counter title="角色实际执行" counter={data.summary.active_ms} duration /><Counter title="输入 Token" counter={data.summary.tokens.input_tokens} /><Counter title="输出 Token" counter={data.summary.tokens.output_tokens} /></div>
        <div className="role-metric-total-pairs"><InlineCounter label="思考" counter={data.summary.tokens.reasoning_output_tokens} /><InlineCounter label="正文及工具调用" counter={data.summary.tokens.non_reasoning_output_tokens} /><InlineCounter label="缓存读取" counter={data.summary.tokens.cache_read_tokens} /><InlineCounter label="缓存写入" counter={data.summary.tokens.cache_write_tokens} /></div>
        <p className="metric-muted">汇总包含任务执行、上下文压缩等已记录的模型调用，以及失败与重试的实际消耗。平均值仅使用有记录的任务；同一任务的并行耗时去重。服务商未报告的指标显示“未报告”，不会按 0 计算。</p>
        {(data.coverage.historical_gaps > 0 || data.coverage.incomplete_attempts > 0 || data.coverage.omitted_calls > 0 || data.coverage.truncated) && <p className="metric-note">记录覆盖：{data.summary.attempts_with_usage} / {data.summary.attempts} 次执行有用量。{data.coverage.historical_gaps > 0 && ` ${data.coverage.historical_gaps} 次执行暂无用量回执。`}{data.coverage.incomplete_attempts > 0 && ` ${data.coverage.incomplete_attempts} 次执行部分指标未报告。`}{data.coverage.omitted_calls > 0 && ` ${data.coverage.omitted_calls} 次调用未保留逐次明细。`}{data.coverage.truncated && ` 本次只统计最近扫描的 ${data.coverage.scanned_nodes} 条执行记录。`}</p>}
        {!data.tasks.length ? <p className="metric-empty">当前范围内还没有角色任务统计。</p> : <div className="role-metric-table-wrap"><table className="role-metric-table role-task-table"><thead><tr><th>任务</th><th>角色耗时</th><th>输入 Token</th><th>输出 Token</th><th>执行 / 已记录调用</th><th>明细</th></tr></thead><tbody>{data.tasks.map(task => {
          const taskKey = `${task.origin.ledger_id}:${task.task_id}`
          return <Fragment key={taskKey}><tr><td>{task.title}<br /><small className="metric-muted">{operatorStatus(task.status)} · {task.role_versions.length ? task.role_versions.map(v => `v${v}`).join('、') : '角色版本未记录'}</small></td><td data-label="角色耗时" className="metric-value"><Time value={task.active_ms} />{task.active_ms !== null && task.active_complete === false ? ' · 部分' : ''}</td><td data-label="输入 Token" className="metric-value">{number(task.tokens.input_tokens)}{task.tokens.input_tokens !== null && !task.token_complete.input_tokens ? ' · 部分' : ''}</td><td data-label="输出 Token" className="metric-value">{number(task.tokens.output_tokens)}{task.tokens.output_tokens !== null && !task.token_complete.output_tokens ? ' · 部分' : ''}</td><td data-label="执行 / 已记录调用">{task.attempts_count} / {task.calls_count === null ? '未记录' : number(task.calls_count)}{task.calls_count !== null && task.calls_complete === false ? ' · 部分' : ''}</td><td><button aria-label={`${expanded === taskKey ? '收起' : '查看'} ${task.title} 执行明细`} aria-expanded={expanded === taskKey} onClick={() => setExpanded(v => v === taskKey ? '' : taskKey)}>{expanded === taskKey ? '收起' : '查看'}</button></td></tr>
            {expanded === taskKey && <tr className="role-task-expanded"><td colSpan={6}><TaskDetails key={`${project}:${taskKey}:${revision}`} client={client} roleId={roleId} project={project} task={task} openTask={openTask} /></td></tr>}</Fragment>
        })}</tbody></table></div>}
        {(offset > 0 || data.page.total > data.page.limit) && <nav className="role-metric-pages" aria-label="任务统计分页"><button disabled={offset === 0} onClick={() => { setOffset(v => Math.max(0, v - data.page.limit)); setExpanded('') }}>上一页</button><span>{offset + 1}–{Math.min(offset + data.tasks.length, data.page.total)} / {data.page.total}</span><button disabled={!data.page.has_more} onClick={() => { setOffset(v => v + data.page.limit); setExpanded('') }}>下一页</button></nav>}
      </>}
    </>}
  </details>
}
