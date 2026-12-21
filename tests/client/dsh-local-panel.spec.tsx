// @vitest-environment jsdom
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { act, createElement, type ReactElement } from 'react'
import { expect, it, vi } from 'vitest'
import { DshLocalPanel, isDshLocalShell, type DshLocalPanelSources } from '../../src/client/dsh-local-panel.tsx'
import { apply, inject, registerDshOrchestraPanel, type DshPanelContext } from '../../src/client/dsh-sidebar.tsx'
import { createFakeService, deferred, page, renderPanel } from './harness.ts'

function store<T>(initial: T) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next: T) {
      snapshot = next
      for (const listener of listeners) listener()
    },
  }
}

const workspace = { workspaceId: 'workspace-test', sessionIds: ['session-test'] }
type WorkspaceSnapshot = ReturnType<DshLocalPanelSources['workspaces']['list']['getSnapshot']>
type SessionSnapshot = ReturnType<DshLocalPanelSources['sessions']['list']['getSnapshot']>
const initialWorkspaces: WorkspaceSnapshot = { items: [workspace], archivedSessionIds: [] }
const selectedRow = { id: 'session-test', retainedBy: { mainView: 1 } }

it('recognizes the Electron application authority and loopback web hosts', () => {
  expect(isDshLocalShell('dsh-app://app/index.html')).toBe(true)
  expect(isDshLocalShell('http://127.0.0.1:9999/')).toBe(true)
  expect(isDshLocalShell('dsh-app://shell/')).toBe(false)
  expect(isDshLocalShell('http://localhost.example.invalid/')).toBe(false)
  expect(isDshLocalShell('https://dsh.example.invalid/')).toBe(false)
})

it('sends authenticated task commands and cancels streams and planning when the DSH session changes', async () => {
  const sessions = { list: store<SessionSnapshot>({ byId: {} }) }
  const secondSession = { id: 'session-other', retainedBy: { mainView: 1 } }
  const registered: WorkspaceSnapshot = { ...initialWorkspaces, items: [{ ...workspace, sessionIds: [selectedRow.id, secondSession.id] }] }
  const workspaces = { list: store(registered) }
  const streams = new Map<string, AbortSignal>()
  const firstPlanning = deferred<Response>()
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'dsh-app://app')
    expect(url.pathname).toBe('/api/orchestra.request')
    if(url.searchParams.get('scope')==='task-center') {
      expect(url.searchParams.get('sessionId')).toBeNull()
      expect(new Headers(init?.headers).get('x-orchestra-request')).toBe('1')
      return Response.json({ok:true,schema_version:1,as_of_seq:0,data:{items:[],decisions:[],next_cursor:null,decision_next_cursor:null,lane_counts:{running:0,attention:0,upcoming:0,finished:0},total:0,pending_decisions:0,workspaces:[],ledger_count:0,unavailable_ledgers:0,captured_at:'2026-11-27T00:00:00Z'}})
    }
    expect(url.searchParams.get('workspaceId')).toBe(workspace.workspaceId)
    const sessionId = url.searchParams.get('sessionId')!
    expect([selectedRow.id, secondSession.id]).toContain(sessionId)
    expect(init).toMatchObject({ credentials: 'same-origin', mode: 'same-origin', redirect: 'error' })
    const path = new URL(url.searchParams.get('path')!, 'http://service.test')
    if (path.pathname === '/v1/events/stream') {
      expect(path.searchParams.has('after_seq')).toBe(true)
      expect(new Headers(init?.headers).get('accept')).toBe('text/event-stream')
      const streamSignal = init?.signal!
      streams.set(sessionId, streamSignal)
      return new Response(new ReadableStream({
        start(controller) {
          streamSignal?.addEventListener('abort', () => controller.close(), { once: true })
        },
      }), { headers: { 'content-type': 'text/event-stream' } })
    }
    if (path.pathname === '/v1/task-plans') return sessionId === selectedRow.id ? firstPlanning.promise : Response.json({
      ok: true, schema_version: 1, as_of_seq: 1, data: {
        plan_id: 'new-plan', content_hash: 'hash', brief: { goal: '新会话计划', requirements: [] },
        proposal: { title: '新会话计划', workflow_id: 'wf', workflow_version: '1', steps: [], deliverables: [], risks: [] },
        quality: { ready: true, checks: [] }, launch: null,
      },
    })
    const data = path.pathname === '/health' ? { ok: true, phase: 'S6' }
      : path.pathname === '/v1/task-plans/capability' ? { enabled: true }
      : page([])
    return Response.json({ ok: true, schema_version: 1, as_of_seq: 1, data })
  })
  vi.stubGlobal('fetch', fetcher)
  const view = await renderPanel(<DshLocalPanel sessions={sessions} workspaces={workspaces} />)
  try {
    expect(view.text()).toContain('我的任务')
    await view.flush()
    expect(fetcher).toHaveBeenCalled()
    await act(async () => { sessions.list.set({ byId: {
      'session-test': selectedRow,
      'session-other': { id: 'session-other', retainedBy: { mainView: 1 } },
    } }) })
    expect(view.text()).toContain('我的任务')
    expect(streams.size).toBe(0)
    await act(async () => { sessions.list.set({ byId: { 'session-test': selectedRow } }) })
    await view.flush()
    await view.click(view.findAll('button').find(b=>b.textContent==='补充交办 / 新建任务 / 来源工具')!)
    await view.flush()
    expect(streams.get(selectedRow.id)?.aborted).toBe(false)

    const submitPlan = async (goal: string) => {
      await view.click(view.findAll('summary').find(summary => summary.textContent === '用自然语言规划任务')!)
      await view.flush()
      const textarea = view.container.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, goal)
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await view.click(view.findAll('button').find(button => button.textContent === '生成计划')!)
    }
    await submitPlan('阅读报告')
    const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(post).toBeDefined()
    const url = new URL(String(post![0]), 'dsh-app://app')
    expect(url.searchParams.get('path')).toBe('/v1/task-plans')
    const headers = new Headers(post![1]?.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('x-orchestra-request')).toBe('1')
    expect([...headers.keys()].sort()).toEqual(['accept', 'content-type', 'x-orchestra-request'])
    expect(JSON.parse(String(post![1]?.body))).toMatchObject({ goal: '阅读报告' })
    expect(post![1]?.signal?.aborted).toBe(false)

    await act(async () => { sessions.list.set({ byId: { [secondSession.id]: secondSession } }) })
    await view.flush()
    expect(streams.get(selectedRow.id)?.aborted).toBe(true)
    expect(post![1]?.signal?.aborted).toBe(true)
    await act(async () => firstPlanning.resolve(Response.json({
      ok: false, schema_version: 1, as_of_seq: 1,
      error: { code: 'SERVICE_UNAVAILABLE', message: '旧会话错误', retryable: false },
    }, { status: 503 })))
    await view.click(view.findAll('button').find(b=>b.textContent==='补充交办 / 新建任务 / 来源工具')!)
    await view.flush()
    await submitPlan('读新报告')
    expect(view.text()).toContain('新会话计划')
    expect(view.text()).not.toContain('旧会话错误')
    expect(new URL(String(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')[1]?.[0]), 'dsh-app://app')
      .searchParams.get('sessionId')).toBe(secondSession.id)
    await act(async () => { workspaces.list.set({ ...registered, archivedSessionIds: [secondSession.id] }) })
    expect(streams.get(secondSession.id)?.aborted).toBe(true)
    expect(view.text()).toContain('我的任务')
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('uses only injected services and de-duplicates panels per slot registry on DSH 0.3', () => {
  const mounted = new Set<string>()
  const slots: DshPanelContext['slots'] = {
    inject(_slot, mount) { return mount() },
    register(slot) {
      expect(mounted.has(slot.name)).toBe(false)
      mounted.add(slot.name)
      return () => mounted.delete(slot.name)
    },
  }
  const host = {
    slots,
    get root(): never { throw Error('cannot get property "root" without inject') },
    effect(register: () => Generator<unknown, void, unknown>) {
      const disposers = [...register()] as Array<() => void>
      return () => disposers.reverse().forEach(dispose => dispose())
    },
  }
  const connect = () => registerDshOrchestraPanel(host, {
    baseUrl: 'http://localhost', fetcher: createFakeService(() => ({ ok: true, data: {} })).fetcher,
  }) as () => void
  const first = connect()
  const duplicate = connect()
  duplicate()
  expect([...mounted]).toEqual(['main', 'sidebar.panellist'])
  first()
  expect(mounted.size).toBe(0)
  const reconnected = connect()
  expect(mounted.size).toBe(2)
  reconnected()
})

it('prefers an explicit adapter and returns to the one local panel when the adapter is removed', async () => {
  const host = new Context()
  const entries = new Map<string, () => ReactElement>()
  const slots: DshPanelContext['slots'] = {
    inject(_slot, mount) { return mount() },
    register(slot, component) {
      expect(entries.has(slot.name)).toBe(false)
      entries.set(slot.name, component)
      return () => { entries.delete(slot.name) }
    },
  }
  host.provide('slots', slots)
  host.provide('sessions', { list: store({ byId: {} }) })
  host.provide('workspaces', { list: store(initialWorkspaces) })
  const product = host.plugin({ apply, inject } as unknown as Plugin)
  await product.await()
  await expect.poll(() => entries.size).toBe(3)
  const main = entries.get('main')!
  const view = await renderPanel(createElement(main))
  try {
    expect(view.text()).toContain('我的任务')
    const service = createFakeService(() => ({ ok: true, data: { ok: true, phase: 'S6' } }))
    let remove!: () => void
    await act(async () => {
      remove = host.provide('orchestraPanelTransport', {
        baseUrl: 'http://explicit.test',
        fetcher: service.fetcher,
        initialRoute: 'settings',
      })
    })
    await view.flush()
    expect(view.text()).toContain('服务已连接')
    expect(entries.get('main')).toBe(main)
    await act(async () => { remove() })
    await view.flush()
    expect(view.text()).toContain('我的任务')
    expect(entries.get('main')).toBe(main)
  } finally {
    view.unmount()
    await product.dispose()
  }
  expect(entries.size).toBe(0)
})

function stubPanelTransport() {
  const writes: string[] = []
  const streams: AbortSignal[] = []
  const result = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 2, data })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const outer = new URL(String(input), 'dsh-app://app').searchParams
    const path = new URL(outer.get('path')!, 'http://service.test').pathname
    if (init?.method === 'POST') writes.push(path)
    if (path === '/v1/task-plans') return result({
      plan_id: 'local-plan', content_hash: 'hash', brief: { goal: '准备报告', requirements: [] },
      proposal: { title: '报告计划', workflow_id: 'wf', workflow_version: '1', steps: [], deliverables: [], risks: [] },
      quality: { ready: true, checks: [] }, launch: null,
    })
    if (path === '/v1/local-workflows') return result({
      ...page([]), workspaces: [{ id: workspace.workspaceId, label: '项目甲' }],
      counts: { reusable: 0, task_local: 0 }, unavailable_ledgers: 0,
    })
    if (path === '/v1/workflows/generate/capability' || path === '/v1/task-plans/capability') return result({ enabled: true })
    if (path === '/health') return result({ ok: true, phase: 'S6' })
    if (path === '/v1/events/stream') {
      streams.push(init!.signal!)
      return new Response(new ReadableStream({
        start(controller) { init?.signal?.addEventListener('abort', () => controller.close(), { once: true }) },
      }), { headers: { 'content-type': 'text/event-stream' } })
    }
    return result({ ...page([]), decisions: [], workspaces: [], lane_counts: {}, pending_decisions: 0,
      unavailable_ledgers: 0, total: 0, ledger_count: 0, captured_at: '2026-11-20T00:00:00Z' })
  })
  return { writes, streams }
}

it.each([
  ['新建 Workflow', '#workflow-new-name', 'archive'],
  ['自然语言生成', '#workflow-generate-goal', 'ambiguous'],
  ['新建 Workflow', '#workflow-new-name', 'remove'],
  ['自然语言生成', '#workflow-generate-goal', 'transfer'],
] as const)('工作区刷新保留 %s 输入，来源失效时撤销旧编辑器 (%s, %s)', async (button, selector, change) => {
  const sessions = store<SessionSnapshot>({ byId: { [selectedRow.id]: selectedRow } })
  const current = { ...workspace, title: '项目甲' }
  const other = { workspaceId: 'another', title: '项目乙', sessionIds: ['other'] }
  const workspaces = store<WorkspaceSnapshot>({ items: [current, other], archivedSessionIds: [] })
  const { writes, streams } = stubPanelTransport()
  const panel = () => <DshLocalPanel sessions={{ list: sessions }} workspaces={{ list: workspaces }} />
  const view = await renderPanel(panel())
  const field = () => view.container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)
  const click = async (label: string) => {
    await view.click(view.findAll('button').find(el => el.textContent?.includes(label))!)
    await view.flush()
  }
  const refresh = async (items: WorkspaceSnapshot['items'], archivedSessionIds: string[] = []) => {
    await act(async () => workspaces.set({ items, archivedSessionIds }))
    await view.flush()
  }
  try {
    await click('Workflow 管理')
    await click('新建或编辑')
    await click(button)
    const before = field()!
    const draft = '项目甲未提交的输入'
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(before), 'value')!.set!.call(before, draft)
      before.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(field()?.value).toBe(draft)
    await refresh([current, { ...other, title: '项目乙改名' }])
    expect(field()?.value).toBe(draft)
    await refresh([other, { ...current, title: '项目甲改名' }])
    await act(async () => sessions.set({ byId: { [selectedRow.id]: { ...selectedRow, title: '新标题' } } }))
    await view.rerender(panel())
    expect(field() === before).toBe(true)
    expect(field()?.value).toBe(draft)
    expect(streams).toHaveLength(1)
    expect(streams[0]?.aborted).toBe(false)

    // 请求体尚在读取时撤销授权。重新加入同一会话也不能让旧请求复活。
    const pending = deferred<string>()
    const body = vi.spyOn(Request.prototype, 'text').mockImplementationOnce(() => pending.promise)
    try {
      await click(button === '新建 Workflow' ? '创建草稿' : '生成草稿')
      expect(body).toHaveBeenCalledTimes(1)
      const transferred = { ...other, sessionIds: [selectedRow.id] }
      if (change === 'archive') await refresh([current, other], [selectedRow.id])
      if (change === 'ambiguous') await refresh([current, transferred])
      if (change === 'remove') await refresh([other])
      if (change === 'transfer') await refresh([transferred])
      expect(before.isConnected).toBe(false)
      expect(streams[0]?.aborted).toBe(true)
      await refresh([current, other])
      await act(async () => pending.resolve('{}'))
      await view.flush()
      expect(field()?.value ?? '').toBe('')
      expect(writes).toEqual([])
    } finally {
      body.mockRestore()
    }
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it.each(['switch', 'store', 'unmount', 'batched', 'rename'] as const)(
  '活动来源的迟到请求只在原连接持续有效时发送 (%s)', async change => {
    const current: SessionSnapshot = { byId: { [selectedRow.id]: selectedRow } }
    const sessions = { list: store(current) }
    const workspaces = { list: store(initialWorkspaces) }
    const { writes } = stubPanelTransport()
    const view = await renderPanel(<DshLocalPanel sessions={sessions} workspaces={workspaces} />)
    const pending = deferred<string>()
    const body = vi.spyOn(Request.prototype, 'text').mockImplementationOnce(() => pending.promise)
    try {
      await view.flush()
      await view.click(view.findAll('button').find(el => el.textContent === '补充交办 / 新建任务 / 来源工具')!)
      await view.flush()
      await view.click(view.findAll('summary').find(el => el.textContent === '用自然语言规划任务')!)
      await view.flush()
      const field = view.container.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '准备报告')
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await view.click(view.findAll('button').find(el => el.textContent === '生成计划')!)
      expect(body).toHaveBeenCalledTimes(1)
      if (change === 'switch') {
        await act(async () => sessions.list.set({ byId: {} }))
        await act(async () => sessions.list.set(current))
      } else if (change === 'store') {
        await view.rerender(<DshLocalPanel sessions={sessions} workspaces={{ list: store(initialWorkspaces) }} />)
      } else if (change === 'unmount') {
        await view.rerender(null)
      } else if (change === 'batched') {
        await act(async () => {
          workspaces.list.set({ ...initialWorkspaces, archivedSessionIds: [selectedRow.id] })
          workspaces.list.set(initialWorkspaces)
        })
      } else {
        await act(async () => workspaces.list.set({ ...initialWorkspaces, items: [{ ...workspace, title: '项目改名' }] }))
      }
      await act(async () => pending.resolve('{"goal":"准备报告"}'))
      await view.flush()
      expect(writes).toEqual(change === 'rename' ? ['/v1/task-plans'] : [])
      if (change === 'rename') expect(view.text()).toContain('报告计划')
    } finally {
      body.mockRestore()
      view.unmount()
      vi.unstubAllGlobals()
    }
  },
)

it.each([true,false])('global verification uses the selected session capability (%s)',async enabled=>{
  const sessions={list:store<SessionSnapshot>({byId:{'session-test':selectedRow}})}
  const workspaces={list:store(initialWorkspaces)}
  const reads:string[]=[]
  vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{
    const url=new URL(String(input),'http://localhost')
    const path=url.searchParams.get('path')??''
    if(path.startsWith('/v1/collaboration/'))reads.push(url.searchParams.get('sessionId')!)
    const data=url.searchParams.get('scope')==='task-center'
      ?{items:[],workspaces:[],decisions:[],lane_counts:{},total:0,pending_decisions:0,ledger_count:1,unavailable_ledgers:0,captured_at:'2026-12-19T15:00:00Z'}
      :path==='/health'?{ok:true,phase:'S6',collaboration_enabled:enabled}:page([])
    return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
  })
  const view=await renderPanel(<DshLocalPanel sessions={sessions} workspaces={workspaces}/>)
  try{
    await view.click(view.findAll('button').find(b=>b.textContent==='协作核验')!)
    await view.flush()
    expect(view.text()).toContain(enabled?'还没有协作范围':'当前会话未启用协作核验')
    expect(view.findAll('.ops-shell-header')).toHaveLength(1)
    expect(reads).toEqual(enabled?['session-test']:[])
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it.each(['cold','notice','manual'] as const)('never consumes a task navigation behind a pending directory read (%s)',async mode=>{
  const location={kind:'task' as const,taskId:'t',runId:'r',workspaceId:'w',sessionId:'s'}
  const list=deferred<Response>()
  const index={items:[],decisions:[],next_cursor:null,decision_next_cursor:null,lane_counts:{running:0,attention:0,upcoming:0,finished:0},
    total:0,pending_decisions:0,workspaces:[],ledger_count:0,unavailable_ledgers:0,captured_at:'2026-12-18T00:00:00Z',engine_state:'active'}
  const paths:string[]=[]
  const ok=(data:unknown)=>Response.json({ok:true,schema_version:1,as_of_seq:1,data})
  vi.stubGlobal('fetch',vi.fn(async (input:RequestInfo|URL)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    const path=new URL(query.get('path')!,'http://local').pathname
    paths.push(path)
    if(path==='/v1/local-roles')return list.promise
    if(path==='/v1/local-task-center/origin')return ok({ledger_id:'a'.repeat(64),workspace_id:'w',session_id:'s',source_state:'available',read_only:false})
    if(path==='/v1/local-task-center')return ok(index)
    if(path==='/health')return ok({ok:true,scope:'task-center',engine_state:'active'})
    return ok(page([]))
  }))
  const view=await renderPanel(<DshLocalPanel initialLocation={mode==='cold'?location:undefined}/>)
  try{
    await view.flush()
    if(mode==='cold')expect(paths).not.toContain('/v1/local-roles')
    else{
      expect(paths).toContain('/v1/local-roles')
      expect(view.text()).toContain('任务监管')
      if(mode==='notice')await view.rerender(<DshLocalPanel initialLocation={location}/>)
      else await view.click(view.findAll('nav button').find(b=>b.textContent==='任务')!)
    }
    await view.flush()
    expect(view.text()).not.toContain('任务监管')
    if(mode==='manual')expect(view.text()).toContain('我的任务')
    else expect(paths).toContain('/v1/local-task-center/origin')
    await act(async()=>list.resolve(ok({teams:[],roles:[]})))
    await view.flush()
    expect(view.text()).not.toContain('任务监管')
  }finally{view.unmount();vi.unstubAllGlobals()}
})
