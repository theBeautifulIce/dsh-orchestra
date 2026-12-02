// @vitest-environment jsdom
import { act, useRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useEndfieldSelectionMotion } from '../../src/client/panel/endfield-selection-motion.ts'
import { useEndfieldDismissal } from '../../src/client/panel/endfield-dismissal.ts'
import { resetDisplayPreferences, updateDisplayPreferences, type PanelStyle } from '../../src/client/panel/display-preferences.ts'
import { deferred, renderPanel, type PanelView } from './harness.ts'

const browser = document.defaultView!
const { jsdom } = globalThis as typeof globalThis & { jsdom: { window: Window } }
const original = new Map(['matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'MutationObserver'].map((key) =>
  [key, Object.getOwnPropertyDescriptor(browser, key)]))
let allowed: boolean
let hidden: boolean
let mediaListeners: Set<() => void>
let frames: Map<number, FrameRequestCallback>
let frameId: number
let resizeObservers: Array<{ callback: () => void; observe: ReturnType<typeof vi.fn>; unobserve: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }>

beforeEach(() => {
  vi.stubGlobal('localStorage', jsdom.window.localStorage)
  allowed = true
  hidden = false
  mediaListeners = new Set()
  frames = new Map()
  frameId = 0
  resizeObservers = []
  const motion = {
    get matches() { return allowed },
    addEventListener: (_type: string, notify: () => void) => { mediaListeners.add(notify) },
    removeEventListener: (_type: string, notify: () => void) => { mediaListeners.delete(notify) },
  } as unknown as MediaQueryList
  Object.defineProperty(browser, 'matchMedia', { configurable: true, value: () => motion })
  Object.defineProperty(browser, 'requestAnimationFrame', { configurable: true, value: (callback: FrameRequestCallback) => {
    const id = ++frameId
    frames.set(id, callback)
    return id
  } })
  Object.defineProperty(browser, 'cancelAnimationFrame', { configurable: true, value: (id: number) => { frames.delete(id) } })
  Object.defineProperty(browser, 'ResizeObserver', { configurable: true, value: class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
    constructor(readonly callback: () => void) { resizeObservers.push(this) }
  } })
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  window.localStorage.clear()
  resetDisplayPreferences()
  updateDisplayPreferences({ panelStyle: 'endfield' })
})

afterEach(() => {
  try {
    resetDisplayPreferences()
    window.localStorage.clear()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(browser, key, descriptor)
      else Reflect.deleteProperty(browser, key)
    }
  }
})

async function paint() {
  // Allow the real jsdom MutationObserver to deliver React's selected attributes.
  await act(async () => { await Promise.resolve() })
  const current = [...frames.values()]
  frames.clear()
  await act(async () => { for (const callback of current) callback(16) })
}

async function changeMotion(value: boolean) {
  await act(async () => { allowed = value; for (const notify of [...mediaListeners]) notify() })
}

function SelectionFixture({ style }: { style: PanelStyle }) {
  const root = useRef<HTMLDivElement>(null)
  const [route, setRoute] = useState('tasks')
  const [tab, setTab] = useState('steps')
  useEndfieldSelectionMotion(root, style)
  return <div ref={root}>
    <div className="ops-main-menu" data-box="menu">
      <button data-box="tasks" aria-current={route === 'tasks' ? 'page' : undefined} onClick={() => setRoute('tasks')}>任务</button>
      <button data-box="settings" aria-current={route === 'settings' ? 'page' : undefined} onClick={() => setRoute('settings')}>设置</button>
    </div>
    <div className="flow-inline-tabs" data-box="tabs">
      <button data-box="steps" aria-pressed={tab === 'steps'} onClick={() => setTab('steps')}>步骤</button>
      <button data-box="results" aria-pressed={tab === 'results'} onClick={() => setTab('results')}>成果</button>
    </div>
    <input aria-label="审批原因" defaultValue="待确认" />
  </div>
}

function installBounds() {
  const boxes: Record<string, [number, number, number, number]> = {
    menu: [100, 20, 240, 120], tasks: [112, 32, 216, 44], settings: [112, 86, 216, 44],
    tabs: [400, 80, 160, 40], steps: [400, 80, 80, 40], results: [480, 80, 80, 40],
  }
  vi.spyOn(browser.HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const [x, y, width, height] = boxes[this.dataset.box ?? ''] ?? [0, 0, 0, 0]
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) }
  })
}

function plate(view: PanelView, name: 'menu' | 'tabs') {
  return view.container.querySelector<HTMLElement>(`[data-box="${name}"]`)!
}
function expectCleared(element: HTMLElement) {
  expect(element.hasAttribute('data-orchestra-selection')).toBe(false)
  for (const name of ['x', 'y', 'width', 'height']) {
    expect(element.style.getPropertyValue(`--orchestra-selection-${name}`)).toBe('')
  }
}

it('选择滑块跟随真实路由和标签，按钮身份、焦点和已填写业务输入保持不变', async () => {
  installBounds()
  const view = await renderPanel(<SelectionFixture style="endfield" />)
  try {
    await paint()
    expect(plate(view, 'menu').style.getPropertyValue('--orchestra-selection-x')).toBe('12px')
    expect(plate(view, 'menu').style.getPropertyValue('--orchestra-selection-y')).toBe('12px')
    expect(plate(view, 'menu').style.getPropertyValue('--orchestra-selection-width')).toBe('216px')
    const input = view.container.querySelector('input')!
    input.value = '请保留这份审批依据'
    const settings = view.container.querySelector<HTMLButtonElement>('[data-box="settings"]')!
    settings.focus()
    await view.click(settings)
    await paint()
    expect(plate(view, 'menu').style.getPropertyValue('--orchestra-selection-y')).toBe('66px')
    expect(document.activeElement).toBe(settings)
    expect(view.container.querySelector('[data-box="settings"]')).toBe(settings)
    expect(settings.getAttribute('aria-current')).toBe('page')

    const results = view.container.querySelector<HTMLButtonElement>('[data-box="results"]')!
    results.focus()
    await view.click(results)
    await paint()
    expect(plate(view, 'tabs').style.getPropertyValue('--orchestra-selection-x')).toBe('80px')
    expect(plate(view, 'tabs').style.getPropertyValue('--orchestra-selection-height')).toBe('40px')
    expect(results.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(results)
    expect(view.container.querySelector('input')).toBe(input)
    expect(input.value).toBe('请保留这份审批依据')
  } finally { view.unmount() }
})

it('经典与减少动态效果保留静态选中语义，移除装饰并取消排队帧', async () => {
  installBounds()
  const view = await renderPanel(<SelectionFixture style="endfield" />)
  try {
    await paint()
    const current = view.container.querySelector<HTMLButtonElement>('[aria-current="page"]')!
    current.focus()
    await view.rerender(<SelectionFixture style="classic" />)
    expectCleared(plate(view, 'menu'))
    expectCleared(plate(view, 'tabs'))
    expect(frames.size).toBe(0)
    expect(mediaListeners.size).toBe(0)
    expect(document.activeElement).toBe(current)
    expect(current.getAttribute('aria-current')).toBe('page')

    await view.rerender(<SelectionFixture style="endfield" />)
    await paint()
    expect(plate(view, 'menu').dataset.orchestraSelection).toBe('ready')
    await changeMotion(false)
    expectCleared(plate(view, 'menu'))
    expect(frames.size).toBe(0)
    expect(current.getAttribute('aria-current')).toBe('page')
    await changeMotion(true)
    await paint()
    expect(plate(view, 'menu').dataset.orchestraSelection).toBe('ready')
  } finally { view.unmount() }
})

it('选择滑块在隐藏时清理、恢复时重新测量，卸载后的迟到帧不能写回', async () => {
  installBounds()
  const view = await renderPanel(<SelectionFixture style="endfield" />)
  let mounted = true
  try {
    await paint()
    const menu = plate(view, 'menu')
    await act(async () => { hidden = true; document.dispatchEvent(new Event('visibilitychange')) })
    expectCleared(menu)
    expect(frames.size).toBe(0)
    await act(async () => { hidden = false; document.dispatchEvent(new Event('visibilitychange')) })
    await paint()
    expect(menu.dataset.orchestraSelection).toBe('ready')
    await act(async () => { browser.dispatchEvent(new Event('resize')) })
    const late = [...frames.values()][0]!
    view.unmount()
    mounted = false
    expect(frames.size).toBe(0)
    expect(mediaListeners.size).toBe(0)
    expect(resizeObservers.every((observer) => observer.disconnect.mock.calls.length > 0)).toBe(true)
    await act(async () => { late(50) })
    expectCleared(menu)
  } finally { if (mounted) view.unmount() }
})

it.each(['matchMedia抛错', '缺少MutationObserver', '缺少cancelAnimationFrame'] as const)('%s：选择保持静态且原按钮仍可切换', async (scenario) => {
  installBounds()
  if (scenario === 'matchMedia抛错') {
    Object.defineProperty(browser, 'matchMedia', { configurable: true, value: () => { throw new Error('Host media query unavailable') } })
  } else {
    const capability = scenario === '缺少MutationObserver' ? 'MutationObserver' : 'cancelAnimationFrame'
    Object.defineProperty(browser, capability, { configurable: true, value: undefined })
  }
  const view = await renderPanel(<SelectionFixture style="endfield" />)
  try {
    expectCleared(plate(view, 'menu'))
    expectCleared(plate(view, 'tabs'))
    const input = view.container.querySelector('input')!
    input.value = '兼容回退仍保留审批依据'
    const settings = view.container.querySelector<HTMLButtonElement>('[data-box="settings"]')!
    settings.focus()
    await view.click(settings)
    const results = view.container.querySelector<HTMLButtonElement>('[data-box="results"]')!
    await view.click(results)
    await paint()
    expect(settings.getAttribute('aria-current')).toBe('page')
    expect(results.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(settings)
    expect(input.value).toBe('兼容回退仍保留审批依据')
    expectCleared(plate(view, 'menu'))
    expectCleared(plate(view, 'tabs'))
    expect(frames.size).toBe(0)
    expect(mediaListeners.size).toBe(0)
  } finally { view.unmount() }
})

function DismissFixture({ onBack, command = async () => {} }: { onBack: () => void; command?: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useEndfieldDismissal(dialog, onBack)
  const [receipt, setReceipt] = useState('尚无回执')
  return <dialog ref={dialog} open>
    <button onClick={dismiss}>关闭</button>
    <button onClick={() => { void command().then(() => setReceipt('已收到真实命令回执')) }}>执行命令</button>
    <input aria-label="任务说明" defaultValue="正在编辑" />
    <p role="status">{receipt}</p>
  </dialog>
}

function animationOn(view: PanelView) {
  const element = view.container.querySelector('dialog')!
  const finished = deferred<void>()
  const cancel = vi.fn(() => finished.reject(new DOMException('Animation cancelled', 'AbortError')))
  const animate = vi.fn(() => ({ finished: finished.promise, cancel }) as unknown as Animation)
  Object.defineProperty(element, 'animate', { configurable: true, value: animate })
  return { element, finished, animate, cancel }
}

const close = async (view: PanelView) => { await view.click(view.findAll('button')[0]!) }

it('明确关闭对话框等待180毫秒退出完成，重复点击与重复完成不会二次回调', async () => {
  const onBack = vi.fn()
  const view = await renderPanel(<DismissFixture onBack={onBack} />)
  try {
    const motion = animationOn(view)
    const originalInert = motion.element.inert
    await close(view)
    expect(motion.animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: 180 }))
    expect(motion.element.inert).toBe(true)
    expect(onBack).not.toHaveBeenCalled()
    await close(view)
    expect(motion.animate).toHaveBeenCalledTimes(1)
    await act(async () => { motion.finished.resolve() })
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(motion.element.inert).toBe(originalInert)
    expect(motion.cancel).toHaveBeenCalledTimes(1)
    await act(async () => { motion.finished.resolve() })
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(mediaListeners.size).toBe(0)
  } finally { view.unmount() }
})

it('外部导航导致卸载时取消退出动画，不把卸载转成返回命令', async () => {
  const onBack = vi.fn()
  const view = await renderPanel(<DismissFixture onBack={onBack} />)
  let mounted = true
  try {
    const motion = animationOn(view)
    const originalInert = motion.element.inert
    await close(view)
    view.unmount()
    mounted = false
    await act(async () => { await Promise.resolve() })
    expect(motion.cancel).toHaveBeenCalledTimes(1)
    expect(motion.element.inert).toBe(originalInert)
    expect(onBack).not.toHaveBeenCalled()
    expect(mediaListeners.size).toBe(0)
    await act(async () => { motion.finished.resolve() })
    expect(onBack).not.toHaveBeenCalled()
  } finally { if (mounted) view.unmount() }
})

it('动画能力缺失、减少动态效果和经典样式都立即关闭', async () => {
  for (const scenario of ['unsupported', 'reduced', 'classic'] as const) {
    allowed = scenario !== 'reduced'
    updateDisplayPreferences({ panelStyle: scenario === 'classic' ? 'classic' : 'endfield' })
    const onBack = vi.fn()
    const view = await renderPanel(<DismissFixture onBack={onBack} />)
    try {
      const motion = animationOn(view)
      if (scenario === 'unsupported') Object.defineProperty(motion.element, 'animate', { configurable: true, value: undefined })
      await close(view)
      expect(onBack, scenario).toHaveBeenCalledTimes(1)
      expect(motion.animate, scenario).not.toHaveBeenCalled()
      expect(mediaListeners.size).toBe(0)
    } finally { view.unmount() }
  }
})

it.each(['endfield', 'classic'] as const)('%s：媒体查询抛错也立即关闭，经典模式不调用媒体查询', async (style) => {
  const lookup = vi.fn(() => { throw new Error('Host media query unavailable') })
  Object.defineProperty(browser, 'matchMedia', { configurable: true, value: lookup })
  updateDisplayPreferences({ panelStyle: style })
  const onBack = vi.fn()
  const view = await renderPanel(<DismissFixture onBack={onBack} />)
  try {
    const motion = animationOn(view)
    await close(view)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(motion.animate).not.toHaveBeenCalled()
    expect(mediaListeners.size).toBe(0)
    if (style === 'classic') expect(lookup).not.toHaveBeenCalled()
    else expect(lookup).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('退出期间切换经典、开启减少动态效果或隐藏页面都会立即完成且只回调一次', async () => {
  for (const scenario of ['classic', 'reduced', 'hidden'] as const) {
    allowed = true
    hidden = false
    updateDisplayPreferences({ panelStyle: 'endfield' })
    const onBack = vi.fn()
    const view = await renderPanel(<DismissFixture onBack={onBack} />)
    try {
      const motion = animationOn(view)
      await close(view)
      expect(onBack).not.toHaveBeenCalled()
      if (scenario === 'classic') await act(async () => { updateDisplayPreferences({ panelStyle: 'classic' }) })
      else if (scenario === 'reduced') await changeMotion(false)
      else await act(async () => { hidden = true; document.dispatchEvent(new Event('visibilitychange')) })
      expect(onBack, scenario).toHaveBeenCalledTimes(1)
      expect(motion.cancel, scenario).toHaveBeenCalledTimes(1)
      expect(mediaListeners.size).toBe(0)
      await act(async () => { motion.finished.resolve() })
      expect(onBack, scenario).toHaveBeenCalledTimes(1)
    } finally { view.unmount() }
  }
})

it('展示退出不推迟命令启动或真实回执，原输入在等待退出时保留', async () => {
  const result = deferred<void>()
  const command = vi.fn(() => result.promise)
  const onBack = vi.fn()
  const view = await renderPanel(<DismissFixture onBack={onBack} command={command} />)
  try {
    const motion = animationOn(view)
    const input = view.container.querySelector('input')!
    input.value = '已写下的任务说明'
    await view.click(view.findAll('button')[1]!)
    expect(command).toHaveBeenCalledTimes(1)
    expect(motion.animate).not.toHaveBeenCalled()
    await close(view)
    await act(async () => { result.resolve() })
    expect(view.byRole('status')[0]?.textContent).toBe('已收到真实命令回执')
    expect(onBack).not.toHaveBeenCalled()
    expect(view.container.querySelector('input')).toBe(input)
    expect(input.value).toBe('已写下的任务说明')
    await act(async () => { motion.finished.resolve() })
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(command).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})
