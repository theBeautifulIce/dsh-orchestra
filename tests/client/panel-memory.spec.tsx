// @vitest-environment jsdom
import { PanelShell } from '../../src/client/panel/shell.tsx'
// 面板侧 S5-I 的行为测试：记忆屏四问、十二句状态文案、记忆审批卡、开发者视图与只读边界。
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createApiClient, type FetchLike } from '../../src/client/api/client.ts'
import { createDecisionCommandsApi } from '../../src/client/api/decision-commands.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import type { MemoryBatchView, MemoryItemView } from '../../src/client/api/types.ts'
import { PanelApp } from '../../src/client/panel/app.tsx'
import { DecisionInbox } from '../../src/client/panel/decision-inbox.tsx'
import { MemoryPanel, memoryCopy } from '../../src/client/panel/memory-panel.tsx'
import { createFakeService, decisionView, deferred, page, openApprovalDetail, renderPanel, type FakeQuery, type FakeReply } from './harness.ts'

type RecordedPost = { path: string; body: Record<string, unknown> }

it('reaches pending memory beyond the first page and resets the cursor when switching history', async () => {
  const requests: (string | null)[] = []
  const {api} = panelService(q => {
    const cursor = q.params.get('cursor')
    requests.push(cursor)
    return {ok:true, data:{items:cursor ? [memoryBatch({status:'awaiting_human', pending_count:1})] : [],
      next_cursor:cursor ? null : 'older', history_available:true}}
  })
  const view = await renderPanel(<MemoryPanel api={api}/>)
  try {
    await view.flush()
    const click = async (name:string) => {
      const button = [...view.container.querySelectorAll('button')].find(b=>b.textContent===name)
      expect(button).toBeDefined()
      await act(async()=>button!.click())
      await view.flush()
    }
    await click('下一页')
    expect(view.text()).toContain('1 条')
    await click('查看升级前记忆')
    expect(requests.at(-1)).toBeNull()
    await click('下一页')
    expect(requests.at(-1)).toBe('older')
    await click('返回第一页')
    expect(requests.at(-1)).toBeNull()
  } finally { view.unmount() }
})

/** 假服务外面再包一层：harness 只记路径，这里把请求体也记下来。 */
function panelService(handler: (query: FakeQuery) => FakeReply | Promise<FakeReply>) {
  const posts: RecordedPost[] = []
  const service = createFakeService(handler)
  const fetcher: FetchLike = async (input, init) => {
    if (init?.method === 'POST') {
      posts.push({
        path: new URL(String(input)).pathname,
        body: JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>,
      })
    }
    return service.fetcher(input)
  }
  const client = createApiClient('http://panel.test', fetcher)
  return { posts, calls: service.calls, client, api: createResourcesApi(client), commands: createDecisionCommandsApi(client) }
}

function memoryItem(over: Partial<MemoryItemView> = {}): MemoryItemView {
  return {
    client_key: 'item-1',
    layer: 'L4',
    title: '面板测试用 Vitest',
    digest: '这次面板的测试用 Vitest 跑。',
    content: '这次面板的测试用 Vitest 跑，不用别的跑法。',
    source: '来自这次运行的对话',
    status: 'applied',
    verdict: 'approve',
    judge_reason: '这次反复提到，值得记下。',
    ...over,
  }
}

function memoryBatch(over: Partial<MemoryBatchView> = {}): MemoryBatchView {
  return {
    batch_id: 'batch-77',
    task_id: 'task-77',
    status: 'applied',
    attempt: 1,
    outcome: null,
    total_count: 1,
    pending_count: 0,
    applied_count: 1,
    skipped_count: 0,
    items: [memoryItem()],
    evaluation_id: 'eval-77',
    proposal_hash: 'hash-77',
    decision_id: 'dec-77',
    decision_revision: 3,
    allowed_resolutions: null,
    error_message: null,
    created_at: '2026-11-17T10:00:00.000Z',
    updated_at: '2026-11-17T10:05:00.000Z',
    ...over,
  }
}

/** 只回记忆批次的假服务；决定接口给空列表，除非用例自己指定。 */
function memoryService(batches: MemoryBatchView[]) {
  return panelService((query) => {
    if (query.path === '/v1/memory/batches') return { ok: true, data: page(batches) }
    if (query.path === '/v1/decisions') return { ok: true, data: page([]) }
    if (query.path === '/v1/decisions/resolve') return { ok: true, data: { decisionId: 'dec', revision: 4 } }
    if (query.path === '/v1/memory/recovery/inspect') return { ok: true, data: {
      batch_id: 'batch-77', decision_id: 'dec-mid', revision: 4, evidence_id: 'proof-mid',
      stopped_at: '2026-11-17T10:05:00.000Z', written_count: 1, missing_count: 1, allowed_resolutions: ['abandon'],
    } }
    if (query.path === '/v1/memory/recovery/resolve') return { ok: true, data: { status: 'abandoned' } }
    return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
  })
}

/** 服务端 buildApprovalCard 落到决定 payload 里的审批卡。 */
function approvalCardPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'audit_result',
    title: '这几条要写进记忆，你看看',
    summary_line: '这次整理出 3 条 / 建议写入 2 条 / 不写 1 条',
    items: [
      { layer: 'L4', title: '面板测试用 Vitest', digest: '这次面板的测试用 Vitest 跑。', judge_reason: '这次反复提到，值得记下。' },
      { layer: 'L2', title: '当前这次任务', digest: '这次任务在改记忆面板。', judge_reason: '任务还在进行，下次再记。' },
    ],
    buttons: [
      { label: '按这个方案写入', resolution: 'approved' },
      { label: '这次不写', resolution: 'rejected' },
    ],
    allowed_resolutions: [],
    resolve_payload: {},
    expand_label: '为什么记这条',
    ...over,
  }
}

describe('记忆面板的十二句状态文案', () => {
  it('AC1 十二句状态文案与规格逐字相等', () => {
    expect(memoryCopy(memoryBatch({ status: 'draft' })).text).toBe('正在整理')
    expect(memoryCopy(memoryBatch({ status: 'evaluating' })).text).toBe('正在检查重复条目')
    expect(memoryCopy(memoryBatch({ status: 'awaiting_human', pending_count: 3 })).text).toBe('有 3 条待审批')
    expect(memoryCopy(memoryBatch({ status: 'approved' })).text).toBe('已批准，等待写入')
    expect(memoryCopy(memoryBatch({ status: 'applying' })).text).toBe('正在写入')
    expect(memoryCopy(memoryBatch({ status: 'applied', applied_count: 2 })).text).toBe('已写入 2 条')
    expect(memoryCopy(memoryBatch({ status: 'empty' })).text).toBe('无新增条目')
    expect(memoryCopy(memoryBatch({ status: 'blocked' })).text).toBe('存在待核实条目，本批未写入')
    expect(memoryCopy(memoryBatch({ status: 'declined' })).text).toBe('审批未通过，本批未写入')
    expect(memoryCopy(memoryBatch({ status: 'expired' })).text).toBe('审批已过期，本批未写入')
    expect(memoryCopy(memoryBatch({ status: 'failed' })).text).toBe('评估未完成，本批未写入')
    expect(memoryCopy(memoryBatch({ status: 'indeterminate' })).text).toBe('部分写入，待核实')
  })

  it('AC1 面板上显示的状态句与同一句映射一致', async () => {
    const { api } = memoryService([memoryBatch({ status: 'applied', applied_count: 2 })])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    expect(view.text()).toContain('最近批次 · 已写入 2 条')
    view.unmount()
  })
})

describe('记忆屏的四问', () => {
  it('首次读取和查询失败均不显示空态，重试成功且确实为空才显示空态', async () => {
    const first = deferred<FakeReply>()
    const retry = deferred<FakeReply>()
    let requestCount = 0
    const { api } = panelService(() => (++requestCount === 1 ? first.promise : retry.promise))
    const view = await renderPanel(<MemoryPanel api={api} memoryEnabled={false} />)
    const assertNoData = () => {
      for (const text of ['已写入条目', '还没有记下东西', '没有待确认', '没有未写入条目', '暂无整理记录']) {
        expect(view.text()).not.toContain(text)
      }
    }
    try {
      expect(view.byRole('status')[0]?.textContent).toContain('正在读取记忆')
      assertNoData()
      await act(async () => first.resolve({ ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'fixture error', retryable: true } }))
      expect(view.byRole('alert')[0]?.textContent).toContain('记忆查询失败')
      expect(view.text()).not.toContain('正在读取记忆')
      assertNoData()
      await view.click(view.findAll('button').find((button) => button.textContent === '重试')!)
      expect(requestCount).toBe(2)
      expect(view.byRole('status')[0]?.textContent).toContain('正在读取记忆')
      expect(view.byRole('alert')).toEqual([])
      assertNoData()
      await act(async () => retry.resolve({ ok: true, data: page([]) }))
      expect(view.text()).toContain('还没有记下东西')
      expect(view.text()).toContain('没有待确认')
      expect(view.text()).not.toContain('整理为记忆')
    } finally { view.unmount() }
  })

  it('同源刷新失败隐藏审批与历史，切换来源后丢弃晚到旧响应和展开状态', async () => {
    const failure = { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'fixture error', retryable: true } } as const
    const stale = deferred<FakeReply>()
    const next = deferred<FakeReply>()
    const entries = [memoryBatch({ items: [memoryItem({ title: '旧来源的条目', content: '旧来源全文' })] }),
      memoryBatch({ batch_id: 'pending', status: 'awaiting_human', pending_count: 1, items: [] })]
    let requestCount = 0
    const original = panelService(() => {
      requestCount += 1
      if (requestCount === 1) return { ok: true, data: page(entries) }
      return requestCount === 2 ? failure : stale.promise
    })
    const replacement = panelService(() => next.promise)
    const render = (api = original.api, reloadVersion = 0) => <MemoryPanel api={api} memoryEnabled reloadVersion={reloadVersion}
      onOpenDecisions={() => {}} />
    const view = await renderPanel(render())
    const assertOldHidden = () => {
      for (const text of ['最近批次', '旧来源的条目', '旧来源全文', '有 1 条待审批', '查看审批']) {
        expect(view.text()).not.toContain(text)
      }
    }
    try {
      await view.flush()
      await view.click(view.findAll('button').find((button) => button.textContent === '展开看全文与来源')!)
      expect(view.text()).toContain('旧来源全文')
      expect(view.text()).toContain('查看审批')
      await view.rerender(render(original.api, 1))
      expect(view.byRole('alert')[0]?.textContent).toContain('记忆查询失败')
      assertOldHidden()
      await view.click(view.findAll('button').find((button) => button.textContent === '重试')!)
      assertOldHidden()
      await view.rerender(render(replacement.api, 1))
      expect(view.text()).toContain('正在读取记忆')
      await act(async () => stale.resolve({ ok: true, data: page(entries) }))
      assertOldHidden()
      await act(async () => next.resolve({ ok: true, data: page([
        memoryBatch({ items: [memoryItem({ title: '新来源的条目', content: '新来源全文' })] }),
      ]) }))
      expect(view.text()).toContain('新来源的条目')
      expect(view.text()).not.toContain('新来源全文')
      expect(view.text()).not.toContain('旧来源')
    } finally { view.unmount() }
  })

  it('未装配整理时可查看已写入条目和历史提议，页面没有审批、对账或新增整理入口', async () => {
    const service = memoryService([
      memoryBatch(),
      memoryBatch({ batch_id: 'pending', status: 'awaiting_human', pending_count: 2, items: [] }),
      memoryBatch({ batch_id: 'apply', status: 'applying', recovery_available: true, items: [] }),
      memoryBatch({ batch_id: 'failed', status: 'failed', items: [] }),
    ])
    const view = await renderPanel(<MemoryPanel api={service.api} memoryEnabled={false} proposalOnly
      onOpenDecisions={() => {}} onOpenTasks={() => {}} />)
    try {
      await view.flush()
      expect(view.text()).toContain('当前宿主未启用记忆整理，页面为只读')
      expect(view.text()).toContain('连接正常时，仍可查看已有条目')
      expect(view.text()).toContain('面板测试用 Vitest')
      expect(view.text()).toContain('有 2 条提议待确认，当前仅可查看')
      expect(view.text()).toContain('评估未完成，本批未写入')
      for (const text of ['写入尚未开放', '查看审批', '核对记忆写入', '新建批次', '去任务中选择一次成功运行', '批准写入']) {
        expect(view.text()).not.toContain(text)
      }
      expect(service.calls.map(({ path }) => path)).toEqual(['/v1/memory/batches'])
    } finally { view.unmount() }
  })

  it.each([false, true])('已启用整理时保留提议入口，准确说明是否可写入（proposalOnly=%s）', async (proposalOnly) => {
    const { api } = memoryService([])
    let opened = 0
    const view = await renderPanel(<MemoryPanel api={api} memoryEnabled proposalOnly={proposalOnly} onOpenTasks={() => { opened += 1 }} />)
    try {
      await view.flush()
      expect(view.text()).toContain(proposalOnly ? '写入尚未开放' : '再批准写入')
      expect(view.text()).not.toContain(proposalOnly ? '再批准写入' : '写入尚未开放')
      await view.click(view.findAll('button').find((button) => button.textContent === '去任务中选择一次成功运行')!)
      expect(opened).toBe(1)
    } finally { view.unmount() }
  })

  it('仅提议模式把待确认批次引向既有提议查看入口', async () => {
    const { api, posts } = memoryService([memoryBatch({ status: 'awaiting_human', pending_count: 2, items: [] })])
    let opened = 0
    const view = await renderPanel(<MemoryPanel api={api} memoryEnabled proposalOnly onOpenDecisions={() => { opened += 1 }} />)
    try {
      await view.flush()
      expect(view.text()).toContain('有 2 条记忆提议可查看')
      expect(view.text()).toContain('可以查看提议及其来源')
      expect(view.text()).not.toContain('等你确认')
      expect(view.text()).not.toContain('查看审批')
      expect(view.text()).not.toContain('先确认要写哪几条')
      await view.click(view.findAll('button').find((button) => button.textContent === '查看提议')!)
      expect(opened).toBe(1)
      expect(posts).toEqual([])
    } finally { view.unmount() }
  })

  it('按更新时间展示最近批次，展开同名键时只显示所选批次的来源', async () => {
    const { api } = memoryService([
      memoryBatch({ batch_id: 'old', attempt: 8, items: [memoryItem({ source: '历史项目' })] }),
      memoryBatch({ batch_id: 'new', attempt: 1, applied_count: 1, updated_at: '2026-11-20T00:00:00Z',
        items: [memoryItem({ source: '本次项目' })] }),
    ])
    const view = await renderPanel(<MemoryPanel api={api} />)
    try {
      await view.flush()
      expect(view.text()).toContain('最近批次 · 已写入 1 条')
      await view.click(view.findAll('button').filter((button) => button.textContent === '展开看全文与来源')[1]!)
      expect(view.text()).toContain('本次项目')
      expect(view.text()).not.toContain('历史项目')
    } finally { view.unmount() }
  })
  it('AC2 没有批次时四个问题都有回答，并提示这次可以记', async () => {
    const { api } = memoryService([])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('已写入条目')
    expect(text).toContain('审批与对账')
    expect(text).toContain('未写入条目')
    expect(text).toContain('整理状态')
    expect(text).toContain('没有待确认')
    expect(text).toContain('记录这次任务')
    view.unmount()
  })

  it('AC2 有待确认批次时显示有 N 条待审批，并能跳到同一张审批卡', async () => {
    const { api } = memoryService([memoryBatch({ status: 'awaiting_human', pending_count: 3, applied_count: 0, items: [] })])
    let opened = 0
    const view = await renderPanel(<MemoryPanel api={api} onOpenDecisions={() => { opened += 1 }} />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('有 3 条待审批')
    expect(text).not.toContain('没有待确认')
    const link = view.findAll('button').find((button) => button.textContent === '查看审批')
    expect(link).toBeDefined()
    await view.click(link!)
    expect(opened).toBe(1)
    view.unmount()
  })

  it('从被拒批次按原运行重新提议，人工提交、新操作号，不复用旧审批', async () => {
    const {api} = memoryService([memoryBatch({status:'declined', applied_count:0, source_run_id:'source-run'})])
    const calls: unknown[][] = []
    const commands = {startMemory:async (...args:unknown[])=>{ calls.push(args) }}
    const view = await renderPanel(<PanelShell activeRoute="memory" serviceConnected onNavigate={()=>{}}><MemoryPanel api={api} memoryEnabled commands={commands}/></PanelShell>)
    const button = (name:string) => view.findAll('button').find(el=>el.textContent===name)!
    try {
      await view.flush()
      expect(calls).toHaveLength(0)
      const summary = view.findAll('summary').find(el=>el.textContent==='按原运行重新整理')!
      await view.click(summary)
      const reason = view.container.querySelector('textarea')!
      await act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(reason,'重新核对三项版本')
        reason.dispatchEvent(new Event('input',{bubbles:true}))
      })
      expect(calls).toHaveLength(0)
      await view.click(button('新建批次并重新审批'))
      expect(calls).toEqual([['source-run','重新核对三项版本',expect.any(String),true]])
    } finally { view.unmount() }
    const history = await renderPanel(<MemoryPanel api={api} memoryEnabled={false} commands={commands}/>)
    try {
      await history.flush()
      expect(history.text()).not.toContain('按原运行重新整理')
    } finally { history.unmount() }
  })

  it('AC2 批次失败时说明哪条没写成、为什么，并给出下一步', async () => {
    const { api } = memoryService([memoryBatch({
      status: 'failed',
      applied_count: 0,
      items: [memoryItem({ status: 'failed', title: '没写成的那条', judge_reason: '这次裁判没给出结果' })],
    })])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('评估未完成，本批未写入')
    expect(text).toContain('核实失败原因后可修改要求并重新整理。')
    expect(text).toContain('没写成的那条')
    expect(text).toContain('这次裁判没给出结果')
    expect(text).toContain('修改整理要求')
    expect(text).toContain('新建批次')
    view.unmount()
  })

  it('AC2 批次被驳回时说明是审批未通过，本批未写入，并给出下一步', async () => {
    const { api } = memoryService([memoryBatch({
      status: 'declined',
      applied_count: 0,
      items: [memoryItem({ status: 'skipped', title: '这次不写的那条', judge_reason: '这次不记了' })],
    })])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('审批未通过，本批未写入')
    expect(text).toContain('可修改整理要求后重新提议。')
    expect(text).toContain('这次不写的那条')
    expect(text).toContain('修改整理要求')
    expect(text).toContain('新建批次')
    view.unmount()
  })

  it('AC2 批次过期时说明超过 24 小时没确认，并给出下一步', async () => {
    const { api } = memoryService([memoryBatch({ status: 'expired', applied_count: 0, items: [] })])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('审批已过期，本批未写入')
    expect(text).toContain('重新整理需发起新一轮审批。')
    view.unmount()
  })

  it('AC5 写到一半时只显示已写入的条目，唯一可选动作是放弃这次写入', async () => {
    const { client, posts } = memoryService([memoryBatch({
      status: 'indeterminate',
      applied_count: 1,
      allowed_resolutions: ['abandon'],
      recovery_available: true,
      decision_id: 'dec-mid',
      decision_revision: 4,
      items: [
        memoryItem({ client_key: 'written', status: 'applied', title: '已经写进去的一条' }),
        memoryItem({ client_key: 'pending', status: 'approved', title: '没写进去的那一条' }),
      ],
    })])
    const view = await renderPanel(<PanelApp client={client} serviceConnected initialRoute="memory" />)
    await view.flush()
    const text = view.text()
    expect(text).toContain('部分写入，待核实')
    expect(text).toContain('已经写进去的一条')
    expect(text).not.toContain('没写进去的那一条')
    expect(view.findAll('button').some((button) => button.textContent === '放弃这次写入')).toBe(false)
    await view.click(view.findAll('button').find((button) => button.textContent === '核对记忆写入')!)
    await view.flush()
    expect(view.text()).toContain('已写入 1 条，未写入 1 条。')
    const labels = view.findAll('button').map((button) => button.textContent ?? '')
    expect(labels).toContain('放弃这次写入')
    expect(labels).not.toContain('按这个方案写入')
    expect(labels).not.toContain('这次不写')
    const abandon = view.findAll('button').find((button) => button.textContent === '放弃这次写入')
    expect(abandon).toBeDefined()
    await view.click(abandon!)
    await view.flush()
    const resolves = posts.filter((post) => post.path === '/v1/memory/recovery/resolve')
    expect(resolves.length).toBe(1)
    expect(resolves[0]!.body).toMatchObject({
      batch_id: 'batch-77', decision_id: 'dec-mid', revision: 4, resolution: 'abandon',
      evidence_id: 'proof-mid', stopped_at: '2026-11-17T10:05:00.000Z',
    })
    expect(posts.some((post) => post.path === '/v1/decisions/resolve')).toBe(false)
    view.unmount()
  })

  it('AC5 未装配恢复服务时不提供核对或放弃操作', async () => {
    const { client, posts } = memoryService([memoryBatch({
      status: 'indeterminate',
      applied_count: 1,
      allowed_resolutions: null,
      decision_id: 'dec-mid',
      decision_revision: 4,
      items: [memoryItem({ client_key: 'written', status: 'applied' })],
    })])
    const view = await renderPanel(<PanelApp client={client} serviceConnected initialRoute="memory" />)
    await view.flush()
    const abandon = view.findAll('button').find((button) => button.textContent === '放弃这次写入')
    expect(abandon).toBeUndefined()
    expect(view.findAll('button').some((button) => button.textContent === '核对记忆写入')).toBe(false)
    expect(posts).toHaveLength(0)
    view.unmount()
  })

  it('快照过期时不能从面板封锁旧写入尝试', async () => {
    const { client, posts } = memoryService([memoryBatch({ status: 'applying', recovery_available: true })])
    const view = await renderPanel(<PanelApp client={client} serviceConnected snapshotStale initialRoute="memory" />)
    await view.flush()
    expect(view.text()).toContain('写入结果待核对')
    const button = view.findAll('button').find((item) => item.textContent === '核对记忆写入') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await view.click(button)
    expect(posts).toHaveLength(0)
    view.unmount()
  })
})

describe('默认视图与开发者视图', () => {
  it('AC3 默认视图不出现内部编号与技术细节', async () => {
    const { api } = memoryService([memoryBatch({
      items: [memoryItem({
        content: '这条记忆的全文里有 SELECT 这样的字样。',
        source: 'C:\\Users\\tester\\plugins\\memory\\index.js',
      })],
    })])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const text = view.text()
    expect(text).not.toContain('batch_id')
    expect(text).not.toContain('decision_id')
    expect(text).not.toContain('evaluation_id')
    expect(text).not.toContain('proposal_hash')
    expect(text).not.toContain('batch-77')
    expect(text).not.toContain('dec-77')
    expect(text).not.toContain('eval-77')
    expect(text).not.toContain('hash-77')
    expect(text).not.toContain('SELECT')
    expect(text).not.toContain('plugins')
    expect(text).not.toContain('token')
    view.unmount()
  })

  it('AC3 开发者视图默认折叠，展开后才出现 batch_id / evaluation_id / proposal_hash / decision_id', async () => {
    const { api } = memoryService([memoryBatch()])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    const toggle = view.findAll('input[aria-label="开发者视图"]')[0]
    expect(toggle).toBeDefined()
    expect((toggle as HTMLInputElement).checked).toBe(false)
    expect(view.text()).not.toContain('batch-77')
    await view.click(toggle!)
    await view.flush()
    const text = view.text()
    expect(text).toContain('batch_id: batch-77')
    expect(text).toContain('evaluation_id: eval-77')
    expect(text).toContain('proposal_hash: hash-77')
    expect(text).toContain('decision_id: dec-77')
    view.unmount()
  })

  it('AC3 已写入条目默认只给标题、层与一句话，展开才给全文与来源', async () => {
    const { api } = memoryService([memoryBatch()])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    expect(view.text()).toContain('面板测试用 Vitest')
    expect(view.text()).toContain('层：L4')
    expect(view.text()).not.toContain('这次面板的测试用 Vitest 跑，不用别的跑法。')
    expect(view.text()).not.toContain('来自这次运行的对话')
    const expand = view.findAll('button').find((button) => button.textContent === '展开看全文与来源')
    expect(expand).toBeDefined()
    await view.click(expand!)
    await view.flush()
    expect(view.text()).toContain('这次面板的测试用 Vitest 跑，不用别的跑法。')
    expect(view.text()).toContain('来自这次运行的对话')
    view.unmount()
  })
})

describe('记忆审批卡', () => {
  it('AC4 审批卡标题、首行与两个按钮文案一字不差，卡片里没有内部编号', async () => {
    const { api, commands } = panelService((query) => {
      if (query.path === '/v1/decisions') {
        return { ok: true, data: page([decisionView({
          decision_id: 'dec-mem',
          kind: 'audit_result',
          payload: approvalCardPayload(),
          allowed_resolutions: null,
          projection_missing: ['allowed_resolutions'],
        })]) }
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
    })
    const view = await renderPanel(<DecisionInbox api={api} commands={commands} />)
    await openApprovalDetail(view)
    await view.flush()
    const text = view.text()
    expect(text).toContain('这几条要写进记忆，你看看')
    expect(text).toContain('这次整理出 3 条 / 建议写入 2 条 / 不写 1 条')
    expect(text).toContain('层：L4 · 面板测试用 Vitest')
    expect(text).toContain('这次反复提到，值得记下。')
    const labels = view.findAll('button').map((button) => button.textContent ?? '')
    expect(labels).toContain('按这个方案写入')
    expect(labels).toContain('这次不写')
    expect(labels).not.toContain('为什么记这条')
    expect(labels).not.toContain('接手')
    expect(text).not.toContain('batch_id')
    expect(text).not.toContain('node_run_id')
    expect(text).not.toContain('dec-mem')
    expect(text).not.toContain('nr1')
    view.unmount()
  })

  it('AC4 每条建议依据默认完整可读一次，不再提供重复内容的展开按钮', async () => {
    const { api } = panelService((query) => {
      if (query.path === '/v1/decisions') {
        return { ok: true, data: page([decisionView({
          decision_id: 'dec-mem',
          kind: 'audit_result',
          payload: approvalCardPayload(),
        })]) }
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
    })
    const view = await renderPanel(<DecisionInbox api={api} />)
    await openApprovalDetail(view)
    await view.flush()
    const card = view.findAll('dialog article')[0]!
    for (const reason of ['这次反复提到，值得记下。', '任务还在进行，下次再记。']) {
      expect(card.textContent?.split(reason)).toHaveLength(2)
    }
    expect(card.querySelectorAll('[hidden]')).toHaveLength(0)
    expect(view.findAll('button').some((button) => button.textContent === '为什么记这条')).toBe(false)
    view.unmount()
  })

  it('AC4 服务端没投影出按钮时两个按钮禁用，并说明缺哪些字段', async () => {
    const { api, commands } = panelService((query) => {
      if (query.path === '/v1/decisions') {
        return { ok: true, data: page([decisionView({
          decision_id: 'dec-mem',
          kind: 'audit_result',
          payload: approvalCardPayload({ buttons: [] }),
          allowed_resolutions: null,
          projection_missing: ['allowed_resolutions'],
        })]) }
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
    })
    const view = await renderPanel(<DecisionInbox api={api} commands={commands} />)
    await openApprovalDetail(view)
    await view.flush()
    const approve = view.findAll('button').find((button) => button.textContent === '按这个方案写入')
    const decline = view.findAll('button').find((button) => button.textContent === '这次不写')
    expect(approve).toBeDefined()
    expect(decline).toBeDefined()
    expect((approve as HTMLButtonElement).disabled).toBe(true)
    expect((decline as HTMLButtonElement).disabled).toBe(true)
    expect(view.text()).toContain('当前记录缺少：处理选项')
    expect(view.text()).not.toContain('allowed_resolutions')
    view.unmount()
  })

  it('AC4 点「按这个方案写入」走 decision.resolve，resolution 用服务端给的值', async () => {
    const { api, commands, posts } = panelService((query) => {
      if (query.path === '/v1/decisions') {
        return { ok: true, data: page([decisionView({
          decision_id: 'dec-mem',
          kind: 'audit_result',
          payload: approvalCardPayload(),
          allowed_resolutions: ['approved', 'rejected'],
        })]) }
      }
      if (query.path === '/v1/decisions/resolve') return { ok: true, data: { decisionId: 'dec-mem', revision: 2 } }
      return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
    })
    const view = await renderPanel(<DecisionInbox api={api} commands={commands} />)
    await openApprovalDetail(view)
    await view.flush()
    const approve = view.findAll('button').find((button) => button.textContent === '按这个方案写入')
    expect(approve).toBeDefined()
    await view.click(approve!)
    await view.flush()
    const resolves = posts.filter((post) => post.path === '/v1/decisions/resolve')
    expect(resolves.length).toBe(1)
    expect(resolves[0]!.body).toMatchObject({
      decisionId: 'dec-mem',
      revision: 1,
      resolution: 'approved',
    })
    expect(resolves[0]!.body).not.toHaveProperty('actor')
    view.unmount()
  })

  it('AC4 点「这次不写」走 decision.resolve，resolution 用服务端给的值', async () => {
    const { api, commands, posts } = panelService((query) => {
      if (query.path === '/v1/decisions') {
        return { ok: true, data: page([decisionView({
          decision_id: 'dec-mem',
          kind: 'audit_result',
          payload: approvalCardPayload(),
          allowed_resolutions: ['approved', 'rejected'],
        })]) }
      }
      if (query.path === '/v1/decisions/resolve') return { ok: true, data: { decisionId: 'dec-mem', revision: 2 } }
      return { ok: false, error: { code: 'NOT_FOUND', message: '没有这条接口', retryable: false } }
    })
    const view = await renderPanel(<DecisionInbox api={api} commands={commands} />)
    await openApprovalDetail(view)
    await view.flush()
    const decline = view.findAll('button').find((button) => button.textContent === '这次不写')
    expect(decline).toBeDefined()
    await view.click(decline!)
    await view.flush()
    const resolves = posts.filter((post) => post.path === '/v1/decisions/resolve')
    expect(resolves.length).toBe(1)
    expect(resolves[0]!.body).toMatchObject({ decisionId: 'dec-mem', revision: 1, resolution: 'rejected' })
    view.unmount()
  })
})

describe('记忆屏只读', () => {
  it('AC3 记忆屏只发一次只读 GET，不发任何写请求', async () => {
    const { api, calls, posts } = memoryService([memoryBatch()])
    const view = await renderPanel(<MemoryPanel api={api} />)
    await view.flush()
    expect(calls.map((call) => call.path)).toEqual(['/v1/memory/batches'])
    expect(posts.length).toBe(0)
    view.unmount()
  })
})

describe('记忆路由', () => {
  it('AC6 记忆路由渲染记忆屏，不再是占位文案', async () => {
    const service = createFakeService((query) => {
      if (query.path === '/v1/memory/batches') return { ok: true, data: page([memoryBatch()]) }
      return { ok: true, data: page([]) }
    })
    const client = createApiClient('http://panel.test', service.fetcher)
    const view = await renderPanel(<PanelApp client={client} serviceConnected initialRoute="memory" />)
    await view.flush()
    const text = view.text()
    expect(text).not.toContain('此页面尚未接入真实数据。')
    expect(text).toContain('已写入条目')
    expect(text).toContain('最近批次 · 已写入 1 条')
    view.unmount()
  })
})

it('requests one memory body only when its preview is expanded', async () => {
  const details: string[][]=[]
  const {api}=panelService(q=>{
    if(q.path==='/v1/memory/items/get'){
      details.push([q.params.get('batch_id')!,q.params.get('client_key')!])
      return {ok:true,data:{item:memoryItem({content:'只有点开才取得的原文'})}}
    }
    expect(q.params.get('projection')).toBe('preview')
    return {ok:true,data:{items:[memoryBatch({items:[memoryItem({content:null,content_deferred:true})]})],next_cursor:null}}
  })
  const view=await renderPanel(<MemoryPanel api={api}/>)
  try{
    await view.flush()
    expect(details).toEqual([])
    await view.click(view.findAll('button').find(button=>button.textContent==='展开看全文与来源')!)
    await view.flush()
    expect(view.text()).toContain('只有点开才取得的原文')
    expect(details).toEqual([['batch-77','item-1']])
  }finally{view.unmount()}
})

it.each(['memory', 'decisions'])('从 %s 在审批前核对同批次提议，读取失败可重试，未展开时不取全文', async (entry) => {
  const reads: string[][] = []
  const item = memoryItem({ status: 'proposed', content: null, source: null, content_deferred: true })
  const { api, posts } = panelService(q => {
    if (q.path === '/v1/memory/items/get') {
      reads.push([q.params.get('batch_id')!, q.params.get('client_key')!])
      if (reads.length === 1) return { ok: false, error: { code: 'NOT_FOUND', message: '暂时无法读取', retryable: true } }
      return { ok: true, data: { item: memoryItem({ status:'proposed', content: '尚未写入的提议全文', source: '任务记录 · 来源运行 run-123' }) } }
    }
    if (q.path === '/v1/decisions') return { ok: true, data: page([decisionView({
      decision_id: 'dec-123', kind: 'audit_result',
      payload: approvalCardPayload({ batch_id: 'batch-77', items: [item] }),
    })]) }
    return { ok: true, data: page([memoryBatch({ status: 'awaiting_human', decision_id: 'dec-123',
      applied_count: 0, pending_count: 1, source_run_id: 'run-123', items: [item] })]) }
  })
  let target: string | undefined
  const view = await renderPanel(entry === 'memory'
    ? <MemoryPanel api={api} onOpenDecisions={id => { target = id }} /> : <DecisionInbox api={api} />)
  const click = (label: string) => view.click(view.findAll('button').find(b => b.textContent === label)!)
  try {
    if (entry === 'decisions') await openApprovalDetail(view)
    await view.flush()
    expect(reads).toHaveLength(0)
    expect(view.text()).not.toContain('尚未写入的提议全文')
    await click('展开看全文与来源')
    await view.flush()
    await click('重试')
    await view.flush()
    expect(reads).toEqual([['batch-77','item-1'], ['batch-77','item-1']])
    expect(view.text()).toContain('尚未写入的提议全文')
    expect(view.text()).toContain('任务记录 · 来源运行 run-123')
    await click('收起')
    expect(view.text()).not.toContain('尚未写入的提议全文')
    if (entry === 'memory') {
      await click('查看审批')
      expect(target).toBe('dec-123')
    }
    expect(posts).toHaveLength(0)
  } finally { view.unmount() }
})
