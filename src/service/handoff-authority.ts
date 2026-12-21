import { canonicalJson, hmacSha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { ReviewTarget } from '../core/handoff-supervision.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ReadTx } from './queries/read-tx.ts'

export type Owner={secret:string;actor:string}
export type Auth=Owner&{sources:(tx:ReadTx)=>Map<string,string>;guard:(tx:ReadTx)=>void}
export const root='orchestra.handoff.v1.'
export const refuse=()=>new OrchError('FORBIDDEN','当前来源或任务未获授权。')
export const stale=()=>new OrchError('STALE_GENERATION','证据、审批状态或授权已变化，请刷新核对。')
export const sign=(a:Owner,value:unknown)=>hmacSha256Hex(a.secret,canonicalJson([root,a.actor,value]))

// Separate from workflow decisions. Only attest to signed reads, never to adoption or acceptance.
export function load<T>(tx:ReadTx,a:Owner,key:string):T|undefined {
  const row=tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[key])
  if(!row)return
  const {body,signature}=JSON.parse(row.value)
  if(sign(a,[key,body])!==signature)throw stale()
  return body
}
export function store(tx:Tx,a:Owner,key:string,body:unknown,at:number){
  tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
    [key,JSON.stringify({body,signature:sign(a,[key,body])}),new Date(at).toISOString()])
}
export function authorize(tx:ReadTx,sources:Map<string,string>,t:ReviewTarget,active:boolean){
  const source=sources.get(t.source)
  if(!source)throw refuse()
  const row=tx.get<{title:string;current_run_id:string;status:string;cancel_requested_at:string|null}>(
    'SELECT t.title,t.current_run_id,r.status,r.cancel_requested_at FROM local_task_sources s JOIN tasks t USING(task_id) '+
    'JOIN runs r ON r.task_id=t.task_id WHERE s.source_scope=? AND t.task_id=? AND r.run_id=?',[source,t.task,t.run])
  if(!row)throw refuse()
  if(active&&(row.current_run_id!==t.run||row.cancel_requested_at||row.status!=='running'))throw stale()
  return {source,title:row.title.slice(0,240)}
}
