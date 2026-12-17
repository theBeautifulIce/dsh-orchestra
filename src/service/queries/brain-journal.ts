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
export function brainJournal(plan?: BrainAction, advice:BrainAction[] = []) {
  const rows: BrainAction[] = []
  // Transfer history includes non-billable host and policy requests. Never
  // infer the most recent handoff from the subset billed to the brain.
  const transfers: {entry:BrainAction;via:'host'|'policy'|'brain'}[] = []
  function report(action:BrainAction){
    rows.push(action)
    if(action.escalation)transfers.push({entry:action,via:'brain'})
  }
  if (plan) rows.push(plan)
  rows.push(...advice)
  function observe(events: readonly Receipt[], identity: Identity) {
    const tools = new Map<string,BrainAction>()
    const proposals = new Map<string,BrainAction>()
    for (const event of events) {
      if (![NATIVE_REVIEW_EVENT,'approval.role_human','executor.progress_review','rework.brain_review'].includes(event.type)) continue
      let p: Fields
      try { p = JSON.parse(event.payload) } catch { continue }
      const attempt = metricCount(p?.attempt)
      if (!attempt) continue
      if(event.type==='rework.brain_review'){
        const base={...identity,attempt,node_run_id:event.node_run_id,at:event.created_at,...measurement(p.meter)}
        if(p.failed===true && (p.kind==='inspection'||p.kind==='repair')){
          rows.push({...base,kind:p.kind,summary:'未取得有效结论',basis:'已记录本次调用的用量。意见未生效，未授权执行。'})
        }else if(p.kind==='inspection'){
          report({...base,kind:'inspection',escalation:p.escalation===true,
            summary:p.verdict==='pass'?'检查通过':'已提出修改意见',
            basis:p.verdict==='pass'?'已按指定标准检查该版成果，仍需独立验收。':'已对检查的原件提出修改意见。可在返工记录核对范围和保留项。'})
        }else if(p.kind==='repair' && typeof p.id==='string' && typeof p.plan_hash==='string'){
          const key=JSON.stringify([attempt,p.id,p.plan_hash])
          const prior=proposals.get(key)
          if(p.approved===true){if(prior)prior.resolution='approved'}
          else{
            const entry:BrainAction={...base,kind:'repair',escalation:true,summary:'已提出返工方案',basis:'用户授权仅适用于本次确认的范围与版本。'}
            proposals.set(key,entry)
            report(entry)
          }
        }
        continue
      }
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
      const billed=p.actor==='brain'||(p.actor==='policy'&&model?.completed===false)
      if(tools.has(link)||(!billed && !(p.decision==='ask'&&(p.actor==='host'||p.actor==='policy'))))continue
      const action: BrainAction = { ...common, ...measurement(model?.meter), kind:'tool', model:text(model?.model),
        tool:text(p.tool), summary:field('审核结论') ?? '工具审核', basis:field('审核依据') ?? '未记录审核依据',
        escalation:p.decision === 'ask' }
      if(billed)rows.push(action)
      if(action.escalation)transfers.push({entry:action,via:p.actor==='host'?'host':p.actor==='policy'?'policy':'brain'})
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
  function lastTransfer(attempt:number){return transfers.findLast(r=>r.entry.attempt===attempt)}
  return { observe, finish, lastTransfer }
}
