import type { ReactElement, ReactNode } from 'react'
import { ORCHESTRA_MESSAGE_SOURCE, isIntakeProgress } from '../core/dsh-message-source.ts'
import { artifactVersionKey, chatArtifactLink, chatAttentionLink, chatAttentionOrder, chatResultExcerpts, taskReceiptLocation,
  type ChatArtifactLink, type ChatAttentionLink, type ChatAttentionOrder, type ChatResultExcerpt, type PanelReceiptLocation } from '../core/receipt-location.ts'
import { ArtifactLinks, downloadChatArtifact, openChatArtifact, type ArtifactBrowser, type OpenChatArtifact } from './dsh-artifact-links.tsx'
import type { DshLocalPanelSources } from './dsh-local-panel.tsx'
import { ReceiptAction } from './receipt-action.tsx'
import { orchestraNoticeKind as noticeKind, receiptRunKey, supersedesNotice, type AttentionHistory, type ProjectedReceiptNode } from './receipt-attention-history.ts'
import type { OpenPanelReceipt } from './dsh-panel-navigation.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './panel/tokens.ts'

const slotName = 'conversation.chat.turnTail'

type Notice = { admission?: true; checkpoint?: true; id: string; seq: number; title: string; text: string; artifacts?: ChatArtifactLink[]; attentionLinks?: ChatAttentionLink[];
  final?: true; mailboxReceipt?: true; directReceipt?: true; blockedPlanId?: string; stepExcerpts?: ChatResultExcerpt[];
  taskLocation?:Extract<PanelReceiptLocation,{kind:'task'}>; attentionOrder?: ChatAttentionOrder }
type Event = { type: string; seq: number; surfaceOp?: unknown; data?: unknown }
type Match = { event: Event; location: unknown }
type NoticeContext = { key: string; id: string; start?: Match; state?: Notice }
type Observable<T> = { getSnapshot(): T; subscribe(listener: () => void): () => void }
type TailProps = {
  turn: { turn: number; end?: { data?: { reason?: { kind?: string } } }; data: { get(key: string): unknown } }
  useNotices(turn: string): readonly Notice[] | undefined
  openArtifact?: OpenChatArtifact
  downloadArtifact?: OpenChatArtifact
  sources?: DshLocalPanelSources
  openLocation?: OpenPanelReceipt
  attentionHistory?: AttentionHistory
}

function readNotice(event: Event): Notice | undefined {
  if (event.type !== 'user/message' || event.surfaceOp !== 'append' || !event.data || typeof event.data !== 'object') return
  const data = event.data as { id?: unknown; source?: unknown; content?: unknown }
  if (!data.source || typeof data.source !== 'object' || !Array.isArray(data.content) || typeof data.id !== 'string') return
  const source = data.source as { admission?: unknown; kind?: unknown; form?: unknown; summary?: unknown; artifacts?: unknown; attentionLinks?: unknown;
    final?: unknown; mailboxReceipt?: unknown; directReceipt?: unknown; blockedPlanId?: unknown; stepExcerpts?: unknown; taskLocation?:unknown; attentionOrder?: unknown }
  const checkpoint = isIntakeProgress(source)
  if (!checkpoint && (source.kind !== ORCHESTRA_MESSAGE_SOURCE || source.form !== 'notice')) return
  const text = data.content.flatMap((block: unknown) => block && typeof block === 'object'
    && (block as { type?: unknown }).type === 'text' && typeof (block as { text?: unknown }).text === 'string'
    ? [(block as { text: string }).text] : []).join('\n')
  if (!text.trim()) return
  if (checkpoint) return { id: data.id, seq: event.seq, title: 'Orchestra · 交办已登记', text, checkpoint: true }
  const artifacts = chatArtifactLink.array().max(50).safeParse(source.artifacts)
  const attention = chatAttentionLink.array().max(13).safeParse(source.attentionLinks)
  const excerpts = chatResultExcerpts.safeParse(source.stepExcerpts)
  const task=taskReceiptLocation.safeParse(source.taskLocation)
  const order = chatAttentionOrder.safeParse(source.attentionOrder)
  return { id: data.id, seq: event.seq, title: typeof source.summary === 'string' ? source.summary : 'Orchestra 任务结果', text,
    ...(source.admission === true && { admission:true }),
    ...(typeof source.blockedPlanId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(source.blockedPlanId) && { blockedPlanId:source.blockedPlanId }),
    ...(artifacts.success && { artifacts: artifacts.data }), ...(attention.success && { attentionLinks: attention.data }),
    ...(source.mailboxReceipt === true && { mailboxReceipt: true }), ...(source.directReceipt===true&&{directReceipt:true}), ...(excerpts.success && { stepExcerpts: excerpts.data }),
    ...(task.success && { taskLocation: task.data }),
    ...(task.success && order.success && order.data.sourceEventSeq < event.seq &&
      (source.attentionLinks === undefined || attention.success) && { attentionOrder: order.data }),
    ...(source.final === true && { final: true }) }
}

/** New notices carry their stable run identity even when the last action clears.
 * Old records may be grouped only when all their validated links agree. */
function noticeRunKey(notice:Notice):string {
  if (notice.blockedPlanId) return 'plan:' + notice.blockedPlanId
  return receiptRunKey(notice) ?? 'notice:'+notice.id
}

function keepsReceipt(notice: Notice): boolean {
  return Boolean(notice.mailboxReceipt || notice.directReceipt || notice.blockedPlanId)
}

/** DSH rc.5 Conversation projection. The original notice remains the durable source. */
export const orchestraNoticeDefinition = {
  kind: noticeKind,
  target: 'chat',
  match(event: Event) {
    const notice = readNotice(event)
    return notice ? { id: notice.id, role: 'start' as const } : null
  },
  start(_context: NoticeContext, match: Match) { return readNotice(match.event)! },
  update(context: NoticeContext) { return context.state },
  buildViewNode(context: NoticeContext) {
    if (!context.state || !context.start) return null
    return { key: context.key, kind: noticeKind, id: context.id, target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      visibility: context.state.checkpoint || context.state.final || keepsReceipt(context.state) || context.state.attentionLinks?.length ? 'visible' : 'hidden', data: context.state }
  },
}

function StartedTaskAction({ notice, sources, openLocation }: Pick<TailProps, 'sources' | 'openLocation'> & { notice: Notice }) {
  if (!sources || !notice.directReceipt || notice.final || notice.attentionOrder || !notice.taskLocation) return null
  return <ReceiptAction location={notice.taskLocation} sources={sources} openLocation={openLocation} />
}

function NoticeBody({ notice, children }: { notice: Notice; children?: ReactNode }) {
  const text = notice.text.startsWith(notice.title + '\n') ? notice.text.slice(notice.title.length + 1) : notice.text
  const started = notice.directReceipt && notice.taskLocation && !notice.attentionOrder && !notice.final
  const lines = text.split('\n')
  const diagnostics = notice.admission ? lines.findIndex(line => /^错误代码：[A-Z_]+$/u.test(line)) : -1
  const detail = diagnostics >= 0 && !text.includes('写入失败') && !text.includes('未能写入')
    ? lines.splice(diagnostics) : []
  if (started && lines.at(-1)?.endsWith('搜索任务编号：' + notice.taskLocation?.taskId)) detail.push(lines.pop()!)
  return <section aria-label={notice.title} role="status" data-orchestra-attention
    style={{ marginBlock: 12, padding: 16, border: `1px solid ${COLOR.line}`, borderRadius: 10,
      background: COLOR.surface, color: COLOR.ink, fontSize: FONT_PX.body, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
    <strong>{notice.title}</strong>
    <div style={{ whiteSpace: 'pre-wrap', marginBlock: 8 }}>{lines.join('\n')}</div>
    {detail.length > 0 && <details style={{ marginBlock: 8, color: COLOR.inkMuted }}>
      <summary style={{ cursor:'pointer' }}>{started ? '任务编号' : '诊断信息'}</summary>
      <div style={{ whiteSpace:'pre-wrap', userSelect:'text' }}>{detail.join('\n')}</div>
    </details>}
    {notice.stepExcerpts?.map((excerpt, index) => {
      const chars = Array.from(excerpt.text)
      return <blockquote key={index} style={{ margin: '12px 0', paddingInlineStart: 12, borderInlineStart: `2px solid ${COLOR.line}` }}>
        <strong>{excerpt.title} · 步骤原文</strong>
        <div style={{ whiteSpace: 'pre-wrap' }}>{chars.slice(0, 320).join('')}</div>
        {chars.length > 320 && <details><summary>展开其余节选</summary>
          <div style={{ whiteSpace: 'pre-wrap' }}>{chars.slice(320).join('')}</div></details>}
        {excerpt.truncated && <small>全文见成果链接。</small>}
      </blockquote>
    })}
    {children}
  </section>
}

/** The host only mounts turnTail after turn/end. Attention owns a visible node during the active turn. */
export function OrchestraAttentionNotice({ node, turnProcess, sources, openLocation, openArtifact, downloadArtifact, attentionHistory }: {
  node: { data: Notice; location?: unknown }; turnProcess?: { foldable?: boolean } | null
  sources?: DshLocalPanelSources; openLocation?: OpenPanelReceipt
  openArtifact?: OpenChatArtifact; downloadArtifact?: OpenChatArtifact
  attentionHistory?: AttentionHistory
}) {
  const notice = node.data
  const location = node.location as { turn?: { end?: unknown } } | undefined
  if (notice.checkpoint) {
    if (location?.turn?.end) return null
    return <div role="status" data-orchestra-intake style={{ marginBlock: 10, padding: '10px 14px',
      borderInlineStart: '3px solid ' + COLOR.link, color: COLOR.ink, background: COLOR.surface,
      lineHeight: 1.6, overflowWrap: 'anywhere' }}>
      <strong>{notice.text.split('\n')[0]}</strong>
      <div style={{ color: COLOR.inkMuted }}>主脑已收到任务要求。</div>
    </div>
  }
  const tailOwnsLinks = Boolean(location?.turn?.end || turnProcess?.foldable)
  if (keepsReceipt(notice) && location?.turn?.end || !notice.final && !keepsReceipt(notice) && !notice.attentionLinks?.length) return null
  return <NoticeBody notice={notice}>
    <StartedTaskAction notice={notice} sources={sources} openLocation={openLocation} />
    {sources && notice.attentionLinks?.map(link => <ReceiptAction key={JSON.stringify(link.location)} location={link.location}
      sources={sources} openLocation={openLocation} attention={{ title: link.title, seq: notice.seq, history: attentionHistory }} />)}
    {notice.final && (notice.mailboxReceipt || notice.directReceipt || !tailOwnsLinks) && <ArtifactLinks artifacts={notice.artifacts ?? []} openArtifact={openArtifact} downloadArtifact={downloadArtifact} />}
  </NoticeBody>
}

/** A closed turn must show its recorded result even when the model never produced a final answer. */
export function OrchestraNoticeTail({ turn, useNotices, openArtifact, downloadArtifact, sources, openLocation, attentionHistory }: TailProps): ReactElement | null {
  const notices = useNotices(String(turn.turn)) ?? []
  const tail = turn.data.get('turn-tail') as { closing?: { finalNode?: { seq?: number } } | null } | undefined
  const answeredThrough = turn.end?.data?.reason?.kind === 'completed' ? tail?.closing?.finalNode?.seq ?? -1 : -1
  const latest=new Map<string,Notice>()
  for(const notice of notices){const key=noticeRunKey(notice);if(supersedesNotice(notice,latest.get(key)))latest.set(key,notice)}
  // Attention already owns a visible node; never duplicate it at the completed-turn tail.
  const checkpoint = notices.findLast(n => n.checkpoint)
  const missing = turn.end && checkpoint && !notices.some(n => !n.checkpoint && n.seq > checkpoint.seq)
  const pending = [...latest.values()].filter((notice) => !notice.checkpoint && !notice.final && !keepsReceipt(notice) && !notice.attentionLinks?.length && turn.end && notice.seq > answeredThrough)
  // The latest run or blocked plan receipt survives a later assistant reply.
  const retained = turn.end ? [...latest.values()].filter(keepsReceipt) : []
  // The final answer may replace a fallback summary. It must never hide the actual deliverables.
  const artifacts = turn.end ? [...new Map(notices.flatMap(notice => notice.artifacts ?? [])
    .map(artifact => [artifactVersionKey(artifact.location), artifact])).values()] : []
  // After turn/end the Desktop hides process nodes in a collapsed group. The
  // tail is still visible, and opening an old receipt rechecks its ownership.
  const links = new Map<string, { link: ChatAttentionLink; seq: number }>()
  if (turn.end && sources) for (const notice of latest.values()) {
    for (const link of notice.attentionLinks ?? []) links.set(JSON.stringify(link.location), { link, seq: notice.seq })
  }
  if (!missing && !pending.length && !retained.length && !artifacts.length && !links.size) return null
  return <div data-orchestra-notice-fallback>
    {missing && <NoticeBody notice={{ ...checkpoint, title: 'Orchestra · 交办状态待核对',
      text: '交办已登记，本轮未收到最终回执。请先在 Orchestra 的「任务」中核对进度，避免重复交办。' }} />}
    {[...pending, ...retained].map(notice => <NoticeBody key={notice.id} notice={notice}>
      <StartedTaskAction notice={notice} sources={sources} openLocation={openLocation} />
    </NoticeBody>)}
    {sources && [...links.values()].map(({ link, seq }) => <ReceiptAction key={JSON.stringify(link.location)} location={link.location}
      sources={sources} openLocation={openLocation} attention={{ title: link.title, seq, history: attentionHistory }} />)}
    <ArtifactLinks artifacts={artifacts} openArtifact={openArtifact} downloadArtifact={downloadArtifact} />
  </div>
}

type Ready = {
  effect(register: () => (() => void) | unknown, label: string): unknown
  sessions: { binding(sessionId: string): unknown }
  uiConversation: {
    events: { register(definition: typeof orchestraNoticeDefinition): () => void }
    binding(binding: unknown): { target(target: string): Observable<{
      nodes: { values(): readonly ProjectedReceiptNode[]; turnDataSource(turn: number, kind: string): Observable<readonly Notice[]> }
    } | undefined> }
  }
  slots: {
    inject(slot: typeof slotName | 'conversation.chat.node', register: () => unknown): unknown
    register(slot: { name: typeof slotName | 'conversation.chat.node'; id?: string; key?: string; inject(sessionId: string): {
      sources?: DshLocalPanelSources; openLocation?: OpenPanelReceipt
      keyedHooks?: { notices(turn: string): Observable<readonly Notice[]> }
    } }, component: typeof OrchestraNoticeTail | typeof OrchestraAttentionNotice): unknown
  }
}

export type NativeOrchestraNoticeContext = { inject(names: string[], callback: (ready: Ready & ArtifactBrowser) => void): unknown }

export function registerNativeOrchestraNotices(ctx: NativeOrchestraNoticeContext,
  sources?: () => DshLocalPanelSources | undefined, openLocation?: OpenPanelReceipt) {
  let browser: ArtifactBrowser | undefined
  let sessionHost: Ready | undefined
  const attentionHistory: AttentionHistory = sessionId => {
    const binding = sessionHost?.sessions.binding(sessionId)
    return binding ? sessionHost?.uiConversation.binding(binding).target('chat') : undefined
  }
  const openArtifact: OpenChatArtifact = (artifact, signal) => openChatArtifact(artifact, sources?.(), browser, signal)
  const downloadArtifact: OpenChatArtifact = (artifact, signal) => downloadChatArtifact(artifact, sources?.(), signal)
  ctx.inject(['slots', 'sessions', 'uiConversation'], (ready) => {
    ready.effect(() => {
      sessionHost = ready
      return () => { if (sessionHost === ready) sessionHost = undefined }
    }, 'orchestra: session receipt projection')
    ready.effect(() => ready.uiConversation.events.register(orchestraNoticeDefinition), 'orchestra: durable chat notices')
    const attentionProps = (sessionId: string) => ({ sources: sources?.(), attentionHistory,
      openArtifact: async (artifact: ChatArtifactLink, signal?: AbortSignal) => {
        if (artifact.location.sessionId !== sessionId) throw new Error('此成果不属于当前会话。')
        return openArtifact(artifact, signal)
      }, downloadArtifact: async (artifact: ChatArtifactLink, signal?: AbortSignal) => {
        if (artifact.location.sessionId !== sessionId) throw new Error('此成果不属于当前会话。')
        return downloadArtifact(artifact, signal)
      }, openLocation: openLocation
      ? async (location: PanelReceiptLocation, signal?: AbortSignal) => {
        if (location.sessionId !== sessionId) throw new Error('这项待办不属于当前会话。')
        return openLocation(location, signal)
      } : undefined })
    ready.slots.inject('conversation.chat.node', () => ready.slots.register({
      name: 'conversation.chat.node', key: noticeKind, inject: attentionProps,
    }, OrchestraAttentionNotice))
    ready.slots.inject(slotName, () => ready.slots.register({ name: slotName, id: 'orchestra-notice',
      inject(sessionId) {
        const binding = ready.sessions.binding(sessionId)
        if (!binding) throw new Error('Orchestra notice has no session binding')
        const chat = ready.uiConversation.binding(binding).target('chat')
        return { ...attentionProps(sessionId), keyedHooks: { notices(turn) {
          const snapshot = chat.getSnapshot()
          if (!snapshot) throw new Error('Orchestra notice has no chat projection')
          return snapshot.nodes.turnDataSource(Number(turn), noticeKind)
        } } }
      },
    }, OrchestraNoticeTail))
  })
  ctx.inject(['sidebarRight', 'sidebarRightTabs'], (ready) => {
    ready.effect(() => {
      browser = ready
      return () => { if (browser === ready) browser = undefined }
    }, 'orchestra: native artifact browser')
  })
  return { openArtifact, downloadArtifact, attentionHistory }
}
