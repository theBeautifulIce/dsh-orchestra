import { hmacSha256Hex } from '../../core/canonical.ts'
import type { ReturnDigest } from '../../core/run-trace.ts'
import type { ReadTx } from './read-tx.ts'

export type TraceIdentity = {secret:string; actor?:string; source?:string}
type Event = {seq:number; event_id:string; type:string; occurred_at:string; node_run_id:string|null}
type Step = {id:string; step:number; title:string; actor:string}

/** A bookmark is not a credential. Bind it to the authorized snapshot and re-read
 * only run events. No event bodies, file names or user queries enter storage. */
export function returnDigest(tx:ReadTx, identity:TraceIdentity, task:string, run:string, since:string|undefined,
  describe:(id:string)=>Step|undefined):ReturnDigest {
  const {secret,actor,source}=identity
  const scope=hmacSha256Hex(secret,JSON.stringify(['trace-position/1',actor,source,task,run]))
  const token=(seq:number,id:string)=>seq+'.'+hmacSha256Hex(secret,JSON.stringify([scope,seq,id]))
  const last=tx.get<Event>('SELECT seq,event_id FROM events WHERE run_id=? ORDER BY seq DESC LIMIT 1',[run])
  const cursor=token(last?.seq??0,last?.event_id??'')
  const seq=since && /^(0|[1-9][0-9]{0,15})\.[0-9a-f]{64}$/.test(since) ? Number(since.split('.')[0]) : -1
  const anchor=Number.isSafeInteger(seq) && seq>0 && last && seq<=last.seq
    ? tx.get<Event>('SELECT event_id FROM events WHERE run_id=? AND seq=?',[run,seq]) : undefined
  const valid=seq===0 ? since===token(0,'') : !!anchor && since===token(seq,anchor.event_id)
  const start=valid?seq:0
  const counts=tx.get<Pick<ReturnDigest,'total'|'reviews'|'rework'|'outputs'>>(`SELECT count(*) AS total,
    count(*) FILTER(WHERE type GLOB 'decision.*' OR type GLOB 'approval.*') AS reviews,
    count(*) FILTER(WHERE type GLOB 'rework.*') AS rework,
    count(*) FILTER(WHERE type='artifact.registered') AS outputs FROM events WHERE run_id=? AND seq>?`,[run,start])!
  const events=tx.all<Event>('SELECT type,occurred_at,node_run_id FROM events WHERE run_id=? AND seq>? ORDER BY seq DESC LIMIT 3',[run,start])
  return {scope,cursor,...counts,state:!since?'first':!valid?'reset':counts.total?'changed':'current',
    recent:events.map(e=>({type:e.type,at:e.occurred_at,...(e.node_run_id?describe(e.node_run_id):undefined)}))}
}
