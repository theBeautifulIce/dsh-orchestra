import { fixedRoleForNode } from './fixed-role-attempt.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { NATIVE_REVIEW_EVENT, TOOL_SCOPE_EVENT, type ToolScopeReceipt, type NativeReviewReceipt, type RoleHumanReceipt } from '../core/execution-permissions.ts'
import { appendEvent, appendNodeRunEvent, chainIsIntact, readChain, readChainHead } from '../infra/db/ledger.ts'
import { withTx, type Db } from '../infra/sqlite/driver.ts'

/** An observed host-hook decision, not a workflow approval or replayable grant. */
export function recordNativeReview(db:Db,secret:string,receipt:NativeReviewReceipt,now=new Date().toISOString()):void {
  withTx(db,tx=>{
    const node = currentAttempt(tx,db,secret,receipt,now)
    if(receipt.decision==='allow'&&(receipt.actor!=='brain'||receipt.declared_effect!=='read'||receipt.reason_code!=='brain_read_confirmed'||receipt.model?.completed!==true))
      throw new OrchError('FORBIDDEN','主脑审核不得扩大工具授权')
    const key='native-review:'+sha256Hex(canonicalJson([receipt.node_run_id,receipt.attempt,receipt.action_generation,receipt.executor_session_id,receipt.call_id]))
    if(tx.get('SELECT 1 FROM events WHERE idempotency_key=?',[key]))throw new OrchError('OPERATION_ID_CONFLICT','此工具审核已经登记，不重放授权')
    const payload={...receipt,run_id:node.run_id,task_id:node.task_id,...node.assignment}
    appendNodeRunEvent(tx,secret,receipt.node_run_id,NATIVE_REVIEW_EVENT,payload)
    appendEvent(tx,{type:NATIVE_REVIEW_EVENT,runId:node.run_id,nodeRunId:receipt.node_run_id,idempotencyKey:key,payload})
  })
}

export function recordRoleHumanDecision(db:Db, secret:string, receipt:RoleHumanReceipt) {
  withTx(db,tx=>{
    const node=currentAttempt(tx,db,secret,receipt,new Date().toISOString())
    const identity=sha256Hex(canonicalJson([receipt.node_run_id,receipt.attempt,receipt.action_generation,receipt.executor_session_id,receipt.call_id]))
    const prior=tx.get<{payload_redacted:string}>('SELECT payload_redacted FROM events WHERE idempotency_key=?',['native-review:'+identity])
    if(!prior)throw new OrchError('FORBIDDEN','未找到对应的逐次审核')
    const review=JSON.parse(prior.payload_redacted)
    if(review.decision!=='ask'||review.arguments_hash!==receipt.arguments_hash||review.policy_hash!==receipt.policy_hash||review.tool!==receipt.tool)
      throw new OrchError('CONFIRMATION_MISMATCH','人工裁决与原工具审核不符')
    const key='role-human:'+identity
    if(tx.get('SELECT 1 FROM events WHERE idempotency_key=?',[key]))throw new OrchError('OPERATION_ID_CONFLICT','本次人工裁决已经登记')
    const payload={...receipt,actor:'human',run_id:node.run_id,task_id:node.task_id,...node.assignment,
      ...(typeof review.declared_effect==='string'&&{declared_effect:review.declared_effect})}
    appendNodeRunEvent(tx,secret,receipt.node_run_id,'approval.role_human',payload)
    appendEvent(tx,{type:'approval.role_human',runId:node.run_id,nodeRunId:receipt.node_run_id,idempotencyKey:key,payload})
  })
}

function currentAttempt(tx:import('../infra/sqlite/driver.ts').Tx, db:Db, secret:string, receipt:Pick<NativeReviewReceipt,'node_run_id'|'attempt'|'action_generation'|'executor_session_id'>,now:string){
    const node=tx.get<{run_id:string;task_id:string;attempt:number;action_generation:number;executor_session_id:string;executor_agent_id:string}>(`SELECT n.run_id,r.task_id,n.attempt,n.action_generation,n.executor_session_id,n.executor_agent_id
      FROM node_runs n JOIN runs r USING(run_id) WHERE n.node_run_id=? AND n.node_type='agent' AND n.status='started'
      AND n.owner_epoch=? AND n.lease_id IS NOT NULL AND n.fence_state IS NULL AND n.cancel_requested_at IS NULL AND n.replacement_node_run_id IS NULL
      AND julianday(n.lease_expires_at)>julianday(?) AND r.status='running' AND r.cancel_requested_at IS NULL
      AND n.node_run_id=(SELECT latest.node_run_id FROM node_runs latest WHERE latest.run_id=n.run_id AND latest.node_id=n.node_id
        ORDER BY latest.attempt DESC,latest.seq DESC LIMIT 1)`,[receipt.node_run_id,db.epoch,now])
    if (!node || node.attempt!==receipt.attempt || node.action_generation!==receipt.action_generation || node.executor_session_id!==receipt.executor_session_id || node.executor_agent_id!==receipt.executor_session_id)
      throw new OrchError('STALE_GENERATION','主脑审核不属于当前有效执行尝试')
    const chain=readChain(tx,receipt.node_run_id)
    if(!chainIsIntact(secret,chain,readChainHead(tx,receipt.node_run_id),true) || !chain.some(e=>{
      if(e.type!=='executor.model_confirmed')return false
      const v=JSON.parse(e.payload);return v.state==='confirmed' && v.attempt===node.attempt && v.action_generation===node.action_generation
    }))throw new OrchError('FORBIDDEN','主脑审核缺少可核验的执行链')
    // Only project identity from the signed scope of this attempt. Never take
    // the role from a reviewer, a worker's report, or the mutable directory.
    const assignment:{assigned_role?:string}={}
    for(const event of chain){
      if(event.type!==TOOL_SCOPE_EVENT)continue
      const scope=JSON.parse(event.payload)
      if(scope?.attempt===node.attempt&&scope.action_generation===node.action_generation
        &&scope.executor_session_id===node.executor_session_id&&typeof scope.assigned_role==='string')
        assignment.assigned_role=scope.assigned_role
    }
    return {...node,assignment}
}

export function recordToolScope(db:Db,secret:string,receipt:ToolScopeReceipt) {
  withTx(db,tx=>{
    const node=currentAttempt(tx,db,secret,receipt,new Date().toISOString())
    // Resolve the frozen version once for this tool set. Missing historical
    // metadata cannot create permission or block an otherwise valid receipt.
    const payload={...receipt} as ToolScopeReceipt & {assigned_role?:string}
    delete payload.assigned_role
    try {
      const role=fixedRoleForNode(tx,receipt.node_run_id)
      if(role)payload.assigned_role=role.name+' · v'+role.version
    } catch { /* Leave display metadata absent when its origin is not verifiable. */ }
    const entry=appendNodeRunEvent(tx,secret,receipt.node_run_id,TOOL_SCOPE_EVENT,payload)
    appendEvent(tx,{type:TOOL_SCOPE_EVENT,runId:node.run_id,nodeRunId:receipt.node_run_id,
      payload:{mode:receipt.mode,tool_count:receipt.tool_count,node_event_seq:entry.seq}})
  })
}
