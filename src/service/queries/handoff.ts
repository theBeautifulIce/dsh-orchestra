import type { TraceRef } from '../../core/run-trace.ts'
import { inputChunk, inputEvent } from '../input-receipt.ts'
import { resolved } from '../rework-guards.ts'
import type { ReadTx } from './read-tx.ts'
import { verifiedReceipts, type Receipt } from './verified-receipts.ts'

type Consumer={run_id:string; node_run_id:string; attempt:number; action_generation:number}

export function pendingHandoffs(tx:ReadTx, n:Consumer) {
  return tx.get<{n:number}>(`SELECT COUNT(*) AS n FROM rework_requests r WHERE r.run_id=? AND r.status NOT IN ${resolved}
    AND (? IN (r.target_node_run_id,r.new_node_run_id,r.requester_node_run_id) OR EXISTS
      (SELECT 1 FROM rework_impacts i WHERE i.request_id=r.request_id AND i.node_run_id=? AND i.released_at IS NULL))`,
    [n.run_id,n.node_run_id,n.node_run_id])!.n
}

// Verify only the consumers visible on this page. Never join pieces across attempts,
// generations, artifacts or upstream versions, even when file names coincide.
export function handoffReceipts(tx:ReadTx,secret:string,links:TraceRef[],selected:Consumer,byId:Map<string,Consumer>) {
  const read=verifiedReceipts(tx,secret)
  const cache=new Map<string,Receipt[]|null>()
  for(const link of links){
    if(!link.file || !['input','consumed'].includes(link.evidence))continue
    const target=link.evidence==='input'?selected:byId.get(link.id)!
    const source=link.evidence==='input'?link.id:selected.node_run_id
    const id=target.node_run_id
    if(!cache.has(id)){
      try{cache.set(id,read(id).filter(e=>e.type===inputEvent))}
      catch{cache.set(id,null)}
    }
    const events=cache.get(id)
    if(!events){link.delivery='unverified';continue}
    link.delivery='unknown'
    let length:number|undefined
    const chunks=new Set<number>()
    for(const e of events){
      const p=JSON.parse(e.payload)
      if(p?.v!==1 || p.run!==target.run_id || p.attempt!==target.attempt || p.action_generation!==target.action_generation
        || p.upstream!==source || p.artifact_id!==link.file.artifact_id || p.artifact_hash!==link.file.sha256)continue
      if(!Number.isSafeInteger(p.length)||p.length<0||!Number.isSafeInteger(p.offset)||p.offset<0
        || p.offset>p.length || p.end!==Math.min(p.length,p.offset+inputChunk)
        || (length!==undefined && length!==p.length)) {link.delivery='unverified';break}
      length=p.length
      if(p.offset%inputChunk===0 && (p.offset<p.length || p.length===0))chunks.add(p.offset)
    }
    if(length!==undefined && link.delivery!=='unverified')
      link.delivery=chunks.size===Math.max(1,Math.ceil(length/inputChunk))?'complete':'partial'
  }
}
