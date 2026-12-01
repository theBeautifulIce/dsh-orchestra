// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EndfieldWordmark } from '../../src/client/panel/endfield-wordmark.tsx'
import { renderPanel, type PanelView } from './harness.ts'

function media(initial: boolean) {
  let matches = initial
  const listeners = new Set<() => void>()
  const query = {
    get matches() { return matches },
    addEventListener: (_event: string, listener: () => void) => { listeners.add(listener) },
    removeEventListener: (_event: string, listener: () => void) => { listeners.delete(listener) },
  } as unknown as MediaQueryList
  return { query, listeners, change(value: boolean) { matches = value; for (const notify of listeners) notify() } }
}

const original = new Map(['matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame'].map((key) =>
  [key, Object.getOwnPropertyDescriptor(window, key)]))
let reduced: ReturnType<typeof media>
let pointer: ReturnType<typeof media>
let visibility: DocumentVisibilityState
let frames: Map<number, FrameRequestCallback>
let nextFrame: number

beforeEach(() => {
  reduced = media(false)
  pointer = media(true)
  visibility = 'visible'
  frames = new Map()
  nextFrame = 0
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) =>
    query === '(prefers-reduced-motion: reduce)' ? reduced.query : pointer.query })
  Object.defineProperty(window, 'requestAnimationFrame', { configurable: true, value: (callback: FrameRequestCallback) => {
    const id = ++nextFrame
    frames.set(id, callback)
    return id
  } })
  Object.defineProperty(window, 'cancelAnimationFrame', { configurable: true, value: (id: number) => { frames.delete(id) } })
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  vi.spyOn(Math, 'random').mockReturnValue(0)
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(window, key, descriptor)
    else Reflect.deleteProperty(window, key)
  }
})

async function paint(time: number) {
  const current = [...frames.values()]
  frames.clear()
  await act(async () => { for (const callback of current) callback(time) })
}

function mark(view: PanelView) { return view.container.querySelector('.ops-endfield-wordmark')! }
function source(view: PanelView) { return view.container.querySelector('.ops-wordmark-text')! }
function overlay(view: PanelView) { return view.container.querySelector('.ops-wordmark-overlay')! }
async function pointAt(element: Element) {
  await act(async () => { element.dispatchEvent(new Event('pointerenter')) })
}

it('经典样式维持单个真实品牌文字，不申请动画或添加焦点入口', async () => {
  const view = await renderPanel(<EndfieldWordmark enabled={false} />)
  try {
    expect(view.container.innerHTML).toBe('<span>Orchestra</span>')
    expect(frames.size).toBe(0)
    expect(reduced.listeners.size).toBe(0)
  } finally { view.unmount() }
})

it('首次启用仅装饰层逐位落定，真实品牌和业务数字始终保留，结束后不循环', async () => {
  const screen = () => <div><EndfieldWordmark enabled /><span data-count>8</span></div>
  const view = await renderPanel(screen())
  try {
    await paint(0)
    expect(mark(view).getAttribute('data-scrambling')).toBe('true')
    expect(overlay(view).textContent).not.toBe('ORCHESTRA')
    expect(overlay(view).getAttribute('aria-hidden')).toBe('true')
    expect(source(view).textContent).toBe('Orchestra')
    expect(source(view).closest('[aria-hidden], [hidden]')).toBeNull()
    expect(view.container.querySelector('[tabindex]')).toBeNull()

    await paint(300)
    expect(overlay(view).textContent).toMatch(/^ORCH/)
    expect(source(view).textContent).toBe('Orchestra')
    expect(view.container.querySelector('[data-count]')?.textContent).toBe('8')

    await paint(600)
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)
    expect(overlay(view).textContent).toBe('ORCHESTRA')
    expect(frames.size).toBe(0)
    await view.rerender(screen())
    expect(frames.size).toBe(0)
  } finally { view.unmount() }
})

it('细指针悬停播放短动画，粗指针不模拟悬停，进入品牌容器的键盘焦点可播放', async () => {
  const view = await renderPanel(<div data-brand><EndfieldWordmark enabled /><button>入口一</button><button>入口二</button></div>)
  try {
    await paint(0)
    await paint(600)
    const brand = view.container.querySelector('[data-brand]')!
    await act(async () => { pointer.change(false) })
    await pointAt(brand)
    expect(frames.size).toBe(0)

    await act(async () => { pointer.change(true) })
    await pointAt(brand)
    await paint(1000)
    expect(mark(view).getAttribute('data-scrambling')).toBe('true')
    await paint(1360)
    expect(frames.size).toBe(0)
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)

    await act(async () => { pointer.change(false); (view.findAll('button')[0] as HTMLButtonElement).focus() })
    await paint(2000)
    expect(mark(view).getAttribute('data-scrambling')).toBe('true')
    await paint(2100)
    await act(async () => { (view.findAll('button')[1] as HTMLButtonElement).focus() })
    await paint(2360)
    expect(frames.size).toBe(0)
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)
  } finally { view.unmount() }
})

it('系统开启减少动态效果时立即停止，关闭该设置不自动重播', async () => {
  const view = await renderPanel(<EndfieldWordmark enabled />)
  try {
    await paint(0)
    await act(async () => { reduced.change(true) })
    expect(frames.size).toBe(0)
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)
    expect(overlay(view).textContent).toBe('ORCHESTRA')
    await pointAt(view.container)
    expect(frames.size).toBe(0)
    await act(async () => { reduced.change(false) })
    expect(frames.size).toBe(0)
  } finally { view.unmount() }
})

it('文档隐藏立即停止并回到真实品牌，重新显示不会补播旧动画', async () => {
  const view = await renderPanel(<EndfieldWordmark enabled />)
  try {
    await paint(0)
    await act(async () => { visibility = 'hidden'; document.dispatchEvent(new Event('visibilitychange')) })
    expect(frames.size).toBe(0)
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)
    expect(source(view).textContent).toBe('Orchestra')
    expect(overlay(view).textContent).toBe('ORCHESTRA')
    await act(async () => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')) })
    expect(frames.size).toBe(0)
  } finally { view.unmount() }
})

it('关闭样式及卸载时取消待执行帧与监听，迟到的帧不能重启动画', async () => {
  const view = await renderPanel(<EndfieldWordmark enabled />)
  let mounted = true
  try {
    await paint(0)
    const obsolete = [...frames.values()][0]!
    await view.rerender(<EndfieldWordmark enabled={false} />)
    expect(view.container.innerHTML).toBe('<span>Orchestra</span>')
    expect(frames.size).toBe(0)
    expect(reduced.listeners.size).toBe(0)
    expect(pointer.listeners.size).toBe(0)
    await act(async () => { obsolete(100) })
    expect(frames.size).toBe(0)

    await view.rerender(<EndfieldWordmark enabled />)
    expect(frames.size).toBe(1)
    const last = [...frames.values()][0]!
    view.unmount()
    mounted = false
    expect(frames.size).toBe(0)
    expect(reduced.listeners.size).toBe(0)
    expect(pointer.listeners.size).toBe(0)
    await act(async () => { last(1000) })
    expect(frames.size).toBe(0)
  } finally { if (mounted) view.unmount() }
})

it('隐藏的品牌或缺少浏览器动效能力时直接显示最终文字', async () => {
  const view = await renderPanel(<div hidden><EndfieldWordmark enabled /></div>)
  try {
    expect(frames.size).toBe(0)
    expect(overlay(view).textContent).toBe('ORCHESTRA')
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: undefined })
    await view.rerender(<EndfieldWordmark enabled />)
    expect(frames.size).toBe(0)
    expect(source(view).textContent).toBe('Orchestra')
    expect(mark(view).hasAttribute('data-scrambling')).toBe(false)
  } finally { view.unmount() }
})
