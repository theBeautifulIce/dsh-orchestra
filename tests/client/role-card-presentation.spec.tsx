// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { RoleCardFace } from '../../src/client/panel/role-holo-card.tsx'
import { attachRoleHolo } from '../../src/client/panel/role-holo.ts'
import { renderPanel } from './harness.ts'

it('keeps a wide uploaded image contained by default, allows independent cropping, and preserves the UR role identifier across renders', async () => {
  const id = '019af725-1721-71ad-8852-e1a41ea04001'
  const image = 'data:image/png;base64,AA=='
  const view = await renderPanel(<RoleCardFace roleId={id} grade="UR" name="核验员" portrait={image} crop={{ aspect: 'landscape' }} />)
  try {
    const portrait = view.findAll('.role-portrait')[0] as HTMLImageElement
    expect(portrait.style.objectFit).toBe('contain')
    expect((view.findAll('.cover')[0] as HTMLElement).style.getPropertyValue('--role-card-aspect')).toBe('4 / 3')
    const serial = view.findAll('.role-card-serial')[0]?.textContent
    expect(view.findAll('.role-card-serial')[0]?.getAttribute('title')).toBe(id)
    await view.rerender(<RoleCardFace roleId={id} grade="UR" name="改名后的核验员" portrait={image} crop={{ aspect: 'square', fit: 'cover', x: 65, y: 20, zoom: 1.5 }} />)
    expect(view.findAll('.role-card-serial')[0]?.textContent).toBe(serial)
    const cropped = view.findAll('.role-portrait')[0] as HTMLImageElement
    expect(cropped.style.objectFit).toBe('cover')
    expect(cropped.style.objectPosition).toBe('65% 20%')
    expect(cropped.style.transform).toBe('scale(1.5)')
  } finally { view.unmount() }
})

it('never paints rarity particles into the character renderer canvas and removes pointer listeners on disposal', async () => {
  const parent = document.createElement('button')
  parent.className = 'coverbtn UR'
  const cover = document.createElement('div')
  cover.innerHTML = '<div class="role-art-window"><canvas data-character></canvas></div><canvas class="dust"></canvas>'
  parent.append(cover); document.body.append(parent)
  const character = cover.querySelector<HTMLCanvasElement>('[data-character]')!
  const dust = cover.querySelector<HTMLCanvasElement>('.dust')!
  Object.defineProperties(dust, { clientWidth: { value: 300 }, clientHeight: { value: 400 } })
  const characterContext = vi.spyOn(character, 'getContext')
  const paint = { clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() }
  const dustContext = vi.spyOn(dust, 'getContext').mockReturnValue(paint as unknown as CanvasRenderingContext2D)
  vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 400, top: 0, left: 0 } as DOMRect)
  const dispose = attachRoleHolo(cover)
  try {
    expect(dustContext).toHaveBeenCalled()
    expect(characterContext).not.toHaveBeenCalled()
    await act(async () => { parent.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 180, clientY: 160 })) })
    expect(cover.classList.contains('activeHolo')).toBe(true)
    dispose()
    expect(cover.classList.contains('activeHolo')).toBe(false)
    parent.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 }))
    expect(cover.classList.contains('activeHolo')).toBe(false)
    expect(characterContext).not.toHaveBeenCalled()
  } finally { dispose(); parent.remove(); vi.restoreAllMocks() }
})
