import { z } from 'zod'
import { canonicalJson, hmacSha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { ReviewCase, ReviewGrant, ReviewProof, ReviewSnapshot, ReviewTarget } from '../core/handoff-supervision.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { requestHashOf, runIdempotentCommand, UUID_V7_RE } from './commands/idempotency.ts'
import { withReadTx, type ReadTx } from './queries/read-tx.ts'
import { readRunTraceInTx } from './queries/run-trace.ts'

const hash=z.string().regex(/^[a-f0-9]{64}$/u)
const id=z.string().min(1).max(256)
const target=z.strictObject({source:hash,task:id,run:id})
const change={operation_id:z.string().regex(UUID_V7_RE),confirm:z.literal(true)}
export const supervisionInput=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('read'),target:target.optional(),node:id.optional(),page:z.number().int().positive().max(100000).default(1),
    filter:z.enum(['all','pending','user','brain']).default('all')}),
  z.strictObject({action:z.literal('policy'),target:target.optional(),...change,version:hash,
    mode:z.enum(['manual','escalate','delegate','inherit']),days:z.union([z.literal(1),z.literal(7)])}),
  z.strictObject({action:z.literal('open'),target,...change,node:id,version:hash,proof:hash,previous:hash.optional()}),
  z.strictObject({action:z.literal('resolve'),target,...change,case_id:hash,result:z.enum(['approved','returned','withdrawn'])}),
])
type Input=z.infer<typeof supervisionInput>
type Auth={secret:string;actor:string;sources:(tx:ReadTx)=>Map<string,string>;guard:(tx:ReadTx)=>void}
const day=86400000
const root='orchestra.handoff.v1.'
const refuse=()=>new OrchError('FORBIDDEN','当前来源或任务未获授权。')
const stale=()=>new OrchError('STALE_GENERATION','证据、审批状态或授权已变化，请刷新核对。')
const sign=(a:Auth,value:unknown)=>hmacSha256Hex(a.secret,canonicalJson([root,a.actor,value]))

// Separate from workflow decisions. Only attest to signed reads, never to adoption or acceptance.
function load<T>(tx:ReadTx,a:Auth,key:string):T|undefined {
  const row=tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[key])
  if(!row)return
  const {body,signature}=JSON.parse(row.value)
  if(sign(a,[key,body])!==signature)throw stale()
  return body
}
function store(tx:Tx,a:Auth,key:string,body:unknown,at:number){
  tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
    [key,JSON.stringify({body,signature:sign(a,[key,body])}),new Date(at).toISOString()])
}
function policy(tx:ReadTx,a:Auth,t:ReviewTarget|undefined,at:number){
  const globalKey=root+'policy.global'
  const key=t?root+'policy.'+sign(a,[t.source,t.task]):globalKey
  const initial:ReviewGrant={mode:'manual',revision:0,at:0,until:0}
  const defaults=load<ReviewGrant[]>(tx,a,globalKey)??[]
  const global=defaults[0]??initial
  const history=t?load<ReviewGrant[]>(tx,a,key)??[]:defaults
  const policy=history[0]??(t?{...initial,mode:'inherit' as const}:initial)
  const inherited=policy.mode==='inherit'
  const grant=inherited?global:policy
  const effective:ReviewGrant=grant.at>at||grant.until&&grant.until<=at?{...grant,mode:'manual'}:grant
  const version=sign(a,[key,t??null,policy,effective])
  return {key,inherited,view:{policy,global,effective,version,history}}
}
function authorize(tx:ReadTx,sources:Map<string,string>,t:ReviewTarget,active:boolean){
  const source=sources.get(t.source)
  if(!source)throw refuse()
  const row=tx.get<{title:string;current_run_id:string;status:string;cancel_requested_at:string|null}>(
    'SELECT t.title,t.current_run_id,r.status,r.cancel_requested_at FROM local_task_sources s JOIN tasks t USING(task_id) '+
    'JOIN runs r ON r.task_id=t.task_id WHERE s.source_scope=? AND t.task_id=? AND r.run_id=?',[source,t.task,t.run])
  if(!row)throw refuse()
  if(active&&(row.current_run_id!==t.run||row.cancel_requested_at||row.status!=='running'))throw stale()
  return {source,title:row.title.slice(0,240)}
}
function proofFor(tx:ReadTx,a:Auth,t:ReviewTarget,node:string,source:string):ReviewProof {
  const {data}=readRunTraceInTx({tx,as_of_seq:0},{run_id:t.run,node_run_id:node},undefined,{secret:a.secret,actor:a.actor,source})
  const d=data.delivery
  if(data.task_id!==t.task||data.current!==node||data.incomplete||!d||d.state==='uncertain'||d.state==='ended')throw stale()
  const generation=[node,...d.consumers.map(c=>c.id)].map(id=>{
    const row=tx.get<{action_generation:number}>('SELECT action_generation FROM node_runs WHERE run_id=? AND node_run_id=? AND replacement_node_run_id IS NULL',[t.run,id])
    if(!row)throw stale()
    return row.action_generation
  })
  return {node,step:data.step,files:d.files,consumers:d.consumers,status:d.state,fingerprint:sign(a,[t,d,generation])}
}
const caseKey=(id:string)=>root+'case.'+id
function latest(tx:ReadTx,a:Auth,proof:ReviewProof){
  const id=load<string>(tx,a,root+'latest.'+proof.fingerprint)
  const c=load<ReviewCase>(tx,a,caseKey(id??proof.fingerprint))
  if(id&&(!c||c.id!==id||c.proof.fingerprint!==proof.fingerprint))throw stale()
  return c
}
function cases(tx:ReadTx,a:Auth,input:Extract<Input,{action:'read'}>,sources:Map<string,string>){
  const {target:t,filter,page}=input
  const keys=tx.all<{key:string}>(`WITH entries AS (
    SELECT key,updated_at,json_extract(value,'$.body') AS b FROM service_meta WHERE key GLOB 'orchestra.handoff.v1.case.*'
  ) SELECT key FROM entries
    WHERE json_extract(b,'$.target.source') IN (SELECT value FROM json_each(?))
    AND (? IS NULL OR (json_extract(b,'$.target.task')=? AND json_extract(b,'$.target.run')=? AND json_extract(b,'$.target.source')=?))
    AND (?='all' OR (?='pending' AND json_extract(b,'$.state')='pending')
      OR (json_extract(b,'$.handler')=? AND json_extract(b,'$.state') IN ('approved','returned')))
    ORDER BY updated_at DESC,key LIMIT 6 OFFSET ?`,
    [JSON.stringify([...sources.keys()]),t?.task??null,t?.task??null,t?.run??null,t?.source??null,filter,filter,filter,(page-1)*5])
  return {more:keys.length>5,cases:keys.slice(0,5).map(({key})=>{
    const c=load<ReviewCase>(tx,a,key)!
    authorize(tx,sources,c.target,false)
    return c
  })}
}
function record(tx:Tx,a:Auth,c:ReviewCase,at:number){
  store(tx,a,caseKey(c.id),c,at)
  const type=c.state==='pending'?c.reported?'reported':'requested':c.handler==='brain'?'delegated':'user_decided'
  appendEvent(tx,{type:'handoff.'+type,runId:c.target.run,nodeRunId:c.proof.node,
    payload:{case_id:c.id,status:c.state,revision:c.grant.revision,handler:c.handler}})
  return {id:c.id,state:c.state}
}
export function supervise(db:Db,a:Auth,input:Input){
  const t=input.target
  if(input.action==='read')return withReadTx(db,({tx}):ReviewSnapshot=>{
    a.guard(tx)
    const sources=a.sources(tx),at=Date.now()
    const scope=t&&authorize(tx,sources,t,!!input.node)
    const proof=t&&input.node&&scope?proofFor(tx,a,t,input.node,scope.source):undefined
    return {time:at,...policy(tx,a,t,at).view,...cases(tx,a,input,sources),
      ...(proof&&{proof,existing:latest(tx,a,proof)})}
  })
  return withTx(db,tx=>{
    a.guard(tx)
    const at=Date.now(),sources=a.sources(tx)
    const scope=t&&authorize(tx,sources,t,false)
    const kind='handoff.'+input.action
    const result=runIdempotentCommand(tx,{kind,operationId:input.operation_id,requestHash:requestHashOf(kind,{actor:a.actor,input}),
      localSourceScope:scope?.source,now:new Date(at).toISOString()},()=>{
      if(input.action==='resolve'){
        const c=load<ReviewCase>(tx,a,caseKey(input.case_id))
        if(!c||c.state!=='pending'||canonicalJson(c.target)!==canonicalJson(input.target))throw stale()
        if(input.result!=='withdrawn'){
          const {source}=authorize(tx,sources,input.target,true)
          if(at<c.opened||at>=c.until||proofFor(tx,a,c.target,c.proof.node,source).fingerprint!==c.proof.fingerprint||
             input.result==='approved'&&c.proof.status!=='complete')throw stale()
        }
        return record(tx,a,{...c,state:input.result,handler:'user',decided:at},at)
      }
      const {key,view,inherited}=policy(tx,a,t,at)
      if(view.version!==input.version||at<view.policy.at)throw stale()
      if(input.action==='policy'){
        if(!t&&input.mode==='inherit')throw refuse()
        if(t)authorize(tx,sources,t,true)
        const until=['manual','inherit'].includes(input.mode)?0:at+input.days*day
        const grant={mode:input.mode,at,until,revision:view.policy.revision+1}
        store(tx,a,key,[grant,...view.history.slice(0,19)],at)
        appendEvent(tx,{type:'handoff.policy',runId:t?.run,payload:grant})
        return grant
      }
      const {source,title}=authorize(tx,sources,input.target,true)
      const proof=proofFor(tx,a,input.target,input.node,source)
      const prior=latest(tx,a,proof)
      if(input.proof!==proof.fingerprint||input.previous!==prior?.id||prior&&prior.state!=='withdrawn')throw stale()
      const id=prior?sign(a,[proof.fingerprint,prior.id,'reopen']):proof.fingerprint
      if(load(tx,a,caseKey(id)))throw stale()
      if(prior)store(tx,a,root+'latest.'+proof.fingerprint,id,at)
      const grant=view.effective
      const delegated=grant.mode==='escalate'||grant.mode==='delegate'
      const partial=proof.consumers.some(c=>c.confirmed>0)
      const state=delegated&&proof.status==='complete'?'approved':grant.mode==='delegate'&&partial?'returned':'pending'
      const auto=state!=='pending'
      return record(tx,a,{target:input.target,title,proof,grant,inherited,id,...(prior&&{previous:prior.id}),opened:at,until:at+day,state,
        handler:auto?'brain':'user',reported:delegated&&!auto,...(auto&&{decided:at})},at)
    })
    a.guard(tx)
    return result
  })
}
