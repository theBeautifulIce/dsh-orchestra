import { classifyDevelopmentCheck, repairableCheckFailure } from './development-contract.ts'

/** Read-only, bounded projection of a task's current execution tree. No execution authority. */
export type FlowStep = {
  actor?: string
  node_run_id: string
  run_id: string
  node_id: string
  title: string
  node_type: string
  attempt: number
  status: string
  status_label: string
  execution_state: string
  depends_on?: string[]
  waiting_on?: string[]
  started_at: string | null
  /** Recorded matching terminal transition; absent if no trustworthy timestamp. */
  ended_at?: string
  /** Ledger times for this attempt and action generation. Active steps have only a start. */
  observed_timing?: { started_at: string; ended_at?: string }
  heartbeat_at: string | null
  updated_at: string
  parent_node_run_id: string | null
  last_review?: { at:string; outcome:'permission_wait'|'extended'|'grace'|'observe'; next_ms:number; waiting_ms?:number }
  block_reason?: string
  development?: FlowDevelopmentFact
}
export type TaskFlowSummary = {
  run_id: string
  as_of_seq: number
  captured_at: string
  /** Optional for older hosts; identity and label come from the pinned run. */
  workflow_id?: string
  workflow_version?: string
  workflow_name?: string
  started_at?: string
  steps: FlowStep[]
  total: number
  omitted: number
}

const ATTENTION = new Set(['blocked_pre','blocked_post','indeterminate_side_effect','startup_unknown',
  'paused_bridge_missing','blocked_dependencies','paused','failed','timeout','orphaned',
  'failed_with_unverified','abandoned_unverified','queued_unknown'])
const ACTIVE = new Set(['leased','dispatched','started','verifying','stopping','timing_out'])
export function flowFocus(step: Pick<FlowStep, 'execution_state' | 'status'> & Partial<Pick<FlowStep, 'node_type'>>): 'attention' | 'active' | 'waiting' | null {
  const state = step.execution_state || step.status
  if (ATTENTION.has(state) || (state==='waiting' && step.node_type==='approval')) return 'attention'
  if (ACTIVE.has(state)) return 'active'
  if (['waiting','waiting_capacity','waiting_dependencies','ready','queued'].includes(state)) return 'waiting'
  return null
}

/** A previous block remains available in event history; do not display it as
 * current after a successful/resumed step. Preserve it for abnormal terminal attempts. */
export function flowShowsBlockReason(step: Pick<FlowStep,'status'|'execution_state'|'node_type'>):boolean {
  return flowFocus(step)==='attention' || step.execution_state==='cancelled' || step.status==='superseded'&&step.execution_state!=='skipped'
}

/** Never infer serial edges from list order. A missing predecessor/cycle degrades to a flat, explicitly unknown graph. */
export function flowLayers(steps: readonly FlowStep[]): { layers: FlowStep[][]; known: boolean } {
  const byId = new Map(steps.map(step => [step.node_id, step]))
  if (byId.size !== steps.length || steps.some(step => !step.depends_on || step.depends_on.some(id => !byId.has(id)))) {
    return { layers: steps.map(step => [step]), known: false }
  }
  const done = new Set<string>()
  const layers: FlowStep[][] = []
  while (done.size < steps.length) {
    const layer = steps.filter(step => !done.has(step.node_id) && step.depends_on!.every(id => done.has(id)))
    if (!layer.length) return { layers: steps.map(step => [step]), known: false }
    layers.push(layer)
    layer.forEach(step => done.add(step.node_id))
  }
  return { layers, known: true }
}

/** Display-only recorded facts, never used as acceptance authority. */
export type FlowDevelopmentFact = { state:'passed'|'failed'|'repair_required'|'blocked'|'unknown'; role:'edit'|'verify'; rounds:number; passed:number; total:number; skipped:number; failed_check?:string; reason?:string }
export function flowDevelopmentFact(type:string,raw:string):FlowDevelopmentFact|undefined{
  try{
    const p=JSON.parse(raw),r=type==='development.receipt'?p.receipt:p
    if(!r||typeof r!=='object')return undefined
    if(type==='development.blocked')return {state:'blocked',role:r.role==='edit'?'edit':'verify',rounds:0,passed:0,total:0,skipped:0,reason:typeof r.reason==='string'?r.reason.slice(0,160):undefined}
    const role=type==='development.repair_required'?'verify':r.rule?.role
    const state=type==='development.repair_required'?'repair_required':r.outcome
    if(!['edit','verify'].includes(role)||!['passed','failed','repair_required'].includes(state)||!Array.isArray(r.checks))return undefined
    const expected=Array.isArray(r.rule?.checks)?r.rule.checks:undefined
    const total=expected?expected.length:Number.isSafeInteger(r.check_total)&&r.check_total>=r.checks.length?r.check_total:r.checks.length
    const bound=r.checks.length<=total&&(!expected||r.checks.every((c:{id?:string;command_sha256?:string},i:number)=>
      c?.id===expected[i]?.id&&c?.command_sha256===expected[i]?.command_sha256))
    const passed=bound?r.checks.filter((c:unknown)=>classifyDevelopmentCheck(c)==='passed').length:0
    const realFailure=bound&&repairableCheckFailure(r.checks)
    const failed=realFailure?r.checks.at(-1):undefined
    const rounds=type==='development.repair_required'?Number(r.round)+1:Number(r.repair_rounds??0)
    // A sealed outcome is not a reliable check verdict without complete matching facts.
    const hasEvidenceRef=(x:unknown)=>!!x&&typeof x==='object'&&typeof (x as {artifact_id?:unknown}).artifact_id==='string'&&typeof (x as {sha256?:unknown}).sha256==='string'
    const hasEvidence=hasEvidenceRef(r.patch)&&(role==='edit'||hasEvidenceRef(r.logs))
    const known=hasEvidence&&(role==='edit'?state==='passed'&&total===0&&r.checks.length===0:
      state==='passed'?bound&&total>0&&passed===total:realFailure)
    return {role,state:known?state:'unknown',rounds:Number.isSafeInteger(rounds)&&rounds>=0?rounds:0,passed,total,skipped:known&&realFailure?Math.max(0,total-r.checks.length):0,...(known&&typeof failed?.id==='string'?{failed_check:failed.id.slice(0,80)}:{}),...(typeof r.reason==='string'?{reason:r.reason.slice(0,160)}:{})}
  }catch{return undefined}
}
export function flowNodeFact(step:FlowStep):string|undefined{
  const d=step.development
  if(!d)return undefined
  if(d.state==='blocked')return '研发环境阻断'
  if(d.state==='unknown')return '研发结果未确认'
  if(d.state==='repair_required')return `待修复 · 第 ${d.rounds} 轮`
  if(d.role==='edit'&&d.state==='passed')return '代码已封存'
  if(d.state==='passed'&&d.total>0&&d.passed===d.total)return `检查 ${d.passed}/${d.total} 通过${d.rounds?` · 修复 ${d.rounds} 轮`:''}`
  if(d.failed_check)return `${d.failed_check} 失败${d.skipped?` · ${d.skipped} 项未执行`:''}`
  return '研发结果未确认'
}
/** True edge layout; long edges use a separate lower lane instead of crossing
 * intermediate boxes. No edge is drawn when the dependency set is incomplete. */
export function flowGraphLayout(steps:readonly FlowStep[]){
  const graph=flowLayers(steps),nodeWidth=168,nodeHeight=36,xGap=24,yGap=5
  const height=Math.max(nodeHeight,...graph.layers.map(l=>l.length*(nodeHeight+yGap)-yGap))
  const nodes=graph.layers.flatMap((l,i)=>l.map((step,j)=>({step,layer:i,x:4+i*(nodeWidth+xGap),y:4+(height-(l.length*(nodeHeight+yGap)-yGap))/2+j*(nodeHeight+yGap)})))
  const byId=new Map(nodes.map(n=>[n.step.node_id,n]))
  const edges:Array<{from:string;to:string;path:string}>=[]
  let long=0
  if(graph.known)for(const to of nodes)for(const fromId of to.step.depends_on??[]){
    const from=byId.get(fromId)!,x1=from.x+nodeWidth,y1=from.y+nodeHeight/2,x2=to.x,y2=to.y+nodeHeight/2
    const mid=x1+xGap/2
    const path=to.layer===from.layer+1?`M ${x1} ${y1} H ${mid} V ${y2} H ${x2}`:(()=>{const lane=height+11+Math.min(long++,5)*4;return `M ${x1} ${y1} H ${mid} V ${lane} H ${x2-10} V ${y2} H ${x2}`})()
    edges.push({from:fromId,to:to.step.node_id,path})
  }
  return {known:graph.known,nodes,edges,nodeWidth,nodeHeight,width:Math.max(140,8+graph.layers.length*nodeWidth+Math.max(0,graph.layers.length-1)*xGap),height:height+8+(long?8+Math.min(long,6)*4:0)}
}

export type FlowWindowItem = {kind:'node';step:FlowStep}|{kind:'gap';steps:FlowStep[]}
/** Only compress a proven single chain. Keep the first three and last two
 * steps, ALL attention/active steps and actionable waiting steps. Gaps are
 * explicitly labelled and never masquerade as a real graph edge. */
export function flowLinearWindow(steps:readonly FlowStep[]):FlowWindowItem[]|null{
  if(steps.length<=12)return null
  const graph=flowLayers(steps)
  if(!graph.known||graph.layers.some(layer=>layer.length!==1))return null
  const chain=graph.layers.map(layer=>layer[0]!)
  if(chain.some((step,i)=>i===0?step.depends_on!.length!==0:step.depends_on!.length!==1||step.depends_on![0]!==chain[i-1]!.node_id))return null
  const items:FlowWindowItem[]=[]
  for(const [i,step] of chain.entries()){
    const focus=flowFocus(step)
    const passive=['done','skipped','waiting_dependencies','queued'].includes(step.execution_state)
    const keep=i<3||i>=chain.length-2||!passive||focus==='attention'||focus==='active'
      ||step.attempt>1||step.development?.state==='repair_required'||step.development?.state==='failed'||step.development?.state==='blocked'||step.development?.state==='unknown'
      ||step.node_type==='approval'&&focus==='waiting'
    if(keep){items.push({kind:'node',step});continue}
    const last=items.at(-1)
    if(last?.kind==='gap')last.steps.push(step);else items.push({kind:'gap',steps:[step]})
  }
  return items.some(item=>item.kind==='gap')?items:null
}

/** Prefer live execution, then unresolved/failed nodes, never passive queue entries.
 * Keep identities stable across snapshots so an ordinary heartbeat doesn't steal scroll. */
export function flowFocusTargets(steps:readonly FlowStep[]):FlowStep[]{
  const active=steps.filter(s=>flowFocus(s)==='active')
  const attention=steps.filter(s=>flowFocus(s)==='attention'||s.development?.state==='blocked'||s.development?.state==='unknown')
  return [...active,...attention.filter(s=>!active.includes(s))]
}
