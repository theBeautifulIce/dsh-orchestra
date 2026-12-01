import { useEffect, useRef, type RefObject } from 'react'
import { useDisplayPreferences } from './display-preferences.ts'

/** Only an explicit, local inspector dismissal waits for this short exit.
 * Navigation, unmounting, commands and their receipts keep their original timing. */
export function useEndfieldDismissal(elementRef: RefObject<HTMLDialogElement | null>, onDismiss: () => void) {
  const { preferences } = useDisplayPreferences()
  const latestDismiss = useRef(onDismiss)
  latestDismiss.current = onDismiss
  const pending = useRef<{ finish: () => void; cancel: () => void } | null>(null)
  useEffect(() => {
    if (preferences.panelStyle !== 'endfield') pending.current?.finish()
  }, [preferences.panelStyle])
  useEffect(() => () => pending.current?.cancel(), [])

  return () => {
    if (pending.current) return
    const element = elementRef.current
    const view = element?.ownerDocument.defaultView
    if (!element || !view || preferences.panelStyle !== 'endfield' || element.ownerDocument.hidden
      || !element.open || typeof element.animate !== 'function' || typeof view.matchMedia !== 'function') {
      latestDismiss.current()
      return
    }
    let motion: MediaQueryList
    try { motion = view.matchMedia('(prefers-reduced-motion: no-preference)') }
    catch { latestDismiss.current(); return }
    if (!motion.matches) { latestDismiss.current(); return }
    let animation: Animation
    try {
      animation = element.animate([
        { clipPath: 'inset(0 0 0 0)', opacity: 1 },
        { clipPath: 'inset(0 0 100% 0)', opacity: .5 },
      ], { duration: 180, easing: 'cubic-bezier(.7,0,.2,1)', fill: 'none' })
    } catch { latestDismiss.current(); return }
    const wasInert = element.inert
    element.inert = true
    let done = false
    let timer = 0
    const clean = () => {
      view.clearTimeout(timer)
      motion.removeEventListener?.('change', finish)
      element.ownerDocument.removeEventListener('visibilitychange', finish)
      animation.cancel()
      element.inert = wasInert
      pending.current = null
    }
    const finish = () => {
      if (done) return
      done = true
      clean()
      latestDismiss.current()
    }
    const cancel = () => {
      if (done) return
      done = true
      clean()
    }
    pending.current = { finish, cancel }
    motion.addEventListener?.('change', finish)
    element.ownerDocument.addEventListener('visibilitychange', finish)
    timer = view.setTimeout(finish, 230)
    // Cancellation is an expected fallback, never an unhandled rejection.
    void animation.finished.then(finish, finish)
  }
}
