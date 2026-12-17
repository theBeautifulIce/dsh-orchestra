import { inPlanningPhase, planningMeasurement, withPlanningEvidence } from '../core/planning-evidence.ts'
import { appendNodeRunEvent } from '../infra/db/ledger.ts'
import { withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { requireExecutionReceipts } from './queries/verified-receipts.ts'
import { OrchError } from '../core/errors.ts'

/** The model may already have billed an answer rejected by validation or CAS.
 * A failed call has no decision, no approval and no reusable command receipt. */
export function repairObservation(db:Db,secret:string,operation:string,kind:'inspection'|'repair') {
  let failed: (() => void) | undefined
  async function measure(run:string,target:string,call:()=>Promise<unknown>) {
    const scope='rework/'+run+'/'+operation
    return withPlanningEvidence({source_scope:scope,entry:'panel',request_key:operation},()=>{},async()=>{
      try {
        const value=await inPlanningPhase('rework',call)
        return {value,meter:planningMeasurement(scope)}
      } finally {
        const meter=planningMeasurement(scope)
        if(meter) failed=()=>withTx(db,tx=>recordRepair(tx,secret,run,target,{kind,failed:true},meter))
      }
    })
  }
  return {measure,recordFailure:()=>failed?.()}
}

type Record =
  | {kind:'inspection'|'repair';failed:true}
  | {kind:'inspection';id:string;verdict:'pass'|'request_changes';escalation:boolean}
  | {kind:'repair';id:string;plan_hash:string;approved?:boolean}
export function recordRepair(tx:Tx,secret:string,run:string,target:string,fact:Record,meter?:ReturnType<typeof planningMeasurement>){
  const node=tx.get<{attempt:number}>('SELECT attempt FROM node_runs WHERE run_id=? AND node_run_id=?',[run,target])
  if(!node)throw new OrchError('STALE_GENERATION','无法核对返工所对应的执行')
  requireExecutionReceipts(tx,secret,target)
  appendNodeRunEvent(tx,secret,target,'rework.brain_review',{...fact,run,attempt:node.attempt,meter})
}
