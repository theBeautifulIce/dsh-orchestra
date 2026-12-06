import { z } from 'zod'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { ExecutionPermissionMode, NativeReviewReceipt, NativeToolEffect, RoleHumanReceipt } from '../core/execution-permissions.ts'
import type { NativeExecutionPolicy } from './dsh-execution-capabilities.ts'
import type { RoleJob } from './fixed-role-runtime.ts'

const name=z.string().min(1).max(256)
const request=z.strictObject({stage:z.enum(['review','consume']),callId:name,tool:name,args:z.unknown(),host:z.enum(['allow','ask','deny'])})
type Verdict=Pick<NativeReviewReceipt,'decision'|'actor'|'reason_code'|'model'|'model_reason_hash'>
export type RoleCallContext={session:string;instruction:string;signal:AbortSignal;live:()=>void}
type Inputs={
  job:RoleJob
  policy:(tool:string,args:unknown)=>{policy:NativeExecutionPolicy;effect:NativeToolEffect;mode:ExecutionPermissionMode}
  brain:(input:{tool:string;args:unknown;instruction:string;policy:NativeExecutionPolicy;effect:NativeToolEffect},signal:AbortSignal,live:()=>void)=>Promise<Verdict>
  record:(receipt:NativeReviewReceipt)=>void
  human:(receipt:NativeReviewReceipt,mode:'brain'|'user',args:unknown,signal:AbortSignal)=>Promise<boolean>
  recordHuman:(receipt:RoleHumanReceipt)=>void
  sourceSession:string
}

// All state belongs to one authenticated connection and one job. A decision
// can be consumed once, with the same arguments and current source policy.
export function createRoleCallReviewer(input:Inputs) {
  const calls=new Map<string,{hash:string;ready:boolean}>()
  return async(raw:unknown,context:RoleCallContext)=>{
    const req=request.parse(raw)
    if(!Object.hasOwn(req,'args')||canonicalJson(req.args).length>128*1024)throw new OrchError('FORBIDDEN','无效的角色工具参数')
    const current=()=>{
      context.live();context.signal.throwIfAborted()
      const {policy,mode,effect}=input.policy(req.tool,req.args)
      const policyHash=sha256Hex(canonicalJson({policy,mode}))
      const argsHash=sha256Hex(canonicalJson(req.args))
      return {policy,mode,effect,policyHash,argsHash,hash:sha256Hex(canonicalJson([context.session,req.tool,req.host,argsHash,policyHash]))}
    }
    const initial=current()
    const live=()=>{if(current().hash!==initial.hash)throw new OrchError('FORBIDDEN','工具授权或参数已变更')}
    const entry=calls.get(req.callId)
    if(req.stage==='consume'){
      if(!entry?.ready||entry.hash!==initial.hash)throw new OrchError('FORBIDDEN','调用没有可用的一次性许可')
      entry.ready=false
      return true
    }
    if(entry||calls.size>=2048)throw new OrchError('OPERATION_ID_CONFLICT','重复或过多的工具调用')
    const ticket={hash:initial.hash,ready:false}
    calls.set(req.callId,ticket)
    const {policy,mode,effect}=initial
    if(mode==='user'||mode==='brain'){
      const stop=new AbortController()
      const signal=AbortSignal.any([context.signal,stop.signal])
      const timer=setInterval(()=>{try{live()}catch{stop.abort()}},1000)
      timer.unref()
      try{
        let verdict:Verdict
        if(req.host==='deny')verdict={decision:'deny',actor:'host',reason_code:'host_denied'}
        else if(mode==='user'||req.host==='ask')verdict={decision:'ask',actor:req.host==='ask'?'host':'policy',reason_code:req.host==='ask'?'host_requires_human':'user_mode_human'}
        else verdict=await input.brain({tool:req.tool,args:req.args,instruction:context.instruction,policy,effect},signal,live)
        live()
        const receipt:NativeReviewReceipt={node_run_id:input.job.node_run_id,attempt:input.job.attempt,action_generation:input.job.action_generation,
          executor_session_id:context.session,call_id:req.callId,tool:req.tool,arguments_hash:initial.argsHash,policy_hash:initial.policyHash,declared_effect:effect,...verdict}
        input.record(receipt)
        if(verdict.decision==='deny')return false
        if(verdict.decision==='ask'){
          const allowed=await input.human(receipt,mode,req.args,signal)
          live()
          input.recordHuman({...receipt,source_session_id:input.sourceSession,decision:allowed?'allow':'deny'})
          if(!allowed)return false
        }
      }finally{clearInterval(timer);stop.abort()}
    }
    live()
    ticket.ready=req.host!=='deny'
    return ticket.ready
  }
}
