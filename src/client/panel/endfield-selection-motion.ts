import { useLayoutEffect, type RefObject } from 'react'
import type { PanelStyle } from './display-preferences.ts'

const GROUPS = '.ops-main-menu, .ops-tabs, .task-view-group, .flow-inline-tabs, .task-inspector-tabs'
const CURRENT = 'button[aria-current="page"], button[aria-pressed="true"]'
const PROPERTIES = ['--orchestra-selection-x', '--orchestra-selection-y', '--orchestra-selection-width', '--orchestra-selection-height']

/** A local decorative selection plate. The real buttons keep their DOM, focus,
 * events and selected semantics. Unsupported hosts retain the static treatment. */
export function useEndfieldSelectionMotion(rootRef: RefObject<HTMLElement | null>, style: PanelStyle, boundaryKey = false) {
  useLayoutEffect(() => {
    const root = rootRef.current
    const view = root?.ownerDocument.defaultView
    if (!root || !view || style !== 'endfield' || typeof view.matchMedia !== 'function'
      || typeof view.requestAnimationFrame !== 'function' || typeof view.cancelAnimationFrame !== 'function'
      || typeof view.MutationObserver !== 'function') return
    let motion: MediaQueryList
    try { motion = view.matchMedia('(prefers-reduced-motion: no-preference)') } catch { return }
    const groups = new Set<HTMLElement>()
    let frame = 0
    let disposed = false
    const reset = () => {
      for (const group of groups) {
        delete group.dataset.orchestraSelection
        for (const property of PROPERTIES) group.style.removeProperty(property)
      }
      groups.clear()
      resize?.disconnect()
    }
    const measure = () => {
      frame = 0
      if (disposed || !motion.matches || root.ownerDocument.hidden) { reset(); return }
      const currentGroups = new Set(root.querySelectorAll<HTMLElement>(GROUPS))
      for (const group of groups) {
        if (!currentGroups.has(group)) {
          delete group.dataset.orchestraSelection
          for (const property of PROPERTIES) group.style.removeProperty(property)
          resize?.unobserve(group)
          groups.delete(group)
        }
      }
      for (const group of currentGroups) {
        const selected = group.querySelector<HTMLElement>(CURRENT)
        const bounds = group.getBoundingClientRect()
        const selectedBounds = selected?.getBoundingClientRect()
        if (!selectedBounds || selectedBounds.width <= 0 || selectedBounds.height <= 0 || bounds.width <= 0) {
          delete group.dataset.orchestraSelection
          continue
        }
        if (!groups.has(group)) { groups.add(group); resize?.observe(group) }
        const x = selectedBounds.left - bounds.left - group.clientLeft + group.scrollLeft
        const y = selectedBounds.top - bounds.top - group.clientTop + group.scrollTop
        const values = [x, y, selectedBounds.width, selectedBounds.height]
        PROPERTIES.forEach((property, index) => group.style.setProperty(property, `${values[index]}px`))
        group.dataset.orchestraSelection = 'ready'
      }
    }
    const schedule = () => {
      if (!disposed && !frame) frame = view.requestAnimationFrame(measure)
    }
    const resize = typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(schedule) : undefined
    const observer = new view.MutationObserver((records) => {
      if (records.some((record) => record.type === 'attributes' ||
        [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof view.Element
          && (node.matches(GROUPS) || node.querySelector(GROUPS))) ||
        (record.target instanceof view.Element && record.target.closest(GROUPS)))) schedule()
    })
    const visibility = () => {
      if (root.ownerDocument.hidden || !motion.matches) {
        if (frame) view.cancelAnimationFrame(frame)
        frame = 0
        observer.disconnect()
        reset()
      } else {
        observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'aria-pressed'] })
        schedule()
      }
    }
    motion.addEventListener?.('change', visibility)
    root.ownerDocument.addEventListener('visibilitychange', visibility)
    view.addEventListener('resize', schedule)
    visibility()
    return () => {
      disposed = true
      if (frame) view.cancelAnimationFrame(frame)
      observer.disconnect()
      reset()
      motion.removeEventListener?.('change', visibility)
      root.ownerDocument.removeEventListener('visibilitychange', visibility)
      view.removeEventListener('resize', schedule)
    }
  }, [rootRef, style, boundaryKey])
}
