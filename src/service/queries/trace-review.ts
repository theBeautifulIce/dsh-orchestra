import { hmacSha256Hex } from '../../core/canonical.ts'
import type { AssignmentTransfer, DeliveryCheck, TraceRef } from '../../core/run-trace.ts'
import { brainJournal } from './brain-journal.ts'
import type { Receipt } from './verified-receipts.ts'

type Node = {node_run_id:string;node_type:string;attempt:number;status:string;action_generation:number;cancel_requested_at:string|null}
type Read = (id:string)=>Receipt[]

/** Only a matching signed event can add a brain handoff to the diagram.
 * A workflow gate, a policy fallback and an unanswered request are distinct. */
export function transferFor(n:Node, read:Read):AssignmentTransfer|undefined {
  if(n.node_type==='approval')return {kind:'workflow'}
  if(n.node_type!=='agent')return
  try {
    const journal=brainJournal()
    journal.observe(read(n.node_run_id),{usage_id:'',number:0,actor:'',step:''})
    const transfer=journal.lastTransfer(n.attempt)
    if(!transfer)return
    const {entry:last,via}=transfer
    return {kind:last.kind==='tool'?'tool':last.kind==='repair'?'repair':'inspection',
      summary:last.summary,basis:last.basis,resolution:last.resolution,at:last.at,via}
  }catch{return {kind:'unverified'}}
}

type Snapshot = {secret:string;scope:string;step:number;source:Node;nodes:Map<string,Node>;outputs:TraceRef[]
  downstream:TraceRef[]; impact:TraceRef[]; pending:(id:string)=>boolean; incomplete:boolean; active:boolean}

/** A locally followed handoff compares the exact files and direct execution
 * recipients on every read. Delivery is never an approval or proof of adoption. */
export function deliveryCheck(s:Snapshot, verify:(links:TraceRef[])=>void):DeliveryCheck|undefined {
  if(s.source.status!=='done'||!s.outputs.length||s.outputs.length>8)return
  const targets=[...new Map(s.downstream.filter(t=>s.nodes.get(t.id)?.node_type==='agent').map(t=>[t.id,t])).values()]
  if(!targets.length || targets.length>8)return
  const stamp=hmacSha256Hex(s.secret,JSON.stringify(['delivery-check/1',s.scope,s.step,s.source.node_run_id,s.source.attempt,
    s.outputs.map(r=>[r.file!.artifact_id,r.file!.sha256]),targets.map(t=>[t.id,t.attempt])]))
  const expected=new Set(s.outputs.map(r=>r.file!.artifact_id))
  const ids=new Set(targets.map(t=>t.id))
  const observed=s.impact.filter(t=>ids.has(t.id)&&t.evidence==='consumed'&&!t.revision&&t.file&&expected.has(t.file.artifact_id))
  const eligible=!s.source.cancel_requested_at&&!s.pending(s.source.node_run_id)&&
    !targets.some(t=>s.nodes.get(t.id)?.cancel_requested_at||s.pending(t.id))&&!s.incomplete&&!s.outputs.some(r=>r.file!.expired) &&
    !targets.some(t=>['cancelled','skipped','superseded','failed'].includes(t.status))
  if(eligible)verify(observed)
  const consumers=targets.map(t=>{
    const links=observed.filter(r=>r.id===t.id)
    const confirmed=eligible?new Set(links.filter(r=>r.delivery==='complete').map(r=>r.file!.artifact_id)).size:0
    return {id:t.id,step:t.step,actor:t.actor,title:t.title,confirmed,
      invalid:!eligible||links.some(r=>r.delivery==='unverified')}
  })
  const complete=consumers.every(c=>!c.invalid && c.confirmed===expected.size)
  const state=consumers.some(c=>c.invalid)?'uncertain':complete?'complete':s.active?'waiting':'ended'
  return {stamp,consumers,files:expected.size,state,can_follow:s.active&&eligible&&state==='waiting'}
}
