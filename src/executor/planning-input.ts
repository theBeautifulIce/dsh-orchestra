import { maskPlanningOperands } from '../core/source-bound-planning.ts'
import { contractAgentRoster, requirementsContractSchema } from '../core/task-requirements.ts'
import { taskAccess } from '../core/task-access.ts'
import { chatDeliveryPreference } from '../core/chat-delivery-preference.ts'
import { mayShowPlanningMaterial } from '../core/handoff-materials.ts'
import { OrchError } from '../core/errors.ts'

/** Keep the execution data on the approved plan. The planning model only needs
 * the operation and constraints when the operator has put that operation on hold. */
export function dshPlanningInput(input: unknown): { payload: unknown; offline?: boolean; noWorkspaceRead?: boolean; linkedResults?: boolean; rosterGuide?: string } {
  if (!input || typeof input !== 'object') return { payload: input }
  const materialInput=input as Record<string,unknown>
  const planningMaterials=materialInput.planning_materials
  const parsed = requirementsContractSchema.safeParse(materialInput.requirements_contract)
  if (!parsed.success) {
    if (planningMaterials !== undefined) throw new OrchError('PAYLOAD_SCHEMA_INVALID','规划材料缺少有效的来源契约',{fields:['requirements_contract']})
    return { payload: input }
  }
  const contract = parsed.data
  const { noNetwork: offline, noWorkspaceRead } = taskAccess(contract)
  const roster = contractAgentRoster(contract.sources)
  const group = roster?.count ? { rosterGuide: `用户明确安排${roster.closed ? '总共' : '至少'} ${roster.count} 个不同的代理角色。`
    + (roster.parallelCount > 1 ? `其中 ${roster.parallelCount} 个角色须能同时执行，各自建立独立 agent 步骤。` : '')
    + '每个角色的工作和结果按原文分配。' } : {}
  if (planningMaterials !== undefined && !Array.isArray(planningMaterials))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','规划材料清单无效',{fields:['materials']})
  const projectedMaterials=planningMaterials?.map((item:unknown)=>{
    if(!item||typeof item!=='object'||Array.isArray(item))
      throw new OrchError('PAYLOAD_SCHEMA_INVALID','规划材料引用无效',{fields:['materials']})
    const {id,name,digest,bytes,source_message_id,body}=item as Record<string,unknown>
    return {id,name,digest,bytes,source_message_id,body:mayShowPlanningMaterial(contract,source_message_id,name)
      ? body : '〔任务材料已保留，批准后由获准执行步骤读取〕'}
  })
  const projectedInput=projectedMaterials?{...materialInput,planning_materials:projectedMaterials}:input
  if (!contract.constraints.some(c => c.kind === 'approval_before' && c.scope === 'steps')) {
    const preference = chatDeliveryPreference(contract.sources.map(source => source.text))
    return { payload: projectedInput, offline, noWorkspaceRead, ...group, ...(preference.linksOnly && { linkedResults: true }) }
  }

  const material = new Set<string>()
  // A labelled data field can share a line with the next instruction. Only
  // withhold its value; keep the requested operation and its dependencies.
  const field = /(?:^|[\n，,。！？；;])\s*(?:请\s*)?(?:(?:使用|采用|提供|给定|输入)\s*)?(?:(?:以下|下列|如下|模拟|原始|测试|输入)\s*)*(?:数据|材料|样本)\s*[：:][ \t]*(?:\r?\n[ \t]*)?([^。！？；;\r\n]+)/gu
  for (const source of contract.sources) {
    for (const match of source.text.matchAll(field)) if (match[1]?.trim()) material.add(match[1].trim())
  }
  const placeholder = '〔任务输入已保留，批准后提供〕'
  function defer(text: string) {
    for (const block of material) {
      if (text.trim() && block.includes(text.trim())) return placeholder
      text = text.replaceAll(block, placeholder)
    }
    // Free prose, table rows and copied requirement clauses can contain the
    // same operands without a data label. Keep structural counts (e.g. two
    // steps), named task/card identifiers and the operation; defer operands.
    return maskPlanningOperands(text)
  }
  const brief = input as Record<string, unknown>
  // The ledger keeps the citations. Repeating them alongside the verified
  // constraint IDs in the model request would disclose the same data again.
  const constraints = contract.constraints.map(({ quote: _quote, source_message_id: _source, ...c }) =>
    c.kind === 'approval_before' && c.action ? { ...c, action: defer(c.action) } : c)
  const sourceFragments = Array.isArray(brief.source_fragments) ? brief.source_fragments.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || !('id' in entry) || typeof entry.id !== 'string'
      || !('text' in entry) || typeof entry.text !== 'string') throw new Error('Invalid host planning fragment')
    // IDs are opaque and must not be masked. Only the host keeps the original values.
    return { id: entry.id, text: defer(entry.text) }
  }) : undefined
  const sourceSpans = Array.isArray(brief.source_spans) ? brief.source_spans.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object' || !('id' in entry) || typeof entry.id !== 'string'
      || !('text' in entry) || typeof entry.text !== 'string') throw new Error('Invalid host planning span')
    // A labelled material can cross a span boundary. Do not expose partial
    // pieces of its value through this additional projection.
    return {id:entry.id,text:material.size ? placeholder : defer(entry.text)}
  }) : undefined
  const payload = { ...projectedInput, ...(sourceFragments && {source_fragments:sourceFragments}), ...(sourceSpans && {source_spans:sourceSpans}), ...(typeof brief.goal === 'string' && { goal: defer(brief.goal) }),
    ...(Array.isArray(brief.requirements) && { requirements: brief.requirements.map((item: unknown) =>
      item && typeof item === 'object' && 'text' in item && typeof item.text === 'string' ? { ...item, text: defer(item.text) } : item) }),
    requirements_contract: { version: contract.version, start_policy: contract.start_policy, constraints },
  }
  return { payload, offline, noWorkspaceRead, ...group }
}
