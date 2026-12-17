import type { TaskCommands } from '../api/task-commands.ts'
import { StartMemory } from './start-memory.tsx'
import { Fragment, useEffect, useId, useMemo, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { describeDecisionError } from '../api/decision-commands.ts'
import type { MemoryRecoveryApi, MemoryRecoveryView, RecoveryChoice } from '../api/memory-recovery.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { MemoryBatchView, MemoryItemView } from '../api/types.ts'
import { COPY } from './copy.ts'
import { PanelCommandButton } from './shell.tsx'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { REVIEW_LAYOUT_CSS } from './review-layout.ts'

/** 面板上说的每一句状态话：固定十二句，一字不改。 */
export type MemoryCopy = { text: string; tone: 'neutral' | 'wait' | 'good' | 'warn' }

/** 服务端没给的字段一律写明「服务端未提供」，面板不替它编。 */
const NOT_PROVIDED = '服务端未提供'

/** 批次状态 → 面板文案（规格 §9.9 的十二句）。 */
export function memoryCopy(batch: MemoryBatchView): MemoryCopy {
  if (batch.status === 'applying' && batch.recovery_available) return { text: '写入结果待核对', tone: 'wait' }
  switch (batch.status) {
    case 'draft': return { text: '正在整理', tone: 'neutral' }
    case 'evaluating': return { text: '正在检查重复条目', tone: 'neutral' }
    case 'awaiting_human': return { text: `有 ${batch.pending_count} 条待审批`, tone: 'wait' }
    case 'approved': return { text: '已批准，等待写入', tone: 'neutral' }
    case 'applying': return { text: '正在写入', tone: 'neutral' }
    case 'applied': return { text: `已写入 ${batch.applied_count} 条`, tone: 'good' }
    case 'empty': return { text: '无新增条目', tone: 'neutral' }
    case 'blocked': return { text: '存在待核实条目，本批未写入', tone: 'warn' }
    case 'declined': return { text: '审批未通过，本批未写入', tone: 'warn' }
    case 'expired': return { text: '审批已过期，本批未写入', tone: 'warn' }
    case 'failed': return { text: '评估未完成，本批未写入', tone: 'warn' }
    case 'indeterminate': return { text: '部分写入，待核实', tone: 'wait' }
    default: return { text: String(batch.status), tone: 'neutral' }
  }
}

// 没写成的批次：这一类都要向用户解释一句为什么，并给出下一步。
const NOT_WRITTEN_STATUSES = new Set(['blocked', 'declined', 'expired', 'failed', 'indeterminate'])

// 每种没写成的原因配一句可以做的事。
const NEXT_STEP: Record<string, string> = {
  blocked: '请先核实条目依据，再决定是否重新整理。',
  declined: '可修改整理要求后重新提议。',
  expired: '重新整理需发起新一轮审批。',
  failed: '核实失败原因后可修改要求并重新整理。',
  indeterminate: '如果确认不再写入，可终止本次写入。',
}

export type MemoryPanelProps = {
  commands?: Pick<TaskCommands, 'startMemory'>
  api: ResourcesApi
  recovery?: MemoryRecoveryApi
  memoryEnabled?: boolean
  proposalOnly?: boolean
  reloadVersion?: number
  onSnapshot?: (asOfSeq: number) => void
  /** 跳到「等你决定」去看同一张审批卡。 */
  onOpenDecisions?: () => void
  onOpenTasks?: () => void
}

type Notice = { text: string; tone: 'ok' | 'error' }
type ReadResult = {
  retry: number
  cursor?: string
  history: boolean
  reloadVersion: number
  onSnapshot: MemoryPanelProps['onSnapshot']
} & ({ status: 'ready'; batches: MemoryBatchView[]; historyAvailable: boolean; next: string | null } | { status: 'failed'; reason?: string })

const EMPTY_BATCHES: MemoryBatchView[] = []

const RECOVERY_LABEL: Record<RecoveryChoice, string> = {
  confirm_applied: '确认全部写入',
  confirm_not_applied: '确认未写入并重新执行',
  abandon: '放弃这次写入',
  acknowledge_abandon: '签认并结束',
}

function recoveryError(error: unknown): string {
  if (error instanceof ApiError && ['RESOLUTION_NOT_AVAILABLE', 'OPERATION_OUTCOME_UNKNOWN'].includes(error.code)) return error.message
  return describeDecisionError(error)
}

export function MemoryPanel(props: MemoryPanelProps) {
  const { api, recovery, memoryEnabled, proposalOnly } = props
  const [source, setSource] = useState({ api, recovery, memoryEnabled, proposalOnly, generation: 0 })
  // Reset expanded items and recovery proofs before rendering another source or permission mode.
  if (source.api !== api || source.recovery !== recovery
    || source.memoryEnabled !== memoryEnabled || source.proposalOnly !== proposalOnly) {
    setSource({ api, recovery, memoryEnabled, proposalOnly, generation: source.generation + 1 })
  }
  return <MemoryPanelContent key={source.generation} {...props} />
}

function MemoryPanelContent({ api, commands, recovery, memoryEnabled, proposalOnly, reloadVersion = 0, onSnapshot, onOpenDecisions, onOpenTasks }: MemoryPanelProps) {
  const itemDetailsId = useId()
  const [readResult, setReadResult] = useState<ReadResult | null>(null)
  const [retry, setRetry] = useState(0)
  const [history, setHistory] = useState(false)
  const [cursor, setCursor] = useState<string>()
  const [developerView, setDeveloperView] = useState(false)
  const [openedItem, setOpenedItem] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [proof, setProof] = useState<MemoryRecoveryView | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const request = { retry, reloadVersion, onSnapshot, history, cursor }
    void api.listMemoryBatches({cursor,projection:'preview'}, history, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      if (cursor && result.data.next_cursor === cursor) throw new Error('记忆分页未前进，请返回第一页')
      setReadResult({ ...request, status: 'ready', batches: result.data.items, historyAvailable:result.data.history_available===true, next:result.data.next_cursor ?? null })
      if(!history)onSnapshot?.(result.as_of_seq)
    }).catch((error:unknown) => {
      if (!controller.signal.aborted) setReadResult({ ...request, status: 'failed', reason:error instanceof Error?error.message:undefined })
    })
    return () => controller.abort()
  }, [api, retry, reloadVersion, onSnapshot, history, cursor])

  const result = readResult?.retry === retry && readResult.history === history && readResult.cursor === cursor && readResult.reloadVersion === reloadVersion && readResult.onSnapshot === onSnapshot
    ? readResult : null
  const batches = result?.status === 'ready' ? result.batches : EMPTY_BATCHES
  const readOnly = history || memoryEnabled === false
  const paged = Boolean(cursor || (result?.status === 'ready' && result.next))
  function changePage(next?: string) {
    setCursor(next)
    setOpenedItem(null)
    setNotice(null)
    setProof(null)
  }
  const latest = useMemo(() => {
    if (batches.length === 0) return undefined
    return [...batches].sort((a, b) =>
      ((Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0))
      || b.created_at.localeCompare(a.created_at))[0]
  }, [batches])

  // ① 已经写进去的条目。
  const writtenItems = useMemo(() => batches.flatMap((batch) => batch.items
    .filter((item) => item.status === 'applied')
    .map((item) => ({ item, batchId:batch.batch_id, key: JSON.stringify([batch.batch_id, item.client_key]) }))), [batches])
  // ② 还有什么没定。
  const awaitingBatches = useMemo(() => batches.filter((batch) => batch.status === 'awaiting_human'), [batches])
  const pendingTotal = useMemo(() => awaitingBatches.reduce((sum, batch) => sum + batch.pending_count, 0), [awaitingBatches])
  // ③ 哪条没写成。
  const notWrittenBatches = useMemo(() => batches.filter((batch) => NOT_WRITTEN_STATUSES.has(batch.status)), [batches])

  async function inspectBatch(batch: MemoryBatchView) {
    if (readOnly || !recovery) return
    setBusy(true)
    setNotice(null)
    setProof(null)
    try {
      setProof(await recovery.inspect(batch.batch_id))
      setRetry((value) => value + 1)
    } catch (error) {
      setNotice({ text: recoveryError(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function resolveRecovery(inspection: MemoryRecoveryView, choice: RecoveryChoice) {
    if (readOnly || !recovery) return
    setBusy(true)
    setNotice(null)
    try {
      await recovery.resolve(inspection, choice)
      setProof(null)
      setNotice({ text: choice === 'abandon' ? '已放弃本次写入，请签认。' : '已记录恢复决定。', tone: 'ok' })
      setRetry((value) => value + 1)
    } catch (error) {
      setProof(null)
      setNotice({ text: recoveryError(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return <section aria-labelledby="memory-panel-title" className="ops-page ops-memory-page">
    <style>{REVIEW_LAYOUT_CSS}</style>
    <header className="ops-page-header">
      <div>
        <h1 data-orchestra-motion="title" id="memory-panel-title">记忆管理</h1>
        <p className="ops-meta">{history ? '正在查看本会话升级前的记忆整理记录。' : readOnly ? '当前宿主未启用记忆整理，页面为只读。连接正常时，仍可查看已有条目和历史整理结果。'
          : proposalOnly ? '当前工作区开放记忆提议和来源核对，写入尚未开放。'
            : memoryEnabled ? '把成功任务中值得复用的经验整理成条目，核对提议和来源后，再批准写入。'
              : '查看任务整理出的记忆条目、提议和来源。'}</p>
        {latest && <p className="ops-meta">{cursor ? '本页最近批次' : '最近批次'} · {batchStateText(latest, readOnly, proposalOnly)}</p>}
      </div>
      {result?.status === 'ready' && <label style={toggleStyle}>
        <input type="checkbox" aria-label="开发者视图" checked={developerView} onChange={(event) => setDeveloperView(event.target.checked)} />
        开发者视图
      </label>}
    </header>
    {(history || (result?.status==='ready' && result.historyAvailable)) &&
      <button type="button" disabled={busy} className="ops-review-button" onClick={()=>{changePage();setHistory(!history)}}>{history?'返回当前记忆':'查看升级前记忆'}</button>}
    {paged && <nav aria-label="记忆批次分页" className="ops-memory-actions">
      <span>以下统计与条目仅涵盖本页。</span>
      {cursor && <button type="button" disabled={busy} className="ops-review-button" onClick={()=>changePage()}>返回第一页</button>}
      {result?.status === 'ready' && result.next && <button type="button" disabled={busy} className="ops-review-button" onClick={()=>changePage(result.next!)}>下一页</button>}
    </nav>}
    {result?.status === 'ready' && notice && <p role={notice.tone === 'error' ? 'alert' : 'status'} style={notice.tone === 'error' ? errorTextStyle : mutedStyle}>{notice.text}</p>}
    {result?.status === 'failed' && <div role="alert" data-orchestra-motion="notice" style={errorStyle}><span>记忆{COPY.queryFailed} {result.reason}</span><button type="button" onClick={() => setRetry((value) => value + 1)} className="ops-review-button">{COPY.retry}</button></div>}
    {!result && <p role="status" data-orchestra-loading="true" style={mutedStyle}>正在读取记忆…</p>}

    {result?.status === 'ready' && <div className="ops-memory-grid">
    <section aria-labelledby="memory-q1-title" className="ops-memory-section ops-memory-written" data-orchestra-motion="block">
      <h2 id="memory-q1-title">已写入条目</h2>
      {writtenItems.length === 0
        ? <p style={mutedStyle}>这次还没有记下东西。</p>
        : <ul className="ops-memory-entries">
          {writtenItems.map(({ item, batchId, key }, index) => <li key={key} data-orchestra-motion="row">
            <div className="ops-memory-entry-header">
              <p className="ops-memory-entry-title">{item.title}</p>
              <span className="ops-memory-layer">层：{item.layer}</span>
            </div>
            <p className="ops-memory-entry-content">{item.digest}</p>
            <button
              type="button"
              onClick={() => setOpenedItem(openedItem === key ? null : key)}
              className="ops-review-button"
              aria-expanded={openedItem === key}
              aria-controls={`${itemDetailsId}-${index}`}
            >{openedItem === key ? '收起' : '展开看全文与来源'}</button>
            {openedItem === key && <div id={`${itemDetailsId}-${index}`} className="ops-memory-detail" data-orchestra-motion="detail">
              <MemoryItemContent api={api} batchId={batchId} item={item} history={history} />
            </div>}
          </li>)}
        </ul>}
    </section>

    <div className="ops-memory-side">
    <section aria-labelledby="memory-q2-title" className="ops-memory-section" data-orchestra-motion="block">
      <h2 id="memory-q2-title">{!readOnly && proposalOnly ? '提议与来源' : '审批与对账'}</h2>
      {awaitingBatches.length === 0
        ? <p style={mutedStyle}>{paged ? '本页没有待确认的记忆。' : !readOnly && proposalOnly ? '没有可查看的提议' : '没有待确认'}</p>
        : <>
          <p style={statusStyle}>{readOnly ? `有 ${pendingTotal} 条提议待确认，当前仅可查看。`
            : proposalOnly ? `有 ${pendingTotal} 条记忆提议可查看` : `有 ${pendingTotal} 条待审批`}</p>
          {!readOnly && <button type="button" onClick={() => onOpenDecisions?.()} disabled={!onOpenDecisions} className="ops-review-button">
            {proposalOnly ? '查看提议' : '查看审批'}
          </button>}
        </>}
      {!readOnly && batches.filter((batch) => batch.recovery_available).map((batch) => {
        const inspection = proof?.batch_id === batch.batch_id ? proof : null
        return <div key={batch.batch_id} className="ops-memory-batch" data-orchestra-motion="row">
          <PanelCommandButton disabled={!recovery || busy} onClick={() => { void inspectBatch(batch) }} className="ops-review-button">
            核对记忆写入
          </PanelCommandButton>
          {inspection && <>
            <p style={mutedStyle}>已写入 {inspection.written_count} 条，未写入 {inspection.missing_count} 条。</p>
            <div className="ops-memory-actions">{inspection.allowed_resolutions.map((choice) => <PanelCommandButton key={choice}
              disabled={busy} className="ops-review-button"
              onClick={() => { void resolveRecovery(inspection, choice) }}>{RECOVERY_LABEL[choice]}</PanelCommandButton>)}
            </div>
          </>}
        </div>
      })}
    </section>

    <section aria-labelledby="memory-q3-title" className="ops-memory-section" data-orchestra-motion="block">
      <h2 id="memory-q3-title">未写入条目</h2>
      {notWrittenBatches.length === 0
        ? <p style={mutedStyle}>没有未写入条目。</p>
        : notWrittenBatches.map((batch) => {
          const hideItems = batch.status === 'indeterminate'
          const notWritten = batch.items.filter((item) => item.status !== 'applied')
          return <div key={batch.batch_id} className="ops-memory-batch" data-orchestra-motion="row">
            <p style={statusStyle}>{batchStateText(batch, readOnly)}</p>
            {!readOnly && <p style={mutedStyle}>{NEXT_STEP[batch.status] ?? '请先核实写入结果。'}</p>}
            {!readOnly && memoryEnabled && commands && batch.source_run_id && ['declined','failed','expired'].includes(batch.status) &&
              <StartMemory key={batch.batch_id} runId={batch.source_run_id} commands={commands} retry
                onOpenMemory={()=>{changePage(undefined);setRetry(n=>n+1)}}/>}
            {!hideItems && notWritten.map((item) => <p key={item.client_key} style={mutedStyle}>
              {item.title}：{item.judge_reason ?? '这次没有写进去'}
            </p>)}
          </div>
        })}
    </section>

    <section aria-labelledby="memory-q4-title" className="ops-memory-section" data-orchestra-motion="block">
      <h2 id="memory-q4-title">整理状态</h2>
      {readOnly ? <p style={mutedStyle}>{latest ? '以上是最近一次整理的记录。' : '暂无整理记录。'}</p>
        : !latest ? <div><p style={mutedStyle}>要记录这次任务的经验，打开成功运行的「结果」，选择「整理为记忆」，写下希望保留的内容。</p>
            {memoryEnabled && onOpenTasks && <button type="button" onClick={onOpenTasks} className="ops-review-button">去任务中选择一次成功运行</button>}
          </div>
        : <>
          {latest.status === 'failed' || latest.status === 'declined'
            ? <>
              <p style={mutedStyle}>可从原任务的「结果」中打开「整理为记忆」，修改整理要求后新建批次。</p>
            </>
            : <p style={mutedStyle}>{latest.status === 'awaiting_human'
              ? proposalOnly ? '可以查看提议及其来源' : '先确认要写哪几条'
              : '这次不用再记了'}</p>}
        </>}
    </section>
    </div>

    </div>}
    {result?.status === 'ready' && developerView && <dl className="ops-review-technical">
      {batches.map((batch) => <Fragment key={batch.batch_id}>
        <dt>批次 ID</dt><dd>batch_id: {batch.batch_id}</dd>
        <dt>评估 ID</dt><dd>evaluation_id: {batch.evaluation_id ?? NOT_PROVIDED}</dd>
        <dt>提议哈希</dt><dd>proposal_hash: {batch.proposal_hash ?? NOT_PROVIDED}</dd>
        <dt>决定 ID</dt><dd>decision_id: {batch.decision_id ?? NOT_PROVIDED}</dd>
        <dt>任务 ID</dt><dd>task_id: {batch.task_id}</dd>
      </Fragment>)}
    </dl>}
  </section>
}

function MemoryItemContent({api,batchId,item,history}: {api:ResourcesApi;batchId:string;item:MemoryItemView;history:boolean}) {
  const [attempt,setAttempt]=useState(0)
  const [read,setRead]=useState<{item:MemoryItemView}|{error:string}>()
  useEffect(()=>{
    if(!item.content_deferred)return
    const controller=new AbortController()
    setRead(undefined)
    void api.getMemoryItem(batchId,item.client_key,history,controller.signal).then(result=>{
      if(!controller.signal.aborted)setRead({item:result.data.item})
    }).catch((error:unknown)=>{
      if(!controller.signal.aborted)setRead({error:error instanceof Error?error.message:'记忆全文读取失败'})
    })
    return ()=>controller.abort()
  },[api,batchId,item.client_key,item.content_deferred,history,attempt])
  if(item.content_deferred && !read)return <p role="status">正在读取全文…</p>
  if(read && 'error' in read)return <div role="alert">{read.error} <button type="button" onClick={()=>setAttempt(n=>n+1)}>重试</button></div>
  const full=read && 'item' in read?read.item:item
  return <><p style={mutedStyle}>全文：{full.content ?? NOT_PROVIDED}</p><p style={mutedStyle}>来源：{full.source ?? NOT_PROVIDED}</p></>
}

function batchStateText(batch: MemoryBatchView, readOnly: boolean, proposalOnly?: boolean): string {
  if (batch.status === 'awaiting_human' && (readOnly || proposalOnly)) {
    return `有 ${batch.pending_count} 条${readOnly ? '提议待确认' : '提议可查看'}`
  }
  if (readOnly) {
    if (batch.status === 'approved') return '已批准，尚未写入'
    if (batch.status === 'applying' || batch.status === 'indeterminate') return '写入结果待核对'
  }
  return memoryCopy(batch).text
}

const mutedStyle = { margin: '6px 0 0', color: COLOR.inkMuted, fontSize: FONT_PX.body }
const statusStyle = { margin: '8px 0 0', fontSize: FONT_PX.body }
const errorStyle = { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: 14, color: COLOR.danger, background: '#fff1f0', borderRadius: 8 } as const
const errorTextStyle = { margin: '8px 0 0', color: COLOR.danger, fontSize: FONT_PX.body } as const
const toggleStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FONT_PX.body } as const
