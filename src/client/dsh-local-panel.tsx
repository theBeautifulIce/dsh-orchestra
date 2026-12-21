import { usePanelSourceKey } from './panel/source-key.ts'
import { resourceKey } from './panel/resource-picker.tsx'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { SourceChangedBeforeSend, type FetchLike } from './api/client.ts'
import { readDisplayPreferences } from './panel/display-preferences.ts'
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
  stores: readonly Store<unknown>[],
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
    // 只在读取请求体期间订阅。即使同一轮渲染内离开又回来，原请求也不能恢复。
    const signal = init?.signal ?? request.signal
    let revoked = false
    const check = () => { if (!isCurrent()) revoked = true }
    const requireCurrent = () => {
      signal.throwIfAborted()
      if (!revoked && isCurrent()) return
      if (isCommand) throw new SourceChangedBeforeSend()
      throw new DOMException('DSH workspace selection changed', 'AbortError')
    }
    requireCurrent()
    let body: string | undefined
    if (isCommand) {
      const release: Array<() => void> = []
      try {
        for (const store of stores) release.push(store.subscribe(check))
        body = await request.text()
      } finally {
        for (const stop of release) stop()
      }
      requireCurrent()
    }
    // 直接交给 fetch 调用方的原始信号，保留事件流的取消行为（H04）。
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

export function createLocalSessionFetcher(
  sources: DshLocalPanelSources, workspaceId: string, sessionId: string, active = () => true,
) {
  const sessions = sources.sessions.list
  const workspaces = sources.workspaces.list
  return createLocalFetcher(workspaceId, sessionId, () =>
    active() && selectedSession(sessions.getSnapshot()) === sessionId
    && workspaceForSession(sessionId, workspaces.getSnapshot()) === workspaceId, [sessions, workspaces])
}

// 页面卸载或宿主更换列表实例时，旧连接的权限随它一起结束。
function useLocalSessionFetcher(sources: DshLocalPanelSources, workspaceId?: string, sessionId?: string) {
  const sessions = sources.sessions.list
  const workspaces = sources.workspaces.list
  const active = useRef<FetchLike | undefined>(undefined)
  const fetcher = useMemo(() => {
    if (!workspaceId || !sessionId) return undefined
    const bound: FetchLike = createLocalSessionFetcher(
      { sessions: { list: sessions }, workspaces: { list: workspaces } }, workspaceId, sessionId,
      () => active.current === bound,
    )
    return bound
  }, [workspaceId, sessionId, sessions, workspaces])
  useLayoutEffect(() => {
    active.current = fetcher
    return () => { active.current = undefined }
  }, [fetcher])
  return fetcher
}

// 聊天里的审批卡和回执也只属于当前会话，失去来源时一起撤销。
export function useChatSession(sources: DshLocalPanelSources, workspaceId: string, sessionId: string) {
  const { sessions, workspaces } = sources
  const selected = useSyncExternalStore(
    fn => sessions.list.subscribe(fn), () => selectedSession(sessions.list.getSnapshot()),
  )
  const owner = useSyncExternalStore(
    fn => workspaces.list.subscribe(fn), () => workspaceForSession(sessionId, workspaces.list.getSnapshot()),
  )
  const matches = selected === sessionId && owner === workspaceId
  const fetcher = useLocalSessionFetcher(sources, matches ? workspaceId : undefined, sessionId)
  const key = usePanelSourceKey({ fetcher })
  return { fetcher, key }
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
        () => active.current?.get(id)?.fetcher === fetcher && workspaceForSession(sessionId, store.getSnapshot()) === workspaceId, [store])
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
  const [landing]=useState<"mind"|"overview"|"tasks">(()=>readDisplayPreferences().preferences.landing??'mind')
  const sessionList = useSyncExternalStore(
    listener => sessions.list.subscribe(listener), () => sessions.list.getSnapshot(),
  )
  const workspaceList = useSyncExternalStore(
    listener => workspaces.list.subscribe(listener), () => workspaces.list.getSnapshot(),
  )
  const sessionId = selectedSession(sessionList)
  const workspaceId = workspaceForSession(sessionId, workspaceList)
  const fetcher = useLocalSessionFetcher({ sessions, workspaces }, workspaceId, sessionId)
  const bindings = useResourceBindings(workspaces.list, workspaceList)
  const resourceSources = Array.from(bindings.values(), source => ({
    id: source.id,
    active: source.sessionId === sessionId,
    fetcher: source.fetcher,
    label: source.workspace + ' / ' + (sessionList.byId[source.sessionId]?.title || source.sessionId),
  }))

  // Selection is only the context for creating work / source tools. Global task
  // visibility and identity never depend on which conversation is open.
  return <DshTaskCenter landing={landing} sourceFetcher={fetcher} resourceSources={resourceSources} initialLocation={initialLocation} receiptNavigation={receiptNavigation} clientCommands={clientCommands} />
}
