// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { DshLocalPanel } from '../../src/client/dsh-local-panel.tsx'
import type { CatalogWorkflow, WorkflowCatalogPage } from '../../src/core/local-workflow-catalog.ts'
import { deferred, renderPanel, workflowItem, runSummary, taskSummary } from './harness.ts'

const origin = { ledger_id: 'a'.repeat(64), workspace_id: 'proj', session_id: 'old', source_state: 'archived' as const, read_only: true }
const row: CatalogWorkflow = { origin, workflow_id: 'wf-1', name: '每周核对', scope: 'reusable', status: 'active',
  current_version: 1, draft_revision: null, updated_at: '2026-11-29T00:00:00Z', readonly_publication: false }
const privateRow = { ...row, name: '试用记录', scope: 'task_local' as const }
const page = (items: CatalogWorkflow[], overrides: Partial<WorkflowCatalogPage> = {}): WorkflowCatalogPage => ({
  items, next_cursor: null, workspaces: [{ id: 'proj', label: '项目甲' }], counts: { reusable: 1, task_local: 2 }, unavailable_ledgers: 0, ...overrides,
})
const response = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data })
const empty = { items: [], decisions: [], workspaces: [], lane_counts: {}, pending_decisions: 0, unavailable_ledgers: 0,
  total: 0, ledger_count: 0, captured_at: '2026-11-20T00:00:00Z' }
function sources(id: string) {
  const store = <T,>(value: T) => ({ list: { getSnapshot: () => value, subscribe: () => () => {} } })
  return { sessions: store({ byId: { [id]: { id, retainedBy: { mainView: 1 } } } }),
    workspaces: store({ items: [{ workspaceId: 'proj', sessionIds: ['chat1', 'chat2'] }], archivedSessionIds: ['old'] }) }
}

it('opens a global catalog without a session and keeps its page and detail across chat changes', async () => {
  let missing=false
  const calls: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const outer = new URL(String(input), 'http://host.test').searchParams
    const target = new URL(outer.get('path')!, 'http://local')
    calls.push(outer)
    if (target.pathname === '/v1/local-workflows') {
      if (target.searchParams.get('scope') === 'reusable') return response(page([row]))
      if (!target.searchParams.has('cursor')) return response(page([privateRow], { next_cursor: 'more' }))
      return response(page([{ ...privateRow, name: '较早的记录' }]))
    }
    if (target.pathname === '/v1/workflows/get') return response({
      workflow: workflowItem({ workflow_id: privateRow.workflow_id, scope: privateRow.scope, name: '较早的记录' }), draft: null, current: null,
      validation: { errors: [], warnings: [] }, versions: [{ version: 1, published_at: row.updated_at, publish_note: '原版留存' }],
    })
    const history=runSummary({workflow_id:'wf-1',task_id:'t1',task_title:'第二页历史交付',run_id:'r1'})
    if (target.pathname === '/v1/runs') return response(target.searchParams.has('cursor')||!target.searchParams.has('workflow_id')
      ? {items:missing&&target.searchParams.has('cursor')?[]:[history],next_cursor:null}:{items:[],next_cursor:'older'})
    if (target.pathname === '/v1/tasks/get') return response(taskSummary({task_id:'t1',current_run_id:'r1'}))
    if (target.pathname === '/v1/runs/get') return response(history)
    return response(empty)
  }))
  const v = await renderPanel(<DshLocalPanel />)
  const click = async (text: string) => { await v.click(v.findAll('button').find(b => b.textContent?.includes(text))!); await v.flush() }
  try {
    await click('Workflow 管理')
    expect(v.text()).toContain('每周核对')
    expect(v.text()).toContain('任务专属 (2)')
    expect(v.text()).not.toContain('试用记录')
    expect(v.text()).not.toContain('选择工作区与会话')
    await click('任务专属')
    expect(v.text()).toContain('试用记录')
    await click('下一页')
    await v.rerender(<DshLocalPanel {...sources('chat1')} />)
    expect(v.text()).toContain('较早的记录')
    await click('查看流程')
    await v.rerender(<DshLocalPanel {...sources('chat2')} />)
    await click('版本记录')
    expect(v.text()).toContain('原版留存')
    expect(v.text()).not.toContain('停用 Workflow')
    await click('运行记录')
    expect(calls.at(-1)?.get('ledgerId')).toBe(origin.ledger_id)
    expect(calls.at(-1)?.get('path')).toContain('workflow_id=wf-1')
    await click('加载更早的运行')
    await click('第二页历史交付')
    await click('返回运行记录')
    expect(v.text()).toContain('返回最新运行')
    expect(document.activeElement?.textContent).toBe('第二页历史交付')
    expect(calls.at(-1)?.get('path')).toContain('cursor=older')
    await click('第二页历史交付')
    missing=true
    await click('返回运行记录')
    expect(v.text()).toContain('原运行已不在此页')
    expect(v.text()).not.toContain('第二页历史交付')
    expect(v.text()).not.toContain('此流程还没有运行记录')
    await click('返回流程列表')
    expect(v.text()).toContain('较早的记录')
    expect(calls.every(p => p.get('scope') === 'task-center' && !p.has('sessionId') && !p.has('workspaceId'))).toBe(true)
  } finally { v.unmount(); vi.unstubAllGlobals() }
})

it('keeps testing history separate and rejects late responses and misleading empty states', async () => {
  const late = deferred<Response>()
  let retry = false
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://host.test').searchParams.get('path')!
    if (!path.startsWith('/v1/local-workflows')) return response(empty)
    if (path.includes('task_local')) return late.promise
    return response(page([], { counts: { reusable: 0, task_local: 2 }, unavailable_ledgers: retry ? 1 : 0 }))
  }))
  const v = await renderPanel(<DshLocalPanel {...sources('chat1')} />)
  const click = async (text: string) => { await v.click(v.findAll('button').find(b => b.textContent?.includes(text))!); await v.flush() }
  try {
    await click('Workflow 管理')
    expect(v.text()).toContain('还没有可复用流程')
    expect(v.text()).toContain('任务专属 (2)')
    await click('任务专属')
    retry = true
    await click('可复用')
    await act(async () => late.resolve(response(page([privateRow]))))
    expect(v.text()).not.toContain('试用记录')
    expect(v.text()).toContain('列表可能不完整')
    expect(v.text()).not.toContain('还没有可复用流程')
  } finally { v.unmount(); vi.unstubAllGlobals() }
})

it('opens editing only on explicit request and pins the workflow source even when another chat is active', async () => {
  const available = { ...row, origin: { ...origin, session_id: 'chat1', source_state: 'available' as const, read_only: false } }
  const writes: string[] = [], reads: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const outer = new URL(String(input), 'http://host.test').searchParams
    const target = new URL(outer.get('path')!, 'http://local')
    if (outer.has('sessionId')) reads.push(outer.get('sessionId')!)
    if (init?.method === 'POST') writes.push(target.pathname)
    if (target.pathname === '/v1/local-workflows') return response(page([available]))
    if (target.pathname === '/v1/workflows/get') return response({
      workflow: workflowItem({ workflow_id: row.workflow_id, name: row.name, status: 'active', has_draft: false }),
      draft: null, current: null, validation: { errors: [], warnings: [] }, versions: [],
    })
    if (target.pathname === '/health') return response({ ok: true, phase: 'S6' })
    if (target.pathname === '/v1/events/stream') return new Response(new ReadableStream({
      start(controller) { init?.signal?.addEventListener('abort', () => controller.close(), { once: true }) },
    }))
    return response(empty)
  }))
  const v = await renderPanel(<DshLocalPanel {...sources('chat2')} />)
  const click = async (text: string) => { await v.click(v.findAll('button').find(b => b.textContent?.includes(text))!); await v.flush() }
  try {
    await click('Workflow 管理')
    await click('查看流程')
    expect(reads).toEqual([])
    await click('编辑流程')
    expect(v.text()).toContain('停用 Workflow')
    expect(new Set(reads)).toEqual(new Set(['chat1']))
    await click('返回全部流程')
    expect(v.text()).toContain('可复用 (1)')
    await click('新建或编辑')
    expect(v.text()).toContain('新建 Workflow')
    expect(reads.at(-1)).toBe('chat2')
    expect(writes).toEqual([])
  } finally { v.unmount(); vi.unstubAllGlobals() }
})

it.each(['pending', 'ready'])('reports the catalog connection independently when the task index is %s', async state => {
  const index = deferred<Response>(), catalog = deferred<Response>()
  let reads = 0
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://host.test').searchParams.get('path')!
    if (path.startsWith('/v1/local-task-center') && state === 'pending') return index.promise
    if (!path.startsWith('/v1/local-workflows')) return response(empty)
    reads++
    if (reads === 1) return catalog.promise
    if (reads === 2) return new Response('temporarily offline', { status: 503 })
    return response(page([row]))
  }))
  const v = await renderPanel(<DshLocalPanel />)
  const click = async (text: string) => { await v.click(v.findAll('button').find(b => b.textContent?.includes(text))!); await v.flush() }
  try {
    await click('Workflow 管理')
    expect(v.text()).toContain('正在连接')
    expect(v.text()).not.toContain('服务未连接')
    await act(async () => catalog.resolve(response(page([row]))))
    await v.flush()
    expect(v.text()).toContain('每周核对')
    expect(v.text()).toContain('服务已连接')
    expect(v.text()).not.toContain('服务未连接')
    await act(async () => index.resolve(response(empty)))
    await v.flush()
    expect(v.text()).toContain('每周核对')
    await click('刷新')
    expect(v.text()).toContain('服务未连接')
    expect(v.text()).not.toContain('服务已连接')
    await click('重试')
    expect(v.text()).toContain('服务已连接')
    expect(v.text()).toContain('每周核对')
    expect(reads).toBe(3)
  } finally { v.unmount(); vi.unstubAllGlobals() }
})
