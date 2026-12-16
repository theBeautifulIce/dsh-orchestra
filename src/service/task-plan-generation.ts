import { generatedGraphPositions } from '../core/generated-graph.ts'
import { z } from 'zod'
import { callPlanningStage } from './planning-stage.ts'
import type { PlanningTimeoutSnapshot } from './planning-settings.ts'
import type { PlanInput, PlanningMaterialInput } from './task-plan-schema.ts'
import type { TaskPlanningOptions } from './task-planning.ts'
import { OrchError } from '../core/errors.ts'
import { assertApprovalNodeConfig } from '../core/workflow-def.ts'
import { validatePublishLayer, validateSaveLayer, type PublishContext, type WorkflowDoc } from '../core/workflow-doc.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import { safePlanningLabel } from '../core/source-bound-planning.ts'

const GENERATED_NODE_TYPES = new Set(['trigger', 'agent', 'wait', 'approval'])
/** 默认运行时允许的节点类型（发布层校验用） */
export const DEFAULT_RUNTIME_NODE_TYPES: ReadonlySet<string> = new Set(['agent', 'wait', 'approval'])

const generatedDocSchema = z.object({
  name: z.string().trim().min(1).max(80),
  nodes: z.array(z.object({
    node_id: z.string().trim().min(1).max(64),
    type: z.string().trim().min(1).max(32).optional(),
    title: z.string().trim().max(80).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    contract: z.object({ description: z.string().trim().min(1).max(2000).optional() }).optional(),
  })).min(1).max(50),
  // route 由发布层校验（branch 才需要 route 对象），主脑草案里的 route 一律丢弃
  edges: z.array(z.object({
    from: z.string().trim().min(1).max(64),
    to: z.string().trim().min(1).max(64),
  })).max(200).default([]),
})

/** 节点号必须合法且唯一：/^[a-z][a-z0-9_]{0,63}$/ */
function sanitizeNodeId(raw: string, used: Set<string>): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 64)
  const base = (/^[a-z]/.test(cleaned) ? cleaned : 'n_' + cleaned).slice(0,64)
  let candidate = base
  let index = 2
  while (used.has(candidate)) {
    candidate = (base.slice(0, 58) + '_' + index).slice(0, 64)
    index += 1
  }
  used.add(candidate)
  return candidate
}

/** 只留服务端登记过的只读工具：发布层不允许未注册或可写的工具 */
function allowedReadOnlyTools(config: Record<string, unknown> | undefined, registry: ToolRegistry | undefined): string[] {
  const allow = (config?.tools as { allow?: unknown } | undefined)?.allow
  if (!Array.isArray(allow)) return []
  const kept: string[] = []
  for (const tool of allow) {
    if (typeof tool !== 'string') continue
    if (registry?.lookup(tool)?.capability !== 'read_only') continue
    if (!kept.includes(tool)) kept.push(tool)
  }
  return kept
}

/** 等待节点的配置必须完整，否则拒绝生成，不删除业务节点 */
function validWaitConfig(config: Record<string, unknown> | undefined): boolean {
  const kind = config?.wait_kind
  const match = config?.match as { type?: unknown } | undefined
  const maxWait = config?.max_wait_ms
  return (kind === 'event' || kind === 'timer')
    && typeof match?.type === 'string' && match.type.length > 0
    && typeof maxWait === 'number' && Number.isInteger(maxWait) && maxWait > 0
}

/** 把主脑给的流程草案整理成可保存、可发布的流程文档 */
export function buildAutoDoc(draft: unknown, registry: ToolRegistry | undefined, runtimeNodeTypes: ReadonlySet<string>): WorkflowDoc {
  // Model geometry is presentation, not an execution contract. Zod ignores
  // it, and the host computes positions after strict dependency validation.
  const parsed = generatedDocSchema.safeParse(draft)
  if (!parsed.success) throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑生成的流程不符合约定结构', {
    fields: parsed.error.issues.slice(0,12).map(issue=>issue.path.join('.')), validation_codes: parsed.error.issues.slice(0,12).map(issue=>issue.code),
  })
  const source = parsed.data
  const used = new Set<string>()
  const idMap = new Map<string, string>()
  const nodes: WorkflowDoc['nodes'] = []
  source.nodes.forEach((node, index) => {
    const type = node.type ?? 'agent'
    if (!GENERATED_NODE_TYPES.has(type)) throw new OrchError('WORKFLOW_DEFINITION_INVALID','生成流程包含当前不支持的节点',{fields:[`nodes.${index}.type`]})
    if(idMap.has(node.node_id))throw new OrchError('WORKFLOW_DEFINITION_INVALID','生成流程包含重复节点',{fields:[`nodes.${index}.node_id`]})
    const id = sanitizeNodeId(node.node_id, used)
    idMap.set(node.node_id, id)
    if (type === 'wait' && !validWaitConfig(node.config)) throw new OrchError('WORKFLOW_DEFINITION_INVALID','等待节点缺少有效配置',{fields:[`nodes.${index}.config`]})
    const config: Record<string, unknown> = {}
    if (type === 'wait') Object.assign(config, node.config ?? {})
    if (type === 'approval') {
      const approval = node.config
      assertApprovalNodeConfig(approval)
      Object.assign(config, { prompt: approval.prompt.trim(), on_timeout: approval.on_timeout })
    }
    if (type === 'agent') {
      const tools = allowedReadOnlyTools(node.config, registry)
      config.side_effect_policy = 'pure'
      if (tools.length > 0) config.tools = { allow: tools }
    }
    nodes.push({
      node_id: id, type,
      title: safePlanningLabel(node.title || id, type === 'approval' && typeof config.prompt === 'string' && config.prompt.length <= 80 ? safePlanningLabel(config.prompt, id) : id),
      position: { x:0, y:0 },
      config,
      ...(node.contract?.description ? { contract: { description: node.contract.description } } : {}),
    })
  })
  // Host adds a synthetic trigger only when none was supplied. Reject
  // multiple entries, duplicate, dangling and invalid edges; never delete them.
  const triggers = nodes.filter(node=>node.type==='trigger')
  if(triggers.length>1)throw new OrchError('WORKFLOW_DEFINITION_INVALID','生成流程包含多个入口',{fields:['nodes']})
  const trigger=triggers[0]?.node_id??sanitizeNodeId('start',used)
  if(!triggers.length)nodes.unshift({node_id:trigger,type:'trigger',title:'开始',position:{x:0,y:0},config:{}})
  const edges:WorkflowDoc['edges']=source.edges.map((edge,index)=>{
    const from=idMap.get(edge.from),to=idMap.get(edge.to)
    if(!from||!to)throw new OrchError('WORKFLOW_DEFINITION_INVALID','依赖引用不存在的步骤',{fields:[`edges.${index}`]})
    return {from,to}
  })
  // Only a host-inserted trigger gets mechanical root edges. If the model
  // supplied its own trigger, a disconnected node may be a missing approval
  // dependency; reject it instead of changing the business topology.
  if(!triggers.length){
    const incoming=new Set(edges.map(edge=>edge.to))
    for(const node of nodes)if(node.node_id!==trigger&&!incoming.has(node.node_id))edges.push({from:trigger,to:node.node_id})
  }
  const positions=generatedGraphPositions(nodes,edges)
  for(const node of nodes)node.position=positions.get(node.node_id)!
  const doc: WorkflowDoc = { name: safePlanningLabel(source.name, '任务专属流程'), nodes, edges }
  const saved = validateSaveLayer(doc, { expectedName: doc.name })
  if (saved.report.errors.length > 0) {
    throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑生成的流程没有通过保存层校验', {
      fields: saved.report.errors.slice(0,12).map(issue=>issue.path.slice(1).replaceAll('/','.')), validation_codes: saved.report.errors.slice(0,12).map(issue=>issue.code),
    })
  }
  const ctx: PublishContext = { registeredNodeTypes: runtimeNodeTypes, publishedVersions: () => true }
  const issues = validatePublishLayer(doc, ctx)
  if (issues.length > 0) {
    throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑生成的流程无法发布，请检查步骤和依赖', { issues: issues.slice(0, 12),fields:issues.slice(0,12).map(issue=>issue.path.slice(1).replaceAll('/','.')),validation_codes:issues.slice(0,12).map(issue=>issue.code) })
  }
  return doc
}

export function generateTaskDraft(brief: PlanInput, options: TaskPlanningOptions | undefined, budget: PlanningTimeoutSnapshot,
  caller: AbortSignal, materials?: readonly PlanningMaterialInput[]) {
  const generator = options?.workflowGenerator
  if (!generator) {
    throw new OrchError('VERDICT_UNSUPPORTED', '主脑判定没有可用流程，但服务端没有装配流程生成能力')
  }
  const goal = [brief.goal, ...brief.requirements.map((item) => item.text)].join('；')
  const generationInput = { goal, ...(brief.requirements_contract && { requirements_contract: brief.requirements_contract }), ...(materials?.length&&{planning_materials:materials}) }
  // Model work stays outside all writer transactions.
  return callPlanningStage(
    (signal, onProgress) => onProgress ? generator(generationInput, signal, onProgress) : generator(generationInput, signal), caller,
    { timeout: '主脑没有在时限内生成流程', failure: '主脑暂时未能生成流程', stage: 'workflow_generation' },
    options.workflowStreamProgress ? budget.taskStage : budget.task, options.workflowStreamProgress ? budget.idle : null,
  )
}
