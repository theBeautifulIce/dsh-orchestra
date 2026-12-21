import type { ActivityPage, ActivitySearch } from '../../core/activity-browse.ts'
import { browseEvents, browseFields } from './activity-browse.ts'
import { profileQueryScope, profileEventPredicate } from '../local-query-scope.ts'
// 事件分页：seq 升序、单页强一致、跨页不承诺同一快照；limit 上限 200（规格 8.3 行 637）
import { OrchError } from '../../core/errors.ts'
import { type Db } from '../../infra/sqlite/driver.ts'
import { withReadTx } from './read-tx.ts'
import { describeEvent } from './execution-history.ts'

export const EVENTS_LIMIT_MAX = 200
const attention = `(type IN ('executor.model_rejected','task.trigger_skipped','memory.apply.outcome_unknown',
    'decision.blocked','rework.dispatch_blocked','rework.recovery_blocked')
  OR CASE WHEN type='approval.native_review' AND LENGTH(payload_redacted)<=512000 AND json_valid(payload_redacted) THEN json_extract(payload_redacted,'$.decision') IN ('deny','ask') ELSE 0 END
  OR CASE WHEN type = 'run.terminal' AND LENGTH(payload_redacted) <= 512000 AND json_valid(payload_redacted)
    THEN json_extract(payload_redacted,'$.outcome') IN ('failed','failed_with_unverified','succeeded_with_unverified','orphaned')
      OR json_extract(payload_redacted,'$.status') IN ('failed','failed_with_unverified','succeeded_with_unverified','orphaned')
    ELSE 0 END)`

export function listEventHistory(db: Db, opts: ActivitySearch & { localSourceScope?:string; beforeSeq?: number; runId?: string; taskId?: string; limit?: number; filter?: string }) {
  const limit = opts.limit ?? 40
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new OrchError('RANGE_TOO_LARGE', '活动记录每页 1 到 100 条')
  const before = opts.beforeSeq ?? Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(before) || before < 1) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '活动记录位置无效')
  if (opts.filter !== undefined && opts.filter !== 'all' && opts.filter !== 'attention') {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '活动记录筛选无效')
  }
  return withReadTx(db, ({ tx, as_of_seq }) => {
    const conditions = ['seq < ?']
    const params: unknown[] = [before]
    const scope=profileQueryScope(tx,opts.localSourceScope)
    if(scope){conditions.push(profileEventPredicate(scope));params.push(scope,scope)}
    if (opts.runId) {
      conditions.push('run_id = ?')
      params.push(opts.runId)
    }
    if (opts.taskId) {
      conditions.push(`(run_id IN (SELECT run_id FROM runs WHERE task_id = ?)
        OR (run_id IS NULL AND type LIKE 'task.%'
          AND CASE WHEN json_valid(payload_redacted) THEN json_extract(payload_redacted, '$.task_id') END = ?))`)
      params.push(opts.taskId, opts.taskId)
    }
    if (opts.filter === 'attention') conditions.push(attention)
    const info:ActivityPage|undefined = opts.page === undefined ? undefined : browseEvents({ tx, as_of_seq }, opts, limit, attention, { conditions, params })
    const selected=info?.groups&&Object.keys(info.groups).map(Number)
    if(selected){
      conditions.push('seq IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(selected))
    }
    const rows = tx.all<{
      seq: number; event_id: string; type: string; occurred_at: string
      run_id: string | null; node_run_id: string | null; decision_id: string | null
      payload_redacted: string | null; attention?: number; task_id?: string | null; task_title?: string | null
    }>('SELECT seq, event_id, type, occurred_at, run_id, node_run_id, decision_id, '
      + (info ? browseFields + ', ' : '')
      + (opts.filter === undefined && !info ? '' : `CASE WHEN ${attention} THEN 1 ELSE 0 END AS attention, `)
      + 'CASE WHEN LENGTH(payload_redacted) <= 512000 THEN payload_redacted END AS payload_redacted FROM events WHERE '
      + conditions.join(' AND ') + ' ORDER BY seq DESC LIMIT ? OFFSET ?', [...params, limit + 1, info && !selected ? (info.page - 1) * limit : 0])
    if(info?.groups){
      const groups=info.groups
      rows.sort((a,b)=>groups[b.seq]!.pending-groups[a.seq]!.pending||b.seq-a.seq)
    }
    const items = rows.slice(0, limit).map(({ payload_redacted, attention: flagged, ...row }) => {
      let displayPayload = payload_redacted
      if ((row.type.startsWith('executor.model_')||row.type==='executor.tool_scope') && row.node_run_id && row.run_id) {
        // New events point to their exact step sequence. Old ledgers can only
        // be joined when there is exactly one equal-stage event on that step.
        let position:unknown
        try { position=JSON.parse(payload_redacted??'{}')?.node_event_seq } catch { /* Legacy public receipt. */ }
        const exact = typeof position==='number' && Number.isSafeInteger(position) && position>0
        const matches = (exact || position===undefined) ? tx.all<{payload:string}>(`SELECT e.payload
          FROM node_run_events e JOIN node_runs n USING(node_run_id)
          WHERE e.node_run_id=? AND n.run_id=? AND e.type=? AND length(e.payload)<=512000
          ${exact?'AND e.seq=?':''} LIMIT 2`, [row.node_run_id,row.run_id,row.type,...(exact?[position]:[])]) : []
        if (matches.length===1) displayPayload=matches[0]!.payload
      }
      const details = describeEvent(row.type, displayPayload)
      if (flagged !== undefined && row.type === 'run.terminal' && payload_redacted) {
        try {
          const outcome = JSON.parse(payload_redacted)?.outcome
          if (typeof outcome === 'string' && outcome.length <= 80) details.push({ label: '业务结果', value: outcome })
        } catch { /* A malformed legacy payload has no displayable outcome. */ }
      }
      return { ...row, details, ...(flagged === undefined ? {} : { attention: flagged === 1 }) }
    })
    return { items, ...(info && { page_info: info }), next_before_seq: rows.length > limit ? items.at(-1)?.seq ?? null : null, as_of_seq }
  })
}

export function listEvents(db: Db, opts: { localSourceScope?:string; fromSeq?: number; limit?: number }): { rows: unknown[]; as_of_seq: number } {
  const limit = opts.limit ?? 50
  if (!Number.isInteger(limit) || limit < 1) throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'limit 要是正整数', { limit })
  if (limit > EVENTS_LIMIT_MAX) {
    throw new OrchError('RANGE_TOO_LARGE', '一次最多要 ' + String(EVENTS_LIMIT_MAX) + ' 条', { limit })
  }
  const from = opts.fromSeq ?? 0
  return withReadTx(db, ({ tx, as_of_seq }) => {
    const scope=profileQueryScope(tx,opts.localSourceScope)
    const rows = tx.all(
      'SELECT seq, event_id, type, occurred_at, boot_id, monotonic_ns, run_id, node_run_id, decision_id, payload_redacted, payload_ref '
      + 'FROM events WHERE seq > ?'+(scope?' AND '+profileEventPredicate(scope):'')+' ORDER BY seq ASC LIMIT ?',
      [from,...(scope?[scope,scope]:[]),limit],
    )
    // A scoped page may skip unrelated global events; each visible event carries
    // the preceding visible cursor from THIS page, not a fabricated ledger event.
    if(scope){
      let previous=from
      return {rows:rows.map(value=>{const row=value as {seq:number};const out={...row,previous_seq:previous};previous=row.seq;return out}),as_of_seq}
    }
    return { rows, as_of_seq }
  })
}
