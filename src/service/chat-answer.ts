import { z } from 'zod'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { captureOrcHandoff, parseOrcCommand, type HandoffSnapshot } from '../core/command-handoff.ts'
import { OrchError } from '../core/errors.ts'
import { PLANNING_EVIDENCE_EVENT, withPlanningEvidence } from '../core/planning-evidence.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { makeTx, withTx, type Tx } from '../infra/sqlite/driver.ts'
import { intakeKeys, nativeOwnerRequest, type Agent, type Message } from './chat-admission.ts'
import { intakeReceipt } from './chat-intake.ts'
import type { Binding, Service } from './chat-run-report.ts'
import { activeQuestion, issuePrompt } from './chat-questions.ts'
import type { HandoffResult } from './command-handoff.ts'
import { openPlanningBudget, type PlanningTimeoutSnapshot } from './planning-settings.ts'

const hash=z.string().regex(/^[a-f0-9]{64}$/u)
const answerInput=z.object({
  request_key:hash, question_id:hash,
  answer:z.string().trim().min(1).max(500).refine(text=>!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)),
}).strict()
type Options = {
  operator:string
  bindingFor(agent:Agent):Binding|undefined
  assertNewIntakeAllowed?():Promise<void>
  assertCommandAvailable?(binding:Binding,agent:Agent,name:string,signal:AbortSignal):Promise<void>
  handoff?(snapshot:HandoffSnapshot,agent:Agent,signal:AbortSignal,current:()=>void,budget?:PlanningTimeoutSnapshot):Promise<HandoffResult>
}
function stale():never {
  throw new OrchError('CONFIRMATION_MISMATCH','问题已处理、已过期或原交办已变化，请刷新查看。')
}
function original(agent:Agent,scope:string,request:string) {
  const events=agent.session.snapshotEvents()
  const candidates:Message[]=[]
  for (const event of events) {
    if(event.type!=='user/message')continue
    const message=event.data as Message
    if(nativeOwnerRequest(message)&&intakeKeys(scope,message).requestKey===request)candidates.push(message)
  }
  const message=candidates[0]
  if(candidates.length!==1||!message||message.content.some(part=>part.type!=='text'))stale()
  const command=parseOrcCommand(message.content.flatMap(part=>part.type==='text'?[part.text]:[]).join('\n'))
  if(!command||command.legacyOptions)stale()
  return {identity:intakeKeys(scope,message),snapshot:captureOrcHandoff(events,message.id,command,[],message)}
}

// This handler is attached only to the authenticated, source-bound local panel.
// The HTTP server, ordinary chat and model tools have no answer endpoint.
export function createQuestionResponder(options:Options) {
  const pending=new Set<string>()
  return async (agent:Agent,service:Service,scope:string,raw:unknown,signal:AbortSignal)=>{
    const parsed=answerInput.safeParse(raw)
    if(!parsed.success)throw new OrchError('PAYLOAD_SCHEMA_INVALID','请在原问题下填写简短答案。')
    const {request_key:request,question_id:id,answer}=parsed.data
    const actor=options.operator, db=service.orchestra.db
    const binding=options.bindingFor(agent)
    if(!binding||binding.identity!==scope||pending.has(request))stale()
    const check=(tx:Tx)=>{
      signal.throwIfAborted()
      const live=options.bindingFor(agent)
      if(!live||live.identity!==scope||live.sessionId!==binding.sessionId||live.workspaceId!==binding.workspaceId)stale()
      const q=activeQuestion(tx,request,actor,scope)
      if(!q||q.question.id!==id)stale()
      const source=original(agent,scope,request)
      const saved=intakeReceipt(tx,source.identity,actor)
      if(!saved||saved.snapshot!==q.snapshot||source.identity.inputHash!==q.hash
        ||source.snapshot.snapshot_sha256!==saved.snapshot)stale()
      return source
    }
    const {identity,snapshot}=check(makeTx(db.raw))
    if(!options.handoff)throw new OrchError('SERVICE_UNAVAILABLE','暂时无法处理补充，问题已保留。')
    const handoff=options.handoff
    pending.add(request)
    try {
      await options.assertNewIntakeAllowed?.()
      await options.assertCommandAvailable?.(binding,agent,'orc',signal)
      const planning=service.planningForSource?.(scope)??service.planning
      const budget=planning.capturePlanningBudget()
      const deadline=openPlanningBudget(budget.request,signal)
      const current=()=>{deadline.signal.throwIfAborted();check(makeTx(db.raw))}
      try {
        current()
        const supplement={message_id:'answer_'+id,text:answer}
        const {snapshot_sha256:prior,...base}=snapshot
        const amended={...base,plan_only:true,panel_answer:supplement}
        const revised={...amended,snapshot_sha256:sha256Hex(canonicalJson(amended))}
        return await withPlanningEvidence({entry:'orc',source_scope:scope,request_key:request},
          payload=>withTx(db,tx=>appendEvent(tx,{type:PLANNING_EVIDENCE_EVENT,payload})),async()=>{
          const reply=await deadline.run(s=>handoff(revised,agent,s,current,budget))
          current()
          if(reply.kind==='clarify') {
            throw new OrchError('CONFIRMATION_REQUIRED',issuePrompt(reply)??'请补全原要求，保留这条答案。')
          }
          const contract=reply.request.requirements_contract,h=contract.handoff
          if(!h||h.snapshot_sha256!==revised.snapshot_sha256||h.command_message_id!==snapshot.current.message_id
            ||contract.start_policy!=='plan_only'||reply.materialRefs?.length
            ||h.panel_answer?.message_id!==supplement.message_id||h.panel_answer.sha256!==sha256Hex(answer)
            ||!contract.sources.some(s=>s.message_id===supplement.message_id&&s.text===answer)
            ||!contract.sources.some(s=>s.message_id===snapshot.current.message_id&&s.text===snapshot.current.text))stale()
          // Only the plan stores the answer. Commit its digest with the original
          // receipt, in the same transaction as the plan. No launch or approval.
          function consumeAnswer(tx:Tx) {
            deadline.signal.throwIfAborted()
            check(tx)
            if(tx.run("UPDATE chat_planning_progress SET stage='planning',updated_ms=? WHERE request_key=? AND stage='blocked' AND plan_id IS NULL AND run_id IS NULL",
              [Date.now(),request]).changes!==1)stale()
            appendEvent(tx,{type:'chat.question_answered',idempotencyKey:'orc:answered:'+request,
              payload:{request_key:request,question_id:id,prior,snapshot:revised.snapshot_sha256,digest:sha256Hex(answer)}})
          }
          const {view}=await deadline.run(s=>planning.proposeFromChat(reply.request,actor,new Date().toISOString(),
            {...identity,signal:s,assertCurrent:current,planningBudget:budget,consumeAnswer}))
          return {plan_id:view.plan_id}
        })
      } finally {deadline.close()}
    } finally {pending.delete(request)}
  }
}
