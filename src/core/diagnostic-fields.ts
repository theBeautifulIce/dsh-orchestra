import { ERROR_STATUS } from './errors.ts'

/** A fixed, value-free diagnostic vocabulary; unknown path parts are replaced. */
const diagnosticFields = new Set(('root goal requirements requirements_contract task_title proposed_brief source_message_ids constraints workspace_file_requirements path workflow workflow_references plan_only open_conditions id kind source_message_id quote name version scope action gate_name reviewer target max_repair_rounds sources message_id text handoff protocol command_message_id snapshot_sha256 references role sha256 omitted non_text timing start_policy steps node_id source_fragment_ids source_quotes fragment_id goal_ids tools complexity model_reason preferred_model_ref depends_on deliverables acceptance risks constraint_bindings nodes edges from to config position title type flags context input materials material_ids material_refs fields x y schema_version workflow_id workflow_version contract description route priority default when revises plan_id content_hash constraint_id approval_node_id protected_node_ids source_fragments source_spans required_resolution file_name minimum_bytes development tool exit_code command_hash severity mitigation partial_result runtime_guard guard_constraint_id precondition_unmet engine_contract planning_protocol risk_policy source_scope workflow_hash requirements_hash execution_hash acceptance_hash conditions_hash reason fixed_role_id fixed_role_version fixed_role_reason').split(' '))
export function safeOrcFields(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result = new Set<string>()
  for (const entry of value.slice(0, 64)) {
    if (typeof entry !== 'string') continue
    const parts = (entry === '' ? 'root' : entry).split('.', 8).map(part => diagnosticFields.has(part) || /^[0-9]{1,4}$/u.test(part) ? part : 'field')
    result.add(parts.join('.') || 'root')
    if (result.size === 12) break
  }
  return [...result]
}
export function orcIssueFields(issues: readonly {path: readonly PropertyKey[]; code?: unknown; discriminator?: unknown}[]): string[] {
  return safeOrcFields(issues.slice(0, 64).map(issue => {
    const parts = issue.path.map(p => typeof p === 'symbol' ? 'field' : String(p))
    // Zod discriminated-union and extra-key failures may only point at the
    // parent object. Use fixed categories, never raw keys, messages or values.
    if (issue.code === 'invalid_union' && (issue.discriminator === 'kind' || issue.discriminator === 'scope')) parts.push(issue.discriminator)
    if (issue.code === 'unrecognized_keys') parts.push('field')
    return parts.length ? parts.join('.') : 'root'
  }))
}
/** Fixed schema and workflow validation codes only; never log supplied data. */
const schemaIssueCodes = new Set(['invalid_type','invalid_union','unrecognized_keys','too_small','too_big','invalid_value','invalid_format','invalid_key','invalid_element','not_multiple_of','custom'])
export function safeOrcIssueCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.slice(0, 64).filter((code): code is string => typeof code === 'string' &&
    (schemaIssueCodes.has(code) || (code.startsWith('WORKFLOW_') && Object.hasOwn(ERROR_STATUS, code)))))].slice(0, 12)
}

export type PlanningStage = 'handoff' | 'handoff_context' | 'materials' | 'requirements_preparation' | 'workflow_generation' | 'plan_generation'
export type PlanningTimeoutDiagnostic = { boundary: 'inactivity' | 'maximum' | 'request'; stage?: PlanningStage }
const planningStageLabels: Record<PlanningStage, string> = {
  handoff: '命令交接', handoff_context: '历史原文检索', materials: '来源材料读取',
  requirements_preparation: '需求准备', workflow_generation: '流程生成', plan_generation: '计划生成与结构编译',
}
const timeoutBoundaryLabels: Record<PlanningTimeoutDiagnostic['boundary'], string> = {
  inactivity: '等待有效输出超时', maximum: '单阶段达到时限', request: '整次规划请求达到时限',
}
/** Only trusted, bounded enum values survive; no provider detail or task value. */
export function safePlanningTimeout(details: unknown): PlanningTimeoutDiagnostic | undefined {
  if (!details || typeof details !== 'object' || !('boundary' in details)) return
  const boundary = details.boundary
  if (boundary !== 'inactivity' && boundary !== 'maximum' && boundary !== 'request') return
  const stage = 'planning_stage' in details ? details.planning_stage : undefined
  return { boundary, ...(boundary !== 'request' && typeof stage === 'string' && Object.hasOwn(planningStageLabels,stage) && { stage:stage as PlanningStage }) }
}
export function planningTimeoutText(value: PlanningTimeoutDiagnostic): string {
  return (value.stage ? planningStageLabels[value.stage] + ' · ' : '') + timeoutBoundaryLabels[value.boundary]
}
