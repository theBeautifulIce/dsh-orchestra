// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderPanel, deferred } from './harness.ts'
import { AnimatedRoleArt } from '../../src/client/panel/animated-role-art.tsx'

const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('../../src/client/panel/role-motion-engine.ts', () => ({ createMeshCardPlayer: mocks.create }))
vi.mock('../../src/client/panel/role-motion-effects.ts', () => ({ drawRoleTransformation: vi.fn() }))

function environment(reduced = false) {
  const media = new EventTarget() as EventTarget & { matches: boolean }
  media.matches = reduced
  vi.stubGlobal('matchMedia', () => media)
  vi.stubGlobal('IntersectionObserver', undefined)
  let callback: FrameRequestCallback | undefined
  let handle = 0
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callback = fn; return ++handle })
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { callback = undefined })
  let hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  return { media, request, cancel,
    async tick(time: number) { await act(async () => { const fn = callback; callback = undefined; fn?.(time) }) },
    async visibility(value: boolean) { hidden = value; await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }) },
  }
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.create.mockReset() })

it('pauses on operator request and hidden pages, resumes without charging hidden time, and releases the renderer on unmount', async () => {
  const env = environment()
  const player = { render: vi.fn(), dispose: vi.fn() }
  mocks.create.mockResolvedValue(player)
  const view = await renderPanel(<AnimatedRoleArt />)
  try {
    await view.flush()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    await env.tick(1000); await env.tick(1040)
    expect(player.render.mock.lastCall?.[0]).toBeCloseTo(.04)
    await env.visibility(true)
    const calls = player.render.mock.calls.length
    await env.tick(20000)
    expect(player.render).toHaveBeenCalledTimes(calls)
    await env.visibility(false)
    await env.tick(30000); await env.tick(30040)
    expect(player.render.mock.lastCall?.[0]).toBeCloseTo(.08)
    await view.rerender(<AnimatedRoleArt active={false} />)
    expect(view.findAll('[data-playing]')[0]?.getAttribute('data-playing')).toBe('false')
    expect(env.cancel).toHaveBeenCalled()
    expect(player.dispose).not.toHaveBeenCalled()
  } finally { view.unmount() }
  expect(player.dispose).toHaveBeenCalledTimes(1)
})

it('does not allocate a renderer for reduced motion, and frees a late load after the card is removed', async () => {
  const env = environment(true)
  const pending = deferred<{ render: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }>()
  mocks.create.mockReturnValue(pending.promise)
  const view = await renderPanel(<AnimatedRoleArt />)
  await view.flush()
  expect(mocks.create).not.toHaveBeenCalled()
  await act(async () => { env.media.matches = false; env.media.dispatchEvent(new Event('change')) })
  expect(mocks.create).toHaveBeenCalledTimes(1)
  view.unmount()
  const player = { render: vi.fn(), dispose: vi.fn() }
  await act(async () => { pending.resolve(player); await pending.promise })
  expect(player.dispose).toHaveBeenCalledTimes(1)
  expect(player.render).not.toHaveBeenCalled()
})

it('keeps a usable static portrait when graphics initialization fails and does not retry on every pointer event', async () => {
  environment()
  mocks.create.mockRejectedValue(new Error('WebGL unavailable'))
  const view = await renderPanel(<AnimatedRoleArt />)
  try {
    await view.flush()
    const box = view.findAll('.role-animated-art')[0]!
    expect(box.getAttribute('data-renderer')).toBe('static-fallback')
    expect((box.querySelector('img') as HTMLImageElement).style.visibility).toBe('visible')
    await act(async () => { box.dispatchEvent(new MouseEvent('pointermove', { clientX: 1, clientY: 1 })) })
    expect(mocks.create).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})
