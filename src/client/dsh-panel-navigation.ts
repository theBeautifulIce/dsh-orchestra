import { panelReceiptLocation, type PanelReceiptLocation } from '../core/receipt-location.ts'
import type { DshLocalPanelSources } from './dsh-local-panel.tsx'
import { resolveCenterOrigin } from './dsh-task-center-api.ts'
export type OpenPanelReceipt = (location: PanelReceiptLocation, signal?: AbortSignal) => Promise<void>
export type ReceiptNavigationControl = { dismiss():void; consume(location:PanelReceiptLocation):void }
export type PanelNavigationHost = {
  layout: { beginNavigation(): AbortSignal; selectPanel(panelId: string | null): void }
}
/** A durable reference is not an authorization. Verify its exact ledger and run
 * against the current authenticated local registry, not the selected session. */
export async function openPanelReceipt(location: PanelReceiptLocation, sources: DshLocalPanelSources | undefined,
  host: PanelNavigationHost | undefined, open: (location: PanelReceiptLocation) => void, signal?: AbortSignal) {
  const target=panelReceiptLocation.parse(location)
  if(!sources||!host)throw Error('Orchestra 面板暂不可用。请在侧栏打开 Orchestra 后重试。')
  const navigation=host.layout.beginNavigation(),active=signal?AbortSignal.any([signal,navigation]):navigation
  await resolveCenterOrigin(target,active)
  active.throwIfAborted();open(target);host.layout.selectPanel('dsh-orchestra')
}
