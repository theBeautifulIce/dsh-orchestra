import { MemoryDisclosure } from './memory-disclosure.tsx'
import { ApprovalRegister } from './approval-register.tsx'
import { ReworkPanel } from './rework-panel.tsx'
import type { ReworkApi } from '../api/rework.ts'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { DecisionView, MemoryApprovalCard } from '../api/types.ts'
import { DecisionConfirmationRequired, describeDecisionError, type DecisionCommandsApi, type DecisionResolveInput } from '../api/decision-commands.ts'
import { DecisionReceipt, useDecisionReceipts } from './decision-receipt.tsx'
import { newOperationId } from '../api/workflow-commands.ts'
import { COPY } from './copy.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { usePanelCommandsEnabled } from './shell.tsx'
import { priorityRank } from '../../core/decision-priority.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'
import { decisionActionConsequence, decisionActionLabel, describeDecision, isWorkflowApproval } from '../../core/decision-display.ts'
import { REVIEW_LAYOUT_CSS } from './review-layout.ts'

export { priorityRank }

const PRIORITY_LABEL = new Map([['critical', '最高'], ['urgent', '紧急'], ['high', '高'], ['normal', '普通'], ['low', '低']])
const FIELD_LABEL = new Map([
  ['allowed_resolutions', '处理选项'], ['priority', '优先级'], ['priority_reason', '优先级依据'],
  ['required_evidence', '核验材料'], ['target_summary', '事项说明'], ['payload', '事项内容'],
])
const APPROVER_LABEL: Readonly<Record<string, string>> = { human: '需要你确认', either: '你或已授权的执行者', agent: '已授权的核验智能体' }

// Preserve missing protocol details in the developer view; user guidance never invents evidence.
const NOT_PROVIDED = '服务端未提供'

function optionalReason(reason: string | null | undefined, fallback = NOT_PROVIDED): string {
  return reason ? operatorReason(reason) : fallback
}

function missingFields(fields: string[]): string {
  return [...new Set(fields.map((field) => FIELD_LABEL.get(field) ?? '部分事项信息'))].join('、')
}

/** 同优先级先处理等待时间较长的决定，缺失优先级的决定仍按等待时间排序。 */
export function sortDecisions(items: DecisionView[]): DecisionView[] {
  return [...items].sort((a, b) => {
    const byPriority = priorityRank(b.priority) - priorityRank(a.priority)
    if (byPriority !== 0) return byPriority
    const createdA = Date.parse(a.created_at) || 0
    const createdB = Date.parse(b.created_at) || 0
    if (createdA !== createdB) return createdA - createdB
    return a.decision_id === b.decision_id ? 0 : a.decision_id < b.decision_id ? -1 : 1
  })
}

export type DecisionInboxProps = {
  scopeLabel?: string
  api: ResourcesApi
  rework?: ReworkApi
  reworkPlannerEnabled?: boolean
  commands?: DecisionCommandsApi
  reloadVersion?: number
  onSnapshot?: (asOfSeq: number) => void
  decisionId?: string
  onShowAll?: () => void
  onManageDecision?: (decision: DecisionView) => void
}

type Notice = { text: string; tone: 'ok' | 'error' }
const DECISION_VIEWS = { inbox: '待处理', active: '全部进行中', history: '已处理' } as const

export function DecisionInbox({ api, commands, rework, reworkPlannerEnabled, reloadVersion = 0, onSnapshot, decisionId, onShowAll, scopeLabel, onManageDecision }: DecisionInboxProps) {
  const canWrite = usePanelCommandsEnabled(true)
  const [items, setItems] = useState<DecisionView[]>([])
  const [cursor, setCursor] = useState<string | undefined>()
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [decisionView, setDecisionView] = useState<keyof typeof DECISION_VIEWS>('inbox')
  const history = decisionView === 'history'
  const lastReload = useRef(reloadVersion)
  const [selected, setSelected] = useState<string[]>([])
  const [developerView, setDeveloperView] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cardNotices, setCardNotices] = useState<Record<string, Notice>>({})
  const [pending, setPending] = useState<{ input: DecisionResolveInput; label: string } | null>(null)

  useEffect(() => {
    if (lastReload.current !== reloadVersion) {
      lastReload.current = reloadVersion
      setCursor(undefined)
    }
  }, [reloadVersion])

  useEffect(() => {
    let current = true
    setLoading(true)
    setFailed(false)
    const query = decisionId
      ? api.getDecision(decisionId).then((result) => ({ ...result, data: { items: [result.data], next_cursor: null } }))
      : api.listDecisions({ limit: 50, cursor, query: search || undefined,
        inbox: decisionView === 'inbox' ? 'human' : undefined,
        status: decisionView === 'history' ? 'resolved' : undefined,
      })
    void query.then((result) => {
      if (!current) return
      setItems((previous) => cursor ? [...previous, ...result.data.items] : result.data.items)
      setNextCursor(result.data.next_cursor)
      onSnapshot?.(result.as_of_seq)
    }).catch(() => {
      if (current) setFailed(true)
    }).finally(() => {
      if (current) setLoading(false)
    })
    return () => { current = false }
  }, [api, cursor, retry, decisionView, reloadVersion, onSnapshot, decisionId, search])

  function refresh() { setCursor(undefined); setRetry((value) => value + 1) }

  const sorted = useMemo(() => sortDecisions(decisionId ? items.filter(item=>item.decision_id===decisionId) : items), [items,decisionId])

  function setCardNotice(decisionId: string, value: Notice | null) {
    setCardNotices((previous) => {
      const next = { ...previous }
      if (value) next[decisionId] = value
      else delete next[decisionId]
      return next
    })
  }

  const receipts = useDecisionReceipts(api)
  const locked = (d: DecisionView) => receipts.blocked(d.decision_id, d.current_revision)
  const eligible = (d: DecisionView) => d.status === 'pending' && !d.approver?.startsWith('agent:')
    && !readMemoryApprovalCard(d.payload) && !locked(d)
  const selectionKey = (d: DecisionView) => d.decision_id + ':' + d.current_revision
  const targets = sorted.filter(d => eligible(d) && selected.includes(selectionKey(d)))
  const unavailable = !canWrite || history || failed || loading || busy
  function remember(error: unknown, d: DecisionView) {
    const title = [d.task_title, describeDecision(d).summary].filter(Boolean).join(' · ')
    return receipts.remember(error, d.decision_id, d.current_revision, title)
  }

  function toggleSelected(decisionId: string) {
    setSelected((previous) => previous.includes(decisionId)
      ? previous.filter((id) => id !== decisionId)
      : [...previous, decisionId])
  }

  async function acknowledgeDecision(decision: DecisionView) {
    if (unavailable || !commands || !eligible(decision)) return
    setBusy(true)
    setCardNotice(decision.decision_id, null)
    try {
      await commands.acknowledgeDecision({ decisionId: decision.decision_id, revision: decision.current_revision })
      setCardNotice(decision.decision_id, { text: '已接手。', tone: 'ok' })
      refresh()
    } catch (error) {
      if (!remember(error, decision)) setCardNotice(decision.decision_id, { text: describeDecisionError(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function resolveDecision(input: DecisionResolveInput, label: string) {
    const { decisionId } = input
    const decision = sorted.find(d => d.decision_id === decisionId && d.current_revision === input.revision)
    if (unavailable || !commands || !decision || locked(decision)) return
    setBusy(true)
    setPending(null)
    setCardNotice(decisionId, null)
    try {
      await commands.resolveDecision(input)
      setCardNotice(decisionId, { text: `已处理：${label}。`, tone: 'ok' })
      refresh()
    } catch (error) {
      if (error instanceof DecisionConfirmationRequired) {
        setPending({ input: { ...input, confirmation: error.confirmation }, label })
      } else if (!remember(error, decision)) setCardNotice(decisionId, { text: describeDecisionError(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  // 批量只做接手：处理一次一条，没有「忽略」。
  async function acknowledgeSelected() {
    if (unavailable || !commands || targets.length === 0) return
    setBusy(true)
    setNotice(null)
    const failures: string[] = []
    let done = 0
    for (const decision of targets) {
      const decisionId = decision.decision_id
      setCardNotice(decisionId, null)
      try {
        await commands.acknowledgeDecision({ decisionId, revision: decision.current_revision })
        done += 1
      } catch (error) {
        const reason = remember(error, decision) ? '结果待核实' : describeDecisionError(error)
        failures.push([decision.task_title, describeDecision(decision).summary, reason].filter(Boolean).join(' · '))
      }
    }
    setSelected([])
    setBusy(false)
    setNotice(failures.length > 0
      ? { text: `批量接手完成 ${done} 条，${failures.length} 条未确认：${failures.join('；')}`, tone: 'error' }
      : { text: `已批量接手 ${done} 条。`, tone: 'ok' })
    refresh()
  }

  function checks(id?: string) {
    return receipts.entries.filter(entry => !id || entry.decisionId === id).map(entry =>
      <DecisionReceipt key={entry.operationId} api={api} entry={entry} onVerified={() => {
        receipts.remove(entry.operationId)
        const verified = { text: '已核实原操作回执。' + entry.title, tone: 'ok' } as const
        setCardNotice(entry.decisionId, verified)
        setNotice(verified)
        refresh()
      }}/>)
  }
  const renderCard = (decision: DecisionView) => <div key={decision.decision_id}>
    {!decisionId && checks(decision.decision_id)}
    <DecisionCard
      api={api}
      decision={decision}
      commands={history || failed || loading || !canWrite ? undefined : commands}
      onManage={!history&&!failed&&!loading&&onManageDecision ? ()=>onManageDecision(decision) : undefined}
      developerView={developerView}
      busy={busy || locked(decision)}
      notice={cardNotices[decision.decision_id]}
      onAcknowledge={() => { void acknowledgeDecision(decision) }}
      onResolve={(resolution, label, selectedNodeId, evidenceId) => { void resolveDecision({
        decisionId: decision.decision_id, revision: decision.current_revision, resolution,
        ...(decision.content_hash ? { contentHash: decision.content_hash } : {}),
        ...(selectedNodeId ? { selectedNodeId } : {}),
        ...(evidenceId ? { evidenceId } : {}),
        ...(resolution === 'confirm_started_attested' ? { attestationId: `att_${newOperationId()}` } : {}),
      }, label) }}
      confirmation={!history && pending?.input.decisionId === decision.decision_id
        && pending.input.revision === decision.current_revision && pending.input.contentHash === (decision.content_hash ?? undefined)
        && decision.status !== 'resolved' && <div role="group" aria-label="再次确认这条决定" className="ops-decision-confirmation">
          <strong>确认{pending.label}？</strong>
          <button type="button" disabled={unavailable || !commands || locked(decision)} style={buttonStyle} onClick={() => {
            void resolveDecision(pending.input, pending.label)
          }}>确认处理</button>
          <button type="button" style={buttonStyle} onClick={() => setPending(null)}>取消</button>
        </div>}
    />
  </div>

  return <section aria-labelledby="decision-inbox-title" className="ops-page ops-decisions-page">
    <style>{REVIEW_LAYOUT_CSS}</style>
    <header className="ops-page-header">
      <div><h1 data-orchestra-motion="title" id="decision-inbox-title">审批中心</h1><p className="ops-meta">{scopeLabel ? `这里显示${scopeLabel}的审批事项。` : '先核对上下文与证据，再处理需要你决定的事项。'}</p></div>
      {decisionId && onShowAll && <button type="button" className="ops-button" onClick={onShowAll}>查看全部决定</button>}
      <button type="button" onClick={refresh} disabled={loading} className="ops-button">{loading ? '正在更新…' : '刷新'}</button>
    </header>
    {rework && !decisionId && <ReworkPanel api={api} commands={rework} plannerEnabled={reworkPlannerEnabled} reloadVersion={reloadVersion} onSnapshot={onSnapshot} />}
    <div className="ops-toolbar">
    {!decisionId && <div role="group" aria-label="决定视图" className="ops-tabs">
      {Object.entries(DECISION_VIEWS).map(([value, label]) => <button type="button" key={value} aria-pressed={value === decisionView}
        onClick={() => {
          setItems([]); setSelected([]); setPending(null); setNextCursor(null); setCursor(undefined)
          setDecisionView(value as keyof typeof DECISION_VIEWS); setRetry((version) => version + 1)
        }}>{label}</button>)}
    </div>}
    <div className="ops-actions">
      {!history && !decisionId && <>
      <span style={mutedStyle}>已选 {targets.length} 条</span>
      <button type="button" onClick={() => { void acknowledgeSelected() }} disabled={unavailable || !commands || targets.length === 0} className="ops-button">批量接手</button>
      </>}
      <label style={toggleStyle}>
        <input
          type="checkbox"
          aria-label="开发者视图"
          checked={developerView}
          onChange={(event) => setDeveloperView(event.target.checked)}
        />
        开发者视图
      </label>
    </div>
    </div>
    {!decisionId && <form className="ops-actions" onSubmit={e => {
      e.preventDefault()
      if (draft.trim() !== search) { setItems([]); setCursor(undefined); setNextCursor(null); setSelected([]); setPending(null); setSearch(draft.trim()) }
    }}><input className="ops-field" aria-label="搜索审批事项" placeholder="事项、任务或编号" maxLength={256} value={draft} onChange={e => setDraft(e.target.value)}/>
      <button className="ops-button" type="submit">搜索</button></form>}
    {checks(decisionId)}
    {notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} style={notice.tone === 'error' ? errorTextStyle : mutedStyle}>{notice.text}</p>}
    {failed && <div role="alert" data-orchestra-motion="notice" style={errorStyle}><span>{COPY.queryFailed}</span><button type="button" onClick={refresh} style={buttonStyle}>{COPY.retry}</button></div>}
    {loading && <p role="status" data-orchestra-loading="true" style={mutedStyle}>正在读取决定事项…</p>}
    {!loading && !failed && items.length === 0 && <p className="ops-surface ops-empty">{scopeLabel}{history
      ? '还没有已处理的决定。' : COPY.emptyDecisions}{scopeLabel && !history && ' 可从任务所在会话的审批通知打开对应待办。'}</p>}
    {decisionId ? <div className="ops-decision-grid" data-focused="true">{sorted.map(renderCard)}</div> :
      <ApprovalRegister rows={sorted} label="审批事项" identify={d => d.decision_id} empty={null}
        onDismiss={() => setPending(null)}
        summarize={d => {
          const description = describeDecision(d)
          const memory = readMemoryApprovalCard(d.payload)
          return { title: memory?.title || description.summary, context: [description.title,d.task_title,d.step_title].filter(Boolean).join(' · '),
            status: d.approver?.startsWith('agent:') && d.status !== 'resolved' ? '由授权核验主体处理' : operatorStatus(d.status),
            at:d.created_at, note:d.confirm_required ? '需二次确认' : undefined }
        }}
        prefix={d => !history && !failed && canWrite && commands && eligible(d)
          ? <label><input type="checkbox" aria-label="选择这条决定" checked={selected.includes(selectionKey(d))} disabled={busy || loading}
              onChange={() => toggleSelected(selectionKey(d))}/></label> : null}
        detail={d => <><label style={toggleStyle}><input type="checkbox" checked={developerView}
          onChange={e=>setDeveloperView(e.target.checked)}/>显示技术编号</label>{renderCard(d)}</>}/>}
    {nextCursor && !failed && <button type="button" disabled={loading} onClick={() => setCursor(nextCursor)} style={buttonStyle}>加载更多</button>}
  </section>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 认出服务端 buildApprovalCard 落到决定 payload 里的审批卡（规格 §9.6）。
 * 认不出就返回 null，这条决定仍按普通决定卡片渲染。
 */
export function readMemoryApprovalCard(payload: unknown): MemoryApprovalCard | null {
  if (!isRecord(payload)) return null
  if (payload.kind !== 'audit_result') return null
  if (typeof payload.title !== 'string' || payload.title.length === 0) return null
  if (typeof payload.summary_line !== 'string') return null
  const rawItems = Array.isArray(payload.items) ? payload.items.filter(isRecord) : []
  const rawButtons = Array.isArray(payload.buttons) ? payload.buttons.filter(isRecord) : []
  return {
    kind: 'audit_result',
    title: payload.title,
    summary_line: payload.summary_line,
    items: rawItems.map((item) => ({
      client_key: typeof item.client_key === 'string' ? item.client_key : undefined,
      layer: typeof item.layer === 'string' ? item.layer : '',
      title: typeof item.title === 'string' ? item.title : '',
      digest: typeof item.digest === 'string' ? item.digest : '',
      judge_reason: typeof item.judge_reason === 'string' ? item.judge_reason : null,
    })),
    buttons: rawButtons.map((button) => ({
      label: typeof button.label === 'string' ? button.label : '',
      resolution: typeof button.resolution === 'string' ? button.resolution : '',
    })),
    allowed_resolutions: Array.isArray(payload.allowed_resolutions)
      ? payload.allowed_resolutions.filter((value): value is string => typeof value === 'string')
      : [],
    resolve_payload: isRecord(payload.resolve_payload) ? payload.resolve_payload : {},
    expand_label: typeof payload.expand_label === 'string' && payload.expand_label.length > 0
      ? payload.expand_label
      : '为什么记这条',
    batch_id: typeof payload.batch_id === 'string' ? payload.batch_id : null,
    evaluation_id: typeof payload.evaluation_id === 'string' ? payload.evaluation_id : null,
    proposal_hash: typeof payload.proposal_hash === 'string' ? payload.proposal_hash : null,
  }
}

function DecisionCard(props: {
  api: ResourcesApi
  decision: DecisionView
  commands?: DecisionCommandsApi
  developerView: boolean
  onManage?: ()=>void
  busy: boolean
  notice?: Notice
  onAcknowledge: () => void
  onResolve: (resolution: string, label: string, selectedNodeId?: string, evidenceId?: string) => void
  confirmation?: ReactNode
}) {
  const { decision } = props
  const actionDescriptionId = useId()
  const [selectedBranch, setSelectedBranch] = useState('')
  const [attestedRevision, setAttestedRevision] = useState<number | null>(null)
  const attest = attestedRevision === decision.current_revision
  const description = describeDecision(decision)
  const businessApproval=isWorkflowApproval(decision)
  const agentOnly = decision.approver?.startsWith('agent:') === true
  const status = agentOnly && decision.status !== 'resolved' ? '由授权核验主体处理' : operatorStatus(decision.status)
  const choices = (decision.allowed_resolutions ?? []).flatMap((value) => {
    const verdict = value === 'confirm_applied' ? 'applied' : value === 'confirm_not_applied' ? 'not_applied' : null
    const evidenceId = verdict ? decision.available_effect_evidence?.[verdict] : undefined
    if (verdict && !evidenceId) return []
    const label = decisionActionLabel(decision, value)
    return label ? [{ value, label, evidenceId }] : []
  })
  const branches = decision.kind === 'rule_ambiguous' && isRecord(decision.payload) && Array.isArray(decision.payload.edges)
    ? decision.payload.edges.filter((value): value is string => typeof value === 'string') : []
  const priority = decision.priority && PRIORITY_LABEL.get(decision.priority)
  const evidence = [...new Set((decision.required_evidence ?? []).map(operatorReason))]
  const missing = decision.projection_missing ?? []
  const conflict = decision.kind === 'report_contradicted' && isRecord(decision.payload) ? decision.payload : null
  const ordinaryResolution = decision.closed_reason === 'approved' && isRecord(decision.payload) && isRecord(decision.payload.ordinary_recovery)
    && typeof decision.payload.resolution === 'string' ? decisionActionLabel(decision, decision.payload.resolution) : undefined
  const restored = decision.kind === 'abandon_ack' && decision.closed_reason === 'rejected'
    && isRecord(decision.payload) && Array.isArray(decision.payload.affected)
  // 记忆审批卡：卡上的两个按钮由服务端给的标签与 resolution 组成，前端不猜。
  const memoryCard = useMemo(() => readMemoryApprovalCard(decision.payload), [decision.payload])
  if (memoryCard && decision.status !== 'resolved') {
    return <MemoryApprovalCardView
      api={props.api}
      decision={decision}
      card={memoryCard}
      commands={props.commands}
      developerView={props.developerView}
      busy={props.busy}
      notice={props.notice}
      onResolve={props.onResolve}
      confirmation={props.confirmation}
      onManage={props.onManage}
    />
  }
  return <article className="ops-decision-card" data-orchestra-motion="block">
    <header className="ops-decision-header">
      <h2>{description.title}</h2>
      <strong className="ops-decision-state" data-tone={decision.status === 'resolved' ? 'resolved'
        : !agentOnly && decision.status === 'blocked_for_human' ? 'warning' : undefined}>
        {status}
      </strong>
    </header>
    {priority && (!businessApproval || priority!=='普通') && <p className="ops-decision-priority"><strong>优先级：{priority}</strong>{decision.priority_reason && decision.priority_reason !== '按常规审批流程处理。'
      ? ` · ${operatorReason(decision.priority_reason)}` : ''}</p>}
    <div className="ops-decision-subject"><span className="ops-decision-subject-label">{businessApproval?'请确认':'待处理事项'}</span><p className="ops-decision-summary">{description.summary}</p></div>
    <dl className="ops-decision-details">
      {decision.task_title && <><dt>所属任务</dt><dd>{decision.task_title}</dd></>}
      {decision.step_title && <><dt>涉及步骤</dt><dd>{decision.step_title}{decision.attempt ? ` · 第 ${decision.attempt} 次尝试` : ''}</dd></>}
      {!businessApproval&&<><dt>处理原因</dt><dd>{description.reason}</dd></>}
      {conflict && typeof conflict.report_id === 'string' && <><dt>回报 ID</dt><dd>{conflict.report_id}</dd></>}
      {conflict && typeof conflict.report_status === 'string' && <><dt>回报结论</dt><dd>{operatorStatus(conflict.report_status)}</dd></>}
      {conflict && typeof conflict.report_attempt === 'number' && <><dt>执行尝试</dt><dd>第 {conflict.report_attempt} 次</dd></>}
      {decision.approver && <><dt>处理权限</dt><dd>{agentOnly ? APPROVER_LABEL.agent
        : Object.hasOwn(APPROVER_LABEL, decision.approver) ? APPROVER_LABEL[decision.approver] : '处理人待确认'}</dd></>}
      {(!businessApproval||evidence.length>0)&&<><dt>如何核对</dt><dd>{description.evidenceGuidance}{evidence.length > 0 && <span className="ops-decision-evidence">需核对的材料：{evidence.join('、')}。</span>}</dd></>}
      <dt>处理期限</dt><dd>{memoryCard && decision.expires_at ? formatDate(decision.expires_at) + ' · 到期未批准，批次关闭。'
        : <>{decision.expires_at && decision.kind !== 'report_contradicted' && `${formatDate(decision.expires_at)} · `}{description.expiry}</>}</dd>
      {decision.status === 'resolved' && <><dt>处理结果</dt><dd>{decision.kind === 'report_contradicted'
        && (decision.closed_reason === 'approved' || decision.closed_reason === 'rejected')
        ? decisionActionLabel(decision, decision.closed_reason === 'approved' ? 'uphold_report' : 'uphold_decision')
        : restored ? '已驳回放弃并恢复跟踪'
          : ordinaryResolution ?? decisionActionLabel(decision, decision.closed_reason ?? '') ?? optionalReason(decision.closed_reason)}</dd></>}
      {decision.status === 'resolved' && decision.resolved_by && <><dt>处理人</dt><dd>{agentOnly ? '授权核验主体' : '已记录，见开发者视图'}</dd></>}
      {decision.status === 'resolved' && decision.decided_at && <><dt>处理时间</dt><dd>{formatDate(decision.decided_at)}</dd></>}
    </dl>
    {businessApproval&&<details className="ops-decision-guidance"><summary>核对说明</summary><p>{description.reason}</p><p>{description.evidenceGuidance}</p>{decision.required_evidence?.length===0&&<p>本项未要求额外核验材料；仍须核对审批事项。</p>}</details>}
    {props.developerView && <dl className="ops-review-technical">
      <dt>决定 ID</dt><dd>{decision.decision_id}</dd>
      <dt>运行 ID</dt><dd>{decision.run_id}</dd>
      <dt>节点运行 ID</dt><dd>{decision.node_run_id}</dd>
      {decision.resolved_by && <><dt>处理人标识</dt><dd>{decision.resolved_by}</dd></>}
      {missing.length > 0 && <><dt>缺少的字段</dt><dd>{missing.join('、')}</dd></>}
    </dl>}
    {decision.confirm_required && <p style={warningStyle}>处理前需要再次确认。</p>}
    {missing.length > 0 && <p style={mutedStyle}>当前记录缺少：{missingFields(missing)}。请先核对已有信息。</p>}
    {!agentOnly && !props.commands && ['pending','acknowledged','blocked_for_human'].includes(decision.status) && <p style={mutedStyle}>当前仅查看审批记录。{props.onManage?'请进入授权办理页，再批准或拒绝。':'当前办理条件尚未确认；请核对来源及授权状态。'}</p>}
    {props.onManage&&!props.commands&&!agentOnly&&['pending','acknowledged','blocked_for_human'].includes(decision.status)&&<button type="button" className="ops-button" onClick={props.onManage}>办理此审批</button>}
    {!agentOnly && decision.status !== 'resolved' && <div className="ops-decision-handling">
      <h3 className="ops-decision-handling-title">处理方式与结果</h3>
      {decision.status === 'pending' && props.commands && <div className="ops-actions">
      <button type="button" className="ops-button" onClick={props.onAcknowledge} disabled={!props.commands || props.busy}>接手</button>
      <span className="ops-meta">接手仅登记负责人，不会批准或启动任务。</span>
      </div>}
      {branches.length > 0 && choices.some(({ value }) => value === 'approved') && <label style={toggleStyle}>
        后续分支
        <select className="ops-field" aria-label="后续分支" value={selectedBranch} onChange={event => setSelectedBranch(event.target.value)}>
          <option value="">请选择分支</option>
          {branches.map(id => <option key={id} value={id}>{id}</option>)}
        </select>
      </label>}
      {choices.some(({ value }) => value === 'confirm_started_attested') && <label style={toggleStyle}>
        <input type="checkbox" checked={attest} disabled={!props.commands || props.busy}
          onChange={(event) => setAttestedRevision(event.target.checked ? decision.current_revision : null)} />
        我已核对本次执行的日志或会话，亲自确认它已启动。
      </label>}
      <div className="ops-decision-options">
      {choices.map(({ value, label, evidenceId }) => <div className="ops-decision-option" key={value}>
        <button
          key={value}
          type="button"
          className="ops-button"
          aria-describedby={`${actionDescriptionId}-${value}`}
          onClick={() => props.onResolve(value, label, value === 'approved' && branches.length ? selectedBranch : undefined, evidenceId)}
          disabled={!props.commands || props.busy || (value === 'approved' && branches.length > 0 && !branches.includes(selectedBranch))
            || (value === 'confirm_started_attested' && !attest)}
        >{label}</button>
        <p id={`${actionDescriptionId}-${value}`}>{decisionActionConsequence(decision, value)}</p>
      </div>)}
      </div>
    </div>}
    {props.confirmation}
    {decision.status !== 'resolved' && choices.length === 0 && <p style={mutedStyle}>{optionalReason(decision.resolution_unavailable_reason, '当前没有可从这里执行的处理选项。')}</p>}
    {props.notice && (
      <p role={props.notice.tone === 'error' ? 'alert' : 'status'} style={props.notice.tone === 'error' ? errorTextStyle : mutedStyle}>
        {props.notice.text}
      </p>
    )}
  </article>
}

/** 记忆审批卡：标题、首行、每条一行、两个按钮；技术编号只在开发者视图里出现。 */
function MemoryApprovalCardView(props: {
  api: ResourcesApi
  decision: DecisionView
  card: MemoryApprovalCard
  onManage?: ()=>void
  commands?: DecisionCommandsApi
  developerView: boolean
  busy: boolean
  notice?: Notice
  onResolve: (resolution: string, label: string) => void
  confirmation?: ReactNode
}) {
  const { decision, card } = props
  const [opened, setOpened] = useState<string | null>(null)
  const actionDescriptionId = useId()
  const missing = decision.projection_missing ?? []
  // 按标签找服务端给的按钮与 resolution；找不到就是服务端没投影出来，这里不替它编。
  const choices = decision.allowed_resolutions ?? []
  const approve = card.buttons.find((button) => button.resolution === 'approved' && choices.includes(button.resolution))
  const decline = card.buttons.find((button) => button.resolution === 'rejected' && choices.includes(button.resolution))
  const incomplete = approve === undefined || decline === undefined
  return <article className="ops-decision-card" data-orchestra-motion="block">
    <header className="ops-decision-header">
      <h2>{card.title}</h2>
      <strong className="ops-decision-state" data-tone={decision.status === 'blocked_for_human' ? 'warning' : undefined}>
        {operatorStatus(decision.status)}
      </strong>
    </header>
    <div className="ops-decision-subject">
      <span className="ops-decision-subject-label">记忆写入提议</span>
      <p className="ops-decision-summary">{card.summary_line}</p>
    </div>
    {(decision.task_title || decision.expires_at) && <dl className="ops-decision-details">
      {decision.task_title && <><dt>所属任务</dt><dd>{decision.task_title}</dd></>}
      {decision.expires_at && <><dt>处理期限</dt><dd>{formatDate(decision.expires_at)} · 到期未批准，批次关闭。</dd></>}
    </dl>}
    {card.batch_id && card.items.some(item => !item.client_key) &&
      <p className="ops-meta">历史审批卡未记录条目编号，可在记忆管理中按批次核对原文。</p>}
    <ul className="ops-memory-proposals">
      {card.items.map((item, index) => <li key={`${item.layer}-${index}`}>
        <p className="ops-memory-item-title"><span className="ops-memory-layer">层：{item.layer}</span><span> · </span><strong>{item.title}</strong></p>
        <p style={mutedStyle}>{item.digest}</p>
        <p className="ops-memory-proposal-reason"><span>建议依据</span>{optionalReason(item.judge_reason)}</p>
        {card.batch_id && item.client_key && <MemoryDisclosure api={props.api} batchId={card.batch_id}
          item={{ ...item, client_key: item.client_key }} opened={opened} onOpen={setOpened} />}
      </li>)}
    </ul>
    {props.developerView && <dl className="ops-review-technical">
      <dt>批次 ID</dt><dd>batch_id: {card.batch_id ?? NOT_PROVIDED}</dd>
      <dt>评估 ID</dt><dd>evaluation_id: {card.evaluation_id ?? NOT_PROVIDED}</dd>
      <dt>提议哈希</dt><dd>proposal_hash: {card.proposal_hash ?? NOT_PROVIDED}</dd>
      <dt>决定 ID</dt><dd>decision_id: {decision.decision_id}</dd>
      {missing.length > 0 && <><dt>缺少的字段</dt><dd>{missing.join('、')}</dd></>}
    </dl>}
    {incomplete && decision.resolution_unavailable_reason && <p style={mutedStyle}>{operatorReason(decision.resolution_unavailable_reason)}</p>}
    {incomplete && missing.length > 0 && <p style={mutedStyle}>当前记录缺少：{missingFields(missing)}。</p>}
    {incomplete && missing.length === 0 && !decision.resolution_unavailable_reason && <p style={mutedStyle}>当前没有完整的处理选项。</p>}
    {decision.confirm_required && <p style={warningStyle}>处理前需要再次确认。</p>}
    <div className="ops-decision-handling">
      <h3 className="ops-decision-handling-title">处理方式与结果</h3>
      <div className="ops-decision-options">
      <div className="ops-decision-option">
      <button
        type="button"
        onClick={() => { if (approve) props.onResolve(approve.resolution, approve.label) }}
        disabled={!props.commands || props.busy || !approve}
        className="ops-button ops-review-button"
        aria-describedby={`${actionDescriptionId}-approve`}
      >{approve?.label ?? '按这个方案写入'}</button>
        <p id={`${actionDescriptionId}-approve`}>{decisionActionConsequence(decision, 'approved')}</p>
      </div>
      <div className="ops-decision-option">
      <button
        type="button"
        onClick={() => { if (decline) props.onResolve(decline.resolution, decline.label) }}
        disabled={!props.commands || props.busy || !decline}
        className="ops-button ops-review-button"
        aria-describedby={`${actionDescriptionId}-decline`}
      >{decline?.label ?? '这次不写'}</button>
        <p id={`${actionDescriptionId}-decline`}>{decisionActionConsequence(decision, 'rejected')}</p>
      </div>
      </div>
    </div>
    {props.onManage&&!props.commands&&['pending','acknowledged','blocked_for_human'].includes(decision.status)&&<button type="button" className="ops-button" onClick={props.onManage}>办理此审批</button>}{props.confirmation}
    {props.notice && (
      <p role={props.notice.tone === 'error' ? 'alert' : 'status'} style={props.notice.tone === 'error' ? errorTextStyle : mutedStyle}>
        {props.notice.text}
      </p>
    )}
  </article>
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '时间未知' : date.toLocaleString()
}

const mutedStyle = { margin: '6px 0 0', color: COLOR.inkMuted, fontSize: FONT_PX.body }
const buttonStyle = { minHeight: 44, justifySelf: 'start' as const, padding: '0 14px', border: `1px solid ${COLOR.line}`, borderRadius: 8, background: COLOR.surface, color: COLOR.ink, fontSize: FONT_PX.body, cursor: 'pointer' }
const errorStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 14, color: COLOR.danger, background: '#fff1f0', borderRadius: 8 }
const warningStyle = { padding: 11, borderRadius: 7, background: '#fff8e9', color: COLOR.warning, fontSize: FONT_PX.body }
const toggleStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FONT_PX.body } as const
const errorTextStyle = { margin: '8px 0 0', color: COLOR.danger, fontSize: FONT_PX.body } as const
