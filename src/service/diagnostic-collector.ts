import type { DiagnosticKind, DiagnosticOutcome, Reason } from '../core/run-diagnostics.ts'
import { makeTx, type Db } from '../infra/sqlite/driver.ts'

export type Sample = {
  kind: DiagnosticKind; outcome?: DiagnosticOutcome; at?: number; ms?: number; amount?: number
  run?: string; node?: string; subject?: string; reason?: Reason; detail?: Reason; completed?: number; failed?: number; nextMs?: number
}
type Observer = (s: Sample) => void
const collectors = new WeakMap<Db, Observer>()
/** These events are absent from the public task stream. Do not forward
 * query text, tool arguments, results, model replies or exception messages. */
export function recordLocalSample(db: Db | undefined, sample: Sample) {
  try { if (db) collectors.get(db)?.(sample) } catch { /* diagnostics cannot change a business result */ }
}
export function listenSamples(db: Db, observer: Observer) {
  collectors.set(db, observer)
  return () => { if (collectors.get(db) === observer) collectors.delete(db) }
}

const toolKind = (tool: unknown): DiagnosticKind => {
  if (typeof tool !== 'string') return 'tool'
  if (tool === 'bili_search') return 'search'
  if (tool === 'bili_video') return 'video'
  if (tool.startsWith('bili_')) return 'bili'
  if (tool.startsWith('mcp_')) return 'mcp'
  if (tool === 'orchestra_public_read') return 'public_read'
  if (tool === 'skill') return 'skill'
  return ['glob','grep','read','read_image','bash','edit','write'].includes(tool) ? 'builtin' : 'tool'
}
const outcome = (value: unknown): DiagnosticOutcome => {
  if (typeof value !== 'string') return 'info'
  if (['ok','done','success','succeeded','completed','approved','passed','allow','returned','resolved','accepted','allowed'].includes(value)) return 'ok'
  if (['failed_with_unverified','orphaned','failed','error','denied','rejected','expired','deny','aborted','timeout','threw','unavailable'].includes(value)) return 'failed'
  if (['succeeded_with_unverified','blocked','blocked_pre','blocked_post','paused','waiting','pending','requested'].includes(value)) return 'wait'
  return value === 'cancelled' ? 'cancelled' : 'info'
}
type Row = { n:number; t:string; at:string; run:string|null; node:string|null; data:string|null; start:string|null }
const batch = 96
const duration = (end:number, start:string|null) => start ? end-Date.parse(start) : undefined

// Start at the live high-water marks. Never replay the user's history on
// install, re-enable or clear. Both queries use the existing monotonic keys.
export function ledgerTail(db: Db) {
  const tx = makeTx(db.raw)
  let seq = tx.get<{n:number}>('SELECT coalesce(max(seq),0) n FROM events')!.n
  let id = tx.get<{n:number}>('SELECT coalesce(max(id),0) n FROM node_run_events')!.n
  const calls = new Map<string, number>()
  const assigned=new Set<string>()
  return (send: Observer) => {
    const general = tx.all<Row>(
      'SELECT e.seq n,e.type t,e.occurred_at at,coalesce(e.run_id,d.run_id) run,coalesce(e.node_run_id,d.node_run_id) node,r.started_at start,'+
      ' CASE WHEN length(CAST(e.payload_redacted AS BLOB))<=16384 THEN e.payload_redacted END data'+
      ' FROM events e LEFT JOIN decisions d ON d.decision_id=e.decision_id LEFT JOIN runs r ON r.run_id=e.run_id WHERE e.seq>? ORDER BY e.seq LIMIT ?', [seq,batch])
    const nodes = tx.all<Row>(
      'SELECT e.id n,e.type t,e.created_at at,r.run_id run,e.node_run_id node,r.started_at start,'+
      ' CASE WHEN length(CAST(e.payload AS BLOB))<=16384 THEN e.payload END data'+
      ' FROM node_run_events e LEFT JOIN node_runs r ON r.node_run_id=e.node_run_id WHERE e.id>? ORDER BY e.id LIMIT ?', [id,batch])
    for (const [isNode, rows] of [[false,general],[true,nodes]] as const) for (const r of rows) {
      // The same model fact can be projected into both streams.
      if (!isNode && /^(?:approval\.(?:native_review|role_human)$|executor\.|bridge\.|status_changed$|report_applied$|report_rejected$|verify_human$)/.test(r.t)) continue
      const at = Date.parse(r.at)
      const base = {at,run:r.run ?? undefined,node:r.node ?? undefined}
      try {
        const p = r.data ? JSON.parse(r.data) ?? {} : {}
        const emit = (kind:DiagnosticKind, result:DiagnosticOutcome='info', ms?:number, subject?:string) =>
          send({...base,kind,outcome:result,ms,subject})
        if (r.t === 'chat.planning_observation') {
          if (p.event === 'trace_started') emit('intake','info',undefined,p.request_key)
          if (p.event === 'call_started' || p.event === 'call_settled') send({...base,
            kind:p.phase==='handoff'?'handoff':p.phase==='workflow_generation'?'workflow':'plan',
            outcome:outcome(p.outcome),reason:p.event==='call_started'?'started':'finished',ms:p.elapsed_ms,subject:p.request_key})
        } else if (r.t === 'chat.planning_failed') send({...base,kind:'plan_failed',outcome:'failed',reason:p.phase,detail:p.code,subject:p.request_key})
        else if (r.t === 'run.created') {
          const link=tx.get<{request_key:string}>('SELECT c.request_key FROM start_run_operations o '+
            'JOIN task_plans p ON p.launch_operation_id=o.operation_id JOIN chat_task_receipts c ON c.plan_id=p.plan_id '+
            'WHERE o.run_id=? LIMIT 1',[r.run])
          emit('run','info',undefined,link?.request_key)
        }
        else if (r.t === 'run.terminal') {
          // Stopping successfully and completing the business action are separate facts.
          const attention=[p.outcome,p.status].find(x=>['failed','failed_with_unverified','succeeded_with_unverified','orphaned'].includes(x))
          send({...base,kind:'end',ms:duration(at,r.start),outcome:outcome(attention??p.status),
            reason:p.status==='cancelled'?'cancelled':undefined,detail:attention})
        }
        else if (r.t==='task.trigger_skipped')send({...base,kind:'trigger',outcome:'wait',reason:'skipped'})
        else if (r.t==='task.trigger_fired')emit('trigger','ok')
        else if (r.t==='memory.apply.outcome_unknown')send({...base,kind:'memory_event',outcome:'wait',reason:'unknown'})
        else if (r.t==='rework.dispatch_blocked'||r.t==='rework.recovery_blocked')send({...base,kind:'recovery',outcome:'wait',reason:'blocked'})
        else if (r.t==='executor.model_rejected')emit('model_refused','failed')
        else if (r.t === 'task.created') emit('task')
        else if (r.t === 'artifact.registered') emit('artifact','ok',undefined,p.artifact_id)
        else if (r.t==='artifact.published_for_attempt') emit('publication','ok',undefined,p.artifact_id)
        else if (r.t==='recovery.host_stopped') emit('host_settled','ok')
        else if (r.t === 'status_changed') {
          const state = outcome(p.to)
          send({...base,kind:'step',outcome:state,reason:p.to==='started'?'started':p.to==='done'?'finished':p.to,
            ms:state==='info'?undefined:duration(at,r.start)})
        } else if (r.t === 'verify_human') {
          emit(p.reason==='execution_model_quota'?'quota':p.reason==='action_timeout'?'timeout':
            p.reason==='execution_report_invalid'?'invalid':'intervention','wait')
        } else if (r.t === 'executor.progress_review') {
          if(!p.waiting_approval)send({...base,kind:'supervisory_check',reason:p.decision,detail:p.reason,
            outcome:p.decision==='unavailable'?'failed':p.decision==='stalled'?'wait':'info'})
          const reason:Reason = p.waiting_approval ? 'waiting' : p.looping ? 'looping' :
            p.decision==='unavailable'?'unavailable':p.reason
          const result = p.outcome==='extended'?'ok':p.outcome==='observe'?'wait':'info'
          send({...base,kind:'progress',outcome:result,reason,detail:p.outcome,ms:p.window_ms,
            completed:p.completed,failed:p.failed,nextMs:p.next_ms})
        } else if (r.t==='executor.observation_only') emit('observe','wait')
        else if (r.t==='executor.agent_stopped') emit('stop','ok')
        else if (r.t==='executor.result_reused') emit('result_reused','ok')
        else if (r.t==='deadline_rearmed') emit('rearm','ok')
        else if (r.t==='run.coordination') {
          const transitions:Record<string,DiagnosticKind>={pending:'inbox_send',reported:'inbox_report',recorded:'inbox_send',
            answered:'inbox_reply',expired:'inbox_expired',unavailable:'inbox_unavailable',withdrawn:'inbox_withdrawn',acknowledged:'inbox_ack'}
          const k = Object.hasOwn(transitions,p.state) ? transitions[p.state]! : 'collaboration'
          emit(k,['expired','unavailable'].includes(p.state)?'failed':p.state==='pending'?'info':'ok',undefined,p.id)
        } else if (r.t==='run.note_created') emit('note','ok')
        else if (r.t==='run.note_evicted') emit('note_evicted')
        else if (r.t==='approval.native_review' || r.t==='approval.role_human') {
          emit(r.t==='approval.role_human'?'human':p.actor==='brain'?'brain':'policy',
            p.decision==='ask'?'wait':outcome(p.decision),undefined,p.tool)
        } else if (r.t === 'report_rejected') emit('rejected','failed')
        else if (r.t === 'report_applied') emit('accepted','ok')
        else if (r.t === 'executor.tool_scope' && r.node) {
          const key=r.node+'/'+p.attempt+'/'+p.action_generation
          if(!assigned.has(key)&&r.data){
            if(assigned.size>=1024)assigned.delete(assigned.values().next().value!)
            assigned.add(key)
            if (p.assigned_role) emit('role','info',undefined,p.assigned_role)
            else emit('general')
          }
          send({...base,kind:'scope',completed:p.tool_count})
        } else if (r.t === 'executor.model_selected' || r.t === 'executor.model_confirmed') {
          emit(r.t==='executor.model_selected'?'model_selected':'model_confirmed','info',undefined,p.model)
        } else if (r.t === 'executor.model_used') {
          const model=p.usage?.model
          if(p.usage?.execution_started===false)emit('model_auxiliary')
          else if(typeof model!=='string'||!model)emit('model_unknown')
          else emit(model==='deepseek-flash'?'flash':model==='deepseek-v4-pro'?'pro':'model','info',undefined,model)
        } else if (r.t === 'bridge.tool.start' || r.t === 'bridge.tool.result') {
          const b = p.payload ?? {}
          const key = r.node + '/' + b.call_id
          if (r.t === 'bridge.tool.start') {
            if (calls.size >= 512) calls.delete(calls.keys().next().value!)
            calls.set(key,at)
            emit('tool_start','info',undefined,b.tool)
          } else {
            const start = calls.get(key)
            calls.delete(key)
            emit(toolKind(b.tool),b.succeeded===true?'ok':b.succeeded===false?'failed':'info',start==null?undefined:at-start,b.tool)
          }
        } else if (/^(approval|decision)\./.test(r.t)) emit('approval',outcome(p.verdict ?? p.status ?? p.outcome ?? r.t.split('.')[1]))
        else if (/^(recovery|rework)\./.test(r.t)) emit('recovery',outcome(p.status))
        else if (/^(coordination|collaboration|run_note|note)\./.test(r.t)) emit('collaboration')
        else {
          const action=r.t==='command.applied' && typeof p.kind==='string'?p.kind:r.t
          const category = action.split(/[._]/)[0]!
          const families:Record<string,DiagnosticKind> = {
            result:'settings_change', rework:'recovery', artifact:'publication', deadline:'rearm', bridge:'agent',
            role:'role_change', fixed:'role_change', plan:'plan_confirm', trigger:'trigger', dispatch:'dispatch',
            execution:'execution', run:'run_control', task:'lifecycle', workflow:'workflow_manage', lease:'lease',
            agent:'agent', engine:'engine', inbox:'task_inbox', collaboration:'collaboration', note:'note',
            decision:'approval', evidence:'evidence', effect:'effect', operation:'operation', model:'adjustment',
            memory:'memory_event', development:'development', settings:'settings_change', chat:'command',
          }
          const kind=Object.hasOwn(families,category)?families[category]! : isNode?'business_event':'task_event'
          emit(kind,outcome(p.outcome ?? p.status ?? r.t.split('.').at(-1)),undefined,action)
        }
      } catch { send({kind:'gap',outcome:'failed'}) }
    }
    seq = general.at(-1)?.n ?? seq
    id = nodes.at(-1)?.n ?? id
    return general.length===batch || nodes.length===batch
  }
}
