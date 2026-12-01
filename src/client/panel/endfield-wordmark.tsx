import { useEffect, useRef, useState } from 'react'

const BRAND = 'Orchestra'
const DISPLAY_BRAND = BRAND.toUpperCase()
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
type Visual = { text: string; scrambling: boolean }
type Trigger = 'entry' | 'pointer' | 'focus'
const settled: Visual = { text: DISPLAY_BRAND, scrambling: false }

function observeMedia(media: MediaQueryList | undefined, changed: () => void): () => void {
  if (typeof media?.addEventListener === 'function') {
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }
  if (typeof media?.addListener === 'function') {
    media.addListener(changed)
    return () => media.removeListener(changed)
  }
  return () => {}
}

/** Only the decorative brand layer changes. The real name stays in the
 * accessibility tree, and task counts or other operational text never enter
 * this component. No focus stop is added for a purely decorative effect. */
export function EndfieldWordmark({ enabled }: { enabled: boolean }) {
  const element = useRef<HTMLSpanElement>(null)
  const [visual, setVisual] = useState<Visual>(settled)

  useEffect(() => {
    setVisual(settled)
    const wordmark = element.current
    if (!enabled || !wordmark) return
    const document = wordmark.ownerDocument
    const view = document.defaultView
    if (!view || typeof view.matchMedia !== 'function'
      || typeof view.requestAnimationFrame !== 'function'
      || typeof view.cancelAnimationFrame !== 'function') return

    let reduced: MediaQueryList
    let finePointer: MediaQueryList
    try {
      reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
      finePointer = view.matchMedia('(hover: hover) and (pointer: fine)')
    } catch { return }

    let disposed = false
    let frame: number | undefined
    let generation = 0
    let source: Trigger | undefined
    const brandContainer = wordmark.parentElement ?? wordmark
    const canAnimate = () => !disposed && !reduced.matches
      && document.visibilityState === 'visible' && wordmark.isConnected
      && !wordmark.closest('[hidden]')

    function cancel() {
      generation += 1
      if (frame !== undefined) view!.cancelAnimationFrame(frame)
      frame = undefined
      source = undefined
    }
    function finish() {
      cancel()
      if (!disposed) setVisual(settled)
    }
    function start(duration: number, trigger: Trigger) {
      cancel()
      if (!canAnimate()) { finish(); return }
      source = trigger
      const run = generation
      let started: number | undefined
      function tick(now: number) {
        if (disposed || run !== generation) return
        frame = undefined
        if (!canAnimate()) { finish(); return }
        started ??= now
        const progress = Math.min(1, Math.max(0, (now - started) / duration))
        if (progress === 1) { finish(); return }
        const locked = Math.floor(progress * DISPLAY_BRAND.length)
        const rest = Array.from(DISPLAY_BRAND.slice(locked), () =>
          LETTERS[Math.floor(Math.random() * LETTERS.length)]!).join('')
        setVisual({ text: DISPLAY_BRAND.slice(0, locked) + rest, scrambling: true })
        frame = view!.requestAnimationFrame(tick)
      }
      frame = view!.requestAnimationFrame(tick)
    }
    function pointerEnter() {
      if (finePointer.matches) start(360, 'pointer')
    }
    function focusEnter(event: FocusEvent) {
      const previous = event.relatedTarget as Node | null
      // Moving between controls already inside the brand does not replay it.
      if (previous?.nodeType && brandContainer.contains(previous)) return
      start(360, 'focus')
    }
    function visibilityChanged() {
      if (document.visibilityState !== 'visible') finish()
    }
    const stopReduced = observeMedia(reduced, () => { if (reduced.matches) finish() })
    const stopPointer = observeMedia(finePointer, () => {
      if (!finePointer.matches && source === 'pointer') finish()
    })
    brandContainer.addEventListener('pointerenter', pointerEnter)
    brandContainer.addEventListener('focusin', focusEnter)
    document.addEventListener('visibilitychange', visibilityChanged)
    start(600, 'entry')
    return () => {
      disposed = true
      cancel()
      stopReduced()
      stopPointer()
      brandContainer.removeEventListener('pointerenter', pointerEnter)
      brandContainer.removeEventListener('focusin', focusEnter)
      document.removeEventListener('visibilitychange', visibilityChanged)
    }
  }, [enabled])

  if (!enabled) return <span ref={element}>{BRAND}</span>
  return <span ref={element} className="ops-endfield-wordmark" data-scrambling={visual.scrambling ? 'true' : undefined}>
    <span className="ops-wordmark-text">{BRAND}</span>
    <span className="ops-wordmark-overlay" aria-hidden="true">{visual.text}</span>
  </span>
}
