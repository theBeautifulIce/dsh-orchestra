// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import { createApiClient, type FetchLike } from '../../src/client/api/client.ts'
import { PanelHost } from '../../src/client/panel-host.tsx'
import { PanelApp } from '../../src/client/panel/app.tsx'
import {
  createFakeService, deferred, page, renderPanel, taskSummary, workflowItem, type FakeReply, type PanelView,
} from './harness.ts'

function source(id: string, options: { health?: Promise<FakeReply>; tasks?: Promise<FakeReply>; stream?: Promise<Response> } = {}) {
  const baseUrl = 'http://' + id + '.test'
  const posts: string[] = []
  const service = createFakeService(({ path }) => {
    if (path === '/health') return options.health ?? { ok: true, data: { phase: 'S6' } }
    if (path === '/v1/tasks') return options.tasks ?? { ok: true, data: page([taskSummary({ task_id: id, title: '任务-' + id })]) }
    if (path === '/v1/workflows') return { ok: true, data: page([workflowItem({ workflow_id: id, name: '流程-' + id })]) }
    if (path === '/v1/task-plans/capability') return { ok: true, data: { enabled: true } }
    return { ok: true, data: page([]) }
  })
  const fetcher: FetchLike = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (init?.method === 'POST') posts.push(path)
    if (path === '/v1/events/stream') return options.stream ?? new Response(new ReadableStream(), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
    return service.fetcher(input, init)
  }
  const client = createApiClient(baseUrl, fetcher)
  return {
    posts,
    direct: () => <PanelApp client={client} serviceConnected workflowLaunchRequiresPlan />,
    host: (route: 'tasks' | 'settings' | 'memory' = 'tasks') =>
      <PanelHost baseUrl={baseUrl} fetcher={fetcher} initialRoute={route} workflowLaunchRequiresPlan />,
  }
}
const button = (view: PanelView, name: string) => view.findAll('button').find(b => b.textContent === name)
const offline = { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '服务不可达', retryable: true } } as const

it.each(['host', 'direct'] as const)('换源后不能将旧任务归档请求提交给新来源（%s）', async mode => {
  const pending = deferred<FakeReply>()
  const a = source('a')
  const b = source('b', { tasks: pending.promise })
  const view = await renderPanel(a[mode]())
  try {
    await view.flush()
    expect(view.text()).toContain('任务-a')
    const archive = button(view, '归档')
    expect(archive).toBeDefined()
    await view.rerender(b[mode]())
    await view.flush()
    expect(view.text()).not.toContain('任务-a')
    expect(button(view, '归档')).toBeUndefined()
    await view.click(archive!)
    expect(b.posts).toEqual([])
    pending.resolve({ ok: true, data: page([taskSummary({ task_id: 'b', title: '任务-b' })]) })
    await view.flush()
    expect(view.text()).toContain('任务-b')
    expect(a.posts).toEqual([])
    expect(b.posts).toEqual([])
  } finally { view.unmount() }
})

it('同源保留流程草稿，换源清除目标、流程版本和提交入口', async () => {
  const a = source('a')
  const b = source('b')
  const view = await renderPanel(a.host())
  try {
    await view.flush()
    await view.click(button(view, '从流程规划任务')!)
    await view.flush()
    const title = view.container.querySelector<HTMLInputElement>('.task-launch-form input')!
    const workflow = view.container.querySelector<HTMLSelectElement>('.task-launch-form select')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, '只属于第一个来源的目标')
      title.dispatchEvent(new Event('input', { bubbles: true }))
      workflow.value = 'a'
      workflow.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await view.click(button(view, '用此流程规划任务')!)
    await view.rerender(a.host())
    const goal = () => view.container.querySelector<HTMLTextAreaElement>('.task-plan-entry textarea')?.value
    expect(goal()).toContain('只属于第一个来源的目标')
    expect(button(view, '生成计划')).toBeDefined()
    await view.rerender(b.host())
    await view.flush()
    expect(view.text()).toContain('任务-b')
    expect(view.text()).not.toContain('流程-a')
    expect(goal()).toBeUndefined()
    expect(button(view, '生成计划')).toBeUndefined()
    expect(b.posts).toEqual([])
  } finally { view.unmount() }
})

it('健康检查和事件流都在等待时不误报失联，新来源不沿用旧流状态', async () => {
  const health = deferred<FakeReply>()
  const stream = deferred<Response>()
  const a = source('a', { health: health.promise, stream: stream.promise })
  const b = source('b')
  const view = await renderPanel(a.host())
  try {
    await view.flush()
    expect(view.text()).toContain('正在连接')
    expect(view.findAll('.ops-connection-notice')).toHaveLength(0)
    await view.rerender(b.host('settings'))
    health.resolve(offline)
    await view.flush()
    const fields = view.findAll('dd').map(row => row.textContent)
    expect(fields.slice(0, 5)).toEqual(['已连接', '与服务一致', '未知', '未知', 'S6'])
    expect(view.findAll('.ops-connection-notice')).toHaveLength(0)
    expect(b.posts).toEqual([])
  } finally { view.unmount() }
})

it.each(['enabled', 'disabled', 'offline'] as const)('直达记忆页区分检查中、断连和宿主明确停用（%s）', async state => {
  const health = deferred<FakeReply>()
  const a = source('a', { health: health.promise })
  const view = await renderPanel(a.host('memory'))
  try {
    await view.flush()
    const header = () => view.container.querySelector('.ops-memory-page header')?.textContent
    expect(header()).toContain('正在确认记忆整理状态')
    expect(header()).not.toContain('未启用')
    expect(header()).toContain('只读')
    health.resolve(state === 'offline' ? offline : { ok: true, data: { memory_enabled: state === 'enabled' } })
    await view.flush()
    if (state === 'offline') {
      expect(header()).toContain('服务未连接')
      expect(header()).not.toContain('未启用')
    } else if (state === 'disabled') expect(header()).toContain('当前宿主未启用记忆整理')
    else expect(header()).toContain('再批准写入')
    if (state !== 'enabled') expect(header()).toContain('只读')
    expect(a.posts).toEqual([])
  } finally { view.unmount() }
})
