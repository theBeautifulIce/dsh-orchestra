import { useState } from 'react'
import type { ApiClient, FetchLike } from '../api/client.ts'

type PanelSource = { client?: ApiClient; baseUrl?: string; fetcher?: FetchLike }

/** 来源变化时，同一轮渲染就要丢弃旧表单、列表、事件流和写入句柄。重试同一来源保留草稿。 */
export function usePanelSourceKey({ client, baseUrl, fetcher }: PanelSource) {
  const [source, setSource] = useState({ client, baseUrl, fetcher, generation: 0 })
  if (source.client !== client || source.baseUrl !== baseUrl || source.fetcher !== fetcher) {
    setSource({ client, baseUrl, fetcher, generation: source.generation + 1 })
  }
  return source.generation
}
