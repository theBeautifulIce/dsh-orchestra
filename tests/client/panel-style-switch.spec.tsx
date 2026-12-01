// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { DisplayPreferenceSettings } from '../../src/client/panel/display-preference-settings.tsx'
import { DISPLAY_PREFERENCES_KEY, resetDisplayPreferences } from '../../src/client/panel/display-preferences.ts'
import { PanelCommandButton, PanelShell } from '../../src/client/panel/shell.tsx'
import { TaskListScreen } from '../../src/client/panel/tasks-screen.tsx'
import { createFakeService, page, renderPanel, taskSummary, type PanelView } from './harness.ts'

const { jsdom } = globalThis as typeof globalThis & { jsdom: { window: Window } }
const noop = () => {}

beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  resetDisplayPreferences()
  window.localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  resetDisplayPreferences()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const shell = (children?: ReactNode) => <PanelShell activeRoute="tasks" onNavigate={noop} serviceConnected>{children}</PanelShell>
const currentStyle = (view: PanelView) => view.findAll('.ops-panel-viewport')[0]?.getAttribute('data-orchestra-style')
const styleButton = (view: PanelView, label: string) => view.findAll('[aria-label="界面样式"] button').find((button) => button.textContent === label) as HTMLButtonElement

it.each([
  ['旧偏好', JSON.stringify({ taskView: 'queue', eventPageSize: 20 })],
  ['未知样式', JSON.stringify({ panelStyle: 'unknown' })],
  ['损坏偏好', '{invalid'],
])('%s 保持经典样式，不在读取时重写偏好', async (_label, stored) => {
  window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, stored)
  const view = await renderPanel(shell())
  try {
    expect(currentStyle(view)).toBe('classic')
    expect(styleButton(view, '经典').getAttribute('aria-pressed')).toBe('true')
    expect(styleButton(view, '终末地').getAttribute('aria-pressed')).toBe('false')
    expect(window.localStorage.getItem(DISPLAY_PREFERENCES_KEY)).toBe(stored)
  } finally { view.unmount() }
})

it('首次打开使用经典，切换只保存显示偏好，重新打开仍采用已选样式', async () => {
  window.localStorage.setItem('unrelated-preference', 'keep')
  const view = await renderPanel(shell())
  try {
    expect(currentStyle(view)).toBe('classic')
    await view.click(styleButton(view, '终末地'))
    expect(currentStyle(view)).toBe('endfield')
    expect(JSON.parse(window.localStorage.getItem(DISPLAY_PREFERENCES_KEY)!)).toEqual({
      taskView: 'board', eventPageSize: 5, panelStyle: 'endfield',
    })
    expect(window.localStorage.getItem('unrelated-preference')).toBe('keep')
  } finally { view.unmount() }

  const reopened = await renderPanel(shell())
  try {
    expect(currentStyle(reopened)).toBe('endfield')
    await reopened.click(styleButton(reopened, '经典'))
    expect(currentStyle(reopened)).toBe('classic')
  } finally { reopened.unmount() }
})

it('顶栏和设置与其他面板即时同步，外部存储更新和清除也同步', async () => {
  window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, JSON.stringify({ taskView: 'queue', eventPageSize: 20 }))
  const first = await renderPanel(shell(<DisplayPreferenceSettings />))
  const second = await renderPanel(shell())
  const settingsStyle = () => first.findAll('[aria-label="显示偏好"] select')[2] as HTMLSelectElement
  try {
    await first.click(styleButton(first, '终末地'))
    expect(currentStyle(second)).toBe('endfield')
    expect(settingsStyle().value).toBe('endfield')
    expect(JSON.parse(window.localStorage.getItem(DISPLAY_PREFERENCES_KEY)!)).toEqual({
      taskView: 'queue', eventPageSize: 20, panelStyle: 'endfield',
    })
    await act(async () => {
      settingsStyle().value = 'classic'
      settingsStyle().dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(currentStyle(first)).toBe('classic')
    expect(currentStyle(second)).toBe('classic')

    await act(async () => {
      window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, JSON.stringify({ taskView: 'list', eventPageSize: 10, panelStyle: 'endfield' }))
      window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_PREFERENCES_KEY, storageArea: window.localStorage }))
    })
    expect(currentStyle(first)).toBe('endfield')
    expect(currentStyle(second)).toBe('endfield')
    expect(first.findAll('[aria-label="显示偏好"] select').map((select) => (select as HTMLSelectElement).value)).toEqual(['list', '10', 'endfield'])

    await act(async () => {
      window.localStorage.clear()
      window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: window.localStorage }))
    })
    expect(currentStyle(first)).toBe('classic')
    expect(currentStyle(second)).toBe('classic')
  } finally { first.unmount(); second.unmount() }
})

it('切换保留任务选择、手选视图、未提交搜索和滚动位置，不重新读取任务', async () => {
  const server = createFakeService(() => ({ ok: true, data: page([taskSummary()]) }))
  const api = createResourcesApi(createApiClient('http://panel.test', server.fetcher))
  function Workspace() {
    const [selected, setSelected] = useState<string>()
    return <TaskListScreen api={api} selectedTaskId={selected} onSelectTask={setSelected} />
  }
  const view = await renderPanel(shell(<Workspace />))
  try {
    await view.flush()
    await view.click(view.findAll('[aria-label="任务视图"] button').find((button) => button.textContent === '列表')!)
    await view.click(view.findAll('.task-link').find((button) => button.textContent === '任务一')!)
    const input = view.findAll('#task-search')[0] as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '还未提交的搜索')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const content = view.findAll('#panel-content')[0] as HTMLElement
    content.scrollTop = 128
    const reads = server.calls.length
    const toggle = styleButton(view, '终末地')
    toggle.focus()
    await view.click(toggle)
    await view.flush()

    expect(currentStyle(view)).toBe('endfield')
    expect(view.findAll('[aria-label="任务视图"] [aria-pressed="true"]')[0]?.textContent).toBe('列表')
    expect(view.findAll('.task-table tr[data-selected="true"]')[0]?.textContent).toContain('任务一')
    expect(view.findAll('#task-search')[0]).toBe(input)
    expect(input.value).toBe('还未提交的搜索')
    expect(content.scrollTop).toBe(128)
    expect(document.activeElement).toBe(toggle)
    expect(server.calls.length).toBe(reads)
  } finally { view.unmount() }
})

it.each([
  { serviceConnected: false, snapshotStale: false },
  { serviceConnected: true, snapshotStale: true },
  { serviceConnected: true, snapshotStale: false },
])('切换外观保留连接状态对应的写入门控（%j）', async (connection) => {
  const write = vi.fn()
  const navigate = vi.fn()
  const view = await renderPanel(<PanelShell activeRoute="tasks" onNavigate={navigate} {...connection}>
    <PanelCommandButton onClick={write}>执行操作</PanelCommandButton>
  </PanelShell>)
  try {
    const command = view.findAll('button').find((button) => button.textContent === '执行操作') as HTMLButtonElement
    const disabled = !connection.serviceConnected || connection.snapshotStale
    expect(command.disabled).toBe(disabled)
    await view.click(styleButton(view, '终末地'))
    expect(currentStyle(view)).toBe('endfield')
    expect(command.disabled).toBe(disabled)
    expect(write).not.toHaveBeenCalled()
    await view.click(command)
    expect(write).toHaveBeenCalledTimes(disabled ? 0 : 1)
    expect(navigate).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it('存储不可用时保留本页样式并告知范围，外部事件不覆盖未保存的选择', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable') })
  const view = await renderPanel(shell())
  const second = await renderPanel(shell())
  try {
    expect(currentStyle(view)).toBe('classic')
    await view.click(styleButton(view, '终末地'))
    expect(currentStyle(view)).toBe('endfield')
    expect(currentStyle(second)).toBe('endfield')
    expect(view.byRole('status').some((status) => status.textContent === '样式仅保留在当前页面')).toBe(true)
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_PREFERENCES_KEY }))
    })
    expect(currentStyle(view)).toBe('endfield')
    await view.rerender(<PanelShell key="reopen" activeRoute="tasks" onNavigate={noop} serviceConnected />)
    expect(currentStyle(view)).toBe('endfield')
  } finally { view.unmount(); second.unmount() }
})

it('协议不兼容仍保留已选外观并阻止业务内容挂载', async () => {
  window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, JSON.stringify({ panelStyle: 'endfield' }))
  const view = await renderPanel(<PanelShell activeRoute="tasks" onNavigate={noop} serviceConnected protocolMismatch>
    <button type="button">不应挂载的业务内容</button>
  </PanelShell>)
  try {
    expect(currentStyle(view)).toBe('endfield')
    expect(view.byRole('alert')).toHaveLength(1)
    expect(view.findAll('button')).toHaveLength(0)
  } finally { view.unmount() }
})
