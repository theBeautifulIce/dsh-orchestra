import { useEffect, useState } from 'react'
import { globalTaskKey, type GlobalTaskPage, type GlobalTaskRow } from '../../core/local-task-center.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { pageUsage, recordedUsage, type RecordedUsage } from './usage-totals.ts'

type ApiFor = (ledger: string) => ResourcesApi
type Entry = RecordedUsage | '暂无运行' | '用量暂不可读'
type Result = { page: GlobalTaskPage; apiFor: ApiFor; rows: Map<string, Entry> }

async function read(row: GlobalTaskRow, apiFor: ApiFor, abort: AbortSignal): Promise<Entry> {
  const run = row.task.current_run_id
  if (!run) return '暂无运行'
  if (!row.origin.ledger_id || row.origin.source_state === 'unavailable') return '用量暂不可读'
  try {
    const api = apiFor(row.origin.ledger_id)
    const { data } = await taskDetailRead('本页用量', signal => api.runUsage({
      run_id: run, group: 'steps', order: 'sequence', page: 1,
    }, signal), abort)
    if (data.task_id !== row.task_id || data.run_id !== run || data.group !== 'steps' ||
      data.order !== 'sequence' || data.detail || data.role_name || !data.total) return '用量暂不可读'
    return recordedUsage(data)
  } catch {
    return '用量暂不可读'
  }
}

/** Explicit opt-in. Drop all prior results on a page or source change, including same-ID runs. */
export function useDeskUsage(page: GlobalTaskPage | undefined, apiFor: ApiFor) {
  const [result, setResult] = useState<Result>()
  useEffect(() => {
    if (!page) { setResult(undefined); return }
    const abort = new AbortController()
    const items = new Map(page.items.map(row => [globalTaskKey(row), row]))
    void Promise.all([...items].map(async ([key, row]) => [key, await read(row, apiFor, abort.signal)] as const))
      .then(entries => {
        if (!abort.signal.aborted) setResult({ page, apiFor, rows: new Map(entries) })
      })
    return () => abort.abort()
  }, [page, apiFor])
  if (!result || result.page !== page || result.apiFor !== apiFor) return
  const accounted = [...result.rows.values()].filter((v): v is RecordedUsage => typeof v !== 'string')
  const total = pageUsage(accounted)
  return {
    row: (item: GlobalTaskRow) => result.rows.get(globalTaskKey(item)), total,
    unavailable: [...result.rows.values()].filter(v => v === '用量暂不可读').length,
  }
}

export function UsageFigures({ entry, summary = false }: { entry?: Entry; summary?: boolean }) {
  if (!entry || typeof entry === 'string') return <small>{entry ?? '正在核对用量…'}</small>
  const amount = (n: number | null) => n === null ? '未回传' : n.toLocaleString('zh-CN') + ' Token'
  return <div className="md-usage">
    <span>{summary ? '本页已记录' : '本次已记录'} <b>{amount(entry.tokens)}</b></span>
    <span>主脑用量 <b>{amount(entry.brain)}</b></span>
    {entry.partial && entry.tokens !== null && <span>部分记录</span>}
  </div>
}
