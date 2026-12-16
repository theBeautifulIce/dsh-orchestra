import { deliveryMismatch } from './assignment-guard.ts'
import { localTextExport } from './local-text-export.ts'
import { storedExplicitFormSources, type FormSource } from '../core/explicit-form-intake.ts'
import { readWorkspaceFileDirective } from '../core/workspace-file-directive.ts'
import { adoptsPreviousInstruction, handoffPlanningSources } from '../core/command-handoff.ts'
import { chatDeliveryPreference, originalTitleKey } from '../core/chat-delivery-preference.ts'
import { developmentReceiptName, developmentRule } from '../core/development-contract.ts'
import { planRiskIssue } from '../core/plan-risk.ts'
import { authorizesDataGap, bindWorkspaceFileRequirements, explicitApprovalNames } from '../core/task-requirements.ts'
import { requirementIssues } from './task-requirement-checks.ts'
import { taskAccess } from '../core/task-access.ts'
import { textResultFileName } from './text-result.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import { isArtifactFileName } from './artifact-store.ts'
import { nativeTextFormat, nativeTextFormats, nativeTextLimits } from './native-text-capability.ts'
import { isSourceBoundPlanning, sourceBoundStepIssues } from '../core/source-bound-planning.ts'
import { engineV2ConditionIssues } from '../core/engine-v2-contract.ts'
import {
  type TaskPlanProposal,
  type PlanInput,
  type WorkflowCandidate,
  checks,
  type PlanCheck,
  type PlanQuality,
} from './task-plan-schema.ts'

type ToolViolation = { node_id: string; tool: string; cause: 'not_registered' | 'not_read_only' | 'not_allowed' }

/** 工具权限被撤的具体条目：运行期据此报权限阻断，而不是伪装成版本不匹配 */
export function toolViolations(registry: ToolRegistry | undefined, proposal: TaskPlanProposal, workflow: WorkflowCandidate): ToolViolation[] {
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]))
  const violations: ToolViolation[] = []
  for (const step of proposal.steps) {
    const node = nodes.get(step.node_id)
    if (!node) continue
    for (const tool of [...new Set([...node.declaredTools, ...step.tools])]) {
      if (node.toolAllow.includes(tool)) continue
      const declared = node.declaredTools.includes(tool)
      const found = registry?.lookup(tool)
      violations.push({
        node_id: step.node_id, tool,
        cause: declared ? (found ? 'not_read_only' : 'not_registered') : 'not_allowed',
      })
    }
  }
  return violations
}

export function requestedApprovalSteps(brief: PlanInput): string[] {
  const namedApprovals = [brief.goal, ...brief.requirements.map(item => item.text)].flatMap(explicitApprovalNames)
  return [...new Set(namedApprovals)]
}

export function missingApprovalSteps(namedApprovals: string[], workflow: WorkflowCandidate): string[] {
  if (!namedApprovals.length) return []
  const nodes = new Map(workflow.nodes.map((node) => [node.id, node]))
  const ancestors = new Set<string>()
  const pending = workflow.nodes.filter((node) => node.type === 'agent').flatMap((node) => node.dependsOn)
  while (pending.length) {
    const id = pending.pop()!
    if (ancestors.has(id)) continue
    ancestors.add(id)
    pending.push(...(nodes.get(id)?.dependsOn ?? []))
  }
  return namedApprovals.filter((name) => !workflow.nodes.some((node) =>
    node.type === 'approval' && node.approvalPrompt === name && ancestors.has(node.id)))
}

// 个人宿主的原生生产器只写 UTF-8 文本。能力声明收敛到 native-text-capability，
// 计划、确认启动与原生发布共用同一份，避免三处各列一张黑名单（D01/D02）。
export const NATIVE_PRODUCER = {
  files_per_node: nativeTextLimits.files,
  bytes_per_file: nativeTextLimits.bytes,
  supported_formats: nativeTextFormats(),
} as const

/** 交付能力核对：格式、单份字节与同一节点的件数都要是当前宿主真能产出的。 */
export function deliveryCapabilityIssues(deliverables: readonly { node_id: string; acceptance: { kind: string; file_name?: string; minimum_bytes?: number; development?: unknown } }[], pdf?: ReturnType<typeof localTextExport>): string[] {
  const issues: string[] = []
  // 件数按不同文件名去重后按节点统计；会话正文按交付项独立计数（D02）。
  const perNode = new Map<string, { files: Set<string>; texts: number }>()
  for (const [index,item] of deliverables.entries()) {
    const rule = item.acceptance
    if (rule.kind !== 'artifact' && rule.kind !== 'chat/text_result') continue
    const hostRule=rule.kind==='artifact'?developmentRule(rule.development):null
    if(hostRule&&rule.file_name===developmentReceiptName(hostRule.role))continue // host producer has its own artifact bounds
    const slot = perNode.get(item.node_id) ?? { files: new Set<string>(), texts: 0 }
    perNode.set(item.node_id, slot)
    if (rule.kind === 'chat/text_result') {
      slot.texts += 1
      if (deliverables.some(other=>other.node_id===item.node_id && other.acceptance.kind==='artifact'
        && other.acceptance.file_name===textResultFileName(index))) {
        issues.push(`「${textResultFileName(index)}」用于本步骤的会话正文，请为普通文件另取名称。`)
      }
      continue
    }
    if (!rule.file_name) continue
    slot.files.add(rule.file_name)
    if (!nativeTextFormat(rule.file_name) && pdf?.name!==rule.file_name) {
      issues.push(`「${rule.file_name}」不是当前宿主能写出的文本格式。请改成 ${NATIVE_PRODUCER.supported_formats.slice(0, 4).join('、')} 等已登记格式，或改用工具执行证据验收。`)
    }
    const minimum = rule.minimum_bytes ?? 0
    if (minimum > nativeTextLimits.bytes) {
      issues.push(`「${rule.file_name}」要求至少 ${minimum} 字节，当前宿主单份文本最多 ${nativeTextLimits.bytes} 字节。请拆成多份或降低字节要求。`)
    }
  }
  for (const [nodeId, slot] of perNode) {
    if (slot.files.size > nativeTextLimits.files) {
      issues.push(`${nodeId} 需要 ${slot.files.size} 份不同文件，当前宿主同一节点最多交付 ${nativeTextLimits.files} 份。请拆到多个步骤。`)
    }
    if (slot.texts > nativeTextLimits.files) {
      issues.push(`${nodeId} 安排了 ${slot.texts} 段会话正文，当前宿主同一节点最多交付 ${nativeTextLimits.files} 段。请拆到多个步骤。`)
    }
  }
  return issues
}

export function evaluateTaskPlanQuality(brief: PlanInput, proposal: TaskPlanProposal, workflow: WorkflowCandidate | undefined, legacyApproved = false,
  verifiedFrozenForms: readonly FormSource[] = []): PlanQuality {
  const issues: Record<PlanCheck, string[]> = {
    workflow: [], coverage: [], deliverables: [], tools: [], dependencies: [], risks: [],
  }
  if (brief.workflow_id !== undefined
    && (proposal.workflow_id !== brief.workflow_id
      || (brief.workflow_version !== undefined && proposal.workflow_version !== brief.workflow_version))) {
    issues.workflow.push('计划没有使用你指定的流程版本，请重新规划。')
  }
  if (!workflow) issues.workflow.push('候选未选中本次提供的活跃、已发布流程版本。')
  else if (!brief.requirements_contract) for (const name of missingApprovalSteps(requestedApprovalSteps(brief), workflow)) {
    issues.dependencies.push(`缺少作为执行前置条件的人工审批「${name}」。请检查流程后重新规划。`)
  }
  const goals = [{ id: 'goal', text: brief.goal }, ...brief.requirements]
  const prohibitsWritingFiles = !brief.requirements_contract && goals.some(({ text }) => /(?:^|[，,。；;\n])\s*(?:不要|不得|不允许|禁止)\s*(?:读写|写入|写出|写|生成|创建)\s*(?:任何\s*)?文件/u.test(text))
  if (prohibitsWritingFiles && proposal.deliverables.some(({ acceptance }) => acceptance.kind === 'artifact')) {
    issues.deliverables.push('任务要求不写文件，但计划安排了文件交付。请调整交付方式后重新规划。')
  }
  if (brief.requirements_contract && workflow) {
    issues.dependencies.push(...requirementIssues(brief.requirements_contract, proposal, workflow.nodes))
  }
  if(brief.requirements_contract){
    const contract=brief.requirements_contract
    // Check new admissions. A running task keeps its already approved delivery contract.
    if (!legacyApproved) {
      const current = contract.sources.find(source => source.message_id === contract.handoff?.command_message_id)
      const adopted = contract.sources.find(source => source.message_id === contract.handoff?.adopted_message_id)
      const answer = contract.sources.find(source=>source.message_id===contract.handoff?.panel_answer?.message_id)
      // Full planning may omit the optional single-worker result hints entirely.
      // Compare the actual file contract, not the presence of those hints.
      if (current && !contract.workspace_file_requirements?.length && deliveryMismatch(current.text, proposal.deliverables.flatMap(({ acceptance }) =>
        acceptance.kind === 'artifact' && acceptance.file_name ? [acceptance.file_name] : []))) {
        issues.deliverables.push('交付文件与原要求不一致，请核对文件名和格式。')
      }
      const form = storedExplicitFormSources(brief)
      const sourceTexts = new Map(contract.sources.map(source => [source.message_id, source.text]))
      const legacy = form.pinned ? contract.sources.filter(source => /^legacy-form-[0-9a-f]{64}$/u.test(source.message_id)) : []
      const saved = contract.workspace_file_requirements ?? []
      // Only the verified predecessor or a just-compiled migration can select a frozen form.
      const frozen = legacy.filter(source => verifiedFrozenForms.some(proven => proven.message_id === source.message_id && proven.text === source.text))
      if ((!current && !form.pinned && readWorkspaceFileDirective(form.current.text))
        || legacy.some(source => !frozen.includes(source) && readWorkspaceFileDirective(source.text))) {
        issues.deliverables.push('计划没有可核验的原始表单工作区来源。请从原请求重新准备并核对工作区范围。')
      }
      const selected = [...(current ? [current] : []), ...(adopted ? [adopted] : []), ...(answer?[answer]:[]), ...form.forms, ...frozen]
      const fileBinding = bindWorkspaceFileRequirements(selected, sourceTexts, saved, current?.text)
      if (fileBinding.needsClarification || (current && adoptsPreviousInstruction(current.text) && !adopted)) {
        issues.deliverables.push('无法确认原文中采纳的文件交付范围，请从原请求重新准备并核对。')
      }
      for (const { path } of fileBinding.requirements) {
        issues.deliverables.push(`原需求必须在来源工作区写入并读回「${path}」。当前计划没有可核验的来源工作区写入和读回能力；会话正文或账本成果不能完成这项要求。`)
      }
    }
    const delivery=chatDeliveryPreference(brief.requirements_contract.sources.map(s=>s.text))
    if(delivery.singleNamed&&proposal.deliverables.filter(d=>['artifact','chat/text_result'].includes(d.acceptance.kind)&&originalTitleKey(d.title)===delivery.singleNamed).length!==1)
      issues.deliverables.push('只交付一份指定原件时，必须精确登记唯一同名成果；必要的中间结果不冒充最终原件。')
  }
  if (isSourceBoundPlanning(proposal.planning_protocol)) {
    if (!brief.requirements_contract || !workflow) issues.dependencies.push('原文绑定计划缺少可信来源或固定流程。')
    else issues.dependencies.push(...sourceBoundStepIssues(proposal.steps, workflow.nodes, handoffPlanningSources(brief.requirements_contract), proposal.planning_protocol))
  }
  const expectedGoals = new Set(goals.map((item) => item.id))
  const nodes = new Map((workflow?.nodes ?? []).map((node) => [node.id, node]))
  const steps = new Map(proposal.steps.map((step) => [step.node_id, step]))
  if (steps.size !== proposal.steps.length) issues.dependencies.push('计划中有重复步骤。')
  if (workflow && (steps.size !== nodes.size || [...nodes.keys()].some((id) => !steps.has(id)))) {
    issues.dependencies.push('计划必须覆盖固定流程中的每个实际步骤。')
  }
  for (const step of proposal.steps) {
    const node = nodes.get(step.node_id)
    if (!node && workflow) issues.dependencies.push('未在当前流程找到步骤 ' + step.node_id)
    if (node && (step.depends_on.length !== node.dependsOn.length || new Set(step.depends_on).size !== step.depends_on.length
      || step.depends_on.some((id) => !node.dependsOn.includes(id)))) {
      issues.dependencies.push(step.node_id + ' 的前置依赖与已发布流程不一致。')
    }
    if (step.goal_ids.some((id) => !expectedGoals.has(id))) issues.coverage.push(step.node_id + ' 引用了未登记的目标。')
    if (node && [...new Set([...node.declaredTools, ...step.tools])].some((tool) => !node.toolAllow.includes(tool))) {
      issues.tools.push(step.node_id + ' 的工具未注册、超出授权或无法用于只读执行。')
    }
    if (node?.type === 'subworkflow' && step.tools.length) {
      issues.tools.push(step.node_id + ' 是调度子流程的控制步骤，不直接执行工具；请将该步骤的 tools 留空。')
    }
    if (node?.type === 'wait' && node.runtime_risk_guard !== 'workflow_wait_timeout') {
      issues.risks.push(step.node_id + ' 缺少可核验的固定等待及超时配置。')
    }
  }
  for (const deliverable of proposal.deliverables) {
    const step = steps.get(deliverable.node_id)
    const rule = deliverable.acceptance
    if (!step || nodes.get(deliverable.node_id)?.type !== 'agent'
      || deliverable.goal_ids.some((id) => !expectedGoals.has(id) || !step.goal_ids.includes(id))) {
      issues.deliverables.push(deliverable.title + ' 必须引用同一流程内承担相应目标的执行节点。')
    }
    if (rule.kind === 'tool_evidence' && !step?.tools.includes(rule.tool)) {
      issues.deliverables.push(deliverable.title + ' 的验收工具须列在生产步骤中。')
    }
    if (rule.kind === 'artifact' && !isArtifactFileName(rule.file_name)) {
      issues.deliverables.push(deliverable.title + ' 的验收文件名必须是普通文件名。')
    }
  }
  issues.deliverables.push(...deliveryCapabilityIssues(proposal.deliverables,localTextExport(brief,proposal)))
  for (const goal of goals) {
    if (!proposal.steps.some((step) => step.goal_ids.includes(goal.id))
      || !proposal.deliverables.some((item) => item.goal_ids.includes(goal.id))) {
      issues.coverage.push(goal.id + ' 缺少执行步骤或可核验交付物。')
    }
  }
  if (proposal.engine_contract || isSourceBoundPlanning(proposal.planning_protocol)) {
    if (!proposal.engine_contract) issues.risks.push('原文绑定计划缺少宿主编译签名，不能回退旧风险检查。')
    issues.risks.push(...engineV2ConditionIssues(proposal.risks))
  } else {
    // Compatibility only: profile/source-bound plans never evaluate or
    // fall back to the legacy model-asserted risk exemption mechanism.
    const highRiskNodes = new Set(proposal.risks.filter(risk => risk.severity === 'high').map(risk => risk.node_id))
    const access = taskAccess(brief.requirements_contract)
    const independentTextWork = access.noNetwork && access.noWorkspaceRead
      && workflow?.nodes.every(node => node.type === 'agent' && node.sideEffectPolicy === 'pure'
      && !node.declaredTools.length) && proposal.steps.every(step => !step.tools.length)
      && proposal.deliverables.every(item => item.acceptance.kind === 'chat/text_result')
      && workflow.nodes.some(node => !node.dependsOn.length && !highRiskNodes.has(node.id)
        && proposal.deliverables.some(item => item.node_id === node.id))
    for (const risk of proposal.risks) {
      const citedGap = risk.partial_result && risk.node_id && nodes.has(risk.node_id) && independentTextWork
        && brief.requirements_contract?.constraints.some(c => c.kind === 'report_data_gap'
          && c.source_message_id === risk.partial_result!.source_message_id && c.quote === risk.partial_result!.quote
          && brief.requirements_contract!.sources.some(s => s.message_id === c.source_message_id && authorizesDataGap(s.text, c.quote)))
      const issue=planRiskIssue(risk,brief,proposal,workflow,Boolean(citedGap),legacyApproved && proposal.risk_policy === undefined)
      if(issue)issues.risks.push(issue)
    }
  }
  for (const risk of proposal.risks) {
    if (risk.node_id !== undefined && !steps.has(risk.node_id)) issues.risks.push('风险引用了不存在的计划步骤。')
  }
  const results = checks.map((check) => ({ check, passed: issues[check].length === 0, issues: [...new Set(issues[check])] }))
  return { ready: results.every((result) => result.passed), checks: results }
}
