import { brainPageSize, combineMeasurements, measurement, type BrainAction, type BrainJournal } from '../../core/brain-usage.ts'
import { NATIVE_REVIEW_EVENT } from '../../core/execution-permissions.ts'
import { metricCount } from '../../core/role-metrics.ts'
import type { Receipt } from './attempt-metrics.ts'
import { describeEvent } from './execution-history.ts'

type Identity = { usage_id:string; number:number; actor:string; step:string }
type Fields = Record<string,unknown>
const text = (v:unknown) => typeof v === 'string' ? v.slice(0,160) : undefined

/** Only projected, signed node facts are returned. Never include arguments,
 * prompt text, model reasoning, session IDs or a reusable permission. */
export function brainJournal(plan?: BrainAction) {
  const rows: BrainAction[] = []
  if (plan) rows.push(plan)
  function observe(events: readonly Receipt[], identity: Identity) {
    const tools = new Map<string,BrainAction>()
    for (const event of events) {
      if (![NATIVE_REVIEW_EVENT,'approval.role_human','executor.progress_review'].includes(event.type)) continue
      let p: Fields
      try { p = JSON.parse(event.payload) } catch { continue }
      const attempt = metricCount(p?.attempt)
      if (!attempt) continue
      const link = JSON.stringify([attempt,p.action_generation,p.executor_session_id,p.call_id,p.tool,p.arguments_hash,p.policy_hash])
      if (event.type === 'approval.role_human') {
        const prior = tools.get(link)
        if (prior?.escalation && (p.decision === 'allow' || p.decision === 'deny')) {
          prior.resolution = p.decision === 'allow' ? 'approved' : 'rejected'
        }
        continue
      }
      const fields = describeEvent(event.type,event.payload)
      const field = (name:string) => fields.find(v => v.label === name)?.value
      const common = { ...identity, attempt, node_run_id:event.node_run_id, at:event.created_at }
      if (event.type === 'executor.progress_review') {
        // A host timeout or waiting for permission is not a model judgement.
        const unavailable = p.decision === 'unavailable' && !!p.meter
        if (p.waiting_approval || !text(p.model) || (!unavailable && !['continue','stalled','uncertain'].includes(String(p.decision)))) continue
        rows.push({ ...common, ...measurement(p.meter), kind:'progress', model:text(p.model),
          summary: unavailable ? '未取得有效结论' : field('处理') ?? '复查执行进度',
          basis:unavailable ? '已记录模型消耗。'+(field('处理')??'') : field('依据') ?? '未记录复查依据' })
        continue
      }
      const model = p.model as Fields | undefined
      if (!(p.actor === 'brain' || (p.actor === 'policy' && model?.completed === false)) || tools.has(link)) continue
      const action: BrainAction = { ...common, ...measurement(model?.meter), kind:'tool', model:text(model?.model),
        tool:text(p.tool), summary:field('审核结论') ?? '工具审核', basis:field('审核依据') ?? '未记录审核依据',
        escalation:p.decision === 'ask' }
      rows.push(action)
      tools.set(link,action)
    }
  }
  function finish(requested:number):BrainJournal {
    const count = rows.length
    const page = Math.min(requested,Math.max(1,Math.ceil(count/brainPageSize)))
    rows.reverse().sort((a,b)=>b.at.localeCompare(a.at))
    return { ...combineMeasurements(rows), count, page, planned:!!plan,
      items:rows.slice((page-1)*brainPageSize,page*brainPageSize) }
  }
  return { observe, finish }
}
