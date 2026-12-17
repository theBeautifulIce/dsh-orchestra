import { DEV_PREFIX } from '../core/development-contract.ts'
import { OrchError } from '../core/errors.ts'
import { roleIneligibility, rolePlanIneligibility } from '../core/role-eligibility.ts'
import { taskAccess } from '../core/task-access.ts'
import { resolveRole, roleProjectKey } from './fixed-roles.ts'
import { localWorkflowWorkspace } from './local-workflow-directory.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { PlanInput, TaskPlanProposal, WorkflowCandidate, EmbeddedRoleSkills } from './task-plan-schema.ts'
import { type Deliveries, publicationKinds } from './task-plan-snapshot.ts'

export function roleAccess(tx: ReadTx, scope: string | undefined, brief: PlanInput, embedded?: EmbeddedRoleSkills) {
  const { restricted, noWorkspaceRead } = taskAccess(brief.requirements_contract)
  const workspace = noWorkspaceRead && embedded && scope ? localWorkflowWorkspace(tx, scope) : null
  const embeddedSkills = workspace && embedded ? embedded(roleProjectKey(workspace.workspace_id,workspace.workspace_path)) : []
  const chatOnly = brief.requirements_contract?.constraints.some(c => c.kind === 'chat_only')
  return { restricted, noWorkspaceRead, embeddedSkills, chatOnly }
}

export function roleFitsStep(workflow: WorkflowCandidate, node: WorkflowCandidate['nodes'][number] | undefined,
  role: Parameters<typeof roleIneligibility>[0], tools: readonly string[], access: ReturnType<typeof roleAccess>,
  deliverables?: Deliveries, check = roleIneligibility): boolean {
  return node?.type === 'agent' && !check(role, {
    commands: node.declaredTools, selected: tools, ...access,
    attachmentAvailable: !access.chatOnly && (!deliverables || publicationKinds(node.id,tools,deliverables).includes('artifact')),
    development: workflow.workflowId.startsWith(DEV_PREFIX), allowsIndependent: node.allowsIndependentRole === true,
  })
}

export function canGrantMaterial(tx: ReadTx, scope: string | undefined, proposal: TaskPlanProposal, nodeId: string) {
  const step = proposal.steps.find(step => step.node_id === nodeId)
  if (!step) return false
  if (!step.role_binding) return true
  return !!scope && resolveRole(tx, step.role_binding, scope).endpoint === 'local'
}

export function assertRoleAssignments(tx: ReadTx, workflow: WorkflowCandidate, brief: PlanInput, proposal: TaskPlanProposal,
  scope: string | undefined, stage: { embedded?: EmbeddedRoleSkills } | 'dispatch') {
  const assigned = proposal.steps.filter(step => step.role_binding)
  if (!assigned.length) return
  if (!scope) throw new OrchError('FORBIDDEN', '无法核验角色分派的原项目')
  // A revoked live grant must not stall completed or unrelated steps. The
  // executor records a visible, recoverable wait for the affected node only.
  const check = stage === 'dispatch' ? rolePlanIneligibility : roleIneligibility
  const access = roleAccess(tx, scope, brief, stage === 'dispatch' ? undefined : stage.embedded)
  for (const step of assigned) {
    const role = resolveRole(tx, step.role_binding!, scope)
    if (stage !== 'dispatch' && role.endpoint !== 'local' && brief.materials?.some(m => m.nodes.includes(step.node_id))) {
      throw new OrchError('FORBIDDEN', '独立执行端不能读取本地任务材料，请调整分工后再启动')
    }
    const node = workflow.nodes.find(node => node.id === step.node_id)
    if (!roleFitsStep(workflow, node, role, step.tools, access, proposal.deliverables, check)) {
      throw new OrchError('CONFIRMATION_MISMATCH', '计划中的角色无法执行「' + (node?.title ?? step.node_id) + '」，请重新准备计划', { node_id: step.node_id })
    }
  }
}
