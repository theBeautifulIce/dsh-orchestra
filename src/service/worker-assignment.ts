import { z } from 'zod'
import { requiresHandoffReview, type HandoffSnapshot } from '../core/command-handoff.ts'
import { contractAgentRoster, explicitApprovalNames, type RequirementsContract } from '../core/task-requirements.ts'
import { safePlanningLabel, type SourceFragment } from '../core/source-bound-planning.ts'
import { ARTIFACT_MAX_BYTES } from './artifact-store.ts'
import type { PlanInput, WorkflowCandidate } from './task-plan-schema.ts'

// Model-facing data may describe the result. The host owns topology, original
// text, versions, input selection, permissions, gates and completion evidence.
const title = z.string().trim().min(1).max(80)
export const assignmentSchema = z.strictObject({
  results: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('chat/text_result'), title }),
    z.strictObject({ kind: z.literal('artifact'), title, file_name: z.string().trim().min(1).max(240),
      minimum_bytes: z.number().int().positive().max(ARTIFACT_MAX_BYTES) }),
  ])).min(1).max(20),
})
export type WorkerAssignment = z.infer<typeof assignmentSchema>

export function boundAssignment(snapshot: HandoffSnapshot, currentOnly: boolean,
  contract: RequirementsContract, assignment: WorkerAssignment | undefined) {
  if (!assignment || !currentOnly || snapshot.plan_only || snapshot.omitted || snapshot.nonText
    || snapshot.materials?.length || snapshot.materials_omitted || snapshot.current_materials_unknown
    || !eligible(contract, snapshot.current.text)) return
  return { snapshot: snapshot.snapshot_sha256, assignment }
}

function eligible(contract: RequirementsContract, goal: string) {
  const h = contract.handoff
  return h && !requiresHandoffReview(h) && !h.adopted_message_id && h.proposed_brief === goal
    && contract.sources.length === 1 && contract.sources[0]!.message_id === h.command_message_id
    && contract.sources[0]!.text === goal && contract.start_policy === 'immediate'
    && !contract.workflow_references?.length && !contract.workspace_file_requirements?.length
    && !contractAgentRoster(contract.sources) && !explicitApprovalNames(goal).length
    && contract.constraints.every(c => ['chat_only', 'no_workspace_files', 'no_workspace_read', 'no_network',
      'read_only', 'no_external_send', 'no_external_tools', 'preserve_input'].includes(c.kind))
}

export function assignmentFor(brief: PlanInput, binding: ReturnType<typeof boundAssignment>) {
  const contract = brief.requirements_contract
  if (!binding || !contract || contract.handoff?.snapshot_sha256 !== binding.snapshot
    || brief.workflow_id || brief.workflow_version || brief.requirements.length || brief.materials?.length
    || !eligible(contract, brief.goal)) return
  return assignmentSchema.parse(binding.assignment)
}

export function singleWorkerDraft(assignment: WorkerAssignment) {
  const name = safePlanningLabel(assignment.results[0]!.title, '完成交办')
  return { name, nodes: [{ node_id: 'start', type: 'trigger' }, { node_id: 'work', type: 'agent', title: name }],
    edges: [{ from: 'start', to: 'work' }] }
}

// This is only input to the same source-bound compiler used for multi-step plans.
export function singleWorkerProposal(assignment: WorkerAssignment, workflow: WorkflowCandidate, fragments: SourceFragment[]) {
  return {
    title: assignment.results[0]!.title, workflow_id: workflow.workflowId, workflow_version: workflow.version,
    steps: [{ node_id: 'work', source_fragment_ids: fragments.map(source => source.id), goal_ids: ['goal'],
      tools: [], complexity: 'routine', model_reason: '单人交办，沿用本来源的执行模型设置' }],
    deliverables: assignment.results.map(({title,...acceptance}) => ({ title, acceptance, node_id: 'work', goal_ids: ['goal'] })),
    open_conditions: [],
  }
}
