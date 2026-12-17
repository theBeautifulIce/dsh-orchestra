import { useEffect, useId, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { MemoryItemView } from '../api/types.ts'

type Props = {
  api: ResourcesApi
  history?: boolean
  batchId: string
  item: Pick<MemoryItemView, 'client_key' | 'title' | 'layer'> & Partial<Pick<MemoryItemView, 'source' | 'content' | 'content_deferred'>>
  opened: string | null
  onOpen: (key: string | null) => void
}

export function MemoryDisclosure({ opened, onOpen, ...entry }: Props) {
  const id = useId()
  const key = JSON.stringify([entry.batchId, entry.item.client_key])
  const expanded = opened === key
  return <>
    <button type="button" className="ops-review-button" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
      onClick={() => onOpen(expanded ? null : key)}>{expanded ? '收起' : '展开看全文与来源'}</button>
    {expanded && <div id={id} className="ops-memory-detail" data-orchestra-motion="detail">
      <MemoryItemContent key={key} {...entry} />
    </div>}
  </>
}

function MemoryItemContent({ api, batchId, item, history = false }: Omit<Props, 'opened' | 'onOpen'>) {
  const [attempt, setAttempt] = useState(0)
  const [read, setRead] = useState<{ api: ResourcesApi } & ({ item: MemoryItemView } | { error: string })>()
  const deferred = item.content_deferred || item.content === undefined
  useEffect(() => {
    if (!deferred) return
    const controller = new AbortController()
    setRead(undefined)
    void api.getMemoryItem(batchId, item.client_key, history, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return
      if (data.item.client_key !== item.client_key || data.item.layer !== item.layer || data.item.title !== item.title) {
        throw new Error('原文与所选提议不匹配，请刷新后核对。')
      }
      setRead({ api, item: data.item })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setRead({ api, error: error instanceof Error ? error.message : '记忆全文读取失败' })
    })
    return () => controller.abort()
  }, [api, batchId, item.client_key, item.layer, item.title, deferred, history, attempt])
  if (deferred && read?.api !== api) return <p role="status">正在读取全文…</p>
  if (deferred && read && 'error' in read) return <div role="alert">{read.error}{' '}
    <button type="button" className="ops-review-button" onClick={() => setAttempt(n => n + 1)}>重试</button>
  </div>
  const full = deferred && read && 'item' in read ? read.item : item
  return <><p>全文：{full.content ?? '服务端未提供'}</p><p>来源：{full.source ?? '服务端未提供'}</p></>
}
