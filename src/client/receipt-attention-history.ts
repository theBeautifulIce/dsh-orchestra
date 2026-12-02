import { chatAttentionLink, chatStatusAttention, type ChatArtifactLink, type ChatAttentionLink,
  type ChatAttentionOrder, type PanelReceiptLocation } from '../core/receipt-location.ts'

export const orchestraNoticeKind = 'orchestra-notice'
export const orchestraTaskToolName = 'orchestra_task'
type RunScope = Pick<PanelReceiptLocation, 'workspaceId' | 'sessionId' | 'taskId' | 'runId'>
type Snapshot = {
  seq: number; final?: boolean; taskLocation?: RunScope; attentionOrder?: ChatAttentionOrder
  artifacts?: readonly ChatArtifactLink[]; attentionLinks?: readonly ChatAttentionLink[]
}
export type ProjectedReceiptNode = { kind: string; data?: unknown }
export type AttentionProjection = {
  getSnapshot(): { nodes: { values(): readonly ProjectedReceiptNode[] } } | undefined
  subscribe(listener: () => void): () => void
}
export type AttentionHistory = (sessionId: string) => AttentionProjection | undefined

function runKey(scope: RunScope): string {
  return JSON.stringify([scope.workspaceId, scope.sessionId, scope.taskId, scope.runId])
}

/** Old receipts without a task location can identify a run only when all their links agree. */
export function receiptRunKey(snapshot: Pick<Snapshot, 'taskLocation' | 'artifacts' | 'attentionLinks'>): string | undefined {
  if (snapshot.taskLocation) return runKey(snapshot.taskLocation)
  const keys = new Set([...(snapshot.attentionLinks ?? []), ...(snapshot.artifacts ?? [])].map(link => runKey(link.location)))
  return keys.size === 1 ? keys.values().next().value : undefined
}

type SnapshotOrder = Pick<Snapshot, 'seq' | 'final' | 'attentionOrder'>

export function supersedesNotice(next: SnapshotOrder, prior?: SnapshotOrder): boolean {
  if (!prior) return true
  if (Boolean(next.final) !== Boolean(prior.final)) return Boolean(next.final)
  // Old events remain ordered among themselves. Once a run is observed by
  // this protocol, delivery order of an unstamped historical notice is weaker.
  if (Boolean(next.attentionOrder) !== Boolean(prior.attentionOrder)) return Boolean(next.attentionOrder)
  if (next.attentionOrder && prior.attentionOrder) {
    const order = next.attentionOrder.sourceEventSeq - prior.attentionOrder.sourceEventSeq
      || next.attentionOrder.observation - prior.attentionOrder.observation
    if (order) return order > 0
  }
  return next.seq > prior.seq
}

function statusSnapshot(node: ProjectedReceiptNode): Snapshot | undefined {
  if (node.kind !== 'tool-call' || !node.data || typeof node.data !== 'object') return
  // rc.5 derives this root from the committed tool/result, including its real
  // seq and presentation metadata. Arguments, child results, and text are excluded.
  const { root } = node.data as { root?: { kind?: unknown; name?: unknown; isError?: unknown; seq?: unknown; meta?: unknown } }
  if (root?.kind !== 'tool-result' || root.name !== orchestraTaskToolName || root.isError !== false ||
      typeof root.seq !== 'number' || !Number.isSafeInteger(root.seq) || !root.meta || typeof root.meta !== 'object') return
  const meta = root.meta as { attentionSnapshot?: unknown; attentionLinks?: unknown }
  const snapshot = chatStatusAttention.safeParse(meta.attentionSnapshot)
  if (!snapshot.success || snapshot.data.order.sourceEventSeq >= root.seq) return
  const links = chatAttentionLink.array().max(13).safeParse(meta.attentionLinks)
  const { taskLocation, order: attentionOrder, final } = snapshot.data
  if (!links.success || links.data.some(({ location }) => runKey(location) !== runKey(taskLocation))) return
  return { seq: root.seq, taskLocation, attentionOrder, final, attentionLinks: links.data }
}

// The rc.5 chat store keeps nodes.values() stable until a node changes. All
// mounted buttons can share this index, including after a source is reopened.
type AttentionIndex = { latest: Map<string, Snapshot>; ordered: Map<number, { key: string; snapshot: Snapshot }> }
const bySnapshot = new WeakMap<readonly ProjectedReceiptNode[], AttentionIndex>()

export function isCurrentAttention(projection: AttentionProjection | undefined, location: PanelReceiptLocation, seq?: number): boolean {
  const nodes = projection?.getSnapshot()?.nodes.values?.()
  if (!nodes) return true
  let index = bySnapshot.get(nodes)
  if (!index) {
    const latest = new Map<string, Snapshot>()
    const ordered = new Map<number, { key: string; snapshot: Snapshot }>()
    for (const node of nodes) {
      // Our registered node definition has already parsed the host event and its links.
      const snapshot = node.kind === orchestraNoticeKind ? node.data as Snapshot | undefined : statusSnapshot(node)
      if (!snapshot || !Number.isSafeInteger(snapshot.seq)) continue
      const key = receiptRunKey(snapshot)
      if (!key || snapshot.attentionLinks?.some(({ location }) => runKey(location) !== key)) continue
      if (snapshot.attentionOrder) ordered.set(snapshot.seq, { key, snapshot })
      if (supersedesNotice(snapshot, latest.get(key))) latest.set(key, snapshot)
    }
    index = { latest, ordered }
    bySnapshot.set(nodes, index)
  }
  const key = runKey(location)
  const last = index.latest.get(key)
  if (!last) return true
  if (last.final) return false
  if (seq !== undefined && seq !== last.seq) {
    const observation = index.ordered.get(seq)
    return observation?.key === key ? supersedesNotice(observation.snapshot, last) : seq > last.seq
  }
  return (last.attentionLinks ?? []).some(link => link.location.kind === location.kind
    && runKey(link.location) === runKey(location)
    && (location.kind === 'task' || (link.location.kind === 'decision' && link.location.decisionId === location.decisionId)))
}
