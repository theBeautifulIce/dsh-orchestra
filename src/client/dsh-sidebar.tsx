import { useSyncExternalStore, type ReactElement } from 'react'
import { DshLocalPanel, isDshLocalShell, type DshLocalPanelSources } from './dsh-local-panel.tsx'
import { formatNativeOrchestraApprovalCards } from './dsh-orchestra-approval-card.ts'
import { registerNativeOrchestraSlash, type NativeOrchestraSlashContext } from './dsh-orchestra-slash.ts'
import { createClientCommandReservations, type ClientCommandReservations, type DshCommandUi } from './dsh-command-reservations.ts'
import { registerNativeOrchestraToolView, type NativeOrchestraToolViewContext } from './dsh-orchestra-toolview.tsx'
import { registerNativeOrchestraNotices, type NativeOrchestraNoticeContext } from './dsh-orchestra-notice.tsx'
import { createPanelHost, type PanelHostProps } from './panel-host.tsx'
import { openPanelReceipt, type OpenPanelReceipt, type PanelNavigationHost } from './dsh-panel-navigation.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'

const panelId = 'dsh-orchestra'
// The slot registry is the injected owner of both entries. DSH 0.3 rejects
// reads of undeclared context services, including the old ctx.root shortcut.
const registeredSlots = new WeakSet<object>()
type PanelSlot =
  | { name: 'main'; key: string }
  | { name: 'sidebar.panellist'; id: string; order: number; label: () => string }

export type DshPanelContext = {
  effect(register: () => Generator<unknown, void, unknown>, label: string): unknown
  slots: {
    inject(slot: PanelSlot['name'], register: () => unknown): unknown
    register(slot: PanelSlot, component: () => ReactElement): unknown
  }
}

export type DshOrchestraPanelTransport = PanelHostProps & { fetcher: NonNullable<PanelHostProps['fetcher']> }

type Panel = () => ReactElement
type DshClientContext = DshPanelContext & NativeOrchestraSlashContext & NativeOrchestraToolViewContext & {
  commandUi: DshCommandUi
  inject(names: string[], callback: (ctx: DshClientContext) => void): unknown
  orchestraPanelTransport: DshOrchestraPanelTransport
  layout: PanelNavigationHost['layout']
}

export const inject = ['slots']

/** Activate the host panel while a trusted transport is available in this scope. */
export function apply(ctx: DshClientContext): void {
  let reviewSources: DshLocalPanelSources | undefined
  let clientCommands: ClientCommandReservations | undefined
  let refreshLocal: (() => void) | undefined
  let navigationHost: PanelNavigationHost | undefined
  let localLocation: PanelReceiptLocation | undefined
  let openingReceipt: AbortController | undefined
  const receiptNavigation = {
    dismiss() {
      openingReceipt?.abort()
      if (localLocation) { localLocation = undefined; refreshLocal?.() }
    },
    consume(location: PanelReceiptLocation) {
      if (localLocation === location) { localLocation = undefined; refreshLocal?.() }
    },
  }
  const openLocation: OpenPanelReceipt = async (location, signal) => {
    openingReceipt?.abort()
    const request = new AbortController()
    openingReceipt = request
    try {
      await openPanelReceipt(location, reviewSources, navigationHost, target => {
        if (!refreshLocal || explicit) throw new Error('当前面板连接已变化。请从当前会话重新打开 Orchestra。')
        localLocation = target
        refreshLocal()
      }, signal ? AbortSignal.any([signal,request.signal]) : request.signal)
    } finally { if (openingReceipt === request) openingReceipt = undefined }
  }
  const { openArtifact, downloadArtifact, attentionHistory } = registerNativeOrchestraNotices(ctx as unknown as NativeOrchestraNoticeContext, () => reviewSources, openLocation)
  registerNativeOrchestraToolView(ctx, () => reviewSources, openArtifact, downloadArtifact, openLocation, attentionHistory)
  let explicit: Panel | undefined
  let local: Panel | undefined
  let unmount: (() => unknown) | undefined
  let unmounting: Promise<unknown> | undefined
  const listeners = new Set<() => void>()
  let localSnapshot: { sources?: DshLocalPanelSources; commands?: ClientCommandReservations; location?: PanelReceiptLocation } = {}

  function LocalPanel() {
    const snapshot = useSyncExternalStore(listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }, () => localSnapshot)
    return <DshLocalPanel sessions={snapshot.sources?.sessions} workspaces={snapshot.sources?.workspaces}
      clientCommands={snapshot.commands} initialLocation={snapshot.location} receiptNavigation={receiptNavigation} />
  }

  function ActivePanel() {
    const Panel = useSyncExternalStore(listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }, () => explicit ?? local)
    return Panel ? <Panel /> : <></>
  }

  function refresh() {
    for (const listener of listeners) listener()
    if (explicit || local) {
      if (!unmount && !unmounting) {
        const dispose = registerSlots(ctx, ActivePanel)
        if (typeof dispose === 'function') unmount = dispose as () => unknown
      }
    } else if (unmount) {
      const dispose = unmount
      unmount = undefined
      unmounting = Promise.resolve(dispose()).finally(() => {
        unmounting = undefined
        refresh()
      })
      return unmounting
    }
  }

  ctx.inject(['slots', 'orchestraPanelTransport'], function bindHostAdapter(ready) {
    ready.effect(function* () {
      explicit = bindTransport(ready.orchestraPanelTransport)
      refresh()
      yield () => { explicit = undefined; return refresh() }
    }, 'orchestra: provided transport')
  })

  ctx.inject(['layout'], ready => {
    ready.effect(function* () {
      navigationHost = ready
      yield () => { if (navigationHost === ready) navigationHost = undefined }
    }, 'orchestra: scoped panel navigation')
  })

  if (typeof window === 'undefined' || !window.location?.href || !isDshLocalShell(window.location.href)) return
  ctx.effect(function* () {
    yield formatNativeOrchestraApprovalCards(window.document)
  }, 'orchestra: native approval fields')
  ctx.effect(function* () {
    local = LocalPanel
    refreshLocal = () => {
      localSnapshot = { sources: reviewSources, commands: clientCommands, location: localLocation }
      refresh()
    }
    refreshLocal()
    yield () => { openingReceipt?.abort(); localLocation = undefined; refreshLocal = undefined; local = undefined; return refresh() }
  }, 'orchestra: local DSH global task center')
  ctx.inject(['sessions', 'workspaces', 'inputTriggers', 'commandUi'], ready => {
    ready.effect(function* () {
      const reservations = createClientCommandReservations(ready.commandUi)
      clientCommands = reservations
      refreshLocal?.()
      yield () => { clientCommands = undefined; reservations.dispose(); refreshLocal?.() }
      yield registerNativeOrchestraSlash(ready, (input, init) => window.fetch(input, init), reservations)
    }, 'orchestra: native slash suggestion')
  })
  ctx.inject(['sessions', 'workspaces'], function bindLocalSources(ready) {
    ready.effect(function* () {
      const { sessions, workspaces } = ready
      const sources = { sessions, workspaces }
      reviewSources = sources
      refreshLocal?.()
      yield () => { if (reviewSources === sources) { reviewSources = undefined; refreshLocal?.() } }
    }, 'orchestra: optional DSH task source transport')
  })
}

/** Called by a trusted DSH web adapter after it resolves the workspace's endpoint and authenticated transport. */
export function registerDshOrchestraPanel(ctx: DshPanelContext, options: DshOrchestraPanelTransport) {
  return registerSlots(ctx, bindTransport(options))
}

function bindTransport(options: DshOrchestraPanelTransport): Panel {
  if (typeof options?.baseUrl !== 'string' || !options.baseUrl.trim() || typeof options.fetcher !== 'function') {
    throw new TypeError('Orchestra requires an endpoint and an authenticated host fetcher')
  }
  return createPanelHost(options)
}

function registerSlots(ctx: DshPanelContext, panel: Panel) {
  const icon = () => <span aria-hidden="true">◫</span>
  const slots = ctx.slots
  return ctx.effect(function* () {
    if (registeredSlots.has(slots)) return
    registeredSlots.add(slots)
    yield () => { registeredSlots.delete(slots) }
    yield slots.inject('main', () => slots.register({ name: 'main', key: panelId }, panel))
    yield slots.inject('sidebar.panellist', () => slots.register({
      name: 'sidebar.panellist', id: panelId, order: 20, label: () => 'Orchestra',
    }, icon))
  }, 'orchestra: authenticated workspace panel')
}
