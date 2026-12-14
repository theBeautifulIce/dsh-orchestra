import { workflowCommands } from '../core/role-eligibility.ts'
import { fixedWorkflowRiskGuard } from '../core/plan-risk.ts'
import { OrchError } from '../core/errors.ts'
import type { WorkflowDefinition } from '../core/workflow-def.ts'
import type { WorkflowDoc } from '../core/workflow-doc.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import { assertSubworkflowGraphFor } from './commands/subworkflow.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { localWorkflowWorkspace, assertWorkflowWorkspace } from './local-workflow-directory.ts'
import type { WorkflowCatalog } from './workflows.ts'
import type { PlanInput, WorkflowCandidate, PublishedChoice } from './task-plan-schema.ts'

export type PublishedRow = { workflow_id: string; name: string; version: string; content_hash: string }
export const PUBLISHED_SELECT = 'SELECT w.workflow_id, w.name, v.version, v.content_hash, v.doc_json FROM workflows w '
  + "JOIN workflow_versions v ON v.workflow_id = w.workflow_id WHERE w.status = 'active' AND w.scope = 'reusable' "
  + 'AND v.published_by IS NOT NULL'
// 已启动的运行只认自己固定下来的版本：流程被停用、后来又发新版本，都不改变这次运行的绑定
export const PINNED_VERSION_SELECT = 'SELECT w.workflow_id, w.name, v.version, v.content_hash FROM workflows w '
  + 'JOIN workflow_versions v ON v.workflow_id = w.workflow_id'

// 候选检索：先捞一个够大的池子，再按任务适配性排序，最后才截断给主脑。
// 原来按 updated_at 直接取 24 个，更新时间落后的合适流程会被挤掉。
export const CANDIDATE_POOL_LIMIT = 200
export const CANDIDATE_LIMIT = 24
export type CandidateRow = PublishedRow & { doc_json: string | null }
export const CANDIDATE_SELECT = 'SELECT w.workflow_id, w.name, v.version, v.content_hash, v.doc_json FROM workflows w '
  + "JOIN workflow_versions v ON v.workflow_id = w.workflow_id WHERE w.status = 'active' AND w.scope = 'reusable' "
  + 'AND v.published_by IS NOT NULL'
  + ' AND v.version = CAST(w.current_version AS TEXT)'

/** 分词：英文数字词（至少 2 个字符）+ 中文二元组。确定性切分，同样输入同样结果。 */
function tokenize(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  for (const match of lower.matchAll(/[a-z0-9_]+/g)) {
    const word = match[0]
    if (word && word.length >= 2) tokens.push(word)
  }
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (let index = 0; index + 1 < run.length; index += 1) tokens.push(run.slice(index, index + 2))
  }
  return tokens
}

/** 这次任务的目标与要求里出现的词 */
export function goalTokens(brief: PlanInput): Set<string> {
  const text = [brief.goal, ...brief.requirements.map((item) => item.text)].join(' ')
  return new Set(tokenize(text))
}

/** 流程文档里的节点标题与工具名：运行时投影不带标题，只能从 doc_json 取 */
function docSignals(docJson: string | null): { titles: string[]; tools: string[] } {
  const titles: string[] = []
  const tools: string[] = []
  if (!docJson) return { titles, tools }
  let parsed: { nodes?: Array<{ title?: unknown; config?: Record<string, unknown> }> }
  try { parsed = JSON.parse(docJson) as { nodes?: Array<{ title?: unknown; config?: Record<string, unknown> }> } }
  catch { return { titles, tools } }
  for (const node of parsed.nodes ?? []) {
    if (typeof node.title === 'string') titles.push(node.title)
    const allow = (node.config?.tools as { allow?: unknown } | undefined)?.allow
    if (Array.isArray(allow)) for (const tool of allow) if (typeof tool === 'string') tools.push(tool)
  }
  return { titles, tools }
}

/**
 * 任务适配性打分：流程名权重 3、节点标题权重 2、工具名权重 1。
 * 确定性：同样输入同样分数；分数并列时按 workflow_id 稳定排序。
 */
export function relevanceScore(tokens: Set<string>, row: CandidateRow): number {
  const signals = docSignals(row.doc_json)
  const parts: Array<{ text: string; weight: number }> = [
    { text: row.name, weight: 3 },
    ...signals.titles.map((title) => ({ text: title, weight: 2 })),
    ...signals.tools.map((tool) => ({ text: tool, weight: 1 })),
  ]
  let score = 0
  for (const part of parts) {
    const hits = new Set(tokenize(part.text))
    for (const token of tokens) if (hits.has(token)) score += part.weight
  }
  return score
}

/** 并列时的稳定序：workflow_id 升序 */
export function compareWorkflowIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

export function readChoice(catalog: WorkflowCatalog, registry: ToolRegistry | undefined, row: PublishedRow, tx: ReadTx, ownerTaskId: string | null, sourceScope?: string): PublishedChoice | null {
  const workspace = localWorkflowWorkspace(tx, sourceScope)
  assertWorkflowWorkspace(tx,row.workflow_id,workspace)
  const def = catalog.get(row.workflow_id, row.version)
  if (catalog.definitionHash(row.workflow_id, row.version) !== row.content_hash || def.nodes.length > 100) return null
  const nodes = def.nodes.map((node) => {
    const policy = catalog.toolPolicyFor(row.workflow_id, row.version, node.node_id)
    const declaredTools = workflowCommands(policy.allow, policy.deny)
    return {
      id: node.node_id, type: node.type, approvalPrompt: node.approval?.prompt, sideEffectPolicy: node.side_effect_policy,
      ...(node.type === 'agent' && { allowsIndependentRole: catalog.initialAgentEffect(node) === 'pure' }),
      ...(fixedWorkflowRiskGuard(node) && { runtime_risk_guard: fixedWorkflowRiskGuard(node) }),
      ...(node.type === 'parallel' && node.parallel?.join !== 'all' && { conditionalFanout: true }),
      dependsOn: (def.edges ?? []).filter((edge) => edge.to === node.node_id).map((edge) => edge.from),
      declaredTools, toolAllow: declaredTools.filter((tool) => registry?.lookup(tool)?.capability === 'read_only'),
      // 子流程声明的只读工具在计划期就摊开，便于递归校验（P06）。
      ...(node.type === 'subworkflow' && node.subworkflow
        ? { subflowTools: declaredToolsOfSubflow(tx, catalog, registry, node.subworkflow.workflow_id, node.subworkflow.pinned_version, ownerTaskId, workspace) }
        : {}),
    }
  })
  return { workflow: { workflowId: row.workflow_id, version: row.version, title: row.name, nodes }, hash: row.content_hash }
}

/** Descendant tools describe work performed by the fixed children, never by their parent control node. */
function declaredToolsOfSubflow(tx: ReadTx, catalog: WorkflowCatalog, registry: ToolRegistry | undefined,
  workflowId: string, version: number, ownerTaskId: string | null, workspace: ReturnType<typeof localWorkflowWorkspace>): string[] {
  const ref = { workflowId, pinnedVersion: version }
  assertSubworkflowGraphFor(catalog, ref, { requirePublished: true, rootDepth: 1 })
  const found = new Set<string>()
  const visited = new Set<string>()
  function collect(id: string, pin: number): void {
    const key = JSON.stringify([id, pin])
    if (visited.has(key)) return
    visited.add(key)
    assertWorkflowWorkspace(tx,id,workspace)
    const target = tx.get<{ scope: string; owner_task_id: string | null }>(
      'SELECT w.scope, w.owner_task_id FROM workflows w JOIN workflow_versions v USING(workflow_id) '
      + 'WHERE w.workflow_id=? AND v.version=? AND v.published_by IS NOT NULL', [id, String(pin)])
    if (!target) throw new OrchError('WORKFLOW_NOT_PUBLISHED', '找不到已发布的子流程固定版本')
    if (target.scope === 'task_local' && (!ownerTaskId || ownerTaskId !== target.owner_task_id)) {
      throw new OrchError('FORBIDDEN', '该子流程属于另一项任务')
    }
    for (const n of catalog.get(id, pin).nodes) {
      if (n.subworkflow) collect(n.subworkflow.workflow_id, n.subworkflow.pinned_version)
      const policy = catalog.toolPolicyFor(id, pin, n.node_id)
      for (const tool of policy.allow) {
        if (policy.deny.includes(tool)) continue
        if (registry?.lookup(tool)?.capability !== 'read_only') {
          throw new OrchError('TOOL_NOT_ALLOWED', '子流程工具未登记为只读', { workflow_id: id, tool })
        }
        found.add(tool)
      }
    }
  }
  collect(workflowId, version)
  return [...found].sort()
}

/** 版本没加载过时按"固定版本不可用"处理，不让内部错误码漏给调用方 */
export function readChoiceSafe(catalog: WorkflowCatalog, registry: ToolRegistry | undefined, row: PublishedRow, tx: ReadTx, ownerTaskId: string | null, sourceScope?: string): PublishedChoice | null {
  try {
    return readChoice(catalog, registry, row, tx, ownerTaskId, sourceScope)
  } catch (error) {
    if (error instanceof OrchError && [
      'NOT_FOUND', 'WORKFLOW_NOT_PUBLISHED', 'TOOL_NOT_ALLOWED', 'FORBIDDEN',
      'WORKFLOW_SUBWORKFLOW_VERSION_MISSING', 'SUBWORKFLOW_DEPTH_EXCEEDED', 'SUBWORKFLOW_CYCLE',
    ].includes(error.code)) return null
    throw error
  }
}

/** 运行时投影 → 规划器看到的候选流程 */
export function candidateFromRuntime(def: WorkflowDefinition, doc: WorkflowDoc, registry: ToolRegistry | undefined, catalog: WorkflowCatalog): WorkflowCandidate {
  const docs = new Map(doc.nodes.map((node) => [node.node_id, node]))
  const nodes = def.nodes.map((node) => {
    const allow = workflowCommands(node.tools?.allow, node.tools?.deny)
    return {
      id: node.node_id, type: node.type,
      approvalPrompt: node.approval?.prompt,
      ...(fixedWorkflowRiskGuard(node) && { runtime_risk_guard: fixedWorkflowRiskGuard(node) }),
      sideEffectPolicy: node.side_effect_policy,
      ...(node.type === 'agent' && { allowsIndependentRole: catalog.initialAgentEffect(node) === 'pure' }),
      title: docs.get(node.node_id)?.title,
      description: docs.get(node.node_id)?.contract?.description as string | undefined,
      dependsOn: (def.edges ?? []).filter((edge) => edge.to === node.node_id).map((edge) => edge.from),
      declaredTools: allow,
      toolAllow: allow.filter((tool) => registry?.lookup(tool)?.capability === 'read_only'),
    }
  })
  return { workflowId: def.workflow_id ?? '', version: String(def.workflow_version), title: doc.name, nodes }
}
