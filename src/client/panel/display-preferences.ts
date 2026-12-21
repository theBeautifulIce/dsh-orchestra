import { useEffect, useState } from 'react'

export const TASK_VIEWS = [
  { id: 'board', label: '看板' }, { id: 'flow', label: '流程' },
  { id: 'queue', label: '队列' }, { id: 'list', label: '列表' },
] as const

export const EVENT_PAGE_SIZES = [5, 10, 20] as const
export const PANEL_STYLES = [
  { id: 'classic', label: '经典' }, { id: 'endfield', label: '终末地' },
] as const
export type TaskView = (typeof TASK_VIEWS)[number]['id']
export type PanelStyle = (typeof PANEL_STYLES)[number]['id']
type DisplayPreferences = Readonly<{
  landing?: 'tasks' | 'overview'
  density: 'regular' | 'compact'
  taskView: TaskView
  eventPageSize: (typeof EVENT_PAGE_SIZES)[number]
  panelStyle: PanelStyle
}>
type PreferenceState = { preferences: DisplayPreferences; persistent: boolean }

export const DISPLAY_PREFERENCES_KEY = 'dsh-orchestra:display-preferences'
const defaults: DisplayPreferences = { density:'regular', taskView: 'board', eventPageSize: 5, panelStyle: 'classic' }
const listeners = new Set<() => void>()
let state: PreferenceState = { preferences: defaults, persistent: true }
let pendingLocalChange = false

function decode(stored: string | null): DisplayPreferences {
  try {
    const value = JSON.parse(stored ?? 'null')
    return {
      ...(value?.landing==='tasks'||value?.landing==='overview'?{landing:value.landing}:{}),
      density: value?.density==='compact'?'compact':'regular',
      taskView: TASK_VIEWS.find(({ id }) => id === value?.taskView)?.id ?? defaults.taskView,
      eventPageSize: EVENT_PAGE_SIZES.find((size) =>
        size === value?.eventPageSize || String(size) === value?.eventPageSize) ?? defaults.eventPageSize,
      panelStyle: PANEL_STYLES.find(({ id }) => id === value?.panelStyle)?.id ?? defaults.panelStyle,
    }
  } catch {
    return defaults
  }
}

export function readDisplayPreferences(): PreferenceState {
  if (typeof window === 'undefined' || pendingLocalChange) return state
  try {
    state = { preferences: decode(window.localStorage.getItem(DISPLAY_PREFERENCES_KEY)), persistent: true }
  } catch {
    state = { ...state, persistent: false }
  }
  return state
}

function save(preferences: DisplayPreferences) {
  try {
    window.localStorage.setItem(DISPLAY_PREFERENCES_KEY, JSON.stringify({ ...preferences, density: preferences.density === defaults.density ? undefined : preferences.density }))
    pendingLocalChange = false
  } catch {
    pendingLocalChange = true
  }
  state = { preferences, persistent: !pendingLocalChange }
  for (const notify of listeners) notify()
}

export function updateDisplayPreferences(next: Partial<DisplayPreferences>) {
  save({ ...readDisplayPreferences().preferences, ...next })
}

export function resetDisplayPreferences() {
  save(defaults)
}

export function subscribeDisplayPreferences(notify: () => void) {
  listeners.add(notify)
  function onStorage(event: StorageEvent) {
    if (event.key !== DISPLAY_PREFERENCES_KEY && event.key !== null) return
    // Keep unsaved local changes when the browser has refused a write in this tab.
    notify()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', onStorage)
  }
}

/** Update the mounted shell in place, keeping route and task state mounted. */
export function useDisplayPreferences(): PreferenceState {
  const [snapshot, setSnapshot] = useState(readDisplayPreferences)
  useEffect(() => {
    const refresh = () => setSnapshot(readDisplayPreferences())
    const unsubscribe = subscribeDisplayPreferences(refresh)
    refresh()
    return unsubscribe
  }, [])
  return snapshot
}
