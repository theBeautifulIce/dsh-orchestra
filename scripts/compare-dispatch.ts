// Read a redacted, fixed-schema export. This is a measurement tool, never a release decision.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const columns = 'version,sample,outcome,timeout,model_calls,handoff,workflow,plan,worker,host_title,host_chat,worker_received_ms,artifact_registered_ms,finished_ms'

function natural(value: string | undefined): number {
  const result = Number(value)
  if (!value || !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(result)) {
    throw new Error('Expected an unsigned integer')
  }
  return result
}

function sample(line: string) {
  const fields = line.split(',')
  const [version, id, outcome, timeout, total, handoff, workflow, plan, worker, title, chat] = fields
  if (fields.length !== 14 || !version || !/^[a-z0-9._-]+$/i.test(version)
    || !id || !/^[ABCDE](0[1-9]|1\d|20)$/.test(id)
    || !outcome || !/^(succeeded|failed|blocked|waiting|unmeasured)$/.test(outcome)
    || (timeout !== '0' && timeout !== '1')) throw new Error('Invalid sample')
  const planning = natural(handoff) + natural(workflow) + natural(plan)
  const execution = natural(worker)
  const calls = natural(total)
  const host = natural(title) + natural(chat)
  if (calls !== planning + execution + host) throw new Error('Unaccounted model call')
  const times = fields.slice(11).map(value => value === '' ? null : natural(value))
  const delivered = outcome === 'succeeded'
  if (delivered && (timeout === '1' || !execution || times.some(t => t === null))
    || !delivered && times[2] !== null
    || times.some((time, i) => i > 0 && time !== null && (times[i - 1] == null || time < times[i - 1]!))) {
    throw new Error('Inconsistent receipt or delivery')
  }
  return { version, id, outcome, timeout: timeout === '1', delivered, times, calls, planning, execution,
    workflow: natural(workflow), plan: natural(plan), host }
}

type Row = ReturnType<typeof sample>

function stats(rows: Row[], index: number) {
  const times = rows.map(row => row.times[index]).filter((n): n is number => n != null).sort((a,b) => a - b)
  const at = (p: number) => times[Math.ceil(p * times.length) - 1] ?? null
  return { count: times.length, median: at(.5), p95: at(.95), max: at(1) }
}

function timing(rows: Row[]) {
  return { received: stats(rows, 0), registered: stats(rows, 1), finished: stats(rows, 2) }
}

function summarize(rows: Row[]) {
  const sum = (field: 'calls' | 'planning' | 'workflow' | 'plan' | 'execution' | 'host') =>
    rows.reduce((n, row) => n + row[field], 0)
  const text = rows.filter(row => /^[AB]/.test(row.id))
  return {
    total: rows.length, delivered: rows.filter(r => r.delivered).length,
    timeout: rows.filter(r => r.timeout).length,
    undelivered: rows.filter(r => !r.delivered).map(r => [r.id, r.outcome]),
    calls: sum('calls'), planning: sum('planning'), workflow: sum('workflow'), plan: sum('plan'),
    execution: sum('execution'), host: sum('host'),
    extraPlanning: rows.filter(r => r.planning > 1).map(r => r.id),
    textSingleWorkCall: text.filter(r => r.delivered && !r.planning && r.execution === 1).length,
    textTotal: text.length, ...timing(rows),
  }
}

// Only compare timings for the same completed pairs. Every missing delivery still appears above.
export function compareDispatch(csv: string, before: string, after: string) {
  const [header, ...lines] = csv.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
  if (header !== columns || before === after) throw new Error('Expected two distinct versions and a fixed header')
  const groups = new Map<string, Map<string, Row>>()
  for (const line of lines) {
    const row = sample(line)
    const group = groups.get(row.version) ?? new Map<string, Row>()
    if (group.has(row.id)) throw new Error('Duplicate sample')
    group.set(row.id, row)
    groups.set(row.version, group)
  }
  const old = groups.get(before), current = groups.get(after)
  if (!old || !current || [...groups.values()].some(group => group.size !== 100)) {
    throw new Error('Each version must include all 100 samples')
  }
  const pairs = [...old.values()].filter(r => r.delivered && current.get(r.id)?.delivered)
  const a = timing(pairs), b = timing(pairs.map(r => current.get(r.id)!))
  const p = a.received.p95, q = b.received.p95
  return {
    before: summarize([...old.values()]), after: summarize([...current.values()]),
    paired: { before: a, after: b, receivedReductionPct: p && q != null ? 100 * (p - q) / p : null },
    lost: [...old.values()].filter(r => r.delivered && !current.get(r.id)?.delivered).map(r => r.id),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, before, after] = process.argv
  if (!file || !before || !after) throw new Error('Usage: node scripts/compare-dispatch.ts FILE BEFORE AFTER')
  console.log(JSON.stringify(compareDispatch(readFileSync(file, 'utf8'), before, after), null, 2))
}
