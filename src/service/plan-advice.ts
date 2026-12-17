import { requireIndependentAssignments } from './independent-assignment.ts'
import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import type { AssignmentAdvice, AssignmentOptions, AdviceRequest } from '../core/plan-assignment.ts'
import { PLANNING_EVIDENCE_EVENT, planningMeasurement, withPlanningEvidence } from '../core/planning-evidence.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { withTx, type Db } from '../infra/sqlite/driver.ts'
import { requestHashOf } from './commands/idempotency.ts'

export type Adviser = (input:unknown, signal:AbortSignal, live:()=>void)=>Promise<unknown>
const reply=z.strictObject({changes:z.array(z.strictObject({
  step:z.number().int().positive(),role:z.number().int().positive(),
})).min(1).max(100)})
function mismatch():never {
  throw new OrchError('CONFIRMATION_MISMATCH','草稿、团队或可用角色已变化，请取消调整后重新核对')
}

export function adviceOptions(options:AssignmentOptions, available:boolean):AssignmentOptions {
  if (!available) return options
  return {...options,advice_hash:requestHashOf('plan.advice.options',JSON.parse(JSON.stringify(options)))}
}

/** The model sees local ordinal aliases only. Even a valid answer is just an edit of
 * the panel's unsaved role selections. Preview, compile, save and launch remain separate. */
export async function adviseAssignment(db:Db, advise:Adviser|undefined, source:()=>string|undefined,
  read:()=>AssignmentOptions, request:AdviceRequest, caller:AbortSignal):Promise<AssignmentAdvice> {
  const scope=source()
  if (!scope || !advise) throw new OrchError('SERVICE_UNAVAILABLE','当前来源未接通主脑分工建议，可直接选择执行角色')
  const signal=AbortSignal.any([caller,AbortSignal.timeout(50000)])
  function current() {
    signal.throwIfAborted()
    if (source()!==scope) mismatch()
    const options=read()
    if (options.advice_hash!==request.advice_hash) mismatch()
    return options
  }
  const {steps,teams,roles}=current()
  const team=request.team && teams.find(t=>t.id===request.team?.id && t.revision===request.team.revision)
  if(request.team&&!team)mismatch()
  const candidates=roles.filter(r=>!team||team.definition.members.some(m=>m.kind==='existing'&&m.role_id===r.id&&m.version===r.version))
  const chosen=new Map(request.assignments.map(a=>[a.node_id,a]))
  if(chosen.size!==request.assignments.length)mismatch()
  const items=steps.flatMap(s=>{
    const eligible=candidates.flatMap((r,i)=>s.eligible.includes(r.id)?[i+1]:[])
    const pending=chosen.get(s.id)
    if(pending){
      const index=candidates.findIndex(r=>r.id===pending.role_id&&r.version===pending.version)
      if(!eligible.includes(index+1))mismatch()
      chosen.delete(s.id)
    }
    return eligible.length?[{step:s.ordinal,title:s.title,current:pending?
      candidates.find(r=>r.id===pending.role_id)!.name:s.current,eligible}]:[]
  })
  if(chosen.size)mismatch()
  if(!items.length)throw new OrchError('CONFIRMATION_REQUIRED','此范围没有可调整的步骤或角色')
  const picked=new Map(request.assignments.map(a=>[a.node_id,a.role_id]))
  const independent=new Set(team?.definition.members.flatMap(m=>m.kind==='existing'&&m.independent?[m.role_id]:[]))
  const data={instruction:request.instruction,steps:items,
    roles:candidates.flatMap((r,i)=>items.some(s=>s.eligible.includes(i+1))?[{role:i+1,name:r.name,...(independent.has(r.id)&&{max_steps:1,assigned:steps.filter(s=>(picked.get(s.id)??s.current_role_id)===r.id).map(s=>s.ordinal)})}]:[])}
  const {plan_id,content_hash,request_id,advice_hash}=request
  const key='assignment-advice:'+plan_id+':'+request_id
  withTx(db,tx=>{
    if(tx.get('SELECT 1 FROM events WHERE idempotency_key=?',[key]))
      throw new OrchError('CONFIRMATION_MISMATCH','已提交过这条建议请求，不会重复调用主脑')
    appendEvent(tx,{type:'task_plan.advice_requested',idempotencyKey:key,payload:{plan_id,content_hash}})
  })
  return withPlanningEvidence({source_scope:scope,request_key:request_id,entry:'panel'},
    payload=>withTx(db,tx=>appendEvent(tx,{type:PLANNING_EVIDENCE_EVENT,payload})),async()=>{
      let accepted=false
      try{
        const answer=reply.safeParse(await advise(data,signal,current))
        current()
        const invalid=()=>new OrchError('CONFIRMATION_REQUIRED','主脑未给出可用的分工建议。请写明步骤和角色，或手动调整。')
        if(!answer.success)throw invalid()
        const seen=new Set<number>()
        const assignments=answer.data.changes.map(({step,role})=>{
          const candidate=candidates[role-1]
          if(!candidate||seen.has(step)||!items.some(i=>i.step===step&&i.eligible.includes(role)))throw invalid()
          seen.add(step)
          return {node_id:steps.find(s=>s.ordinal===step)!.id,role_id:candidate.id,version:candidate.version}
        })
        for(const a of assignments)picked.set(a.node_id,a.role_id)
        requireIndependentAssignments(team,steps.map(s=>picked.get(s.id)??s.current_role_id))
        accepted=true
        return {kind:'suggestion' as const,plan_id,content_hash,request_id,advice_hash,assignments,
          meter:planningMeasurement(scope)}
      }finally{
        withTx(db,tx=>appendEvent(tx,{type:'task_plan.advice_returned',idempotencyKey:key+':result',
          payload:{plan_id,content_hash,accepted,meter:planningMeasurement(scope)}}))
      }
    })
}
