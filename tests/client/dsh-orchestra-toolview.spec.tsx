// @vitest-environment jsdom
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { createElement, type ReactElement } from 'react'
import { expect, it, vi } from 'vitest'
import { apply, inject } from '../../src/client/index.tsx'
import { renderPanel } from './harness.ts'
import { registerNativeOrchestraToolView } from '../../src/client/dsh-orchestra-toolview.tsx'
import type { NativeOrchestraToolViewContext } from '../../src/client/dsh-orchestra-toolview.tsx'
import { isCurrentAttention, type AttentionProjection, type ProjectedReceiptNode } from '../../src/client/receipt-attention-history.ts'

type ToolOwner = {
  toolName: string
  callId: string
  phase: 'preparing' | 'start' | 'result'
  block: { [name: string]: unknown }
}
type Row = (owner: ToolOwner) => ReactElement
type Panel = () => ReactElement
type SlotName = 'tool.call.toolview' | 'main' | 'sidebar.panellist'

it('注册 Desktop 工具卡，只接管 Orchestra 工具并随插件卸载', async () => {
  const host = new Context()
  const rows = new Map<string, Row>([['bash', () => <p>宿主终端工具卡</p>]])
  const slot = 'tool.call.toolview'
  const panels = { main: new Map<string, Panel>(), 'sidebar.panellist': new Map<string, Panel>() }
  const injections: Record<SlotName, number> = { 'tool.call.toolview': 0, main: 0, 'sidebar.panellist': 0 }
  const removals: Record<SlotName, number> = { 'tool.call.toolview': 0, main: 0, 'sidebar.panellist': 0 }
  host.provide('slots', {
    inject(name: string, mount: () => unknown) {
      expect(['tool.call.toolview', 'main', 'sidebar.panellist']).toContain(name)
      injections[name as SlotName]++
      return mount()
    },
    register({ name, key, id }: { name: string; key?: string; id?: string }, component: Row | Panel) {
      if (name === slot) {
        expect(key).toBe('orchestra_task')
        expect(id).toBeUndefined()
        expect(rows.has(key!)).toBe(false)
        rows.set(key!, component as Row)
        return () => { expect(rows.delete(key!)).toBe(true); removals[slot]++ }
      }
      // Full client apply also registers the global panel before source stores
      // exist. Those independent slots must not enter the tool-row registry.
      if (name !== 'main' && name !== 'sidebar.panellist') throw new Error('Unexpected Orchestra slot: ' + name)
      const identity = name === 'main' ? key : id
      expect(identity).toBe('dsh-orchestra')
      expect(name === 'main' ? id : key).toBeUndefined()
      const entries = panels[name]
      expect(entries.has(identity!)).toBe(false)
      entries.set(identity!, component as Panel)
      return () => { expect(entries.delete(identity!)).toBe(true); removals[name]++ }
    },
  })
  // Mirrors rc.5 renderSlot(name, owner, {entryKey: toolName, fallback}) and the renderer's owner-prop spread.
  const nativeRow = (toolName: string, phase: ToolOwner['phase'], block: ToolOwner['block']) => {
    const component = rows.get(toolName)
    return component ? createElement(component, { toolName, callId: 'call-id', phase, block }) : <p>宿主默认工具卡</p>
  }
  const product = host.plugin({ apply, inject } as unknown as Plugin)
  const args = { argsRaw: '{"run_id":"private-run-id","action":"status"}' }
  const text = 'Orchestra 等待人工处理\n已登记 collection-review.md，仍需核验 summary.md。'
  try {
    await product.await()
    expect(injections).toEqual({ 'tool.call.toolview': 1, main: 1, 'sidebar.panellist': 1 })
    expect([...rows.keys()]).toEqual(['bash', 'orchestra_task'])
    expect([...panels.main.keys()]).toEqual(['dsh-orchestra'])
    expect([...panels['sidebar.panellist'].keys()]).toEqual(['dsh-orchestra'])
    const view = await renderPanel(nativeRow('orchestra_task', 'preparing', { call: args }))
    try {
      expect(view.text()).toBe('Orchestra 正在处理这次操作…')
      await view.rerender(nativeRow('orchestra_task', 'start', { call: args }))
      expect(view.text()).toBe('Orchestra 正在处理这次操作…')
      const historical = { call: args, content: [{ type: 'text', text: '{"status":"blocked_post"}' }] }
      await view.rerender(nativeRow('orchestra_task', 'result', { ...historical, meta: { summary: text } }))
      expect(view.text()).toBe(text)
      expect(view.byRole('status')).toHaveLength(1)

      await view.rerender(nativeRow('orchestra_task', 'result', historical))
      expect(view.text()).toBe('请在 Orchestra 面板查看这次操作的结果。')
      await view.rerender(nativeRow('orchestra_task', 'result', { ...historical, isError: true }))
      expect(view.text()).toBe('Orchestra 未能完成这次操作。请在 Orchestra 面板确认任务状态后再试。')
      expect(view.byRole('alert')).toHaveLength(1)
      await view.rerender(nativeRow('orchestra_task', 'result', { ...historical, isError: true, meta: { summary: '请回到发起任务的会话。' } }))
      expect(view.text()).toBe('请回到发起任务的会话。')
      expect(view.byRole('alert')).toHaveLength(1)

      await view.rerender(nativeRow('bash', 'result', {}))
      expect(view.text()).toBe('宿主终端工具卡')
      await view.rerender(nativeRow('other-tool', 'result', {}))
      expect(view.text()).toBe('宿主默认工具卡')
    } finally { view.unmount() }
  } finally { await product.dispose() }
  expect([...rows.keys()]).toEqual(['bash'])
  expect(panels.main.size).toBe(0)
  expect(panels['sidebar.panellist'].size).toBe(0)
  expect(removals).toEqual({ 'tool.call.toolview': 1, main: 1, 'sidebar.panellist': 1 })
})

it('工具卡按原结果 seq 和来源会话完整投影更新旧待办，同时保留只读原件', async () => {
  const taskLocation = { kind: 'task' as const, workspaceId: 'workspace', sessionId: 'source-session', taskId: 'task', runId: 'run' }
  const attention = { title: '查看任务状态', location: taskLocation }
  const artifact = { title: '原始记录', fileName: 'proof.txt', location: {
    ...taskLocation, kind: 'artifact' as const, artifactId: 'artifact', sha256: 'a'.repeat(64),
  } }
  const oldReceipt = { kind: 'orchestra-notice', data: { seq: 200, taskLocation, attentionLinks: [attention], artifacts: [artifact] } }
  const newerReceipt = { kind: 'orchestra-notice', data: { seq: 300, taskLocation, attentionLinks: [attention] } }
  const cleared = { kind: 'orchestra-notice', data: { seq: 400, taskLocation, attentionLinks: [] } }
  const terminal = { kind: 'orchestra-notice', data: { seq: 401, final: true, taskLocation, attentionLinks: [] } }
  const foreignTerminal = { kind: 'orchestra-notice', data: { seq: 999, final: true,
    taskLocation: { ...taskLocation, workspaceId: 'elsewhere', sessionId: 'other-session' }, attentionLinks: [] } }
  const lateOld = { kind: 'orchestra-notice', data: { seq: 201, taskLocation, attentionLinks: [attention] } }
  let nodes: ProjectedReceiptNode[] = [oldReceipt, foreignTerminal]
  let snapshot = { nodes: { values: () => nodes } }
  const listeners = new Set<() => void>()
  const projection: AttentionProjection = {
    getSnapshot: () => snapshot,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
  }
  const attentionHistory = (sessionId: string) => sessionId === 'source-session' ? projection : undefined
  const sessionSnapshot = { byId: { 'source-session': { id: 'source-session', retainedBy: { mainView: 1 } } } }
  const workspaceSnapshot = { items: [{ workspaceId: 'workspace', sessionIds: ['source-session'] }], archivedSessionIds: [] }
  const sources = {
    sessions: { list: { getSnapshot: () => sessionSnapshot, subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => {} } },
  }
  const rows = new Map<string, (owner: ToolOwner) => ReactElement>()
  const openArtifact = vi.fn(async () => {})
  const host = {
    effect: (register: () => Generator<unknown, void, unknown>) => {
      const iterator = register()
      const step = iterator.next()
      if (!step.done && typeof step.value === 'function') step.value()
    },
    slots: {
      inject: (_slot: string, mount: () => unknown) => mount(),
      register: ({ key }: { key: string }, row: (owner: ToolOwner) => ReactElement) => { rows.set(key, row) },
    },
  }
  registerNativeOrchestraToolView(host as unknown as NativeOrchestraToolViewContext, () => sources,
    openArtifact, undefined, vi.fn(async () => {}), attentionHistory)
  const renderResult = (seq: number) => renderPanel(createElement(rows.get('orchestra_task')!, {
    toolName: 'orchestra_task', callId: 'status-call', phase: 'result',
    block: { seq, meta: { summary: '任务状态', attentionLinks: [attention], artifactLinks: [artifact] } },
  }))

  const original = await renderResult(200)
  try {
    expect(original.findAll('button').map(button => button.textContent)).toContain('查看任务状态')
    expect(original.findAll('a').map(link => link.textContent)).toContain('原始记录')
    nodes = [oldReceipt, newerReceipt, foreignTerminal]
    snapshot = { nodes: { values: () => nodes } }
    for (const listener of listeners) listener()
    await original.flush()
    expect(original.findAll('button').map(button => button.textContent)).not.toContain('查看任务状态')
    expect(original.findAll('a').map(link => link.textContent)).toContain('原始记录')
  } finally { original.unmount() }

  const fresh = await renderResult(301)
  try {
    expect(fresh.findAll('button').map(button => button.textContent)).toContain('查看任务状态')
    nodes = [terminal, cleared, lateOld, foreignTerminal]
    snapshot = { nodes: { values: () => nodes } }
    for (const listener of listeners) listener()
    await fresh.flush()
    expect(fresh.findAll('button').map(button => button.textContent)).not.toContain('查看任务状态')
    const artifactLink = fresh.findAll('a').find(link => link.textContent === '原始记录')!
    expect(artifactLink).toBeDefined()
    await fresh.click(artifactLink)
    expect(openArtifact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      title: '原始记录', fileName: 'proof.txt', location: expect.objectContaining({
        artifactId: 'artifact', sha256: 'a'.repeat(64),
      }),
    }), expect.any(AbortSignal))
  } finally { fresh.unmount() }
})

it('只接受 rc.5 本工具的已提交状态结果，同一运行清空后压住迟到的旧待办', () => {
  const taskLocation = { kind: 'task' as const, workspaceId: 'w', sessionId: 's', taskId: 't', runId: 'r' }
  const location = { ...taskLocation, kind: 'decision' as const, decisionId: 'd' }
  const pending = [{ title: '旧待办', location }]
  const result = (seq: number, observation: number, attentionLinks: typeof pending, target = taskLocation) => ({
    kind: 'tool-call',
    data: { root: { kind: 'tool-result', name: 'orchestra_task', seq, isError: false, meta: {
      attentionLinks, attentionSnapshot: { taskLocation: target, order: { sourceEventSeq: 1, observation }, final: false },
    } } },
  })
  const old = result(4, 1, pending)
  const clear = result(10, 2, [])
  const lateOld = result(14, 1, pending)
  const newest = result(15, 3, pending)
  const emptyNotice = { kind: 'orchestra-notice', data: {
    seq: 10, taskLocation, attentionLinks: [], attentionOrder: { sourceEventSeq: 1, observation: 2 },
  } }
  const visible = (nodes: ProjectedReceiptNode[], seq: number) => isCurrentAttention({
    getSnapshot: () => ({ nodes: { values: () => nodes } }), subscribe: () => () => {},
  }, location, seq)

  expect(visible([old], 4)).toBe(true)
  expect(visible([old, clear], 4)).toBe(false)
  expect(visible([clear, lateOld], 14)).toBe(false)
  expect(visible([lateOld, emptyNotice], 14)).toBe(false)
  expect(visible([newest, clear], 15)).toBe(true)
  const earlierWithLargerLocalOrder = result(14, 999, pending)
  const laterSourceRead = result(10, 1, [])
  laterSourceRead.data.root.meta.attentionSnapshot.order.sourceEventSeq = 5
  expect(visible([earlierWithLargerLocalOrder, laterSourceRead], 14)).toBe(false)

  const legacyEmpty = { ...clear, data: { root: { ...clear.data.root, meta: { attentionLinks: [] } } } }
  const foreignRoot = { ...clear, data: { root: { ...clear.data.root, name: 'some_other_tool' } } }
  const failedRoot = { ...clear, data: { root: { ...clear.data.root, isError: true } } }
  const childOnly = { ...clear, data: { root: { kind: 'tool-result', name: 'other', seq: 10, subCalls: [clear.data.root] } } }
  const conflictingLinks = result(10, 3, [{ ...pending[0]!, location: { ...location, runId: 'other-run' } }])
  const sourceMismatch = result(10, 2, [], { ...taskLocation, sessionId: 'other-session' })
  const workspaceMismatch = result(10, 2, [], { ...taskLocation, workspaceId: 'other-workspace' })
  const taskMismatch = result(10, 2, [], { ...taskLocation, taskId: 'other-task' })
  const runMismatch = result(10, 2, [], { ...taskLocation, runId: 'other-run' })
  for (const candidate of [legacyEmpty, foreignRoot, failedRoot, childOnly, conflictingLinks,
    sourceMismatch, workspaceMismatch, taskMismatch, runMismatch])
    expect(visible([old, candidate], 4)).toBe(true)
  expect(visible([clear], 4)).toBe(false) // A legacy visible card is still superseded by a trusted clear.
})
