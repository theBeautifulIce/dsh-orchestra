import { inPlanningPhase, planningMeasurement, withPlanningEvidence } from '../core/planning-evidence.ts'
import { appendNodeRunEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import { verifiedReceipts } from './queries/verified-receipts.ts'
import { OrchError } from '../core/errors.ts'

export function measureRepair(run:string,operation:string,call:()=>Promise<unknown>) {
  const scope='rework/'+run+'/'+operation
  return withPlanningEvidence({source_scope:scope,entry:'panel',request_key:operation},()=>{},async()=>{
    const value=await inPlanningPhase('rework',call)
    return {value,meter:planningMeasurement(scope)}
  })
}

type Record =
  | {kind:'inspection';id:string;verdict:'pass'|'request_changes';escalation:boolean}
  | {kind:'repair';id:string;plan_hash:string;approved?:boolean}
export function recordRepair(tx:Tx,secret:string,run:string,target:string,fact:Record,meter?:ReturnType<typeof planningMeasurement>){
  const node=tx.get<{attempt:number}>('SELECT attempt FROM node_runs WHERE run_id=? AND node_run_id=?',[run,target])
  if(!node)throw new OrchError('STALE_GENERATION','无法核对返工所对应的执行')
  verifiedReceipts(tx,secret)(target)
  appendNodeRunEvent(tx,secret,target,'rework.brain_review',{...fact,run,attempt:node.attempt,meter})
}
