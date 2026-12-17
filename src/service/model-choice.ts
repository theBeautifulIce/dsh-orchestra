import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { modelChoiceInput, type ChoiceView, type ModelChoiceInput } from '../core/model-choice.ts'
import type { ModelAssignment, ModelProfile } from '../executor/model-routing.ts'
import { appendEvent, appendNodeRunEvent } from '../infra/db/ledger.ts'
import { withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { requestHashOf, runIdempotentCommand } from './commands/idempotency.ts'
import { loadNodeRun, type NodeRunRow } from './commands/lease.ts'
import { requireReviewOperator } from './delivery-review.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { localBoundSource } from './local-task-authority.ts'
import { modelOptions, verifyRoutePin } from './plan-model-options.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { verifiedReceipts } from './queries/verified-receipts.ts'
import { resolvePinnedNodeId } from './rework-extra-steps.ts'
import { reworkBlocksNode } from './rework-guards.ts'
import { readApprovedTaskPlanForRun } from './task-plan-snapshot.ts'

const event='executor.model_intent'
const locked=(reason:string):ChoiceView=>({state:'locked',reason})
const mismatch=():never=>{throw new OrchError('CONFIRMATION_MISMATCH','模型选择与批准版本不符，请重新核对')}
type Intent={attempt:number;generation:number;plan:string;ref:string;run:string;revision:number}
export type Profiles=readonly ModelProfile[] | ((tx:ReadTx)=>readonly ModelProfile[])

export function hasModelChoice(tx:Tx,id:string) {
  if(isProfileLedger(tx)){
    const node=loadNodeRun(tx,id)
    const pins=readApprovedTaskPlanForRun(tx,node.run_id)?.brief.assignment_stamp?.models
    if(pins?.some(pin=>pin.node_id===resolvePinnedNodeId(tx,id)))return true
  }
  return Boolean(tx.get('SELECT 1 FROM node_run_events WHERE node_run_id=? AND type=? LIMIT 1',[id,event])
    || tx.get('SELECT 1 FROM events WHERE node_run_id=? AND type=? LIMIT 1',[id,event]))
}

function saved(tx:ReadTx,secret:string,node:NodeRunRow):Intent|undefined{
  const mirror=tx.get<{seq:number;hash:string}>(`SELECT json_extract(payload_redacted,'$.node_event_seq') seq,
    json_extract(payload_redacted,'$.hash') hash FROM events WHERE run_id=? AND node_run_id=? AND type=? ORDER BY seq DESC LIMIT 1`,
    [node.run_id,node.node_run_id,event])
  if(!mirror&&!tx.get('SELECT 1 FROM node_run_events WHERE node_run_id=? AND type=? LIMIT 1',[node.node_run_id,event]))return
  const last=verifiedReceipts(tx,secret)(node.node_run_id).findLast(e=>e.type===event)
  if(!last||!mirror||last.seq!==mirror.seq||last.hash!==mirror.hash)return mismatch()
  const intent=JSON.parse(last.payload) as Intent
  if(intent.run!==node.run_id)return mismatch()
  return intent
}

function planRoute(tx:ReadTx,node:NodeRunRow,profiles:Profiles){
  if(!isProfileLedger(tx)||node.node_type!=='agent')return
  const plan=readApprovedTaskPlanForRun(tx,node.run_id)
  const pins=plan?.brief.assignment_stamp?.models
  if(!plan||!pins?.length)return
  const id=resolvePinnedNodeId(tx,node.node_run_id)
  const pin=pins.find(m=>m.node_id===id)
  if(!pin)return
  if(!plan.proposal.engine_contract)return mismatch()
  const scope=localBoundSource(tx,'plan',plan.plan_id)
  const step=plan.proposal.steps.find(s=>s.node_id===id)
  if(!scope||!step)return mismatch()
  const current=typeof profiles==='function'?profiles(tx):profiles
  verifyRoutePin(pin,modelOptions(tx,scope,plan.brief,current)(step))
  return {pin,plan:plan.content_hash}
}
function available(tx:ReadTx,n:NodeRunRow){
  return !n.fence_state && !!tx.get(`SELECT 1 FROM node_runs n JOIN runs r USING(run_id) JOIN tasks t USING(task_id)
    WHERE n.node_run_id=? AND n.run_id=? AND n.cancel_requested_at IS NULL AND n.replacement_node_run_id IS NULL
      AND r.cancel_requested_at IS NULL
      AND r.status='running' AND t.current_run_id=r.run_id AND t.operator_paused_at IS NULL`,[n.node_run_id,n.run_id])
    && !reworkBlocksNode(tx,n.node_run_id)
}
export function previewChoice(tx:ReadTx,secret:string,node:NodeRunRow,profiles:Profiles):ChoiceView{
  if(node.status!=='queued'||node.lease_id||!available(tx,node))return locked('此步骤已派发或不可调整。正在运行的执行保持原模型。')
  if(node.attempt!==1||node.parent_node_run_id||node.node_id!==resolvePinnedNodeId(tx,node.node_run_id)||
    tx.get('SELECT 1 FROM node_runs WHERE node_run_id=? AND origin_node_run_id IS NOT NULL',[node.node_run_id]))
    return locked('备选只适用于计划中的首次执行。重试与返工沿用批准范围。')
  const route=planRoute(tx,node,profiles)
  if(!route)return locked('此步骤没有可用的备选模型。可在新计划的「选择团队与分工」中预先指定。')
  const prior=saved(tx,secret,node)
  const {base,alternative}=route.pin
  if(prior&&(prior.generation!==node.action_generation||prior.attempt!==node.attempt||prior.plan!==route.plan||
    ![base.ref,alternative.ref].includes(prior.ref)))return mismatch()
  const current=prior?.ref??base.ref
  const next=current===base.ref?alternative.ref:base.ref
  const preview={run_id:node.run_id,node_run_id:node.node_run_id,expected_attempt:node.attempt,
    expected_action_generation:node.action_generation,ref:next}
  const preview_hash=sha256Hex(canonicalJson({route,preview,revision:node.revision,prior:prior??null}))
  return {state:'available',current,next,provider:base.provider,preview:{...preview,preview_hash}}
}

function recordIntent(tx:Tx,secret:string,n:NodeRunRow,intent:Intent,from:string,key:string){
  const record=appendNodeRunEvent(tx,secret,n.node_run_id,event,intent)
  appendEvent(tx,{type:event,runId:n.run_id,nodeRunId:n.node_run_id,idempotencyKey:key,
    payload:{node_event_seq:record.seq,hash:record.hash,from,to:intent.ref}})
}

export function chooseForStep(db:Db,secret:string,profiles:Profiles,input:ModelChoiceInput,actor:string,now:string){
  const body=modelChoiceInput.parse(input)
  return withTx(db,tx=>{
    requireReviewOperator(tx,secret,actor,body.run_id,true)
    const n=loadNodeRun(tx,body.node_run_id)
    if(n.run_id!==body.run_id)throw new OrchError('FORBIDDEN','执行不属于此运行')
    const receipt={operationId:body.operation_id,kind:event,now,requestHash:requestHashOf(event,{body,actor})}
    return runIdempotentCommand(tx,receipt,()=>{
      const view=previewChoice(tx,secret,n,profiles)
      if(view.state==='locked')throw new OrchError('STALE_GENERATION',view.reason)
      const {operation_id,action,confirmed,...preview}=body
      if(canonicalJson(preview)!==canonicalJson(view.preview))return mismatch()
      const route=planRoute(tx,n,profiles)
      if(!route)return mismatch()
      // A queued attempt may be unsigned only before its first receipt.
      const events=verifiedReceipts(tx,secret)(n.node_run_id)
      const intent:Intent={attempt:n.attempt,generation:n.action_generation,run:n.run_id,plan:route.plan,
        ref:view.next,revision:events.filter(e=>e.type===event).length+1}
      recordIntent(tx,secret,n,intent,view.current,'model:'+operation_id)
      return {run_id:n.run_id,node_run_id:n.node_run_id,selected:view.next,revision:intent.revision}
    }).result
  })
}

/** The only model selection route, including a pinned default without a manual switch. */
function selection(tx:ReadTx,secret:string,node:NodeRunRow,profiles:readonly ModelProfile[],base:ModelAssignment){
  const prior=saved(tx,secret,node)
  const intent=prior?.attempt===node.attempt?prior:undefined
  const route=planRoute(tx,node,profiles)
  if(!intent&&!route)return
  if(!route||route.pin.base.ref!==base.model_ref||!available(tx,node))return mismatch()
  if(intent&&(intent.plan!==route.plan||intent.generation+1!==node.action_generation))return mismatch()
  const {base:primary,alternative}=route.pin
  const chosen=!intent||intent.ref===primary.ref?primary:intent.ref===alternative.ref?alternative:mismatch()
  const assignment:ModelAssignment={model_ref:chosen.ref,provider:chosen.provider,model:chosen.model,
    complexity:base.complexity,settings_revision:route.pin.revision,requires_usage_receipt:true,
    reason:intent?'本次执行使用用户指定模型，已核对计划和供应商':'本次执行使用已批准的默认模型'}
  return {assignment,intent}
}

export function requestedModel(tx:ReadTx,secret:string,node:NodeRunRow,profiles:readonly ModelProfile[],base:ModelAssignment):ModelAssignment|undefined{
  const result=selection(tx,secret,node,profiles,base)
  if(result&&(node.status!=='dispatched'||!node.lease_id))return mismatch()
  return result?.assignment
}

/** Only the signed chat recovery transaction can renew an unspent choice.
 * The caller proves that the lease closed before spawn and enforces one requeue. */
export function recoverySelection(tx:ReadTx,secret:string,node:NodeRunRow,profiles:readonly ModelProfile[],base:ModelAssignment){
  if(node.status!=='blocked_pre'||node.lease_id||node.executor_session_id||node.executor_agent_id)return mismatch()
  const result=selection(tx,secret,node,profiles,base)
  const prior=result?.intent
  if(!prior)return {assignment:result?.assignment??base}
  const receipts=verifiedReceipts(tx,secret)(node.node_run_id)
  if(receipts.some(e=>['executor.model_selected','executor.model_confirmed','executor.model_used','model_assignment_requeued'].includes(e.type)))return mismatch()
  return {assignment:result.assignment,renew:(writer:Tx)=>{
    const renewed={...prior,generation:node.action_generation,revision:prior.revision+1,recovered_from:prior.generation}
    recordIntent(writer,secret,node,renewed,prior.ref,'model-recovery:'+node.node_run_id+':'+node.action_generation)
  }}
}
