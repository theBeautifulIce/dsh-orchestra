import { roleBindingSchema } from '../core/fixed-role.ts'
import { developmentRule, type DevelopmentRule } from '../core/development-contract.ts'
import { PLAN_RUNTIME_GUARDS, type PlanRuntimeGuard } from '../core/plan-risk.ts'
import {
  requirementsContractSchema,
  constraintBindingSchema,
  type RequirementsContract,
} from '../core/task-requirements.ts'
import { draftReferenceSchema } from './task-plan-drafts.ts'
import type { PlanMaterial } from './plan-materials.ts'
import { z } from 'zod'
import { MODEL_COMPLEXITIES, MODEL_REF_RE } from '../executor/model-routing.ts'
import { ARTIFACT_MAX_BYTES } from './artifact-store.ts'
import { SOURCE_BOUND_PLANNING, CURRENT_SOURCE_BOUND_PLANNING } from '../core/source-bound-planning.ts'

const claim = z.string().trim().min(1).max(500)
const key = z.string().min(1).max(128)
const goalIds = z.array(key).min(1).max(13)
const stepSchema = z.strictObject({
  fixed_role_reason:z.string().trim().min(1).max(160).optional(), fixed_role_id:z.uuid().optional(), fixed_role_version:z.number().int().positive().optional(), role_binding:roleBindingSchema.optional(),
  node_id: key,
  description: z.string().trim().min(1).max(8000),
  source_fragment_ids: z.array(key).max(100).optional(),
  goal_ids: z.array(key).max(13),
  depends_on: z.array(key).max(100),
  tools: z.array(key).max(20),
  material_refs: z.array(z.string().min(1).max(128)).max(8).optional(),
  complexity: z.enum(MODEL_COMPLEXITIES),
  model_reason: z.string().trim().min(1).max(240),
  preferred_model_ref: z.string().regex(MODEL_REF_RE).optional(),
})
export const modelCalibrationSchema = z.strictObject({ steps: z.array(stepSchema.pick({ node_id: true, complexity: true, model_reason: true })).min(1).max(100) })
const acceptance = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('artifact'), file_name: z.string().trim().min(1).max(240),
    minimum_bytes: z.number().int().min(1).max(ARTIFACT_MAX_BYTES),
    development: z.custom<DevelopmentRule>(value => developmentRule(value) !== null).optional() }),
  z.strictObject({ kind: z.literal('tool_evidence'), tool: key, exit_code: z.literal(0),
    command_hash: z.string().regex(/^[0-9a-f]{64}$/u).optional() }),
  z.strictObject({ kind: z.literal('chat/text_result') }),
])
export const legacyProposalSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  workflow_id: key,
  workflow_version: z.string().regex(/^[1-9]\d{0,14}$/),
  steps: z.array(stepSchema).min(1).max(100),
  deliverables: z.array(z.strictObject({ title: claim, node_id: key, goal_ids: goalIds, acceptance })).min(1).max(20),
  // A host stamp, not permission; included in the immutable approved content hash.
  risk_policy: z.literal('host-facts-v1').optional(),
  planning_protocol: z.enum([SOURCE_BOUND_PLANNING,CURRENT_SOURCE_BOUND_PLANNING]).optional(),
  engine_contract: z.strictObject({version:z.literal(1),source_scope:z.string().regex(/^[a-f0-9]{64}$/u),
    workflow_hash:z.string().regex(/^[a-f0-9]{64}$/u).nullable(),requirements_hash:z.string().regex(/^[a-f0-9]{64}$/u),
    execution_hash:z.string().regex(/^[a-f0-9]{64}$/u),acceptance_hash:z.string().regex(/^[a-f0-9]{64}$/u),
    conditions_hash:z.string().regex(/^[a-f0-9]{64}$/u)}).optional(),
  risks: z.array(z.strictObject({ severity: z.enum(['low', 'medium', 'high']), description: claim, mitigation: claim,
    node_id: key.optional(), partial_result: z.strictObject({ source_message_id: key, quote: z.string().min(1).max(2000) }).optional(),
    runtime_guard: z.enum(PLAN_RUNTIME_GUARDS).optional(), guard_constraint_id: key.optional(), precondition_unmet: z.literal(true).optional() })).max(20),
})
export const proposalSchema = legacyProposalSchema.extend({
  constraint_bindings: z.array(constraintBindingSchema).max(40).optional(),
})
// A separate, strict planner-facing IR. The service supplies prose, dependencies
// and the condition representation; none may be injected through this schema.
export const sourceBoundProposalSchema = proposalSchema.omit({ steps:true, risks:true, engine_contract:true, risk_policy:true, planning_protocol:true }).extend({
  steps:z.array(stepSchema.omit({role_binding:true,description:true,depends_on:true,source_fragment_ids:true}).extend({
    source_fragment_ids:z.array(key).max(100),
    source_quotes:z.array(z.strictObject({fragment_id:key,quote:z.string().min(1).max(500)})).min(1).max(100).optional(),
  })).min(1).max(100),
  open_conditions:z.array(z.strictObject({description:claim,required_resolution:claim,node_id:key.optional()})).max(19),
})

/**
 * 「没有可用的候选流程」信号：主脑判定候选池里没有一个适合这次任务时显式回这个分支，
 * 服务端据此自动生成任务专属流程（task_local）。用独立分支而不是空字符串或魔法值，
 * 免得和正常提案混淆。
 */
export const noCandidateSchema = z.strictObject({
  kind: z.literal('no_candidate'),
  reason: z.string().trim().min(1).max(500),
})
export type PlannerOutcome = { kind: 'proposal'; proposal: TaskPlanProposal } | { kind: 'no_candidate'; reason: string }

export const planInputSchema = z.strictObject({
  goal: z.string().trim().min(1).max(2000),
  requirements: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  revises: draftReferenceSchema.optional(),
  requirements_contract: requirementsContractSchema.optional(),
  // 用户明确指定流程时，约束进结构化字段，而不是让主脑再猜一次（P02）。
  workflow_id: z.string().trim().min(1).max(120).optional(),
  workflow_version: z.string().regex(/^[1-9]\d{0,14}$/u).optional(),
}).refine(input => input.workflow_version === undefined || input.workflow_id !== undefined, {
  path: ['workflow_id'], message: '指定版本还需要流程 ID',
})
export const planConfirmSchema = z.strictObject({
  plan_id: z.uuidv7(), content_hash: z.string().regex(/^[0-9a-f]{64}$/), confirmed: z.literal(true),
})

export const materialGrantSchema = z.strictObject({
  operation_id: z.uuidv7(), plan_id: z.uuidv7(), content_hash: z.string().regex(/^[0-9a-f]{64}$/u),
  nodes: z.array(key).min(1).max(100),
  items: z.array(z.strictObject({ name: z.string().max(120), body: z.string().max(65536) })).min(1).max(8),
})
export const materialRevokeSchema = z.strictObject({
  plan_id: z.uuidv7(), content_hash: z.string().regex(/^[0-9a-f]{64}$/u), material_id: z.uuidv7(),
})

export type TaskPlanInput = z.infer<typeof planInputSchema>
export type TaskPlanProposal = z.infer<typeof proposalSchema>
export type PlanConfirm = z.infer<typeof planConfirmSchema>
type Goal = { id: string; text: string }
export type PlanningMaterialInput = { id:string; name:string; digest:string; bytes:number; source_message_id?:string; body:string }
export type PlanInput = { assignment_stamp?: import('../core/plan-assignment.ts').AssignmentStamp; goal: string; requirements: Goal[]; workflow_id?: string; workflow_version?: string; materials?: PlanMaterial[]; requirements_contract?: RequirementsContract }
export type WorkflowCandidate = {
  workflowId: string; version: string; title: string
  nodes: Array<{ id: string; type: string; title?: string; description?: string; approvalPrompt?: string; sideEffectPolicy?: string; allowsIndependentRole?: boolean; dependsOn: string[]; conditionalFanout?: boolean; runtime_risk_guard?: PlanRuntimeGuard; toolAllow: string[]; declaredTools: string[]; subflowTools?: string[] }>
}
export type PublishedChoice = { workflow: WorkflowCandidate; hash: string }
export type PlannerCorrection = { fields: readonly string[]; reason?: 'plan_source_scope_overlap' | 'plan_source_quote_invalid'; conflicting_nodes?: readonly string[] }

/** Trusted host lookups are always bound to the ledger's source project. */
export type EmbeddedRoleSkills = (project: string) => readonly string[]
export const checks = ['workflow', 'coverage', 'deliverables', 'tools', 'dependencies', 'risks'] as const
export type PlanCheck = (typeof checks)[number]
export type PlanQuality = { ready: boolean; checks: Array<{ check: PlanCheck; passed: boolean; issues: string[] }> }
export type TaskPlanView = {
  team_notice?:string
  plan_id: string
  contract_version?: 1 | 2
  content_hash: string
  brief: PlanInput
  proposal: TaskPlanProposal
  quality: PlanQuality
  created_at: string
  material_recipients?: string[]
  material_states?: Array<{ id: string; state: 'active' | 'revoked' | 'expired'; expires_ms: number }>
  launch: { task_id: string; run_id: string } | null
  /** 自动生成的流程归属的预留任务号（只有自动生成的计划才有） */
  owner_task_id?: string | null
  /** 自动生成并发布的任务专属流程号（只有自动生成的计划才有） */
  auto_workflow_id?: string | null
}
