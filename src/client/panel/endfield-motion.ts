import { useLayoutEffect, type RefObject } from 'react'
import type { PanelStyle } from './display-preferences.ts'

const TARGET = '[data-orchestra-motion]'
const SNAP = 'cubic-bezier(0.16, 1, 0.3, 1)'
const MECH = 'cubic-bezier(0.7, 0, 0.2, 1)'
const MOTION = {
  title: { duration: 620, easing: MECH, x: -6, y: 0, opacity: 0.8 },
  block: { duration: 520, easing: MECH, x: 0, y: 4, opacity: 0.78 },
  row: { duration: 320, easing: SNAP, x: -6, y: 0, opacity: 0.72 },
  notice: { duration: 280, easing: MECH, x: -4, y: 0, opacity: 0.88 },
  detail: { duration: 360, easing: MECH, x: 0, y: 8, opacity: 0.82 },
  readout: { duration: 360, easing: SNAP, x: 0, y: 4, opacity: 0.8 },
} as const
type MotionKind = keyof typeof MOTION

function kindOf(element: Element): MotionKind | undefined {
  const value = element.getAttribute('data-orchestra-motion')
  return value && Object.hasOwn(MOTION, value) ? value as MotionKind : undefined
}

/** Local, optional visual feedback. React owns every value, DOM node and event. */
export function useEndfieldMotion(ref: RefObject<HTMLElement | null>, style: PanelStyle, route: string): void {
  useLayoutEffect(() => {
    const root = ref.current
    const doc = root?.ownerDocument
    const win = doc?.defaultView
    if (style !== 'endfield' || !root || !doc || !win || typeof root.animate !== 'function'
      || typeof win.matchMedia !== 'function' || typeof win.requestAnimationFrame !== 'function'
      || typeof win.cancelAnimationFrame !== 'function' || typeof win.MutationObserver !== 'function') return

    let preference: MediaQueryList
    try { preference = win.matchMedia('(prefers-reduced-motion: no-preference)') } catch { return }
    if (typeof preference.addEventListener !== 'function' || typeof preference.removeEventListener !== 'function') return
    const seen = new WeakSet<Element>()
    const pending = new Map<Element, boolean>()
    const animations = new Map<Element, Animation>()
    let observer: MutationObserver | undefined
    let frame: number | undefined
    let active = false
    let disposed = false

    function cancel(element: Element) {
      const animation = animations.get(element)
      if (!animation) return
      animations.delete(element)
      animation.onfinish = null
      animation.oncancel = null
      try { animation.cancel() } catch { /* No inline state was applied to restore. */ }
    }

    function cancelWithin(scope: Element) {
      for (const element of animations.keys()) {
        if (scope === element || scope.contains(element)) cancel(element)
      }
    }

    function stop() {
      active = false
      observer?.disconnect()
      observer = undefined
      root!.removeEventListener('focusin', focusWithin)
      if (frame !== undefined) win!.cancelAnimationFrame(frame)
      frame = undefined
      pending.clear()
      for (const element of animations.keys()) cancel(element)
    }

    function visible(element: Element, styles: Map<Element, CSSStyleDeclaration>): boolean {
      if (!root!.isConnected || !root!.contains(element)) return false
      const readStyle = (node: Element) => {
        let value = styles.get(node)
        if (!value) { value = win!.getComputedStyle(node); styles.set(node, value) }
        return value
      }
      const box = element.getBoundingClientRect()
      const rootBox = root!.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0 || rootBox.width <= 0 || rootBox.height <= 0) return false
      let left = Math.max(0, rootBox.left)
      let top = Math.max(0, rootBox.top)
      let right = Math.min(win!.innerWidth, rootBox.right)
      let bottom = Math.min(win!.innerHeight, rootBox.bottom)
      for (let node: Element | null = element; node; node = node.parentElement) {
        const computed = readStyle(node)
        if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true'
          || computed.display === 'none' || computed.visibility === 'hidden' || computed.visibility === 'collapse'
          || computed.opacity === '0') return false
        if (node.tagName === 'DETAILS' && !node.hasAttribute('open')) {
          const summary: Element | undefined = Array.from(node.children).find((child) => child.tagName === 'SUMMARY')
          if (!summary || (element !== summary && !summary.contains(element))) return false
        }
        if (node !== element) {
          const clipsX = /^(auto|scroll|hidden|clip)$/.test(computed.overflowX || computed.overflow)
          const clipsY = /^(auto|scroll|hidden|clip)$/.test(computed.overflowY || computed.overflow)
          if (clipsX || clipsY) {
            const clip = node.getBoundingClientRect()
            if (clipsX) { left = Math.max(left, clip.left); right = Math.min(right, clip.right) }
            if (clipsY) { top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom) }
          }
        }
        if (node === root) break
      }
      return right > left && bottom > top && box.right > left && box.left < right && box.bottom > top && box.top < bottom
    }

    function play(element: Element, kind: MotionKind, index: number) {
      try {
        const spec = MOTION[kind]
        const computed = win!.getComputedStyle(element)
        const transform = computed.transform && computed.transform !== 'none' ? computed.transform : ''
        const opacity = Number.parseFloat(computed.opacity) || 1
        const from: Keyframe = { opacity: opacity * spec.opacity, transform: `${transform} translate(${spec.x}px, ${spec.y}px)`.trim() }
        const to: Keyframe = { opacity, transform: transform || 'none' }
        // Preserve existing cut corners, focused controls and fully readable notices.
        if (!computed.clipPath || computed.clipPath === 'none') {
          if (kind === 'title' && !element.querySelector('button, a, input, select, textarea, [tabindex]')) {
            from.clipPath = 'inset(0 100% 0 0)'
            to.clipPath = 'inset(0 0 0 0)'
          } else if (kind === 'block' && !element.contains(doc!.activeElement)) {
            from.clipPath = 'inset(0 0 100% 0)'
            to.clipPath = 'inset(0 0 0 0)'
          }
        }
        const animation = element.animate([from, to], {
          duration: spec.duration, delay: Math.min(index * 38, 180), easing: spec.easing, fill: 'backwards',
        })
        animations.set(element, animation)
        const release = () => { if (animations.get(element) === animation) cancel(element) }
        animation.onfinish = release
        animation.oncancel = release
      } catch { cancel(element) }
    }

    function flush() {
      frame = undefined
      if (!active || disposed || doc!.hidden || !preference.matches) { stop(); return }
      const batch = Array.from(pending)
      pending.clear()
      const styles = new Map<Element, CSSStyleDeclaration>()
      const candidates: { element: Element; kind: MotionKind }[] = []
      for (const [element, replay] of batch) {
        const kind = kindOf(element)
        if (!kind || (!replay && seen.has(element)) || !root!.contains(element)) continue
        // A loading container can become ready without replacing its DOM. Only its first ready state enters.
        if (element.closest('[aria-busy="true"]')) continue
        seen.add(element)
        if (replay) cancel(element)
        try { if (visible(element, styles)) candidates.push({ element, kind }) } catch { /* Detached or unsupported layout. */ }
      }
      const eligible = candidates.filter(({ element, kind }) => kind !== 'block' || !candidates.some((child) =>
        child.element !== element && ['row', 'detail', 'notice'].includes(child.kind) && element.contains(child.element)))
      const outer = eligible.filter(({ element }) => !eligible.some((other) => other.element !== element && other.element.contains(element)))
      let rows = 0
      let index = 0
      for (const { element, kind } of outer) {
        const movingAncestors = Array.from(animations.keys()).filter((ancestor) => ancestor !== element && ancestor.contains(element))
        if (movingAncestors.length) {
          if (!['row', 'detail', 'notice'].includes(kind)) continue
          // New actionable content takes precedence over an older container entrance.
          for (const ancestor of movingAncestors) cancel(ancestor)
        }
        if (kind === 'row' && rows++ >= 6) continue
        play(element, kind, index++)
      }
    }

    function enqueue(scope: Element, replay = false) {
      if (!active || disposed) return
      const collect = (element: Element) => {
        if (kindOf(element)) pending.set(element, replay || pending.get(element) === true)
      }
      if (scope.matches(TARGET)) collect(scope)
      for (const element of scope.querySelectorAll(TARGET)) collect(element)
      if (pending.size && frame === undefined) frame = win!.requestAnimationFrame(flush)
    }

    function changes(records: MutationRecord[]) {
      if (!active) return
      for (const record of records) {
        if (record.type === 'childList') {
          // Text-node replacements from polling are intentionally ignored.
          for (const added of record.addedNodes) if (added.nodeType === 1) enqueue(added as Element)
          if (record.removedNodes.length) {
            for (const element of animations.keys()) if (!root!.contains(element)) cancel(element)
          }
          continue
        }
        const target = record.target as Element
        if (target.getAttribute(record.attributeName!) === record.oldValue) continue
        if (record.attributeName === 'open' && (target.tagName === 'DETAILS' || target.tagName === 'DIALOG')) {
          if (target.hasAttribute('open')) enqueue(target, true)
          else cancelWithin(target)
        } else if (record.attributeName === 'aria-busy') {
          if (target.getAttribute('aria-busy') === 'true') cancelWithin(target)
          else enqueue(target)
        } else if (record.attributeName === 'data-tone') {
          const targetMotion = target.closest(TARGET)
          if (targetMotion && root!.contains(targetMotion) && ['notice', 'readout'].includes(kindOf(targetMotion) ?? '')) {
            enqueue(targetMotion, true)
          }
        }
      }
    }

    function focusWithin(event: FocusEvent) {
      if (!active || !(event.target instanceof win!.Node)) return
      for (const element of animations.keys()) if (element.contains(event.target)) cancel(element)
    }

    function updateAvailability() {
      if (disposed) return
      if (!preference.matches || doc!.hidden) { stop(); return }
      if (active) return
      active = true
      observer = new win!.MutationObserver(changes)
      observer.observe(root!, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['open', 'aria-busy', 'data-tone'], attributeOldValue: true })
      root!.addEventListener('focusin', focusWithin)
      enqueue(root!)
    }

    // Keep only availability listeners while motion is suppressed; no observer, frame or animation remains active.
    preference.addEventListener('change', updateAvailability)
    doc.addEventListener('visibilitychange', updateAvailability)
    updateAvailability()
    return () => {
      disposed = true
      stop()
      preference.removeEventListener('change', updateAvailability)
      doc.removeEventListener('visibilitychange', updateAvailability)
    }
  }, [ref, style, route])
}
