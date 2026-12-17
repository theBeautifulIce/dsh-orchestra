// Observations never authorize work. The separate in-memory route pin below
// belongs to this live request only; no persisted receipt is read as authority.
import { planningMeter } from './brain-usage.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { sha256Hex } from './canonical.ts'
import { OrchError } from './errors.ts'

export const PLANNING_EVIDENCE_EVENT = 'chat.planning_observation' as const
export type EvidencePhase = 'handoff'|'handoff_context'|'materials'|'requirements_preparation'|'workflow_generation'|'plan_generation'|'rework'|'standalone_workflow'|'unclassified'
type Scope = {source_scope:string;request_key:string|null;entry:'orc'|'panel'}
type RecordValue = Record<string,unknown>
type PlanningRoute = {provider:string;model:string;reasoningEffort?:string|null}
type Trace = {meter:ReturnType<typeof planningMeter>;route?:PlanningRoute;routePrepared?:boolean;identity:Scope;id:string;seq:number;failures:number;closed:boolean;sink:(record:RecordValue)=>void}
const local = new AsyncLocalStorage<{trace:Trace;phase:EvidencePhase}>()
function emit(trace:Trace,event:string,fields:RecordValue={}) {
  if(trace.closed)return
  try { trace.meter.observe(event,fields) } catch { trace.failures++ }
  try { trace.sink({ ...fields, ...trace.identity, version:1, trace_id:trace.id, ordinal:++trace.seq, event, at_ms:Date.now() }) }
  catch { trace.failures++ }
}
const allowedFinish = new Set(['stop','completed','max-tokens','length','error','blocked','cancelled','canceled','aborted','tool-calls','tool-use','parent','interrupt','user','max-steps','content-filter'])
export function evidenceFinish(value:unknown):string|null { return typeof value==='string' ? allowedFinish.has(value)?value:'other' : null }
function failure(error:unknown):RecordValue {
  if(error instanceof OrchError) {
    const b=error.details.boundary
    return {code:error.code,...(b==='maximum'||b==='inactivity'||b==='request'?{boundary:b}:{})}
  }
  return {code:'UNCLASSIFIED'}
}
export function evidenceHash(value:string):RecordValue { return {sha256:sha256Hex(value),bytes:Buffer.byteLength(value,'utf8')} }
export function evidenceRoute(value:{provider?:unknown;model?:unknown;reasoningEffort?:unknown;maxTokens?:unknown}|undefined):RecordValue|null {
  if(!value)return null
  const id=(v:unknown)=>typeof v==='string'&&v.length<=240&&!/[\x00-\x1f\x7f]/u.test(v)?v:null
  return {provider:id(value.provider),model:id(value.model),reasoning_effort:id(value.reasoningEffort),max_tokens:count(value.maxTokens)}
}
function count(value:unknown):number|null { return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null }
export function evidenceUsage(value:unknown):RecordValue|null {
  if(!value||typeof value!=='object')return null
  const v=value as RecordValue
  return Object.fromEntries(['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens'].map(k=>[k,count(v[k])]))
}
export async function withPlanningEvidence<T>(identity:Scope,sink:Trace['sink'],work:()=>Promise<T>):Promise<T> {
  const current=local.getStore()
  if(current&&!current.trace.closed&&current.trace.identity.source_scope===identity.source_scope
    &&current.trace.identity.request_key===identity.request_key&&current.trace.identity.entry===identity.entry)return work()
  const trace:Trace={meter:planningMeter(),identity,id:randomUUID(),seq:0,failures:0,closed:false,sink}
  return local.run({trace,phase:identity.entry==='orc'?'handoff':'unclassified'},async()=>{
    emit(trace,'trace_started')
    let outcome='returned'
    try { return await work() } catch(error){outcome='threw';throw error}
    finally { emit(trace,'trace_closed',{outcome,recording_failures:trace.failures});trace.closed=true }
  })
}
export function planningMeasurement(scope: string) {
  const trace = local.getStore()?.trace
  if (!trace || trace.closed || trace.identity.source_scope !== scope) return
  const totals = trace.meter.snapshot()
  return totals && { ...totals, partial:totals.partial || trace.failures > 0 }
}
export function inPlanningPhase<T>(phase:EvidencePhase,work:()=>T):T {
  const scope=local.getStore();return scope?local.run({...scope,phase},work):work()
}
/** One resolved model route for a scoped planning request. Neither execution
 * nor a native approval/review may inherit this temporary planning route. */
export function pinnedPlanningRoute():PlanningRoute|undefined {
  const scope=local.getStore()
  return scope&&!scope.trace.closed&&['handoff','handoff_context','requirements_preparation','workflow_generation','plan_generation','unclassified'].includes(scope.phase)?scope.trace.route:undefined
}
export function pinPlanningRoute(route:PlanningRoute,effective=false):PlanningRoute {
  const scope=local.getStore()
  if(scope&&!scope.trace.closed&&['handoff','handoff_context','requirements_preparation','workflow_generation','plan_generation','unclassified'].includes(scope.phase)){
    const prior=scope.trace.route
    const resolveDefault=effective&&!scope.trace.routePrepared&&prior?.reasoningEffort==null
    if(prior&&(prior.provider!==route.provider||prior.model!==route.model||(!resolveDefault&&(prior.reasoningEffort??null)!==(route.reasoningEffort??null))))throw new OrchError('CONFIRMATION_MISMATCH','本次规划模型路由已变化',{reason:'semantic_config_mismatch'})
    if(!prior||resolveDefault)scope.trace.route=Object.freeze({...route})
    if(effective)scope.trace.routePrepared=true
    return scope.trace.route!
  }
  return route
}
export function beginPlanningEvidence(kind:'stage'|'direct_model'|'planner_child',variant:string,signal:AbortSignal,fields:RecordValue={},abortSnapshot?:()=>RecordValue) {
  const current=local.getStore()
  if(!current||current.trace.closed)return undefined
  const {trace,phase}=current, callId=randomUUID(),start=performance.now()
  const base={call_id:callId,phase,kind,variant}
  let progress=0,first:number|null=null,last:number|null=null,done=false
  const elapsed=()=>Math.max(0,Math.round(performance.now()-start))
  const write=(event:string,extra:RecordValue={})=>emit(trace,event,{...extra,...base,elapsed_ms:elapsed()})
  const timing=()=>({progress_events:progress,first_output_ms:first,last_output_ms:last})
  const abort=()=>{
    let snapshot:RecordValue={}
    try { snapshot=abortSnapshot?.()??{} } catch { snapshot={snapshot_unavailable:true} }
    write('call_aborted',{...snapshot,...failure(signal.reason),...timing(),provider_stop_confirmed:false})
  }
  write('call_started',fields)
  signal.addEventListener('abort',abort,{once:true})
  if(signal.aborted)abort()
  return {
    note(event:'model_prepared'|'child_allocated'|'child_bound'|'turn_submitted'|'child_snapshot'|'stream_submitted',extra:RecordValue){if(!done)write(event,extra)},
    progress(){if(done)return;progress++;last=elapsed();first??=last},
    finish(outcome:'returned'|'threw',extra:RecordValue={},error?:unknown){
      if(done)return;done=true;signal.removeEventListener('abort',abort)
      write('call_settled',{...extra,...timing(),outcome,...(outcome==='threw'?failure(error):{}),caller_aborted:signal.aborted})
    },
  }
}

// An allowlisted view of persisted child events, never system prompt, message text,
// reasoning, tool parameters, raw provider error, auth headers or credentials.
export function childEvidence(events:readonly {type:string;seq:number;data:unknown;time?:number}[]):RecordValue {
  const records:RecordValue[]=[];let total=0
  for(const e of events){
    if(!['request/header','request/context','turn/start','turn/end','step/start','step/end','assistant/message','assistant/attempt','llm/retry-started'].includes(e.type))continue
    total++
    if(records.length>=128)continue
    const d=(e.data??{}) as RecordValue
    const base={seq:e.seq,type:e.type,time_ms:count(e.time),turn:count(d.turn),step:count(d.step)}
    if(e.type==='request/header'){
      const h=d.header as {config?:Parameters<typeof evidenceRoute>[0]}|undefined
      records.push({...base,route:evidenceRoute(h?.config)})
    } else if(e.type==='turn/end')records.push({...base,finish:evidenceFinish((d.reason as {kind?:unknown}|undefined)?.kind)})
    else if(e.type==='assistant/message'||e.type==='assistant/attempt'){
      const s=Array.isArray(d.stream)?d.stream as {type?:string;chunk?:{type?:string;usage?:unknown}}[]:[]
      records.push({...base,usage:evidenceUsage(d.usage??s.findLast(r=>r?.type==='chunk'&&r.chunk?.type==='usage')?.chunk?.usage)})
    } else records.push(base)
  }
  return {event_count:events.length,records,records_truncated:total>records.length,observed_request_headers:events.filter(e=>e.type==='request/header').length}
}
