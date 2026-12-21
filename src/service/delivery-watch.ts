import type { DeliveryCheck } from '../core/run-trace.ts'
import type { FollowGate, FollowRecord, ReviewTarget } from '../core/handoff-supervision.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { readRunTraceInTx } from './queries/run-trace.ts'
import { authorize, load, sign, stale, store, type Auth, type Owner } from './handoff-authority.ts'

const hour=3600000
const prefix=(a:Owner)=>'orchestra.watch.v1.'+sign(a,'owner')+'.'
const key=(a:Owner,decision:string)=>prefix(a)+sign(a,decision)
type Entry={
  id:string; target:ReviewTarget; title:string; opened:number; hours:1|24
  node:string; step:number; gate:FollowGate; binding:string; initial:DeliveryCheck; withdrawn?:number
  lock?:{stamp:string;at:number;after:Record<string,number>;revision:number}
}
type Card={decision_id:string;node_run_id:string;attempt:number;content_hash:string|null;expires_at:string|null}

function snapshot(tx:ReadTx,a:Owner,t:ReviewTarget,source:string,node:string,window?:{after:Record<string,number>;start:number;until:number}){
  const {data}=readRunTraceInTx({tx,as_of_seq:0},{run_id:t.run,node_run_id:node,map:'full'},undefined,
    {actor:a.actor,secret:a.secret,source},window)
  if(data.task_id!==t.task||data.current!==node||data.incomplete||!data.map||data.map.partial||!data.delivery)throw stale()
  return {graph:data.map,d:data.delivery,step:data.step}
}

// Only a common, still open workflow gate between this producer and every reader.
// Direct edges to each reader are required. A checklist or inferred ordering does not qualify.
function candidates(tx:ReadTx,a:Owner,t:ReviewTarget,source:string,node:string){
  const {graph,d,step}=snapshot(tx,a,t,source,node)
  const gates:FollowGate[]=[],bindings=new Map<string,string>()
  if(!d.can_follow||d.consumers.some(c=>c.confirmed))return {gates,d,step,bindings}
  const cards=tx.all<Card>(`SELECT d.decision_id,n.node_run_id,n.attempt,d.content_hash,d.expires_at FROM decisions d
    JOIN node_runs n ON n.blocked_decision_id=d.decision_id AND n.node_run_id=d.node_run_id AND n.run_id=d.run_id
    WHERE d.run_id=? AND d.kind='pre_execution' AND d.approver='human' AND d.status IN ('pending','acknowledged','blocked_for_human')
    AND n.node_type='approval' AND n.status='blocked_pre' AND n.replacement_node_run_id IS NULL AND n.cancel_requested_at IS NULL`,[t.run])
  const next=new Map<number,Set<number>>()
  for(const [from,to] of graph.edges){
    if(!next.has(from))next.set(from,new Set())
    next.get(from)!.add(to)
  }
  const reachable=new Set([step])
  for(const from of reachable)for(const to of next.get(from)??[])reachable.add(to)
  for(const card of cards){
    const n=graph.steps.findIndex(s=>s.id===card.node_run_id)+1
    if(!reachable.has(n)||!d.consumers.every(c=>next.get(n)?.has(c.step)))continue
    if(card.expires_at&&!(Date.parse(card.expires_at)>Date.now()))continue
    const id=card.decision_id
    if(!card.content_hash||!/^[a-f0-9]{64}$/u.test(card.content_hash))continue
    bindings.set(id,sign(a,[source,card,graph.edges]))
    const prior=load<Entry>(tx,a,key(a,id))
    if(prior&&!prior.withdrawn)continue
    gates.push({id,expires:card.expires_at?Date.parse(card.expires_at):null,step:n,title:graph.steps[n-1]!.title,token:sign(a,[t,node,bindings.get(id),d.stamp,d.consumers,prior?.id??null])})
  }
  return {gates,d,step,bindings}
}
export function futureGates(tx:ReadTx,a:Owner,t:ReviewTarget,source:string,node:string){
  try{return candidates(tx,a,t,source,node).gates}catch{return []}
}

function record(tx:Tx,a:Owner,e:Entry,at:number,action:string){
  store(tx,a,key(a,e.gate.id),e,at)
  appendEvent(tx,{type:'handoff.watch_'+action,runId:e.target.run,nodeRunId:e.node,decisionId:e.gate.id,
    payload:{watch:e.id,step:e.step,gate:e.gate.step,hours:e.hours}})
  return {id:e.id}
}
export function schedule(tx:Tx,a:Auth,t:ReviewTarget,node:string,token:string,hours:1|24,at:number){
  const {source,title}=authorize(tx,a.sources(tx),t,true)
  const {gates,d,step,bindings}=candidates(tx,a,t,source,node)
  const gate=gates.find(g=>g.token===token)
  if(!gate)throw stale()
  const id=sign(a,[token,hours,at])
  const prior=load<Entry>(tx,a,key(a,gate.id))
  if(prior)store(tx,a,prefix(a)+'history.'+prior.id,prior,at)
  return record(tx,a,{id,target:t,title,opened:at,hours,node,step,gate,binding:bindings.get(gate.id)!,initial:d},at,'scheduled')
}

function bound(tx:ReadTx,a:Owner,e:Entry,source:string,graph:ReturnType<typeof snapshot>['graph']){
  const card=tx.get<Card>(`SELECT d.decision_id,n.node_run_id,n.attempt,d.content_hash,d.expires_at FROM decisions d
    JOIN node_runs n ON n.node_run_id=d.node_run_id AND n.run_id=d.run_id WHERE d.decision_id=? AND d.run_id=?
    AND d.kind='pre_execution' AND d.approver='human' AND n.node_type='approval'
    AND n.replacement_node_run_id IS NULL AND n.cancel_requested_at IS NULL`,[e.gate.id,e.target.run])
  return card&&sign(a,[source,card,graph.edges])===e.binding&&card
}

// Same transaction as the human decision. Missing/inconsistent evidence leaves
// the watch unarmed. Never block approval or attach it to a later decision.
export function armWatch(tx:Tx,a:Owner,decision:string,run:string,gate:string,revision:number){
  const k=key(a,decision)
  let e:Entry|undefined
  const at=Date.now()
  try{
    e=load<Entry>(tx,a,k)
    if(!e||e.gate.id!==decision||e.target.run!==run||e.withdrawn||e.lock||at<e.opened||at>=e.opened+7*24*hour)return
    const source=tx.get<{source_scope:string}>('SELECT source_scope FROM local_task_sources WHERE task_id=?',[e.target.task])?.source_scope
    if(!source)return
    authorize(tx,new Map([[e.target.source,source]]),e.target,true)
    const {d,graph}=snapshot(tx,a,e.target,source,e.node)
    const card=bound(tx,a,e,source,graph)
    if(!card||card.expires_at&&!(Date.parse(card.expires_at)>at))return
    if(graph.steps[e.gate.step-1]?.id!==gate||d.stamp!==e.initial.stamp||!d.can_follow||d.consumers.some(c=>c.confirmed))return
    const after=Object.fromEntries(d.consumers.map(c=>[c.id,tx.get<{n:number}>(
      'SELECT COALESCE(MAX(seq),0) n FROM node_run_events WHERE node_run_id=?',[c.id])!.n]))
    e.lock={stamp:d.stamp,at,after,revision}
  }catch{return}
  record(tx,a,e,at,'started')
}

function project(tx:ReadTx,a:Auth,sources:Map<string,string>,e:Entry,at:number):FollowRecord{
  const {target,node,gate,initial,lock,hours,step,title,id,opened}=e
  const {source}=authorize(tx,sources,target,false)
  const until=lock?lock.at+hours*hour:Math.min(gate.expires??Infinity,opened+7*24*hour)
  const base={target,node,gate,step,title,id,opened,hours,until,started:lock?.at,files:initial.files,consumers:initial.consumers}
  if(e.withdrawn)return {...base,state:'withdrawn'}
  const invalid:FollowRecord={...base,state:'invalid'}
  if(at<opened||lock&&at<lock.at)return invalid
  try{
    const active=tx.get<{status:string}>(`SELECT r.status FROM runs r JOIN tasks t ON t.current_run_id=r.run_id
      WHERE r.run_id=? AND r.cancel_requested_at IS NULL`,[target.run])
    if(!active||!['running','succeeded'].includes(active.status))return invalid
    if(!lock){
      if(at>=until)return {...base,state:'expired'}
      const open=tx.get(`SELECT 1 FROM decisions d JOIN node_runs n ON n.node_run_id=d.node_run_id AND n.run_id=d.run_id
        WHERE d.run_id=? AND d.decision_id=? AND n.blocked_decision_id=d.decision_id AND n.status='blocked_pre'
        AND d.status IN ('pending','acknowledged','blocked_for_human') AND (d.expires_at IS NULL OR julianday(d.expires_at)>julianday(?))`,
        [target.run,gate.id,new Date(at).toISOString()])
      const {graph,d}=snapshot(tx,a,target,source,node)
      if(!open||!bound(tx,a,e,source,graph)||!d.can_follow||d.stamp!==initial.stamp)return invalid
      return {...base,state:'scheduled'}
    }
    const decision=tx.get<{node_run_id:string}>(`SELECT node_run_id FROM decisions d WHERE decision_id=? AND run_id=?
      AND revision=? AND status='resolved' AND closed_reason='approved' AND resolved_by=?
      AND NOT EXISTS (SELECT 1 FROM decisions d2 WHERE d2.node_run_id=d.node_run_id AND d2.kind='pre_execution' AND d2.rowid>d.rowid)`,
      [gate.id,target.run,lock.revision,a.actor])
    if(!decision)return invalid
    const {graph,d}=snapshot(tx,a,target,source,node,{after:lock.after,start:lock.at,until:Math.min(until,at+1)})
    if(!bound(tx,a,e,source,graph)||d.stamp!==lock.stamp||graph.steps[gate.step-1]?.id!==decision.node_run_id||d.state==='uncertain')return invalid
    return {...base,consumers:d.consumers,state:d.state==='complete'?'complete':at>=until?'expired':d.state==='ended'?'invalid':'waiting'}
  }catch{return invalid}
}
export function revoke(tx:Tx,a:Auth,t:ReviewTarget,gate:string,id:string,at:number){
  const e=load<Entry>(tx,a,key(a,gate))
  if(!e||e.id!==id||e.gate.id!==gate||sign(a,e.target)!==sign(a,t)||
     !['scheduled','waiting'].includes(project(tx,a,a.sources(tx),e,at).state))throw stale()
  return record(tx,a,{...e,withdrawn:at},at,'withdrawn')
}
export function watches(tx:ReadTx,a:Auth,t:ReviewTarget|undefined,page:number,at:number){
  const sources=a.sources(tx)
  if(t)authorize(tx,sources,t,false)
  const keys=tx.all<{key:string}>(`SELECT key FROM service_meta WHERE key GLOB ?
    AND json_extract(value,'$.body.target.source') IN (SELECT value FROM json_each(?))
    AND (? IS NULL OR (json_extract(value,'$.body.target.task')=? AND json_extract(value,'$.body.target.run')=? AND json_extract(value,'$.body.target.source')=?))
    ORDER BY updated_at DESC,key LIMIT 4 OFFSET ?`,
    [prefix(a)+'*',JSON.stringify([...sources.keys()]),t?.task??null,t?.task??null,t?.run??null,t?.source??null,(page-1)*3])
  return {more:keys.length>3,items:keys.slice(0,3).map(({key})=>project(tx,a,sources,load<Entry>(tx,a,key)!,at))}
}
