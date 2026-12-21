import { routeEdit, type RoutePin, type RouteOptions } from './model-choice.ts'
import { z } from 'zod'
import type { TaskPlanView } from '../service/task-plan-schema.ts'
import type { TeamEntry } from './role-team.ts'

const hash = z.string().regex(/^[0-9a-f]{64}$/u)
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const node = z.string().min(1).max(256)
const role = z.strictObject({ role_id: z.uuid(), version })
const base = { plan_id: z.uuidv7(), content_hash: hash }
const orderChange=z.strictObject({before:node,after:node})
export type OrderChange=z.infer<typeof orderChange>
const change = {
  order:z.array(orderChange).min(1).max(100).optional(),
  models: z.array(routeEdit).min(1).max(100).optional(),
  team: z.strictObject({ id: z.uuid(), revision: version }).optional(),
  assignments: z.array(role.extend({ node_id: node })).max(100),
  restrict: z.array(z.strictObject({ id: z.string().min(1).max(128), nodes: z.array(node).min(1).max(100) })).max(8),
}

// A caller specifies intent only. The host supplies role digests, project,
// workflow, assignments' evidence, model routes and the new approval hash.
export const planAssignmentCommand = z.discriminatedUnion('action', [
  z.strictObject({ ...base, action: z.literal('options') }),
  z.strictObject({ ...base, action: z.literal('preview'), ...change }),
  z.strictObject({ ...base, action: z.literal('apply'), ...change,
    preview_hash: hash, confirmed: z.literal(true), operation_id: z.uuidv7() }),
])
const adviceCommand=z.strictObject({ ...base, action:z.literal('suggest'), request_id:z.uuidv7(), advice_hash:hash,
  instruction:z.string().trim().min(1).max(800),team:change.team,assignments:change.assignments })
export const planAssignmentRequest=z.union([planAssignmentCommand,adviceCommand])
export type AdviceRequest=z.infer<typeof adviceCommand>
export type AssignmentAdvice=Pick<AdviceRequest,'plan_id'|'content_hash'|'request_id'|'advice_hash'|'assignments'> &
  {kind:'suggestion';meter?:import('./brain-usage.ts').BrainMeasurement}
export type PlanAssignmentCommand = z.infer<typeof planAssignmentCommand>
export type AssignmentIntent = Omit<Extract<PlanAssignmentCommand, { action: 'preview' }>, 'action'>
export type AssignmentStamp = { version: 1; models?:RoutePin[]; team?: { id: string; revision: number; name: string; nodes: string[] } }
export type AssignmentStep = {
  id: string; title: string; ordinal: number; current: string; current_role_id?:string
  models?:RouteOptions; fromTeam?: boolean; eligible: string[]; dependencies: string[]; locked?: string
}
export type AssignmentOptions = {
  kind: 'options'; advice_hash?:string; plan_id: string; content_hash: string; steps: AssignmentStep[]
  order?:{choices:[number,number][];reason?:string}
  teams: TeamEntry[]; roles: { id: string; name: string; version: number; endpoint: string }[]
}
export type AssignmentDiff = {
  title: string; before: string; after: string; model?: string; materials?: string[]; duty?: string
}
export type AssignmentPreview = {
  kind: 'preview'; plan_id: string; content_hash: string; preview_hash: string
  changes: AssignmentDiff[]; team?: AssignmentStamp['team']
}
export type AssignmentReply = AssignmentOptions | AssignmentPreview | { kind: 'applied'; plan: TaskPlanView }
