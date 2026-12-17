import { z } from 'zod'
import { MODEL_REF_RE, type ModelComplexity } from '../executor/model-routing.ts'

export const routeEdit=z.strictObject({node_id:z.string().min(1).max(256),ref:z.string().regex(MODEL_REF_RE).nullable()})
export const modelChoiceInput=z.strictObject({
  operation_id:z.uuidv7(), action:z.literal('choose'), run_id:z.string().min(1).max(128), node_run_id:z.string().min(1).max(128),
  expected_attempt:z.number().int().positive(), expected_action_generation:z.number().int().nonnegative(),
  preview_hash:z.string().regex(/^[a-f0-9]{64}$/), confirmed:z.literal(true), ref:z.string().regex(MODEL_REF_RE),
})
export type ModelChoiceInput=z.infer<typeof modelChoiceInput>
export type PinnedModel={ref:string;model:string;provider:string;capacity:ModelComplexity}
export type RoutePin={node_id:string;base:PinnedModel;alternative:PinnedModel;revision:number}
export type RouteOptions={base:string;alternatives:string[];prior?:string}
export type ChoiceView=
  | {state:'locked';reason:string}
  | {state:'available';current:string;next:string;provider:string;preview:Omit<ModelChoiceInput,'action'|'operation_id'|'confirmed'>}
