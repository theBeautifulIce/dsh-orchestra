import { useState, useSyncExternalStore } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import { ApiError } from '../api/client.ts'
import { type DecisionReceiptKey, unknownDecisionReceipt, verifiedDecisionResult } from '../api/decision-receipt.ts'

type Check = DecisionReceiptKey & { title: string }

// Keep unresolved operations across tab changes on the same resource client.
// A different source or ledger must never inherit these labels or operation IDs.
function receiptList() {
  let entries: readonly Check[] = []
  const watchers = new Set<() => void>()
  function replace(next: Check[]) {
    entries = next
    for (const notify of watchers) notify()
  }
  return {
    snapshot: () => entries,
    subscribe(notify: () => void) {
      watchers.add(notify)
      return () => { watchers.delete(notify) }
    },
    remember(error: unknown, id: string, revision: number, title: string) {
      const key = unknownDecisionReceipt(error, id, revision)
      if (!key) return false
      if (!entries.some(e => e.operationId === key.operationId)) replace([...entries, { ...key, title }])
      return true
    },
    remove: (id: string) => replace(entries.filter(entry => entry.operationId !== id)),
  }
}
const bySource = new WeakMap<ResourcesApi, ReturnType<typeof receiptList>>()

export function useDecisionReceipts(api: ResourcesApi) {
  let store = bySource.get(api)
  if (!store) {
    store = receiptList()
    bySource.set(api,store)
  }
  const entries = useSyncExternalStore(store.subscribe, store.snapshot)
  return { entries, remember: store.remember, remove: store.remove,
    blocked: (id: string, revision: number) => entries.some(e => e.decisionId === id && e.revision === revision) }
}

export function DecisionReceipt({ api, entry, onVerified }: {
  api: ResourcesApi; entry: Check; onVerified: () => void
}) {
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('结果待核实。请查询原回执，勿重复提交。')
  async function verify() {
    setChecking(true)
    try {
      const {data} = await api.getOperation(entry.operationId)
      if (verifiedDecisionResult(data, entry)) onVerified()
      else setMessage('尚无匹配的完成回执，已保留原操作编号。')
    } catch (error) {
      setMessage(error instanceof ApiError && error.code === 'OPERATION_EXPIRED'
        ? '回执已过期，请按操作编号与审批历史核对。'
        : '暂时无法读取回执。连接恢复后可继续查询。')
    } finally { setChecking(false) }
  }
  return <div className="ops-surface" style={{overflowWrap:'anywhere'}}>
    <strong>{entry.kind === 'decision.resolve' ? '裁决' : '接手'} · {entry.title}</strong>
    <p role="status">{message}</p>
    <p className="ops-meta">操作编号　<code>{entry.operationId}</code></p>
    <button type="button" className="ops-button" disabled={checking} onClick={verify}>
      {checking ? '正在查询…' : '查原操作回执'}
    </button>
  </div>
}
