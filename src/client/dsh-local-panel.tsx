import { resourceKey } from './panel/resource-picker.tsx'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FetchLike } from './api/client.ts'
import { DshTaskCenter } from './dsh-task-center.tsx'
import { localPanelBase } from './dsh-task-center-api.ts'
export { localPanelBase } from './dsh-task-center-api.ts'
import type { ClientCommandReservations } from './dsh-command-reservations.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'

const route = '/api/orchestra.request'
// PanelHost resolves paths as URLs. This routing base never leaves the renderer.
const loopbackNames = new Set(['localhost', '127.0.0.1', '[::1]'])

type Store<T> = {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

type SessionList = {
  byId: Readonly<Record<string, { id: string; title?:string; retainedBy: { mainView?: number } }>>
}
type WorkspaceList = {
  items: readonly { workspaceId: string; title?:string; sessionIds: readonly string[] }[]
  archivedSessionIds: readonly string[]
}

export type DshLocalPanelSources = {
  sessions: { list: Store<SessionList> }
  workspaces: { list: Store<WorkspaceList> }
}

// Global history is usable before the source stores arrive. Stable empty
// snapshots keep the same task-center component mounted across that lifecycle.
const emptySessions: SessionList = { byId: {} }
const emptyWorkspaces: WorkspaceList = { items: [], archivedSessionIds: [] }
const noSubscription = () => () => {}
const noSessions = { list: { getSnapshot: () => emptySessions, subscribe: noSubscription } }
const noWorkspaces = { list: { getSnapshot: () => emptyWorkspaces, subscribe: noSubscription } }

export function isDshLocalShell(href: string): boolean {
  const url = new URL(href)
  if (url.username || url.password) return false
  if (url.protocol === 'dsh-app:') return url.host === 'app'
  return (url.protocol === 'http:' || url.protocol === 'https:') && loopbackNames.has(url.hostname)
}

export function workspaceForSession(sessionId: string | undefined, workspaces: WorkspaceList): string | undefined {
  if (!sessionId || workspaces.archivedSessionIds.includes(sessionId)) return undefined
  const matches = workspaces.items.filter(workspace => workspace.sessionIds.includes(sessionId))
  return matches.length === 1 ? matches[0]?.workspaceId : undefined
}

export function selectedSession(sessions: SessionList): string | undefined {
  const selected = Object.values(sessions.byId).filter(row => (row.retainedBy?.mainView ?? 0) > 0)
  return selected.length === 1 ? selected[0]?.id : undefined
}

function createLocalFetcher(
  workspaceId: string,
  sessionId: string,
  isCurrent: () => boolean,
): FetchLike {
  return async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const isRead = request.method === 'GET'
    const isCommand = request.method === 'POST' && url.pathname.startsWith('/v1/')
    const isApiPath = url.pathname === '/health' || url.pathname.startsWith('/v1/')
    if (url.origin !== new URL(localPanelBase).origin || !isApiPath || (!isRead && !isCommand)) {
      throw new TypeError('Invalid Orchestra panel request')
    }
    const query = new URLSearchParams({ workspaceId, sessionId, path: url.pathname + url.search })
    const headers = new Headers()
    const accept = request.headers.get('accept')
    if (accept) headers.set('accept', accept)
    if (isCommand) {
      headers.set('content-type', 'application/json')
      headers.set('x-orchestra-request', '1')
    }
    const body = isCommand ? await request.text() : undefined
    if (!isCurrent()) throw new DOMException('DSH workspace selection changed', 'AbortError')
    // 直接把调用方的信号交给最终 fetch：Request 构造出来的 signal 在部分运行环境里
    // 不再跟随父信号，切会话或强制回收时会漏掉取消（H04）。
    const signal = init?.signal ?? request.signal
    return window.fetch(`${route}?${query}`, {
      method: request.method,
      body,
      headers,
      signal,
      credentials: 'same-origin',
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
  }
}

export function createLocalSessionFetcher(sources: DshLocalPanelSources, workspaceId: string, sessionId: string) {
  return createLocalFetcher(workspaceId, sessionId, () =>
    selectedSession(sources.sessions.list.getSnapshot()) === sessionId
    && workspaceForSession(sessionId, sources.workspaces.list.getSnapshot()) === workspaceId)
}

type ResourceBinding = {
  id: string
  sessionId: string
  workspace: string
  fetcher: FetchLike
}

function useResourceBindings(store: Store<WorkspaceList>, snapshot: WorkspaceList) {
  const active = useRef<ReadonlyMap<string, ResourceBinding> | null>(null)
  function bind(previous?: ReadonlyMap<string, ResourceBinding>) {
    const owners = new Map<string, WorkspaceList['items'][number] | null>()
    const archived = new Set(snapshot.archivedSessionIds)
    for (const workspace of snapshot.items) {
      for (const id of new Set(workspace.sessionIds)) {
        if (!archived.has(id)) owners.set(id, owners.has(id) ? null : workspace)
      }
    }
    const entries = new Map<string, ResourceBinding>()
    for (const [sessionId, owner] of owners) {
      if (!owner) continue
      const { workspaceId, title } = owner
      const id = resourceKey(workspaceId, sessionId)
      // 仅显示名或其他工作区更新时复用连接。重新加入时旧句柄永不恢复有效。
      const fetcher: FetchLike = previous?.get(id)?.fetcher ?? createLocalFetcher(workspaceId, sessionId,
        () => active.current?.get(id)?.fetcher === fetcher && workspaceForSession(sessionId, store.getSnapshot()) === workspaceId)
      entries.set(id, { id, sessionId, workspace: title || workspaceId, fetcher })
    }
    return { store, snapshot, entries }
  }

  const [bindings, setBindings] = useState(() => bind())
  if (bindings.snapshot !== snapshot || bindings.store !== store) {
    setBindings(bind(bindings.store === store ? bindings.entries : undefined))
  }
  useLayoutEffect(() => {
    active.current = bindings.entries
    return () => { active.current = null }
  }, [bindings])
  return bindings.entries
}

export function DshLocalPanel({ sessions = noSessions, workspaces = noWorkspaces, clientCommands, initialLocation, receiptNavigation }: Partial<DshLocalPanelSources> & {
  clientCommands?: ClientCommandReservations; initialLocation?: PanelReceiptLocation; receiptNavigation?: import('./dsh-panel-navigation.ts').ReceiptNavigationControl
}) {
  const sessionList = useSyncExternalStore(
    listener => sessions.list.subscribe(listener), () => sessions.list.getSnapshot(),
  )
  const workspaceList = useSyncExternalStore(
    listener => workspaces.list.subscribe(listener), () => workspaces.list.getSnapshot(),
  )
  const sessionId = selectedSession(sessionList)
  const workspaceId = workspaceForSession(sessionId, workspaceList)
  const sessionStore = sessions.list
  const workspaceStore = workspaces.list
  const fetcher = useMemo(() => {
    if (!workspaceId || !sessionId) return undefined
    return createLocalSessionFetcher({ sessions: { list: sessionStore }, workspaces: { list: workspaceStore } }, workspaceId, sessionId)
  }, [sessionId, workspaceId, sessionStore, workspaceStore])
  const bindings = useResourceBindings(workspaceStore, workspaceList)
  const resourceSources = Array.from(bindings.values(), source => ({
    id: source.id,
    active: source.sessionId === sessionId,
    fetcher: source.fetcher,
    label: source.workspace + ' / ' + (sessionList.byId[source.sessionId]?.title || source.sessionId),
  }))

  // Selection is only the context for creating work / source tools. Global task
  // visibility and identity never depend on which conversation is open.
  return <DshTaskCenter sourceFetcher={fetcher} resourceSources={resourceSources} initialLocation={initialLocation} receiptNavigation={receiptNavigation} clientCommands={clientCommands} />
}
