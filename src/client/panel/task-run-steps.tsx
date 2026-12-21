import { RunMapButton } from './run-map.tsx'
import { DecisionPath } from './trace-review.tsx'
import { TraceNavigation, TraceRelations, useRunTrace } from './run-trace.tsx'
import { currentAttempts } from './runtime-topology.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { NodeRunView, RunSummary } from '../api/types.ts'
import { readCanvasDoc, NODE_TYPE_LABEL, topologicalOrder, type CanvasDoc, type CanvasNode } from './workflow-canvas-nodes.tsx'
import { MODEL_LEVELS } from '../../executor/model-routing.ts'
import { COPY } from './copy.ts'
import { operatorReason } from '../../core/operator-language.ts'
import { nodeExecutionLabel, nodeExecutionPhase, waitingFor } from './task-node-status.ts'
import { TASK_RUN_STEPS_CSS } from './task-workspace-styles.ts'

export function humanStepTitle(id:string, index:number,
  ...candidates:(string|null|undefined)[]):string {
  for (const candidate of candidates) {
    const text = candidate?.trim()
    if (text && text!==id) return text
  }
  return `步骤 ${index+1}`
}


const stepPitch=72

type Step = { id: string; nodeId: string; title: string; type: string; attempt: NodeRunView | null; definition?: CanvasNode }

function stepsFor(nodes: readonly NodeRunView[], doc?: CanvasDoc | null, start?: number): Step[] {
  const actual = currentAttempts(nodes)
  const documented = new Map(doc?.nodes.map((node) => [node.node_id, node]))
  if (actual.size) {
    const order = doc && !start ? topologicalOrder(doc) : null
    const rank = new Map(order?.ok ? order.order.map((id, index) => [id, index]) : [])
    const ordered = Array.from(actual.values()).sort((a, b) => (rank.get(a.node_id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.node_id) ?? Number.MAX_SAFE_INTEGER))
    return ordered.map((node, index) => ({
      id: node.node_run_id, nodeId: node.node_id, title: humanStepTitle(node.node_id, index + (start ?? 1) - 1, node.title, documented.get(node.node_id)?.title),
      type: node.node_type, attempt: node, definition: documented.get(node.node_id),
    }))
  }
return (doc?.nodes??[]).filter(node=>node.type!=='trigger').map((node,index)=>({
  id:node.node_id, nodeId:node.node_id, title:humanStepTitle(node.node_id,index,node.title),
  type:node.type, attempt:null, definition:node,
}))
}

export function usePinnedWorkflow(api: ResourcesApi, workflowId: string | null | undefined, version: number | null | undefined) {
  const [loaded, setLoaded] = useState<{ key: string; doc: CanvasDoc | null; definition: unknown; error: boolean }>()
  const key = workflowId && version != null ? `${workflowId}:${version}` : null
  useEffect(() => {
    if (!workflowId || version == null || !key) return
    let active = true
    void api.getWorkflowVersion(workflowId, version).then(({ data }) => {
      if (active) setLoaded({ key, doc: readCanvasDoc(data.definition), definition: data.definition, error: false })
    }).catch(() => {
      if (active) setLoaded({ key, doc: null, definition: null, error: true })
    })
    return () => { active = false }
  }, [api, key, version, workflowId])
  return key === loaded?.key ? loaded : undefined
}

export function TaskRunSteps({ nodes: provided, api, reloadVersion, doc, run, initialNodeRunId, handoffRequest, runDetails = false, onOpenRun, onOpenResult, onOpenDecision, renderEvidence }: {
  api?: ResourcesApi; reloadVersion?: number; nodes: readonly NodeRunView[]; doc?: CanvasDoc | null
  run?: RunSummary; runDetails?: boolean; initialNodeRunId?:string; handoffRequest?:{current:string|undefined}
  onOpenRun?: (trigger: HTMLButtonElement) => void
  onOpenResult?: () => void
  onOpenDecision?: (id: string) => void
  renderEvidence?: (node: NodeRunView) => ReactNode
}) {
  const trace = useRunTrace(api, run, reloadVersion, initialNodeRunId)
  const focused = trace.data
  const locating = !!(api && run && !focused && Object.values(trace.position.here).some(v => v !== undefined))
  const nodes = focused?.items ?? (locating ? [] : provided)
  const selectedNode = focused && nodes.find(n => n.node_run_id === focused.selected)
  const steps = useMemo(() => locating ? [] : stepsFor(nodes, doc, focused?.start), [locating, nodes, doc, focused?.start])
  const total = focused?.total ?? steps.length
  const titles = useMemo(() => new Map([...(doc?.nodes ?? []).map((node) => [node.node_id, node.title] as const),
    ...steps.map((step) => [step.nodeId, step.title] as const)]), [steps, doc])
  const [selectedId, setSelectedId] = useState<string>(()=>nodes.find(n=>n.node_run_id===initialNodeRunId)?.node_id??'')
  const attention = steps.filter(({ attempt }) => needsAttention(attempt))
  const active = steps.filter(({ attempt }) => nodeExecutionPhase(attempt).tone === 'active')
  const starting = active.filter(({attempt})=>attempt?.status==='leased'||attempt?.status==='dispatched').length
  const running = active.filter(({attempt})=>attempt?.status==='started'||attempt?.status==='verifying').length
  const stopping = active.length-starting-running
  const waiting = steps.filter(({ attempt }) => attempt?.execution_state === 'waiting_capacity' || attempt?.execution_state === 'waiting_dependencies')
  const selected = steps.find((step) => step.nodeId === (selectedNode?.node_id ?? selectedId)) ?? attention[0] ?? active[0] ?? waiting[0] ?? steps[0]
  const done = focused?.completed ?? steps.filter((step) => step.attempt?.status === 'done').length
  const parallel = useMemo(() => sameLayerWidth(doc, steps), [doc, steps])
  const progress = total > 1 ? nodes.length ? `${done} / ${total} 步完成` : `${steps.length} 个计划步骤` : null
  const picker = useRef<HTMLDivElement>(null)
  const edges = useMemo(()=>{
    const index = new Map(steps.map((step,i)=>[step.nodeId,i]))
    return steps.flatMap((step,to)=>{
      const upstream=step.attempt?.depends_on??doc?.edges.filter(e=>e.to===step.nodeId).map(e=>e.from)??[]
      return [...new Set(upstream)].flatMap(id=>{
        const from=index.get(id)
        return from===undefined||from===to?[]:[{from,to}]
      })
    })
  },[steps,doc])
  const [chosenAttempt,setChosenAttempt]=useState(initialNodeRunId)
  const attempts=selected?nodes.filter(n=>n.node_id===selected.nodeId).sort((a,b)=>b.attempt-a.attempt):[]
  const inspected=selected&&attempts.find(n=>n.node_run_id===(focused?.selected ?? chosenAttempt))
  const inspectedStep=selected&&inspected?{...selected,id:inspected.node_run_id,attempt:inspected}:selected
  const selectedNodeId = selected?.nodeId
  useLayoutEffect(() => {
    const list = picker.current
    const button = list?.querySelector('[aria-pressed=true]')
    if (!list || !button) return
    const box = list.getBoundingClientRect()
    const row = button.getBoundingClientRect()
    if (row.top < box.top) list.scrollTop -= box.top - row.top
    else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom
  }, [selectedNodeId])

  return <section className="task-run-steps" aria-label="执行步骤">
    <style>{TASK_RUN_STEPS_CSS}</style>
    <header className="task-run-steps-head">
      <h3>执行步骤{runDetails && !locating && ` · ${total}`}</h3>
      {runDetails && run?.settling && <p>正在收尾</p>}
      {progress && <span className="task-step-progress">{nodes.length>0&&<progress aria-label="步骤完成进度" max={total} value={done}/>} {progress}</span>}
      {api && run && <RunMapButton api={api} taskId={run.task_id} runId={run.run_id}
        onOpenDecision={onOpenDecision} selected={focused?.selected ?? selected?.id} inspect={trace.jump}/>}
    </header>
    {api && run && <TraceNavigation trace={trace}/>}
    {focused&&<DecisionPath trace={focused}/>}
    {(attention.length > 0 || active.length > 1 || waiting.length > 0 || parallel > 1) && steps.length > 1 &&
      <ul className="task-step-totals" aria-label="步骤状态概况">
        {focused && total > steps.length && <li>当前组</li>}
        {attention.length > 0 && <li data-tone="blocked">{attention.length} 步需关注</li>}
        {running>0 && <li data-tone="active">{running} 步执行中</li>}
        {starting>0 && <li>{starting} 步派发中</li>}
        {stopping>0 && <li>{stopping} 步停止中</li>}
        {waiting.length > 0 && <li>{waiting.length} 步等待</li>}
        {parallel > 1 && <li>同层最多 {parallel} 步</li>}
      </ul>}
    {!runDetails && run?.scheduled_for && <p className="task-flow-trigger-record">定时触发 · 计划时间 <time dateTime={run.scheduled_for}>{formatTaskDate(run.scheduled_for)}</time></p>}
    {locating ? null : steps.length === 0 ? <p className="task-flow-empty">{runDetails ? '这次运行没有执行步骤。' : '执行步骤会在运行排入后出现在这里。'}</p>
      : <div className="task-run-grid" data-single={steps.length === 1}>
      {steps.length > 1 && <div className="task-step-map" ref={picker}>
        <h4 className="task-step-map-heading">步骤关系</h4>
        <div className="task-step-map-body" style={{'--step-pitch':stepPitch+'px'} as CSSProperties}>
        <svg className="task-step-edges" width="32" height={steps.length*stepPitch} aria-hidden="true">
          {edges.map(({from,to})=>{
            const x=5+(from%4)*4, y1=(from+0.5)*stepPitch, y2=(to+0.5)*stepPitch, dir=Math.sign(to-from)
            return <g key={from+'-'+to} data-selected={selected===steps[from]||selected===steps[to]}>
              <path d={`M 31 ${y1} H ${x+3} Q ${x} ${y1} ${x} ${y1+3*dir} V ${y2-3*dir} Q ${x} ${y2} ${x+3} ${y2} H 29 M 25 ${y2-3} l 4 3 -4 3`}/>
            </g>
          })}
        </svg>
        <ol className="task-flow-steps" aria-label="选择执行步骤">
        {steps.map((step, index) => {
          const phase = nodeExecutionPhase(step.attempt)
          const type = NODE_TYPE_LABEL[step.type] ?? '步骤类型未记录'
          return <li key={step.id}>
            <button className="task-flow-step" type="button" data-tone={phase.tone} aria-pressed={selected === step} onClick={() => { if (focused) trace.jump(step.id); else {setSelectedId(step.nodeId);setChosenAttempt(undefined)} }}>
              <span className="task-flow-step-number" aria-hidden="true">{index + (focused?.start ?? 1)}</span>
              <strong title={step.title+' · '+type}>{step.title}</strong>
              <span className="task-flow-step-result"><i aria-hidden="true"/>{step.type === 'approval' ? '用户 · ' : step.attempt?.assignee?.kind === 'role' ? step.attempt.assignee.name + ' · ' : ''}{step.attempt ? nodeExecutionLabel(step.attempt) : '尚无执行记录'}</span>
            </button>
          </li>
        })}
      </ol></div></div>}
      <aside className="task-step-inspector" aria-label="步骤执行详情">
        {!focused && attempts.length>1&&<label className="task-attempt-choice">查看尝试 <select className="ops-field" value={inspectedStep?.id} onChange={event=>setChosenAttempt(event.target.value)}>
          {attempts.map(n=><option key={n.node_run_id} value={n.node_run_id}>第 {n.attempt} 次 · {nodeExecutionLabel(n)}</option>)}</select></label>}
        {inspectedStep && <StepInspection key={inspectedStep.id} relations={focused && api && <TraceRelations api={api} trace={trace} handoffRequest={handoffRequest}/>} step={inspectedStep} steps={steps} doc={doc} titles={titles} renderEvidence={renderEvidence}
          onOpenRun={onOpenRun} onOpenResult={onOpenResult} onOpenDecision={onOpenDecision} />}
      </aside>
    </div>}
  </section>
}

function sameLayerWidth(doc: CanvasDoc | null | undefined, steps: readonly Step[]) {
  const topology = doc && steps.length > 1 ? topologicalOrder(doc) : null
  if (!topology?.ok) return 0
  const counts = new Map<number, number>()
  for (const { nodeId } of steps) {
    const layer = topology.layer.get(nodeId)
    if (layer !== undefined) counts.set(layer, (counts.get(layer) ?? 0) + 1)
  }
  return Math.max(0, ...counts.values())
}

function StepInspection({ step, steps, relations, doc, titles, onOpenRun, onOpenResult, onOpenDecision, renderEvidence }: {
  step: Step; steps: readonly Step[]; relations?: ReactNode; doc?: CanvasDoc | null; onOpenRun?: (trigger: HTMLButtonElement) => void
  titles: ReadonlyMap<string, string>
  renderEvidence?: (node: NodeRunView) => ReactNode
  onOpenResult?: () => void
  onOpenDecision?: (id: string) => void
}) {
  const node = step.attempt
  const name = (id: string) => titles.get(id) || '未命名步骤'
  const incomingIds = node?.depends_on ?? doc?.edges.filter((edge) => edge.to === step.nodeId).map((edge) => edge.from)
  const incoming = incomingIds?.map(name)
  const downstream = new Set(doc?.edges.filter((edge) => edge.from === step.nodeId).map((edge) => edge.to))
  for (const { nodeId, attempt } of steps) {
    if (attempt?.depends_on?.includes(step.nodeId)) downstream.add(nodeId)
    else if (attempt?.depends_on) downstream.delete(nodeId)
  }
  const outgoing = [...downstream].map(name)
  const assignment = node?.model_assignment
  const assignee = node?.assignee
  const model = assignment?.usage
  const metering = model?.metering
  const contract = step.definition?.raw.contract as { description?: unknown } | undefined
  const description = typeof contract?.description === 'string' ? contract.description : null
  const waiting = node && waitingFor(node, titles)
  const allUpstreamWaiting = waiting && incomingIds?.length && incomingIds.length === node?.waiting_on?.length
    && node.waiting_on.every((id) => incomingIds.includes(id))
  const heartbeat = node && heartbeatNotice(node)
  const phase = nodeExecutionPhase(node)
  const status = node ? nodeExecutionLabel(node) : '尚无执行记录'
  const decisions = node?.active_decision_ids ?? []
  const verifying = node?.status === 'verifying'
  const waitingReview = node?.status === 'blocked_post'
  const modelLabel = model?.execution_started === false ? '选定执行模型（尚未调用）' : model ? '实际执行模型' : assignment?.state === 'confirmed' ? '宿主确认模型'
    : assignment?.state === 'rejected' ? '模型未获宿主确认' : '拟用模型'
  const modelName = assignment && (model ? `${model.provider} / ${model.model}`
    : assignment.provider && assignment.model ? `${assignment.provider} / ${assignment.model}` : assignment.model_ref)
  const [open, setOpen] = useState(false)
  return <div className="task-step-inspect-body">
    <header tabIndex={-1} className="task-step-head"><h4>{step.title}</h4><span data-tone={phase.tone}>{status}</span></header>
    <p className="task-step-meta">{NODE_TYPE_LABEL[step.type] ?? '步骤类型未记录'}{node && ` · 第 ${node.attempt} 次尝试`}
      {node?.started_at && <> · 开始于 <time dateTime={node.started_at}>{formatTaskDate(node.started_at)}</time></>}
      {node && node.execution_count > 0 && ` · ${node.execution_count} 条工具执行记录`}
      {node && Boolean(node.projection_missing?.length) && ' · 部分信息暂不可用'}
    </p>
    {step.type === 'approval' ? <div className="task-step-assignee"><span>审批人</span><strong>用户</strong></div> : assignee && <div className="task-step-assignee">
      <span>{assignee.kind==='unknown' ? '执行者' : assignee.stage==='planned' ? '计划执行者' : assignee.stage==='assigned' ? '已分派给' : '本步执行者'}</span>
      <strong>{assignee.kind==='role' ? assignee.name : assignee.kind==='default' ? '默认智能体' : '暂无可核验记录'}</strong>
      {assignee.kind==='role' && <small>角色第 {assignee.version} 版 · {assignee.endpoint==='local'?'当前 DSH':'已配对的独立端'}</small>}
      {assignee.kind==='role' && assignee.reason && <small>分派依据 · {assignee.reason}</small>}
      {assignee.kind==='default' && <small>本步未绑定固定角色，按任务权限执行。</small>}
    </div>}
    {(waiting || verifying || waitingReview || node?.hang_reason || heartbeat || decisions.length > 0) && <div className="task-step-attention" data-orchestra-motion="notice" data-tone={phase.tone}>
      {waiting && <p>{waiting}</p>}
      {verifying && <p>系统正在核验这一步的执行结果，核验结束后会更新步骤状态。已登记的产物可在运行的「结果」中查看。</p>}
      {waitingReview && <p>{decisions.length ? '这一步正在等待人工处理，打开审批可查看需要核对的内容。' : '这一步的结果仍待人工处理，可在运行的「证据」中查看现有记录。'}</p>}
      {node?.hang_reason && <p>{operatorReason(node.hang_reason)}</p>}
      {heartbeat && <p>{heartbeat}</p>}
      {decisions.length > 0 && <p>{decisions.length} 项{COPY.awaitingDecision}</p>}
      {decisions.map((id, index) => onOpenDecision && <button key={id} type="button" className="task-quiet-button" onClick={() => onOpenDecision(id)}>
        {decisions.length === 1 ? '查看待处理审批' : `查看第 ${index + 1} 项审批`}
      </button>)}
      {verifying && onOpenResult && <button type="button" className="task-quiet-button" onClick={onOpenResult}>查看已登记产物</button>}
    </div>}
    {relations ?? (((!allUpstreamWaiting && !!incoming?.length) || outgoing.length > 0) && <dl className="task-step-dependencies">
      {!allUpstreamWaiting && !!incoming?.length && <><dt>上游</dt><dd>{incoming.join('、')}</dd></>}
      {outgoing.length > 0 && <><dt>下游</dt><dd>{outgoing.join('、')}</dd></>}
    </dl>)}
    {(assignment || node?.node_type === 'agent') && <div className="task-step-model">
      {assignment && <p><strong>{modelLabel}</strong> · {modelName}</p>}
      <details><summary>模型用量与思考深度</summary>
        {assignment?.reasoning_effort !== undefined && <p>派发思考深度 · {assignment.reasoning_effort ?? '模型默认'}</p>}
        {model?.execution_started === false && <p>执行模型尚未调用；此回执仅记录上下文压缩等辅助模型用量。</p>}
        {model?.reasoning_effort && model.execution_started !== false && <p>实际请求思考深度 · {model.reasoning_effort}</p>}
        <p>本次尝试模型用量（Token）{!metering && ' · 不可用'}</p>
        {metering && <dl className="task-step-metering">
          <div><dt>输入（未缓存）</dt><dd>{metering.tokens.uncached_input_tokens ?? '不可用'}</dd></div>
          <div><dt>输出</dt><dd>{metering.tokens.output_tokens ?? '不可用'}</dd></div>
          <div><dt>缓存读取</dt><dd>{metering.tokens.cache_read_tokens ?? '不可用'}</dd></div>
          <div><dt>缓存写入</dt><dd>{metering.tokens.cache_write_tokens ?? '不可用'}</dd></div>
        </dl>}
        {metering?.details && <p>含辅助调用的合计 · 输入 {metering.details.tokens.input_tokens ?? '未报告'} · 输出 {metering.details.tokens.output_tokens ?? '未报告'} · 思考 {metering.details.tokens.reasoning_output_tokens ?? '未报告'} Token</p>}
        {metering?.settlement_incomplete && <p>执行提前结束，仅显示模型已报告的用量。</p>}
        <p>上下文压缩{metering?.context_compactions
          ? <> · 摘要 {metering.context_compactions.summaries} 次 · 工具结果裁剪 {metering.context_compactions.tool_result_prunes} 次</>
          : ' · 不可用'}</p>
      </details>
    </div>}
    {node && renderEvidence?.(node)}
    {(assignment || description || step.definition?.raw.runtime_step != null || node) && <details className="task-step-more"
      onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>更多步骤详情</summary>
      {open && <div className="task-step-more-body" data-orchestra-motion="detail">
        {step.definition?.raw.runtime_step != null && <p>运行中新增 · 来源角色：{String((step.definition.raw.runtime_step as { source_title: string }).source_title)}</p>}
        {description && <section><h5>步骤职责</h5><p>{description}</p></section>}
        {assignment && <section><h5>模型诊断</h5>
          <p>{MODEL_LEVELS[assignment.complexity]?.label} · {assignment.reason}</p>
          {assignment.settings_revision != null && <p>按用户配置 · 修订 {assignment.settings_revision}</p>}
        </section>}
        {node && <details>
          <summary>查看技术记录</summary>
          <p>步骤编号 <code>{node.node_id}</code> · 尝试编号 <code>{node.node_run_id}</code></p>
          <p>状态 <code>{node.status}</code>{node.hang_reason && <> · 原因 <code>{node.hang_reason}</code></>}</p>
        </details>}
      </div>}
    </details>}
    {onOpenRun && node && <button type="button" className="task-quiet-button" onClick={(event) => onOpenRun(event.currentTarget)}>查看这次运行</button>}
  </div>
}

const heartbeatExpected = new Set(['dispatched', 'started', 'stopping', 'timing_out'])

function heartbeatNotice(node: NodeRunView): string | null {
  if (!node.heartbeat_at || !heartbeatExpected.has(node.status)) return null
  const seconds = Math.floor((Date.now() - Date.parse(node.heartbeat_at)) / 1000)
  return seconds > 30 ? `${COPY.heartbeatStopped} ${seconds} 秒` : null
}

function needsAttention(node: NodeRunView | null) {
  if (!node) return false
  const { tone } = nodeExecutionPhase(node)
  return tone === 'blocked' || tone === 'failed' || Boolean(node.hang_reason || node.active_decision_ids.length || heartbeatNotice(node))
}

export function formatTaskDate(value: string, timeZone?: string): string {
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).format(at)
}

export function runDuration(run: Pick<RunSummary, 'started_at' | 'ended_at' | 'observed_duration_ms'> | null | undefined): string | null {
  if (!run || run.observed_duration_ms === null) return null
  const estimated = run.observed_duration_ms === undefined
  const ms = run.observed_duration_ms ?? (Date.parse(run.ended_at ?? '') - Date.parse(run.started_at ?? ''))
  if (!Number.isFinite(ms) || ms < 0) return null
  const prefix = estimated ? '约 ' : ''
  if (ms < 1000) return `${prefix}${ms} 毫秒`
  if (!estimated && ms < 10_000) return `${ms / 1000} 秒`
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  return prefix + (minutes ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`)
}
