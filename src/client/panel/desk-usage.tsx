import { useEffect, useState } from 'react'
import { globalTaskKey, type GlobalTaskPage, type GlobalTaskRow } from '../../core/local-task-center.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { readDeskRecord } from './desk-scope.ts'
import { pageUsage, type RecordedUsage } from './usage-totals.ts'

type ApiFor = (ledger: string) => ResourcesApi
type Entry = RecordedUsage | '暂无运行' | '用量暂不可读'
type Result = { page: GlobalTaskPage; apiFor: ApiFor; rows: Map<string, Entry> }

async function read(row: GlobalTaskRow, apiFor: ApiFor, abort: AbortSignal): Promise<Entry> {
  if (!row.task.current_run_id) return '暂无运行'
  return (await readDeskRecord(row,apiFor,abort)).usage ?? '用量暂不可读'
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
