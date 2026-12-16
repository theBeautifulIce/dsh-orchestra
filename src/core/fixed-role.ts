import { z } from 'zod'
import { MODEL_REF_RE } from '../executor/model-routing.ts'

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\r\n]+$/u)
const names = z.array(line(128)).max(32).refine(v => new Set(v).size === v.length)
export const roleTemplateSchema = z.strictObject({
  max_results: z.number().int().min(1).max(3),
  expression: z.string().trim().max(1200),
  require_attachment: z.boolean(),
})
export const roleSettingsSchema = z.strictObject({
  instructions: z.string().trim().max(6000),
  template: roleTemplateSchema,
  tools: names, plugins: names, skills: names, mcp: names,
  // Absent on existing versions. A permission and a requirement are independent.
  optional_tools: names.optional(), optional_mcp: names.optional(),
  model: line(128).regex(MODEL_REF_RE).nullable(), memory: z.enum(['off','project']),
  endpoint: z.enum(['local','independent']),
})
// Only the repair editor may read an over-limit historical definition.
export const storedRoleSchema = roleSettingsSchema.extend({
  name: line(64), brief: line(240), tags: names, enabled: z.boolean(),
  projects: z.array(line(128)),
  overrides: z.record(line(128),roleSettingsSchema.partial().extend({ template: roleTemplateSchema.partial().optional() })),
})
export const roleDefinitionSchema = storedRoleSchema.extend({
  projects: storedRoleSchema.shape.projects.max(64),
  overrides: storedRoleSchema.shape.overrides.refine(o => Object.keys(o).length <= 64),
})
export type FixedRole = z.infer<typeof roleDefinitionSchema>
export const roleBindingSchema = z.strictObject({
  role_id: z.uuid(), version: z.number().int().positive(), project: line(128),
  name:line(64).optional(),
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
})
export type RoleBinding = z.infer<typeof roleBindingSchema>
export function effectiveRole(definition: FixedRole, project: string) {
  const defaults = Object.fromEntries(Object.keys(roleSettingsSchema.shape).filter(key => Object.hasOwn(definition,key)).map(key => [key, definition[key as keyof FixedRole]]))
  const overrides = definition.overrides[project]
  return roleSettingsSchema.parse({ ...defaults, ...overrides, template: { ...definition.template, ...overrides?.template } })
}
export function roleDeliverySchema(maxResults: number) {
  return z.strictObject({
    status: z.enum(['完成','部分完成','阻塞']), summary: line(60),
    results: z.array(z.strictObject({text: line(80), evidence: line(256)})).max(maxResults),
    gap: line(80).optional(), next: line(80).optional(),
  }).superRefine((v,ctx)=>{
    if(v.status !== '阻塞' && !v.results.length) ctx.addIssue({code:'custom',path:['results'],message:'至少一项有证据的结果'})
    if(v.status !== '完成' && (!v.gap || !v.next)) ctx.addIssue({code:'custom',path:['gap'],message:'缺口和下一步必填'})
    if(v.status === '完成' && (v.gap || v.next)) ctx.addIssue({code:'custom',path:['gap'],message:'完成不能同时申报缺口'})
  })
}
export function roleGrade(count: number):'R'|'SR'|'SSR'|'UR' {
  return count >= 50 ? 'UR' : count >= 20 ? 'SSR' : count >= 5 ? 'SR' : 'R'
}
export type EffectiveRole = ReturnType<typeof effectiveRole>
export const defaultRole:FixedRole={
  name:'', brief:'',tags:[],enabled:true,projects:[],overrides:{},
  instructions:'',template:{max_results:3,expression:'先说结论，每项只陈述一个可核验的事实。',require_attachment:false},
  tools:[],plugins:[],skills:[],mcp:[],model:null,memory:'off',endpoint:'local',
}
