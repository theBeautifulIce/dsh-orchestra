import { OrchError } from '../../core/errors.ts'
import { metricCount } from '../../core/role-metrics.ts'
import { usagePageSize, usageCallPage, usageSort, type RunUsage, type UsageRow, type UsageValues, type UsageQuery } from '../../core/run-usage.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { intParam, stringParam } from '../http-query-params.ts'
import { brainJournal } from './brain-journal.ts'
import { planActivity, adviceActivity } from '../plan-usage.ts'
import { intervalUnion, verifiedAttempts, type Attempt } from './attempt-metrics.ts'
import { readNodeAssignees, readRunNodeDisplay } from './nodes.ts'
import { withReadTx } from './read-tx.ts'

const MAX_STEPS = 4096
const MAX_ATTEMPTS = 20000
type Step = {
  origin_node_run_id: string | null; node_run_id: string; node_id: string; run_id: string; node_type: string
  status: string; attempt: number; started_at: string | null; executor_session_id: string | null
}
type Bucket = { id: string; actor: string; items: UsageRow[]; attempts: Attempt[] }

export function usageParams(url: URL): UsageQuery {
  const run_id = stringParam(url, 'run_id')
  const order = stringParam(url, 'order', 32) ?? 'sequence'
  const group = stringParam(url, 'group', 16) ?? 'steps'
  const size = url.searchParams.has('size') ? intParam(url,'size',0) : undefined
  if(size!==undefined && size!==4 && size!==8 && size!==12) throw new OrchError('PAYLOAD_SCHEMA_INVALID','无效的图表分组大小')
  const page = intParam(url, 'page', 1)
  const role = stringParam(url, 'role')
  const detail = stringParam(url, 'detail')
  const attempt = intParam(url, 'attempt', 0)
  const brain_page = intParam(url, 'brain_page', 1)
  const operation = stringParam(url,'operation',16)
  if(operation!==undefined && (!detail || (operation!=='execution'&&operation!=='compaction'&&operation!=='other'&&operation!=='tools')))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','请选择当前执行的操作类型')
  const call_page = intParam(url, 'call_page', 1)
  if (!run_id || !Object.hasOwn(usageSort, order) || (group !== 'steps' && group !== 'roles')
    || [page, call_page, brain_page].some(v => v < 1 || !Number.isSafeInteger(v)) || !Number.isSafeInteger(attempt)
    || (group === 'roles' && (role || detail)) || (!detail && (attempt || call_page > 1))) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '用量查询范围或排序无效')
  }
  return { ...(size && {size}), ...(operation && {operation}), run_id, order: order as UsageQuery['order'], group, page, role, detail, attempt, call_page, brain_page }
}

function sum(values: (number | null)[]) {
  const known = values.filter((val): val is number => val !== null)
  return known.length ? metricCount(known.reduce((a, b) => a + b, 0)) : null
}

function summarize(attempts: Attempt[]): UsageValues {
  const intervals: [number, number][] = []
  for (const a of attempts) {
    const start = Date.parse(a.started_at ?? ''), end = Date.parse(a.ended_at ?? '')
    if (Number.isFinite(start) && end >= start) intervals.push([start, end])
  }
  const elapsed = attempts.length === 1 ? attempts[0]!.elapsed_ms : intervalUnion(intervals)
  return {
    attempts: attempts.length, calls: sum(attempts.map(a => a.call_count)),
    calls_partial: attempts.some(a => a.call_count === null || a.incomplete),
    tokens: sum(attempts.map(a => a.tokens.total_tokens)), token_partial: attempts.some(a => !a.complete.total_tokens),
    elapsed, elapsed_partial: elapsed === null || (attempts.length > 1 && intervals.length !== attempts.length),
  }
}

function orderBy(order: UsageQuery['order']) {
  const key = order.startsWith('tokens') ? 'tokens' : order.startsWith('elapsed') ? 'elapsed' : 'calls'
  const direction = order.endsWith('_asc') ? 1 : -1
  return (a: UsageRow, b: UsageRow) => {
    const x = a[key], y = b[key]
    if (order === 'sequence' || x === y) return a.sequence - b.sequence
    return x === null ? 1 : y === null ? -1 : direction * (x - y)
  }
}

function executionDetail(id: string, attempts: Attempt[], query: UsageQuery): RunUsage['detail'] {
  if (!attempts.length) return
  const index = query.attempt ? attempts.findIndex(a => a.attempt === query.attempt) : attempts.length - 1
  const selected = attempts[index]
  if (!selected) return
  const { complete: _complete, incomplete: _incomplete, detail: _detail, calls, ...attempt } = selected
  const operation=query.operation
  const filtered=calls.map((call,i)=>({call,index:i})).filter(({call})=>{
    if(operation==='tools')return call.input_composition?.parts.some(p=>
      (p.category==='tool_results'||p.category==='tool_schemas') && p.utf8_bytes>0)
    return !operation || (call.kind??'execution')===operation
  })
  const call_page = Math.min(query.call_page ?? 1, Math.max(1, Math.ceil(filtered.length / usageCallPage)))
  const offset = (call_page - 1) * usageCallPage
  const page=filtered.slice(offset,offset+usageCallPage)
  const first=Math.floor(index/usageCallPage)*usageCallPage
  return { id, attempt: { ...attempt, calls: page.map(r=>r.call) },
    ...(operation && {operation,indices:page.map(r=>r.index)}),
    attempts:attempts.slice(first,first+usageCallPage).map(a=>({
      attempt:a.attempt,status:a.status,elapsed_ms:a.elapsed_ms,total:a.tokens.total_tokens,
    })),
    available_calls: filtered.length, previous: attempts[index - 1]?.attempt, next: attempts[index + 1]?.attempt, call_page }
}

/** One authorized run, one SQLite snapshot. No browser-side fan-out or cross-run totals. */
export function readRunUsage(db: Db, secret: string, query: UsageQuery) {
  return withReadTx(db, ({ tx, as_of_seq }) => {
    const { run_id, group, order } = query
    const run = tx.get<{ task_id: string }>('SELECT task_id FROM runs WHERE run_id=?', [run_id])
    if (!run) throw new OrchError('NOT_FOUND', '找不到本次运行')
    const { nodes } = readRunNodeDisplay(tx, run_id)
    const rows = tx.all<Step>(`SELECT origin_node_run_id,node_run_id,node_id,run_id,node_type,status,attempt,started_at,executor_session_id
      FROM node_runs WHERE run_id=? ORDER BY seq, attempt, node_run_id LIMIT ?`, [run_id, MAX_STEPS + 1])
    if (rows.length > MAX_STEPS || rows.reduce((s, n) => s + (n.origin_node_run_id ? 1 : Math.max(1, n.attempt)), 0) > MAX_ATTEMPTS) {
      throw new OrchError('RANGE_TOO_LARGE', '本次运行超过统计读取上限')
    }

    const identities = new Map<string, string>()
    const assignee = readNodeAssignees(tx, run_id, (id, identity) => identities.set(id, identity))
    const journal = brainJournal(planActivity(tx,run.task_id,run_id),adviceActivity(tx,run.task_id,run_id))
    const read = verifiedAttempts(tx, secret)
    const roles = new Map<string, Bucket>()
    const all: Attempt[] = []
    let detail: RunUsage['detail']
    const lineages = new Map<string, Step[]>()
    for (const node of rows) {
      const prior = lineages.get(node.node_id)
      if (prior) prior.push(node)
      else lineages.set(node.node_id, [node])
    }
    const steps: UsageRow[] = [...lineages.values()].map((lineage, i) => {
      const node = lineage.at(-1)!
      const id = lineage[0]!.node_run_id, sequence = i + 1
      const who = assignee(node)
      const actor = who?.kind === 'role' ? who.name + ' · v' + who.version
        : node.node_type === 'approval' ? '用户' : node.node_type !== 'agent' ? '流程控制'
        : who?.kind === 'default' ? '默认执行者' : '角色未记录'
      const identity = identities.get(node.node_run_id) ?? actor
      const title = nodes.get(node.node_id)?.title || node.node_id
      const receipts = node.node_type === 'agent' ? lineage.map(n => read(n, who?.kind === 'role' ? who.version : null,
        events => journal.observe(events,{usage_id:id,number:sequence,actor,step:title}))) : []
      const attempts = receipts.flatMap(r => r.attempts)
      if (query.detail === id) detail = executionDetail(id, attempts, query)
      const values = summarize(attempts)
      const item: UsageRow = {
        ...values, id, node_id: node.node_id, sequence, actor, title, step_count: 1,
        state: node.node_type !== 'agent' ? 'system' : values.tokens !== null ? 'measured'
          : !attempts.length ? receipts.at(-1)?.inactive ?? 'queued' : ['leased','dispatched','started','verifying'].includes(node.status) ? 'pending' : 'unreported',
      }
      let bucket = roles.get(identity)
      if (!bucket) {
        bucket = { id, actor, items: [], attempts: [] }
        roles.set(identity, bucket)
      }
      bucket.items.push(item)
      bucket.attempts.push(...attempts)
      all.push(...attempts)
      return item
    })
    const buckets = [...roles.values()]
    const selectedRole = query.role ? buckets.find(r => r.id === query.role) : undefined
    if (query.role && !selectedRole) throw new OrchError('NOT_FOUND', '角色分组已变化，请返回步骤查看')
    const list = group === 'steps' ? selectedRole?.items ?? steps : buckets.map(({ actor, id, items, attempts }) => {
      const first = items[0]!
      return { ...first, ...summarize(attempts), title: actor, id, step_count: items.length,
        state: items.find(r => r.state === 'measured')?.state ?? items.find(r => r.state !== 'queued')?.state ?? first.state }
    })
    list.sort(orderBy(order))
    const size = query.size ?? usagePageSize
    const page = Math.min(query.page, Math.max(1, Math.ceil(list.length / size)))
    const items = list.slice((page - 1) * size, page * size)
    const highlights: RunUsage['highlights'] = {}
    for (const key of ['tokens', 'elapsed', 'calls'] as const) {
      list.forEach((row, index) => {
        const value = row[key]
        if (value === null || value <= (highlights[key]?.value ?? 0)) return
        highlights[key] = { title: row.title, value, page: Math.floor(index / size) + 1, index: index % size }
      })
    }
    const data: RunUsage = {
      ...(query.size && {size}),
      ...(query.size && list.length<=36 && list.length>size && {overview:
        list.map(({sequence,title,tokens,elapsed,calls})=>({sequence,title,tokens,elapsed,calls}))}),
      brain: journal.finish(query.brain_page ?? 1),
      task_id: run.task_id, run_id, group, order, page, items, count: list.length, total: summarize(all),
      highlights, peak_tokens: highlights.tokens?.value ?? 0, peak_elapsed: highlights.elapsed?.value ?? 0,
      peak_calls: highlights.calls?.value ?? 0,
      ...(selectedRole && { role_name: selectedRole.actor }),
      ...(detail && items.some(r => r.id === detail!.id) && { detail }),
    }
    return { as_of_seq, data }
  })
}
