import { traceGroupSize, type RunWork, type TraceQuery, type WorkLane } from '../../core/run-trace.ts'
import type { ReadTx } from './read-tx.ts'

type WorkNode = {
  node_run_id:string; node_type:string; attempt:number; status:string; cancel_requested_at:string|null
}

/** Projection only, from the current attempts. The scheduler, never a queued
 * ledger status, is the source of a physical capacity wait. */
export function runQueue<T extends WorkNode>(tx:ReadTx, query:TraceQuery, ordered:T[],
  actor:(n:T)=>string, title:(n:T)=>string, waiting?: (id:string)=>boolean):RunWork|undefined {
  const lanes: Record<WorkLane,number[]> = { running:[],starting:[],capacity:[],role:[],pending:[] }
  const roles = new Set(tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='fixed_role_waits'")
    ? tx.all<{id:string}>(`SELECT n.node_run_id AS id FROM node_runs n JOIN fixed_role_waits w
        ON n.node_run_id=w.node_run_id AND n.attempt=w.attempt WHERE n.run_id=? AND n.status='queued'
        AND n.replacement_node_run_id IS NULL`,[query.run_id]).map(r=>r.id)
    : [])
  for(const [i,n] of ordered.entries()){
    if(n.node_type!=='agent'||n.cancel_requested_at)continue
    if(n.status==='started'||n.status==='verifying')lanes.running.push(i)
    else if(n.status==='leased'||n.status==='dispatched')lanes.starting.push(i)
    else if(n.status==='queued'){
      if(waiting?.(n.node_run_id))lanes.capacity.push(i)
      else if(roles.has(n.node_run_id))lanes.role.push(i)
      else lanes.pending.push(i)
    }
  }
  const keys=Object.keys(lanes) as WorkLane[]
  const first=keys.find(key=>lanes[key].length)
  if(!first)return
  const lane=query.lane??first
  const pages=Math.max(1,Math.ceil(lanes[lane].length/traceGroupSize))
  const page=Math.min(query.work_page??1,pages)
  return {
    counts:Object.fromEntries(keys.map(key=>[key,lanes[key].length])) as RunWork['counts'],
    lane, live:!!waiting, page,pages,
    items:lanes[lane].slice((page-1)*traceGroupSize,page*traceGroupSize).map(i=>{
      const n=ordered[i]!
      return {id:n.node_run_id,step:i+1,title:title(n),actor:actor(n),status:n.status}
    }),
  }
}
