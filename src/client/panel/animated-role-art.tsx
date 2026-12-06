import { useEffect, useRef, useState } from 'react'
import { zhuangPortrait, zhuangTextures } from './role-art-assets.ts'
import { createMeshCardPlayer, type MeshCardPlayer, type MeshRig } from './role-motion-engine.ts'
import rigText from './assets/zhuang.mesh-rig.json?raw'
import { drawRoleTransformation } from './role-motion-effects.ts'

export { zhuangPortrait } from './role-art-assets.ts'

const rig = JSON.parse(rigText) as MeshRig

/** The player owns GPU resources; this component owns visibility, time and lifecycle. */
export function AnimatedRoleArt({ active = true, className = '' }: { active?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const effects = useRef<HTMLCanvasElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const activeRef = useRef(active)
  const syncRef = useRef<() => void>(() => {})
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  activeRef.current = active

  useEffect(() => {
    const el = canvas.current
    const box = host.current
    const win = el?.ownerDocument.defaultView
    if (!el || !box || !win) return
    const doc = el.ownerDocument
    const media = win.matchMedia?.('(prefers-reduced-motion: reduce)')
    const abort = new win.AbortController()
    const options = { signal: abort.signal }
    let disposed = false
    let loading = false
    let unavailable = false
    let visible = !win.IntersectionObserver
    let player: MeshCardPlayer | undefined
    let frame = 0
    let lastTime = 0
    let seconds = 0
    const pointer = { x: .5, y: .5 }

    const canPlay = () => !disposed && !unavailable && activeRef.current && visible && !doc.hidden && !media?.matches
    function paint() {
      player?.render(seconds, pointer)
      if (effects.current) drawRoleTransformation(effects.current, seconds)
      box!.dataset.phase = seconds % 24 < 12 ? 'normal' : seconds % 24 < 14 ? 'transform' : seconds % 24 < 22 ? 'ultimate' : 'return'
    }
    function stop() {
      if (frame) win!.cancelAnimationFrame(frame)
      frame = 0
      lastTime = 0
      box!.dataset.playing = 'false'
    }
    function tick(time: number) {
      frame = 0
      if (!canPlay()) { stop(); return }
      // At most 30 renders/second; pause time is never added to the animation clock.
      if (!lastTime) { lastTime = time; paint() }
      else if (time - lastTime >= 1000 / 30) {
        seconds += Math.min(100, time - lastTime) / 1000
        lastTime = time
        paint()
      }
      frame = win!.requestAnimationFrame(tick)
    }
    function resize() {
      const rect = box!.getBoundingClientRect()
      const scale = Math.min(2, win!.devicePixelRatio || 1)
      const width = Math.max(1, Math.round(rect.width * scale))
      const height = Math.max(1, Math.round(rect.height * scale))
      if (el!.width !== width || el!.height !== height) {
        el!.width = width
        el!.height = height
        if (effects.current) { effects.current.width = width; effects.current.height = height }
        if (player) paint()
      }
    }
    function fail() {
      unavailable = true
      stop()
      player?.dispose()
      player = undefined
      if (!disposed) { setFailed(true); setReady(false) }
    }
    function sync() {
      if (!canPlay()) { stop(); return }
      if (!player) {
        if (loading) return
        loading = true
        void createMeshCardPlayer(el!, { rig, textures: zhuangTextures }).then(value => {
          loading = false
          if (disposed || unavailable) { value.dispose(); return }
          player = value
          resize()
          paint()
          setReady(true)
          sync()
        }).catch(() => { loading = false; fail() })
        return
      }
      if (!frame) {
        box!.dataset.playing = 'true'
        frame = win!.requestAnimationFrame(tick)
      }
    }
    syncRef.current = sync
    const observer = win.IntersectionObserver ? new win.IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting)
      sync()
    }, { threshold: .02 }) : undefined
    observer?.observe(box)
    const sizeObserver = win.ResizeObserver ? new win.ResizeObserver(resize) : undefined
    sizeObserver?.observe(box)
    win.addEventListener('resize', resize, options)
    doc.addEventListener('visibilitychange', sync, options)
    media?.addEventListener?.('change', sync, options)
    box.addEventListener('pointermove', e => {
      const rect = box.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      pointer.x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
      pointer.y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    }, options)
    box.addEventListener('pointerleave', () => { pointer.x = .5; pointer.y = .5 }, options)
    el.addEventListener('webglcontextlost', e => { e.preventDefault(); fail() }, options)
    resize()
    sync()
    return () => {
      disposed = true
      syncRef.current = () => {}
      stop()
      abort.abort()
      observer?.disconnect()
      sizeObserver?.disconnect()
      player?.dispose()
    }
  }, [])

  useEffect(() => { syncRef.current() }, [active])
  return <div ref={host} className={'role-animated-art ' + className} data-renderer={failed ? 'static-fallback' : ready ? 'mesh' : 'loading'}
    style={{ position: 'relative', width: '100%', height: '100%' }} title={failed ? '当前设备无法播放动态立绘，已显示常态' : '庄方宜 · 双形态动态立绘'}>
    <img src={zhuangPortrait} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', visibility: ready ? 'hidden' : 'visible' }} />
    <canvas ref={canvas} aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%', opacity: ready ? 1 : 0 }} />
    <canvas ref={effects} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: ready ? 1 : 0, pointerEvents: 'none' }} />
  </div>
}
