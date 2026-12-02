import { canonicalJson, sha256Hex } from './canonical.ts'
import { OrchError } from './errors.ts'
import { PROPOSED_STARTUP_CONDITION_CHECK, PROPOSED_STARTUP_CONDITION_PREFIX } from './plan-quality-language.ts'

/** Host-produced binding, never a model supplied grant. The enclosing plan
 * content hash covers this binding, the source requirements, and quality. */
export type EngineV2Contract = {
  version: 1
  source_scope: string
  workflow_hash: string | null
  requirements_hash: string
  execution_hash: string
  acceptance_hash: string
  conditions_hash: string
}
type Risk = {description:string; mitigation:string; severity:string; precondition_unmet?:true; runtime_guard?:unknown; guard_constraint_id?:unknown; partial_result?:unknown}
type Proposal = {
  workflow_id:string; workflow_version:string; steps:readonly unknown[]; deliverables:readonly unknown[];
  risks:readonly Risk[]; constraint_bindings?:readonly unknown[]; engine_contract?:EngineV2Contract;
}
const hash=(value:unknown)=>sha256Hex(canonicalJson(value))
/** Risk references are not capabilities, even if the referenced control is real.
 * A condition reported as unmet remains a blocker at ANY severity. A high
 * unclassified risk is conservatively blocked rather than accepted on prose.
 * This does not purport to prove natural-language understanding. */
export function engineV2ConditionIssues(risks:readonly Risk[]):string[] {
  const issues:string[]=[]
  for(const risk of risks){
    if(risk.precondition_unmet)issues.push(`${PROPOSED_STARTUP_CONDITION_PREFIX}${risk.description}${PROPOSED_STARTUP_CONDITION_CHECK}${risk.mitigation}`)
    else if(risk.runtime_guard!==undefined||risk.guard_constraint_id!==undefined||risk.partial_result!==undefined)
      issues.push(`风险文字不能通过控制项或部分交付引用解除独立条件：${risk.description}。请按实际条件重新规划。`)
    else if(risk.severity==='high')issues.push(`尚未澄清的高风险：${risk.description}；处理方式：${risk.mitigation}`)
  }
  return [...new Set(issues)]
}
export function compileEngineV2Contract(brief:unknown, proposal:Proposal, workflowHash:string|null, sourceScope:string):EngineV2Contract {
  if(!/^[a-f0-9]{64}$/u.test(sourceScope)||workflowHash!==null&&!/^[a-f0-9]{64}$/u.test(workflowHash))
    throw new OrchError('CONFIRMATION_MISMATCH','任务契约缺少可信来源或固定流程指纹')
  return {version:1,source_scope:sourceScope,workflow_hash:workflowHash,
    requirements_hash:hash(brief),
    execution_hash:hash({workflow_id:proposal.workflow_id,workflow_version:proposal.workflow_version,steps:proposal.steps,constraint_bindings:proposal.constraint_bindings??[]}),
    acceptance_hash:hash(proposal.deliverables),conditions_hash:hash(proposal.risks)}
}
/** Always compare against the actual persisted source and pinned definition.
 * The enclosing plan hash still protects title, host policy stamp and quality. */
export function assertEngineV2Binding(brief:unknown,proposal:Proposal,workflowHash:string|null,sourceScope:string):void {
  if(!proposal.engine_contract||workflowHash===null||canonicalJson(proposal.engine_contract)!==canonicalJson(compileEngineV2Contract(brief,proposal,workflowHash,sourceScope)))
    throw new OrchError('CONFIRMATION_MISMATCH','任务执行契约与固定流程、实际来源或批准内容不一致，请重新规划')
}
export function assertEngineV2Contract(brief:unknown,proposal:Proposal,workflowHash:string|null,sourceScope:string):void {
  assertEngineV2Binding(brief,proposal,workflowHash,sourceScope)
  if(engineV2ConditionIssues(proposal.risks).length)throw new OrchError('VERDICT_POLICY_UNMET','任务契约仍有未解决的执行条件')
}
