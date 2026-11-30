import { citedDevelopmentPreservations } from './development-access.ts'
import { DEV_PREFIX, DEVELOPMENT_RUNTIME_GUARDS, DEVELOPMENT_RUNTIME_GUARD_LABELS, developmentRuntimeRiskAllowed, developmentRule, type DevelopmentRuntimeGuard, type DevelopmentRule } from './development-contract.ts'

export const PLAN_RUNTIME_GUARDS = [...DEVELOPMENT_RUNTIME_GUARDS, 'workflow_wait_timeout', 'workflow_approval_timeout'] as const
export type PlanRuntimeGuard = (typeof PLAN_RUNTIME_GUARDS)[number]
export const PLAN_RUNTIME_GUARD_LABELS: Record<PlanRuntimeGuard,string> = {
  ...DEVELOPMENT_RUNTIME_GUARD_LABELS,
  workflow_wait_timeout: '固定等待及超时收口',
  workflow_approval_timeout: '人工审批及超时拒绝',
}
/** Derived from the actual fixed workflow definition, not a planner claim. */
export function fixedWorkflowRiskGuard(node: {type:string;wait?:{wait_kind:string;match:{type:string};max_wait_ms:number};approval?:{prompt:string;on_timeout:string}}): PlanRuntimeGuard | undefined {
  const w=node.wait
  if(node.type==='wait'&&w&&(w.wait_kind==='event'||w.wait_kind==='timer')&&typeof w.match?.type==='string'&&w.match.type.length>0
    &&Number.isSafeInteger(w.max_wait_ms)&&w.max_wait_ms>0&&w.max_wait_ms<=604_800_000)return 'workflow_wait_timeout'
  if(node.type==='approval'&&node.approval?.on_timeout==='fail'&&node.approval.prompt.trim())return 'workflow_approval_timeout'
  return undefined
}
type Risk = {severity:'low'|'medium'|'high';description:string;mitigation:string;node_id?:string;runtime_guard?:PlanRuntimeGuard;guard_constraint_id?:string;precondition_unmet?:true;partial_result?:unknown}
type Brief=Parameters<typeof developmentRuntimeRiskAllowed>[1]
type Plan=Parameters<typeof developmentRuntimeRiskAllowed>[2]
type Workflow=NonNullable<Parameters<typeof developmentRuntimeRiskAllowed>[3]>
type FixedWorkflow=Omit<Workflow,'nodes'>&{nodes:readonly (Workflow['nodes'][number]&{runtime_risk_guard?:PlanRuntimeGuard})[]}
/** No risk text, severity, or model label grants permissions or satisfies an
 * acceptance rule. Unmet prerequisites block at ANY severity; only explicitly
 * supported, independently bound runtime controls qualify for the exception. */
export function planRiskIssue(risk:Risk,brief:Brief,plan:Plan,workflow:FixedWorkflow|undefined,citedGap:boolean,legacyApproved=false):string|undefined {
  // A runtime control is a fact about a specific host capability, not evidence
  // that free-form text (possibly containing another prerequisite) is resolved.
  // Only already-launched legacy plans retain their original bound semantics;
  // the launch path always uses the strict policy.
  if (!legacyApproved && (brief.workflow_id?.startsWith(DEV_PREFIX) || plan.workflow_id.startsWith(DEV_PREFIX))) {
    if (risk.precondition_unmet) return `启动前置条件未满足：${risk.description}；处理方式：${risk.mitigation}`
    if (risk.runtime_guard !== undefined || risk.guard_constraint_id !== undefined || risk.partial_result !== undefined)
      return `自由文字风险不能通过引用宿主控制项消除：${risk.description}。宿主实际规则已单独列入验收合同；请保留未满足条件并重新规划。`
    if (risk.severity === 'high') return `高风险尚未证明可控：${risk.description}；处理方式：${risk.mitigation}`
    return undefined
  }
  if(risk.precondition_unmet)return `启动前置条件未满足：${risk.description}；处理方式：${risk.mitigation}`
  if(risk.guard_constraint_id!==undefined&&risk.runtime_guard!=='development_preserve_inputs')return `风险引用了不匹配的保护约束：${risk.description}`
  if(risk.runtime_guard!==undefined){
    const node=workflow?.nodes.find(n=>n.id===risk.node_id)
    const fixed=Boolean(workflow&&workflow.workflowId===plan.workflow_id&&workflow.version===plan.workflow_version
      &&node&&node.runtime_risk_guard===risk.runtime_guard&&plan.steps.some(s=>s.node_id===node.id)
      &&((node.type==='wait'&&risk.runtime_guard==='workflow_wait_timeout')||(node.type==='approval'&&risk.runtime_guard==='workflow_approval_timeout')))
    const development=DEVELOPMENT_RUNTIME_GUARDS.includes(risk.runtime_guard as DevelopmentRuntimeGuard)
      &&developmentRuntimeRiskAllowed({...risk,runtime_guard:risk.runtime_guard as DevelopmentRuntimeGuard},brief,plan,workflow)
    const protection=risk.runtime_guard!=='development_preserve_inputs'||(development&&preservationGuardAllowed(risk,brief,plan))
    if(risk.partial_result!==undefined||(!fixed&&!development)||!protection)return `运行期风险缺少匹配的宿主门控：${risk.description}`
    return undefined
  }
  if(risk.partial_result!==undefined&&!citedGap)return `部分交付风险缺少可信来源或可独立执行的分支：${risk.description}`
  if(risk.severity==='high'&&!citedGap)return `高风险尚未证明可控（缺少匹配的运行期门控或已授权的局部缺口依据）：${risk.description}；处理方式：${risk.mitigation}`
  return undefined
}

function preservationGuardAllowed(risk:Risk,brief:Brief,plan:Plan):boolean{
  if(!risk.node_id||!risk.guard_constraint_id)return false
  const rules=new Map<string,DevelopmentRule>()
  for(const d of plan.deliverables){
    if(d.acceptance.kind!=='artifact'||d.acceptance.development===undefined)continue
    const rule=developmentRule(d.acceptance.development)
    if(!rule||rules.has(d.node_id))return false
    rules.set(d.node_id,rule)
  }
  const verifier=rules.get(risk.node_id)
  if(verifier?.role!=='verify'||rules.size!==verifier.edit_nodes.length+1)return false
  const editor:Record<string,string[]>={}
  for(const id of verifier.edit_nodes){const edit=rules.get(id);if(edit?.role!=='edit')return false;editor[id]=edit.files}
  return citedDevelopmentPreservations(brief.requirements_contract,{editor,repair_files:verifier.repair_files??[],checks:verifier.checks,...(verifier.max_repair_rounds!==undefined?{max_repair_rounds:verifier.max_repair_rounds}:{})})
    .some(c=>c.id===risk.guard_constraint_id)
}
