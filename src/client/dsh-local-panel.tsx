import { resourceKey } from './panel/resource-picker.tsx'
import { useMemo, useSyncExternalStore } from 'react'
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
  const fetcher = useMemo(() => {
    if (!workspaceId || !sessionId) return undefined
    return createLocalSessionFetcher({ sessions, workspaces }, workspaceId, sessionId)
  }, [sessionId, workspaceId, sessions, workspaces])
  const resourceBindings=useMemo(()=>{
    const owners=new Map<string,number>()
    for(const workspace of workspaceList.items)for(const id of new Set(workspace.sessionIds))owners.set(id,(owners.get(id)??0)+1)
    const archived=new Set(workspaceList.archivedSessionIds)
    return workspaceList.items.flatMap(w=>[...new Set(w.sessionIds)].filter(id=>owners.get(id)===1&&!archived.has(id)).map(id=>({
      id:resourceKey(w.workspaceId,id),sessionId:id,workspace:w.title||w.workspaceId,
      fetcher:createLocalFetcher(w.workspaceId,id,()=>workspaceForSession(id,workspaces.list.getSnapshot())===w.workspaceId),
    })))
  },[workspaceList,workspaces])
  const resourceSources=resourceBindings.map(s=>({id:s.id,active:s.sessionId===sessionId,fetcher:s.fetcher,label:s.workspace+' / '+(sessionList.byId[s.sessionId]?.title||s.sessionId)}))

  // Selection is only the context for creating work / source tools. Global task
  // visibility and identity never depend on which conversation is open.
  return <DshTaskCenter sourceFetcher={fetcher} resourceSources={resourceSources} initialLocation={initialLocation} receiptNavigation={receiptNavigation} clientCommands={clientCommands} />
}
