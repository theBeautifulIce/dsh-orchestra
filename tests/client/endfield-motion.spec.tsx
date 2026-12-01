// @vitest-environment jsdom
import { act, useRef, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useEndfieldMotion } from '../../src/client/panel/endfield-motion.ts'
import type { PanelStyle } from '../../src/client/panel/display-preferences.ts'
import { renderPanel, type PanelView } from './harness.ts'

type Played = { element: Element; frames: Keyframe[]; options: KeyframeAnimationOptions; animation: Animation }
let played: Played[]
let frames: Map<number, FrameRequestCallback>
let preferenceListeners: Set<EventListenerOrEventListenerObject>
let preference: MediaQueryList
let hidden: boolean
let nextFrame: number
let views: Set<PanelView>
let restoreProperties: (() => void)[]
let observe: ReturnType<typeof vi.spyOn>
let disconnect: ReturnType<typeof vi.spyOn>

function property(object: object, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(object, key)
  Object.defineProperty(object, key, { configurable: true, writable: true, value })
  restoreProperties.push(() => {
    if (previous) Object.defineProperty(object, key, previous)
    else Reflect.deleteProperty(object, key)
  })
}

beforeEach(() => {
  played = []
  frames = new Map()
  preferenceListeners = new Set()
  restoreProperties = []
  views = new Set()
  nextFrame = 0
  hidden = false
  const win = document.defaultView!
  preference = {
    matches: true, media: '(prefers-reduced-motion: no-preference)', onchange: null,
    addEventListener: (_name: string, listener: EventListenerOrEventListenerObject) => preferenceListeners.add(listener),
    removeEventListener: (_name: string, listener: EventListenerOrEventListenerObject) => preferenceListeners.delete(listener),
  } as unknown as MediaQueryList
  property(win, 'matchMedia', vi.fn(() => preference))
  property(win, 'requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame }))
  property(win, 'cancelAnimationFrame', vi.fn((id: number) => { frames.delete(id) }))
  const previousHidden = Object.getOwnPropertyDescriptor(document, 'hidden')
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  restoreProperties.push(() => {
    if (previousHidden) Object.defineProperty(document, 'hidden', previousHidden)
    else Reflect.deleteProperty(document, 'hidden')
  })
  property(win.Element.prototype, 'animate', vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = { onfinish: null, oncancel: null, cancel: vi.fn() } as unknown as Animation
    played.push({ element: this, frames: keyframes, options, animation })
    return animation
  }))
  vi.spyOn(win.Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const values = (this.getAttribute('data-rect') ?? '10,10,100,30').split(',').map(Number)
    return new DOMRect(values[0], values[1], values[2], values[3])
  })
  observe = vi.spyOn(win.MutationObserver.prototype, 'observe')
  disconnect = vi.spyOn(win.MutationObserver.prototype, 'disconnect')
})

afterEach(() => {
  for (const view of views) view.unmount()
  vi.restoreAllMocks()
  for (const restore of restoreProperties.reverse()) restore()
})

function Screen({ style = 'endfield', route = 'tasks', children }: { style?: PanelStyle; route?: string; children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEndfieldMotion(root, style, route)
  return <div ref={root} data-rect="0,0,800,600">{children}</div>
}

async function mount(node: ReactNode) {
  const view = await renderPanel(node)
  views.add(view)
  return view
}

async function paint() {
  await act(async () => {
    // Let the browser's real MutationObserver deliver committed DOM changes first.
    await Promise.resolve()
    const current = Array.from(frames)
    frames.clear()
    for (const [, callback] of current) callback(performance.now())
  })
}

async function allowMotion(matches: boolean) {
  await act(async () => {
    Object.defineProperty(preference, 'matches', { value: matches, configurable: true })
    const event = new Event('change')
    for (const listener of preferenceListeners) {
      if (typeof listener === 'function') listener(event)
      else listener.handleEvent(event)
    }
  })
}

it.each(['classic', 'reduced', 'hidden', 'unsupported'] as const)('%s 时不启动帧、观察器或动画，真实内容直接可用', async (mode) => {
  if (mode === 'reduced') Object.defineProperty(preference, 'matches', { value: false, configurable: true })
  if (mode === 'hidden') hidden = true
  if (mode === 'unsupported') property(document.defaultView!.Element.prototype, 'animate', undefined)
  const view = await mount(<Screen style={mode === 'classic' ? 'classic' : 'endfield'}>
    <h1 data-orchestra-motion="title">真实任务标题</h1><p data-orchestra-motion="readout">已完成 8 / 12 步</p>
  </Screen>)
  await paint()
  expect(played).toHaveLength(0)
  expect(frames.size).toBe(0)
  expect(observe).not.toHaveBeenCalled()
  expect(view.text()).toBe('真实任务标题已完成 8 / 12 步')
})

it('仅播放当前可见滚动区域，滚动到后面的持久行不触发补播', async () => {
  const view = await mount(<Screen>
    <p id="visible" data-orchestra-motion="row">可见行</p>
    <p id="below" data-orchestra-motion="row" data-rect="10,650,100,30">屏幕下方</p>
    <p data-orchestra-motion="row" hidden>隐藏行</p>
    <div style={{ overflowX: 'auto', overflowY: 'auto' }} data-rect="0,100,200,80">
      <p id="clipped" data-orchestra-motion="row" data-rect="10,200,100,30">滚动区域外</p>
      <p id="inside" data-orchestra-motion="row" data-rect="10,120,100,30">滚动区域内</p>
    </div>
  </Screen>)
  await paint()
  expect(played.map(({ element }) => element.id)).toEqual(['visible', 'inside'])
  await act(async () => {
    view.container.querySelector('#below')!.setAttribute('data-rect', '10,200,100,30')
    view.container.querySelector('#below')!.dispatchEvent(new Event('scroll', { bubbles: true }))
  })
  await paint()
  expect(played.map(({ element }) => element.id)).toEqual(['visible', 'inside'])
})

it('前六个可见行错开且总长受限，祖先块不吞掉行，嵌套目标不重复变换', async () => {
  await mount(<Screen>
    <header id="title" data-orchestra-motion="title"><span data-orchestra-motion="readout">真实数据</span></header>
    <section id="list-block" data-orchestra-motion="block">
      {Array.from({ length: 8 }, (_, index) => <p key={index} id={`row-${index}`} data-orchestra-motion="row">第 {index + 1} 项</p>)}
    </section>
    <section id="independent-block" data-orchestra-motion="block">独立摘要</section>
  </Screen>)
  await paint()
  expect(played.filter(({ element }) => element.getAttribute('data-orchestra-motion') === 'row')).toHaveLength(6)
  expect(played.some(({ element }) => element.id === 'list-block')).toBe(false)
  expect(played.some(({ element }) => element.id === 'independent-block')).toBe(true)
  expect(played.some(({ element }) => element.getAttribute('data-orchestra-motion') === 'readout')).toBe(false)
  for (const { frames: keyframes, options } of played) {
    expect(Number(options.duration)).toBeLessThanOrEqual(620)
    expect(Number(options.delay)).toBeLessThanOrEqual(180)
    expect(Number(options.duration) + Number(options.delay)).toBeLessThanOrEqual(1000)
    expect(['forwards', 'both']).not.toContain(options.fill)
    for (const keyframe of keyframes) expect(Object.keys(keyframe).every((key) => ['opacity', 'transform', 'clipPath'].includes(key))).toBe(true)
  }
})

it('轮询文字不重播，只让新插入的行入场', async () => {
  const content = (count: number, extra = false) => <Screen>
    <h1 data-orchestra-motion="title">任务 {count}</h1>
    <p data-orchestra-motion="readout">{count} / 12</p>
    <p id="old" data-orchestra-motion="row">已有行 {count}</p>
    {extra && <p id="new" data-orchestra-motion="row">新行</p>}
  </Screen>
  const view = await mount(content(3))
  await paint()
  const initial = played.length
  await view.rerender(content(4))
  await paint()
  expect(played).toHaveLength(initial)
  expect(view.text()).toContain('4 / 12')
  await view.rerender(content(5, true))
  await paint()
  expect(played).toHaveLength(initial + 1)
  expect(played.at(-1)?.element.id).toBe('new')
  const removed = played.at(-1)!.animation
  await view.rerender(content(6))
  expect(removed.cancel).toHaveBeenCalledOnce()
})

it('展开当前可见详情入场，关闭立即取消，再次展开可以重播', async () => {
  const view = await mount(<Screen><details>
    <summary>查看详情</summary><div id="detail" data-orchestra-motion="detail">原始完整内容</div>
  </details></Screen>)
  await paint()
  expect(played).toHaveLength(0)
  const details = view.container.querySelector('details')!
  await act(async () => { details.open = true })
  await paint()
  expect(played).toHaveLength(1)
  expect(played[0]?.element.id).toBe('detail')
  await act(async () => { details.open = false })
  expect(played[0]?.animation.cancel).toHaveBeenCalledOnce()
  await act(async () => { details.open = true })
  await paint()
  expect(played).toHaveLength(2)
  expect(view.text()).toContain('原始完整内容')
})

it.each(['endfield', 'classic', 'reduced'] as const)('%s 下先挂载关闭的对话框，再原生打开时遵守入场门控，关闭立即取消', async (mode) => {
  if (mode === 'reduced') Object.defineProperty(preference, 'matches', { value: false, configurable: true })
  const view = await mount(<Screen style={mode === 'classic' ? 'classic' : 'endfield'}>
    <dialog data-orchestra-motion="detail" data-rect="0,0,0,0">待确认的真实内容</dialog>
  </Screen>)
  const dialog = view.container.querySelector('dialog')!
  const focused = document.activeElement
  await paint()
  expect(dialog.open).toBe(false)
  expect(played).toHaveLength(0)

  await act(async () => {
    dialog.open = true
    dialog.setAttribute('data-rect', '200,80,360,260')
  })
  await paint()
  expect(dialog.open).toBe(true)
  expect(document.activeElement).toBe(focused)
  expect(played).toHaveLength(mode === 'endfield' ? 1 : 0)
  if (mode === 'endfield') expect(played[0]?.element).toBe(dialog)
  await act(async () => { dialog.open = false })
  if (mode === 'endfield') expect(played[0]?.animation.cancel).toHaveBeenCalledOnce()
  expect(dialog.open).toBe(false)
  expect(view.text()).toContain('待确认的真实内容')
})

it('加载完成仅播放首次内容，提示的真实状态变化可单独反馈', async () => {
  const content = (busy: boolean, tone: string) => <Screen>
    <section aria-busy={busy}><p id="loaded" data-orchestra-motion="row">任务结果</p></section>
    <p id="notice" data-orchestra-motion="notice" data-tone={tone}>当前状态</p>
  </Screen>
  const view = await mount(content(true, 'info'))
  await paint()
  expect(played.map(({ element }) => element.id)).toEqual(['notice'])
  await view.rerender(content(false, 'info'))
  await paint()
  expect(played.filter(({ element }) => element.id === 'loaded')).toHaveLength(1)
  await view.rerender(content(true, 'info'))
  await paint()
  await view.rerender(content(false, 'info'))
  await paint()
  expect(played.filter(({ element }) => element.id === 'loaded')).toHaveLength(1)
  await view.rerender(content(false, 'warning'))
  await paint()
  expect(played.filter(({ element }) => element.id === 'notice')).toHaveLength(2)
})

it('动画进行时事件立即执行，焦点、输入、真实数字和原有变换不被改写', async () => {
  const click = vi.fn()
  const view = await mount(<Screen>
    <section id="block" data-orchestra-motion="block" style={{ transform: 'rotate(2deg)', opacity: 0.8 }}>
      <p>已完成 9 / 12</p><input defaultValue="未保存的内容" /><button type="button" onClick={click}>确认</button>
    </section>
    <section id="cut-block" data-orchestra-motion="block" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 80%, 80% 100%, 0 100%)' }}>保留切角</section>
  </Screen>)
  const block = view.container.querySelector('#block')!
  const input = view.container.querySelector('input')!
  const button = view.container.querySelector('button')!
  const inlineBefore = block.getAttribute('style')
  input.focus()
  await paint()
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('未保存的内容')
  expect(view.text()).toContain('已完成 9 / 12')
  expect(played[0]?.frames.at(-1)?.transform).toBe('rotate(2deg)')
  expect(played[0]?.frames.at(-1)?.opacity).toBe(0.8)
  expect(played[0]?.frames.every((keyframe) => keyframe.clipPath === undefined)).toBe(true)
  expect(played.find(({ element }) => element.id === 'cut-block')?.frames.every((keyframe) => keyframe.clipPath === undefined)).toBe(true)
  await view.click(button)
  expect(click).toHaveBeenCalledOnce()
  expect(block.getAttribute('style')).toBe(inlineBefore)
  expect(document.activeElement).toBe(input)
})

it('切页或切回经典取消已播放动画，清理待执行帧与观察器', async () => {
  const content = (style: PanelStyle, route = 'tasks') => <Screen style={style} route={route}><h1 data-orchestra-motion="title">标题</h1></Screen>
  const view = await mount(content('endfield'))
  await paint()
  const initial = played[0]!.animation
  await view.rerender(content('endfield', 'memory'))
  expect(initial.cancel).toHaveBeenCalledOnce()
  expect(initial.onfinish).toBeNull()
  expect(disconnect).toHaveBeenCalled()
  expect(frames.size).toBe(1)
  await view.rerender(content('classic', 'memory'))
  expect(frames.size).toBe(0)
  expect(preferenceListeners.size).toBe(0)
  await paint()
  expect(played).toHaveLength(1)
})

it('新提示到达时先停止祖先入场，提示完整出现且不会叠加变换', async () => {
  const content = (notice: boolean) => <Screen><section id="parent" data-orchestra-motion="block">
    摘要{notice && <p id="urgent" data-orchestra-motion="notice">需要确认来源</p>}
  </section></Screen>
  const view = await mount(content(false))
  await paint()
  const parentAnimation = played[0]!.animation
  await view.rerender(content(true))
  await paint()
  expect(parentAnimation.cancel).toHaveBeenCalledOnce()
  expect(played.at(-1)?.element.id).toBe('urgent')
  expect(played.at(-1)?.frames.every((keyframe) => keyframe.clipPath === undefined)).toBe(true)
  expect(view.text()).toContain('需要确认来源')
})

it('用户将焦点移入正在展开的块时立即停止动效，不移动焦点', async () => {
  const view = await mount(<Screen><section data-orchestra-motion="block"><input defaultValue="正在编辑" /></section></Screen>)
  await paint()
  const animation = played[0]!.animation
  const input = view.container.querySelector('input')!
  await act(async () => { input.focus() })
  expect(animation.cancel).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('正在编辑')
})

it('减少动态效果和文档隐藏立即停止；恢复时不重播持久内容', async () => {
  const view = await mount(<Screen><h1 data-orchestra-motion="title">标题</h1></Screen>)
  await paint()
  await allowMotion(false)
  expect(played[0]?.animation.cancel).toHaveBeenCalledOnce()
  expect(frames.size).toBe(0)
  expect(disconnect).toHaveBeenCalled()
  await allowMotion(true)
  await paint()
  expect(played).toHaveLength(1)
  await view.rerender(<Screen><h1 data-orchestra-motion="title">标题</h1><p data-orchestra-motion="row">新内容</p></Screen>)
  await paint()
  expect(played).toHaveLength(2)
  await act(async () => { hidden = true; document.dispatchEvent(new Event('visibilitychange')) })
  expect(played[1]?.animation.cancel).toHaveBeenCalledOnce()
  await act(async () => { hidden = false; document.dispatchEvent(new Event('visibilitychange')) })
  await paint()
  expect(played).toHaveLength(2)
})

it('动画结束释放效果，异常不隐藏内容，卸载取消剩余动画并移除监听', async () => {
  const animate = vi.mocked(document.defaultView!.Element.prototype.animate)
  animate.mockImplementationOnce(() => { throw new Error('Animation unavailable') })
  const view = await mount(<Screen>
    <h1 data-orchestra-motion="title">不丢失的标题</h1>
    <p data-orchestra-motion="row">第一行</p><p data-orchestra-motion="row">第二行</p>
  </Screen>)
  await paint()
  expect(view.text()).toBe('不丢失的标题第一行第二行')
  expect(played).toHaveLength(2)
  const finished = played[0]!.animation
  await act(async () => { finished.onfinish?.call(finished, new Event('finish') as AnimationPlaybackEvent) })
  expect(finished.cancel).toHaveBeenCalledOnce()
  expect(finished.onfinish).toBeNull()
  view.unmount()
  views.delete(view)
  expect(played[1]?.animation.cancel).toHaveBeenCalledOnce()
  expect(preferenceListeners.size).toBe(0)
  expect(frames.size).toBe(0)
  expect(disconnect).toHaveBeenCalled()
})
