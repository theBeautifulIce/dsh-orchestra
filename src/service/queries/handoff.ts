import { readFileManifest } from '../rework-manifest.ts'
import type { TraceRef, TraceFile } from '../../core/run-trace.ts'
import { inputChunk, inputEvent } from '../input-receipt.ts'
import { resolved } from '../rework-guards.ts'
import type { ReadTx } from './read-tx.ts'
import { verifiedReceipts, type Receipt } from './verified-receipts.ts'

export type ReceiptWindow={after:Record<string,number>;start:number;until:number}
type Consumer={run_id:string; node_run_id:string; attempt:number; action_generation:number}

export function pendingHandoffs(tx:ReadTx, n:Consumer) {
  return tx.get<{n:number}>(`SELECT COUNT(*) AS n FROM rework_requests r WHERE r.run_id=? AND r.status NOT IN ${resolved}
    AND (? IN (r.target_node_run_id,r.new_node_run_id,r.requester_node_run_id) OR EXISTS
      (SELECT 1 FROM rework_impacts i WHERE i.request_id=r.request_id AND i.node_run_id=? AND i.released_at IS NULL))`,
    [n.run_id,n.node_run_id,n.node_run_id])!.n
}

// Verify only the consumers visible on this page. Never join pieces across attempts,
// generations, artifacts or upstream versions, even when file names coincide.
export function handoffReceipts(tx:ReadTx,secret:string,links:TraceRef[],selected:Consumer,byId:Map<string,Consumer>,
  read=verifiedReceipts(tx,secret),window?:ReceiptWindow) {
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
      if(window&&(!Object.hasOwn(window.after,id)||e.seq<=window.after[id]!||!Number.isSafeInteger(p?.served_at)||
        p.served_at<window.start||p.served_at>=window.until))continue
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

// Revision originals are a separate, frozen grant. Showing them must not change
// the dependency graph used by dispatch or make a removed attachment accessible.
export function revisionHandoffs(tx:ReadTx, selected:Consumer, files:Map<string,{source:string;file:TraceFile}>) {
  type Pair={old_node_run_id:string;new_node_run_id:string;source_artifact_id:string;source_artifact_hash:string;
    file_manifest_json:string|null;matched:number}
  const pairs=tx.all<Pair>(`SELECT a.old_node_run_id,a.new_node_run_id,a.source_artifact_id,a.source_artifact_hash,a.file_manifest_json,
    v.run_id=? AND v.run_id=u.run_id AND v.node_id=u.node_id AND v.origin_node_run_id=u.node_run_id
      AND u.replacement_node_run_id=v.node_run_id AND v.attempt=u.attempt+1 AND r.run_id=v.run_id AS matched
    FROM rework_attempts a JOIN rework_requests r ON r.request_id=a.request_id
    JOIN node_runs u ON u.node_run_id=a.old_node_run_id JOIN node_runs v ON v.node_run_id=a.new_node_run_id
    WHERE a.old_node_run_id=? OR a.new_node_run_id=? LIMIT 3`,[selected.run_id,selected.node_run_id,selected.node_run_id])
  const links:{source:string;target:string;file:TraceFile;revision:'revise'|'keep'}[]=[]
  let incomplete=false
  for(const pair of pairs){
    const source=pair.old_node_run_id, target=pair.new_node_run_id
    const original=files.get(pair.source_artifact_id)
    if(!pair.matched||!original||original.source!==source||original.file.sha256!==pair.source_artifact_hash){incomplete=true;continue}
    try{
      const manifest=readFileManifest(pair.file_manifest_json)
      if(!manifest){links.push({source,target,file:original.file,revision:'revise'});continue}
      if(!manifest.originals.some(e=>e.action==='revise'&&e.artifact_id===pair.source_artifact_id&&e.sha256===pair.source_artifact_hash)
        || new Set(manifest.originals.map(e=>e.artifact_id)).size!==manifest.originals.length){incomplete=true;continue}
      for(const file of manifest.originals){
        if(file.action==='remove')continue
        const found=files.get(file.artifact_id)
        if(found?.source!==source||found.file.sha256!==file.sha256||found.file.file_name!==file.file_name){incomplete=true;continue}
        links.push({source,target,file:found.file,revision:file.action})
      }
    }catch{incomplete=true}
  }
  return {links,incomplete}
}
