// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { ORCHESTRA_MESSAGE_SOURCE } from '../../src/core/dsh-message-source.ts'
import { OrchestraNoticeTail, OrchestraAttentionNotice, orchestraNoticeDefinition, registerNativeOrchestraNotices,
  type NativeOrchestraNoticeContext } from '../../src/client/dsh-orchestra-notice.tsx'
import { renderPanel } from './harness.ts'
import type { ChatArtifactLink } from '../../src/core/receipt-location.ts'
import type { ChatAttentionLink } from '../../src/core/receipt-location.ts'

const notice = { id: 'notice-1', seq: 75, title: '新闻整理：执行受阻',
  text: '新闻整理：执行受阻\n原因：无法访问新闻来源。\n下一步：启用检索工具后重试。' }
const event = { type: 'user/message', seq: notice.seq, surfaceOp: 'append', data: {
  id: notice.id, source: { kind: ORCHESTRA_MESSAGE_SOURCE, form: 'notice', summary: notice.title },
  content: [{ type: 'text', text: notice.text }],
} }
const artifact: ChatArtifactLink = { title: '最终完整简报', fileName: '会话正文-3.md', location: {
  kind: 'artifact', workspaceId: 'workspace', sessionId: 'source-session', taskId: 'task', runId: 'run',
  artifactId: 'artifact', sha256: 'a'.repeat(64),
} }
const attention: ChatAttentionLink = { title: '执行超时，等待处理', location: {
  kind: 'decision', workspaceId: 'workspace', sessionId: 'source-session', taskId: 'task', runId: 'run', decisionId: 'decision',
} }

it('projects only durable Orchestra notices and keeps recovery instructions out of the result', () => {
  expect(orchestraNoticeDefinition.match(event)).toEqual({ id: notice.id, role: 'start' })
  const match = { event, location: { kind: 'turn', turn: 4 } }
  const state = orchestraNoticeDefinition.start({ key: 'key', id: notice.id }, match)
  expect(orchestraNoticeDefinition.buildViewNode({ key: 'key', id: notice.id, start: match, state }))
    .toMatchObject({ visibility: 'hidden', target: 'chat', anchorSeq: 75, data: notice })
  for (const source of [{ kind: 'user' }, { kind: 'other-plugin', form: 'notice' },
    { kind: ORCHESTRA_MESSAGE_SOURCE, form: 'report_instruction' }]) {
    expect(orchestraNoticeDefinition.match({ ...event, data: { ...event.data, source } })).toBeNull()
  }
  expect(orchestraNoticeDefinition.match({ ...event, surfaceOp: 'update' })).toBeNull()
})

it.each(['blocked', 'failed', 'cancelled', 'completed'])('shows the recorded outcome when %s ends without final assistant text', async kind => {
  const view = await renderPanel(<OrchestraNoticeTail turn={{ turn: 4, end: { data: { reason: { kind } } }, data: new Map() }}
    useNotices={() => [notice]} />)
  try {
    expect(view.byRole('status')).toHaveLength(1)
    expect(view.text()).toContain('原因：无法访问新闻来源。')
    expect(view.text()).toContain('下一步：启用检索工具后重试。')
    expect(view.text().split(notice.title)).toHaveLength(2)
  } finally { view.unmount() }
})

it('avoids a duplicate fallback after a completed final answer and waits while the model is running', async () => {
  const turn = { turn: 4, end: { data: { reason: { kind: 'completed' } } },
    data: new Map([['turn-tail', { closing: { finalNode: { seq: 83 } } }]]) }
  const view = await renderPanel(<OrchestraNoticeTail turn={turn} useNotices={() => [notice]} />)
  try {
    expect(view.byRole('status')).toHaveLength(0)
    await view.rerender(<OrchestraNoticeTail turn={{ turn: 4, data: new Map() }} useNotices={() => [notice]} />)
    expect(view.byRole('status')).toHaveLength(0)
  } finally { view.unmount() }
})

it('keeps the saved blocked plan visible once alongside a later assistant answer', async () => {
  const planId = '01a235f2-7a61-7217-95fd-905144de4992'
  const saved = { ...event, data:{...event.data, source:{...event.data.source, blockedPlanId:planId},
    content:[{type:'text', text:'计划草稿已保存，编号 ' + planId}]} }
  const record = orchestraNoticeDefinition.start({key:'p', id:'p'}, {event:saved, location:{}})
  const turn = {turn:4, end:{data:{reason:{kind:'completed'}}}, data:new Map([['turn-tail',{closing:{finalNode:{seq:100}}}]])}
  const view = await renderPanel(<OrchestraNoticeTail turn={turn} useNotices={() => [record, {...record, id:'later', seq:76}]} />)
  try {
    expect(view.text().split(planId)).toHaveLength(2)
    expect(view.findAll('button')).toHaveLength(0)
  } finally { view.unmount() }
})

it('keeps named original artifacts beside a completed final answer and deduplicates by exact recorded version', async () => {
  const turn = { turn: 4, end: { data: { reason: { kind: 'completed' } } },
    data: new Map([['turn-tail', { closing: { finalNode: { seq: 100 } } }]]) }
  const openArtifact = vi.fn(async () => {})
  const secondVersion = { ...artifact, title: '最终完整简报（修订）', location: { ...artifact.location, artifactId: 'revised-artifact', sha256: 'b'.repeat(64) } }
  const view = await renderPanel(<OrchestraNoticeTail turn={turn} openArtifact={openArtifact} useNotices={() => [
    { ...notice, artifacts: [artifact] },
    { ...notice, id: 'retry-notice', seq: 76, artifacts: [artifact, secondVersion] },
  ]} />)
  try {
    expect(view.byRole('status')).toHaveLength(0)
    expect(view.text()).not.toContain('执行受阻')
    expect(view.findAll('a').map(link => link.textContent)).toEqual(['最终完整简报', '最终完整简报（修订）'])
    await view.click(view.findAll('a')[0]!)
    expect(openArtifact).toHaveBeenCalledWith(artifact, expect.any(AbortSignal))
    expect(view.container.innerHTML).not.toMatch(/http:|token|secret/u)
  } finally { view.unmount() }
})

it('restores only validated artifact identities from durable source metadata', () => {
  const withArtifacts = { ...event, data: { ...event.data, source: { ...event.data.source, artifacts: [artifact] } } }
  const restored = orchestraNoticeDefinition.start({ key: 'notice', id: notice.id }, { event: withArtifacts, location: {} })
  expect(restored.artifacts).toEqual([artifact])
  for (const invalid of [{ ...artifact, url: 'http://unsafe.invalid' }, { ...artifact, location: { ...artifact.location, sha256: 'invalid' } }]) {
    const state = orchestraNoticeDefinition.start({ key: 'notice', id: notice.id }, {
      event: { ...withArtifacts, data: { ...withArtifacts.data, source: { ...withArtifacts.data.source, artifacts: [invalid] } } }, location: {},
    })
    expect(state.artifacts).toBeUndefined()
  }
})

it('retains distinct task outcomes and renders supplied text as text', async () => {
  const view = await renderPanel(<OrchestraNoticeTail turn={{ turn: 4, end: {}, data: new Map() }}
    useNotices={() => [notice, { id: 'notice-2', seq: 76, title: '第二个任务', text: '<script>run()</script>' }]} />)
  try {
    expect(view.byRole('status')).toHaveLength(2)
    expect(view.text()).toContain('<script>run()</script>')
    expect(view.findAll('script')).toHaveLength(0)
  } finally { view.unmount() }
})

it('uses the rc.5 session-bound turn-tail extension without replacing host renderers', () => {
  const source = { getSnapshot: () => [notice], subscribe: () => () => {} }
  const turnDataSource = vi.fn(() => source)
  const binding = { sessionId: 'source-session' }
  const ready = {
    effect: (register: () => unknown) => register(),
    sessions: { binding: vi.fn(() => binding) },
    uiConversation: { events: { register: vi.fn(() => () => {}) },
      binding: vi.fn(() => ({ target: vi.fn(() => ({ getSnapshot: () => ({ nodes: { turnDataSource } }) })) })) },
    slots: { inject: vi.fn((_slot: string, register: () => unknown) => register()), register: vi.fn() },
  }
  const inject = vi.fn((_names: string[], register: (services: unknown) => unknown) => register(ready))
  registerNativeOrchestraNotices({ inject } as NativeOrchestraNoticeContext)
  expect(inject.mock.calls[0]![0]).toEqual(['slots', 'sessions', 'uiConversation'])
  expect(ready.uiConversation.events.register).toHaveBeenCalledWith(orchestraNoticeDefinition)
  const [slot, component] = ready.slots.register.mock.calls.find(([entry]) => entry.name === 'conversation.chat.turnTail')!
  expect(slot).toMatchObject({ name: 'conversation.chat.turnTail', id: 'orchestra-notice' })
  expect(component).toBe(OrchestraNoticeTail)
  expect(slot.inject('source-session').keyedHooks.notices('4')).toBe(source)
  expect(ready.sessions.binding).toHaveBeenCalledWith('source-session')
  expect(turnDataSource).toHaveBeenCalledWith(4, 'orchestra-notice')
  expect(ready.slots.register.mock.calls.find(([entry]) => entry.name === 'conversation.chat.node'))
    .toMatchObject([{ name: 'conversation.chat.node', key: 'orchestra-notice' }, OrchestraAttentionNotice])
})

it('publishes a visible pending-decision node before turn/end and keeps its action after an assistant answer', async () => {
  const withAttention = { ...event, data: { ...event.data, source: { ...event.data.source, attentionLinks: [attention] } } }
  const match = { event: withAttention, location: { kind: 'step', turn: { turn: 4 }, step: { step: 2 } } }
  const state = orchestraNoticeDefinition.start({ key: 'key', id: notice.id }, match)
  const node = orchestraNoticeDefinition.buildViewNode({ key: 'key', id: notice.id, start: match, state })!
  expect(node.visibility).toBe('visible')
  const sessionSnapshot = { byId: { 'source-session': { id: 'source-session', retainedBy: { mainView: 1 } } } }
  const workspaceSnapshot = { items: [{ workspaceId: 'workspace', sessionIds: ['source-session'] }], archivedSessionIds: [] }
  const sources = { sessions: { list: { getSnapshot: () => sessionSnapshot, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => {} } } }
  const openLocation = vi.fn(async () => {})
  const view = await renderPanel(<OrchestraAttentionNotice node={node} sources={sources} openLocation={openLocation} />)
  try {
    expect(view.byRole('status')).toHaveLength(1)
    const action = view.findAll('button').find(button => button.textContent === '前往审批中心')!
    expect(action).toBeDefined()
    await view.click(action)
    expect(openLocation).toHaveBeenCalledWith(attention.location)
    await view.rerender(<><div hidden data-turn-process-hidden><OrchestraAttentionNotice node={node} sources={sources} openLocation={openLocation} /></div>
      <OrchestraNoticeTail turn={{ turn: 4, end: { data: { reason: { kind: 'completed' } } },
        data: new Map([['turn-tail', { closing: { finalNode: { seq: 100 } } }]]) }} sources={sources}
        openLocation={openLocation} useNotices={() => [state]} /></>)
    const visible = view.findAll('button').filter(button => button.textContent === '前往审批中心' && !button.closest('[hidden]'))
    expect(visible).toHaveLength(1)
    await view.click(visible[0]!)
    expect(openLocation).toHaveBeenCalledTimes(2)
    expect(openLocation).toHaveBeenLastCalledWith(attention.location)
  } finally { view.unmount() }
})

it('keeps one named approval at the completed turn tail and suppresses out-of-scope or ordinary messages', async () => {
  const turn = { turn: 4, end: { data: { reason: { kind: 'completed' } } },
    data: new Map([['turn-tail', { closing: { finalNode: { seq: 100 } } }]]) }
  const sessionSnapshot = { byId: { 'source-session': { id: 'source-session', retainedBy: { mainView: 1 } } } }
  const workspaceSnapshot = { items: [{ workspaceId: 'workspace', sessionIds: ['source-session'] }], archivedSessionIds: [] }
  const sources = { sessions: { list: { getSnapshot: () => sessionSnapshot, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => {} } } }
  const named = { ...attention, title: '批准预算分析' }
  const unrelated = { ...named, location: { ...named.location, sessionId: 'different-session' } }
  const wrongWorkspace = { ...named, location: { ...named.location, workspaceId: 'other-workspace' } }
  const openLocation = vi.fn(async () => {})
  const render = (useNotices: () => Array<typeof notice & { attentionLinks?: ChatAttentionLink[] }>) =>
    <OrchestraNoticeTail turn={turn} sources={sources} openLocation={openLocation} useNotices={useNotices} />
  const view = await renderPanel(render(() => [
    { ...notice, attentionLinks: [named, unrelated, wrongWorkspace] },
    { ...notice, id: 'retry-notice', seq: 76, attentionLinks: [named] },
  ]))
  try {
    const actions = view.findAll('button').filter(button => button.textContent === '前往审批中心')
    expect(actions).toHaveLength(1)
    expect(view.text()).toContain(named.title)
    await view.click(actions[0]!)
    expect(openLocation).toHaveBeenCalledExactlyOnceWith(named.location)
    await view.rerender(render(() => [{ ...notice, attentionLinks: [unrelated, wrongWorkspace] }]))
    expect(view.findAll('button')).toHaveLength(0)
    await view.rerender(render(() => [notice]))
    expect(view.findAll('button')).toHaveLength(0)
    expect(openLocation).toHaveBeenCalledOnce()
  } finally { view.unmount() }
})

it('does not restore actions with arbitrary URLs or hide a legacy text-only result', () => {
  for (const invalid of [{ ...attention, url: 'https://unsafe.invalid' }, { ...attention, location: { ...attention.location, command: 'approve' } }]) {
    const injected = { ...event, data: { ...event.data, source: { ...event.data.source, attentionLinks: [invalid] } } }
    const match = { event: injected, location: {} }
    const state = orchestraNoticeDefinition.start({ key: 'key', id: notice.id }, match)
    expect(state.attentionLinks).toBeUndefined()
    expect(state.text).toBe(notice.text)
    expect(orchestraNoticeDefinition.buildViewNode({ key: 'key', id: notice.id, start: match, state })?.visibility).toBe('hidden')
  }
})

it.each([undefined, 'completed', 'cancelled', 'blocked'])('keeps a T07 final result and all named original artifacts visible once when the source turn is %s', async kind => {
  const artifacts: ChatArtifactLink[] = [
    { ...artifact, title: '系统风险检查报告', fileName: '会话正文-1.md', location: { ...artifact.location, artifactId: 'risk' } },
    { ...artifact, title: '执行可靠性检查报告', fileName: '会话正文-2.md', location: { ...artifact.location, artifactId: 'reliability' } },
    { ...artifact, title: '用户体验检查报告', fileName: '会话正文-3.md', location: { ...artifact.location, artifactId: 'experience' } },
  ]
  const turn = { turn: 4, ...(kind && { end: { data: { reason: { kind } } } }),
    data: new Map([['turn-tail', { closing: { finalNode: { seq: 100 } } }]]) }
  const withFinal = { ...event, data: { ...event.data, source: { ...event.data.source, final: true, artifacts } } }
  const match = { event: withFinal, location: { kind: 'step', turn, step: { step: 2 } } }
  const state = orchestraNoticeDefinition.start({ key: 'key', id: notice.id }, match)
  const node = orchestraNoticeDefinition.buildViewNode({ key: 'key', id: notice.id, start: match, state })!
  const openArtifact = vi.fn(async () => {})
  if (!turn.end) expect(node.visibility).toBe('visible')
  const view = await renderPanel(turn.end
    ? <OrchestraNoticeTail turn={turn} useNotices={() => [state]} openArtifact={openArtifact} />
    : <OrchestraAttentionNotice node={node} openArtifact={openArtifact} />)
  try {
    expect(view.byRole('status')).toHaveLength(turn.end ? 0 : 1)
    expect(view.findAll('a').map(link => link.textContent)).toEqual(artifacts.map(item => item.title))
    await view.click(view.findAll('a')[2]!)
    expect(openArtifact).toHaveBeenCalledExactlyOnceWith(artifacts[2], expect.any(AbortSignal))
  } finally { view.unmount() }
})

it('keeps the canonical mailbox cause, business excerpt, and original link in active and ended layouts', async () => {
  const title = '合成协作回执'
  const fullArtifact = { ...artifact, title: '会话正文·退款核对原件', fileName: 'refund-check.md' }
  const body = `${title}\n代理 B 未能回应。信箱已按参与方不可用收口。从发出到信箱登记关闭经过 12.865 秒，设置的等待上限为 30 秒。`
  const withReceipt = { ...event, data: { ...event.data, source: { ...event.data.source, summary: title,
    final: true, mailboxReceipt: true, artifacts: [fullArtifact],
    stepExcerpts: [{ title: '退款金额核对', text: '业务节选：账目中可见退款 128.65 元，尚未收到代理 B 的独立核对。', truncated: true }] },
    content: [{ type: 'text', text: body }] } }
  const activeMatch = { event: withReceipt, location: { kind: 'step', turn: { turn: 4 }, step: { step: 2 } } }
  const state = orchestraNoticeDefinition.start({ key: 'notice', id: notice.id }, activeMatch)
  const activeNode = orchestraNoticeDefinition.buildViewNode({ key: 'notice', id: notice.id, start: activeMatch, state })!
  const openArtifact = vi.fn(async () => {})
  const active = await renderPanel(<OrchestraAttentionNotice node={activeNode} openArtifact={openArtifact} />)
  try {
    expect(active.byRole('status')).toHaveLength(1)
    expect(active.text()).toContain('信箱已按参与方不可用收口。')
    expect(active.text()).toContain('经过 12.865 秒，设置的等待上限为 30 秒。')
    expect(active.text()).toContain('退款金额核对 · 步骤原文')
    expect(active.text()).toContain('账目中可见退款 128.65 元')
    expect(active.findAll('a').map(link => link.textContent)).toContain(fullArtifact.title)
    await active.click(active.findAll('a').find(link => link.textContent === fullArtifact.title)!)
    expect(openArtifact).toHaveBeenCalledExactlyOnceWith(fullArtifact, expect.any(AbortSignal))
  } finally { active.unmount() }

  const folded = await renderPanel(<OrchestraAttentionNotice node={activeNode} turnProcess={{ foldable: true }} openArtifact={openArtifact} />)
  try {
    expect(folded.byRole('status')).toHaveLength(1)
    expect(folded.text()).toContain('退款金额核对 · 步骤原文')
    expect(folded.findAll('a').map(link => link.textContent)).toEqual([fullArtifact.title])
  } finally { folded.unmount() }

  const ended = await renderPanel(<OrchestraNoticeTail turn={{ turn: 4, end: { data: { reason: { kind: 'completed' } } },
    data: new Map() }} useNotices={() => [state]} openArtifact={openArtifact} />)
  try {
    expect(ended.byRole('status')).toHaveLength(1)
    expect(ended.text()).toContain('信箱已按参与方不可用收口。')
    expect(ended.text()).toContain('账目中可见退款 128.65 元')
    expect(ended.findAll('a').map(link => link.textContent)).toEqual([fullArtifact.title])
  } finally { ended.unmount() }
})

it('keeps a durable notice visible when optional receipt metadata is malformed', () => {
  const malformed = { ...event, data: { ...event.data, source: { ...event.data.source, final: true, mailboxReceipt: true,
    artifacts: [{ ...artifact, location: { ...artifact.location, sha256: 'wrong' } }],
    attentionLinks: [{ ...attention, location: { ...attention.location, command: 'approve' } }],
    stepExcerpts: [{ title: '不完整节选', text: 123, truncated: true }] } } }
  const match = { event: malformed, location: {} }
  const state = orchestraNoticeDefinition.start({ key: 'notice', id: notice.id }, match)
  expect(state.text).toBe(notice.text)
  expect(state.mailboxReceipt).toBe(true)
  expect(state.artifacts).toBeUndefined()
  expect(state.attentionLinks).toBeUndefined()
  expect(state.stepExcerpts).toBeUndefined()
  expect(orchestraNoticeDefinition.buildViewNode({ key: 'notice', id: notice.id, start: match, state })?.visibility).toBe('visible')
})

it('同一任务审批清空和终态覆盖旧待办，另一任务及历史原件仍可见',async()=>{
  const taskLocation={kind:'task' as const,workspaceId:'workspace',sessionId:'source-session',taskId:'task',runId:'run'}
  const first={...notice,directReceipt:true as const,taskLocation,attentionLinks:[attention],artifacts:[artifact]}
  const other={...first,id:'other',seq:76,title:'另一任务等待审批',text:'另一任务等待审批',taskLocation:{...taskLocation,runId:'other-run',taskId:'other-task'},attentionLinks:[{...attention,title:'另一项审批',location:{...attention.location,runId:'other-run',taskId:'other-task',decisionId:'other-decision'}}],artifacts:[]}
  const cleared={...notice,id:'cleared',seq:77,directReceipt:true as const,taskLocation,title:'继续执行',text:'待办已处理，继续执行',attentionLinks:[]}
  const terminal={...cleared,id:'terminal',seq:78,final:true as const,title:'任务完成',text:'任务完成'}
  const turn={turn:4,end:{data:{reason:{kind:'completed'}}},data:new Map()}
  const sessionSnapshot={byId:{'source-session':{id:'source-session',retainedBy:{mainView:1}}}}
  const workspaceSnapshot={items:[{workspaceId:'workspace',sessionIds:['source-session']}],archivedSessionIds:[]}
  const sources={sessions:{list:{getSnapshot:()=>sessionSnapshot,subscribe:()=>()=>{}}},workspaces:{list:{getSnapshot:()=>workspaceSnapshot,subscribe:()=>()=>{}}}}
  const view=await renderPanel(<OrchestraNoticeTail turn={turn} sources={sources} useNotices={()=>[first,other,cleared]} />)
  try{
    expect(view.text()).not.toContain(notice.title)
    expect(view.text()).not.toContain('执行超时，等待处理')
    expect(view.text()).toContain('待办已处理，继续执行')
    expect(view.text()).toContain('另一任务等待审批')
    expect(view.findAll('a').map(a=>a.textContent)).toContain(artifact.title)
    await view.rerender(<OrchestraNoticeTail turn={turn} sources={sources} useNotices={()=>[first,other,cleared,terminal]} />)
    expect(view.text()).toContain('任务完成')
    expect(view.text()).not.toContain('待办已处理，继续执行')
    expect(view.byRole('status')).toHaveLength(2)
  }finally{view.unmount()}
})

it('重开旧轮时按来源会话的完整 chat 投影隐藏已清空待办，同时保留原件', async () => {
  const taskLocation = { kind: 'task' as const, workspaceId: 'workspace', sessionId: 'source-session', taskId: 'task', runId: 'run' }
  const oldAttentionLink = { title: '查看任务状态', location: taskLocation }
  const oldEvent = { ...event, seq: 200, data: { ...event.data,
    id: 'old-attention', source: { ...event.data.source, summary: '旧轮待办', taskLocation,
      attentionLinks: [oldAttentionLink], artifacts: [artifact] },
    content: [{ type: 'text', text: '旧轮仍需处理的待办' }] } }
  const oldMatch = { event: oldEvent, location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } } }
  const oldState = orchestraNoticeDefinition.start({ key: 'old-attention', id: 'old-attention' }, oldMatch)
  const oldNode = orchestraNoticeDefinition.buildViewNode({ key: 'old-attention', id: 'old-attention', start: oldMatch, state: oldState })!
  const cleared = { ...oldState, id: 'cleared-second-turn', seq: 320, title: '旧轮待办已处理', text: '旧轮待办已处理',
    taskLocation, directReceipt: true as const, attentionLinks: [], artifacts: [artifact] }
  const terminal = { ...cleared, id: 'terminal-second-turn', seq: 321, title: '旧任务已完成', text: '旧任务已完成', final: true as const }
  const sameTaskStillWaiting = { ...oldState, id: 'later-attention', seq: 300 }
  const foreignTerminal = { ...oldState, id: 'foreign-terminal', seq: 999, final: true as const,
    taskLocation: { ...taskLocation, workspaceId: 'other-workspace', sessionId: 'other-session' } }
  let projectedNodes = [
    { kind: orchestraNoticeDefinition.kind, data: oldState },
    { kind: orchestraNoticeDefinition.kind, data: foreignTerminal },
  ]
  let projectedSnapshot = { nodes: { values: () => projectedNodes } }
  const listeners = new Set<() => void>()
  const projection = {
    getSnapshot: () => projectedSnapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
  }
  const target = vi.fn((_name: string) => projection)
  const binding = { id: 'source-binding' }
  const ready = {
    effect: (register: () => unknown) => register(),
    sessions: { binding: vi.fn((sessionId: string) => sessionId === 'source-session' ? binding : undefined) },
    uiConversation: { events: { register: vi.fn(() => () => {}) }, binding: vi.fn(() => ({ target })) },
    slots: { inject: vi.fn((_slot: string, register: () => unknown) => register()), register: vi.fn(() => () => {}) },
  }
  const nativeContext = { inject: vi.fn((names: string[], register: (context: unknown) => unknown) => {
    if (names.includes('sessions')) return register(ready)
  }) }
  const sessionSnapshot = { byId: { 'source-session': { id: 'source-session', retainedBy: { mainView: 1 } } } }
  const workspaceSnapshot = { items: [{ workspaceId: 'workspace', sessionIds: ['source-session'] }], archivedSessionIds: [] }
  const sessionSources = {
    sessions: { list: { getSnapshot: () => sessionSnapshot, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => {} } },
  }
  const openLocation = vi.fn(async () => {})
  const { attentionHistory } = registerNativeOrchestraNotices(nativeContext as unknown as NativeOrchestraNoticeContext,
    () => sessionSources, openLocation)
  const currentHistory = attentionHistory('source-session')
  expect(currentHistory).toBe(projection)
  expect(ready.sessions.binding).toHaveBeenCalledWith('source-session')
  expect(target).toHaveBeenCalledWith('chat')

  const first = await renderPanel(<OrchestraAttentionNotice node={oldNode} sources={sessionSources} openLocation={openLocation}
    attentionHistory={attentionHistory} />)
  try {
    expect(first.findAll('button').map(button => button.textContent)).toContain('查看任务状态')
    projectedNodes = [
      { kind: orchestraNoticeDefinition.kind, data: oldState },
      { kind: orchestraNoticeDefinition.kind, data: sameTaskStillWaiting },
      { kind: orchestraNoticeDefinition.kind, data: foreignTerminal },
    ]
    projectedSnapshot = { nodes: { values: () => projectedNodes } }
    for (const listener of listeners) listener()
    await first.flush()
    // A foreign session's terminal cannot hide the source action; a newer
    // same-run attention supersedes this older receipt action.
    expect(first.findAll('button').map(button => button.textContent)).not.toContain('查看任务状态')
  } finally { first.unmount() }

  projectedNodes = [
    { kind: orchestraNoticeDefinition.kind, data: terminal },
    { kind: orchestraNoticeDefinition.kind, data: cleared },
    { kind: orchestraNoticeDefinition.kind, data: { ...oldState, id: 'late-old-attention', seq: 201 } },
    { kind: orchestraNoticeDefinition.kind, data: foreignTerminal },
  ]
  projectedSnapshot = { nodes: { values: () => projectedNodes } }
  const second = await renderPanel(<OrchestraNoticeTail turn={{ turn: 2, end: { data: { reason: { kind: 'completed' } } }, data: new Map() }}
    sources={sessionSources} attentionHistory={attentionHistory} openLocation={openLocation} useNotices={() => [cleared, terminal]} />)
  try {
    expect(second.text()).toContain('旧任务已完成')
    expect(second.findAll('a').map(link => link.textContent)).toContain(artifact.title)
  } finally { second.unmount() }

  const reopened = await renderPanel(<OrchestraNoticeTail turn={{ turn: 1, end: { data: { reason: { kind: 'completed' } } }, data: new Map() }}
    sources={sessionSources} attentionHistory={attentionHistory} openLocation={openLocation} useNotices={() => [oldState]} />)
  try {
    expect(reopened.findAll('button').map(button => button.textContent)).not.toContain('查看任务状态')
    expect(reopened.findAll('a').map(link => link.textContent)).toContain(artifact.title)
  } finally { reopened.unmount() }
})

it('shows registration during planning, a recovery action after interruption and only the receipt after failure', async () => {
  const source = { kind: ORCHESTRA_MESSAGE_SOURCE, form:'intake_progress', commandId:'cmd' }
  const checkpoint = orchestraNoticeDefinition.start({ key:'check', id:'check' }, { location:{}, event:{
    ...event, data:{ ...event.data, source, content:[{ type:'text', text:'Orchestra · 交办已登记' }] },
  } })
  expect(checkpoint.checkpoint).toBe(true)
  const view = await renderPanel(<OrchestraAttentionNotice node={{data:checkpoint}} />)
  try {
    expect(view.text()).toContain('主脑已收到任务要求')
    const turn = { turn:1, end:{ data:{ reason:{ kind:'blocked' } } }, data:new Map() }
    await view.rerender(<OrchestraNoticeTail turn={turn} useNotices={()=>[checkpoint]} />)
    expect(view.text()).toContain('避免重复交办')
    await view.rerender(<OrchestraNoticeTail turn={turn} useNotices={()=>[checkpoint,{...notice,seq:80,directReceipt:true}]} />)
    expect(view.byRole('status')).toHaveLength(1)
    expect(view.text()).toContain('启用检索工具后重试')
    expect(view.text()).not.toContain('待核对')
  } finally { view.unmount() }
})

it('exposes a started run before the assistant answers and preserves the same scoped action after collapse', async () => {
  const taskLocation = {kind:'task',workspaceId:'workspace',sessionId:'source-session',taskId:'task',runId:'run'}
  const source = {...event.data.source,summary:'Orchestra 已接单',directReceipt:true,taskLocation}
  const start = {event:{ ...event, data:{ ...event.data,source,content:[{type:'text',text:'已接收任务'}]} }, location:{turn:{turn:2}}}
  const state = orchestraNoticeDefinition.start({key:'rc',id:notice.id}, start)
  const node = orchestraNoticeDefinition.buildViewNode({key:'rc',id:notice.id,start,state})!
  expect(node.visibility).toBe('visible')
  const checkpoint = {id:'start',title:'交办已登记',text:'交办已登记',seq:70,checkpoint:true as const}
  const sessionSnapshot = { byId: { 'source-session': { id: 'source-session', retainedBy: { mainView: 1 } } } }
  const workspaceSnapshot = { items: [{ workspaceId: 'workspace', sessionIds: ['source-session'] }], archivedSessionIds: [] }
  const sources = { sessions: { list: { getSnapshot: () => sessionSnapshot, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => {} } } }
  const openLocation = vi.fn(async () => {})
  const view = await renderPanel(<><OrchestraAttentionNotice node={{ data:checkpoint }} />
    <OrchestraAttentionNotice node={node} sources={sources} openLocation={openLocation} /></>)
  try {
    expect(view.text()).not.toContain('尚未开始')
    expect(view.text()).toContain('已接单')
    await view.click(view.findAll('button').find(b=>b.textContent==='查看任务状态')!)
    expect(openLocation).toHaveBeenCalledWith(taskLocation)
    await view.rerender(<OrchestraNoticeTail sources={sources} openLocation={openLocation}
      turn={{turn:2,end:{data:{reason:{kind:'completed'}}},data:new Map([['turn-tail',{closing:{finalNode:{seq:100}}}]])}}
      useNotices={()=>[checkpoint,state]} />)
    expect(view.byRole('status')).toHaveLength(1)
    expect(view.text()).toContain('已接单')
    expect(view.text()).not.toContain('状态待核对')
    expect(view.findAll('button')).toHaveLength(1)
  } finally { view.unmount() }
})
