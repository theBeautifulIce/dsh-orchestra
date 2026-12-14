import { frozenLegacyFormSource, storedExplicitFormSources, type FormSource } from '../core/explicit-form-intake.ts'
import { storedRequirementsContractSchema } from '../core/task-requirements.ts'
import { textResultFileName } from './text-result.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { localBoundSource } from './local-task-authority.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { exactTextExpression } from '../core/exact-text-result.ts'
import { assertEngineV2Contract } from '../core/engine-v2-contract.ts'
import {
  legacyProposalSchema,
  proposalSchema,
  type PlanInput,
  type PlanQuality,
  type TaskPlanView,
} from './task-plan-schema.ts'

export type Deliveries = readonly {node_id:string; acceptance:{kind:string}}[]
export function publicationKinds(nodeId: string, tools: readonly string[], deliverables: Deliveries) {
  if (tools.length) return []
  const kinds = deliverables.filter(item => item.node_id === nodeId).map(item => item.acceptance.kind)
  return kinds.every(kind => kind === 'artifact' || kind === 'chat/text_result') ? kinds : []
}
export type PlanRow = {
  contract_version: 1 | 2
  plan_id: string; input_json: string; proposal_json: string; quality_json: string; content_hash: string
  workflow_hash: string | null; launch_operation_id: string; created_at: string
  task_id: string | null; run_id: string | null
  owner_task_id: string | null; auto_workflow_id: string | null
}
export const PLAN_SELECT = `SELECT p.contract_version, p.plan_id, p.input_json, p.proposal_json, p.quality_json, p.content_hash,
  p.workflow_hash, p.launch_operation_id, p.created_at, o.task_id, o.run_id,
  p.owner_task_id, p.auto_workflow_id
  FROM task_plans p LEFT JOIN start_run_operations o ON o.operation_id = p.launch_operation_id`

export function toPlanView(row: PlanRow): TaskPlanView {
  if (row.contract_version !== 1 && row.contract_version !== 2) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '无法读取这份计划的需求契约版本')
  }
  const brief = JSON.parse(row.input_json) as PlanInput
  if ((row.contract_version === 2) !== (brief.requirements_contract !== undefined)) {
    throw new OrchError('CONFIRMATION_MISMATCH', '计划的需求契约与版本不一致')
  }
  if (row.contract_version === 2 && !storedRequirementsContractSchema.safeParse(brief.requirements_contract).success) {
    throw new OrchError('CONFIRMATION_MISMATCH', '计划的结构化需求无法校验')
  }
  const proposal = (row.contract_version === 1 ? legacyProposalSchema : proposalSchema).parse(JSON.parse(row.proposal_json))
  return {
    plan_id: row.plan_id, contract_version: row.contract_version, content_hash: row.content_hash, brief, proposal,
    quality: JSON.parse(row.quality_json) as PlanQuality,
    created_at: row.created_at, launch: row.task_id && row.run_id ? { task_id: row.task_id, run_id: row.run_id } : null,
    owner_task_id: row.owner_task_id, auto_workflow_id: row.auto_workflow_id,
  }
}

export function planHash(view: Pick<TaskPlanView, 'brief' | 'proposal' | 'quality'>, workflowHash: string | null,
  version: 1 | 2 = view.brief.requirements_contract ? 2 : 1): string {
  return sha256Hex(canonicalJson({ schema: version, ...view, workflow_hash: workflowHash }))
}

export function readFrozenFormSources(tx: ReadTx, planId: string, actor: string, scope: string | undefined, brief: PlanInput): FormSource[] {
  const markers = brief.requirements_contract?.sources.filter(source => /^legacy-form-[0-9a-f]{64}$/u.test(source.message_id)) ?? []
  if (!markers.length || !storedExplicitFormSources(brief).pinned) return []
  const predecessors = tx.all<PlanRow>(`WITH RECURSIVE preceding(id) AS (
    SELECT plan_id FROM task_plan_draft_end WHERE successor_id=?
    UNION SELECT d.plan_id FROM task_plan_draft_end d JOIN preceding h ON d.successor_id=h.id
  ) ${PLAN_SELECT} JOIN preceding h ON h.id=p.plan_id WHERE p.created_by=? AND p.contract_version=1`, [planId, actor])
  return predecessors.flatMap(row => {
    if (scope && localBoundSource(tx, 'plan', row.plan_id) !== scope) return []
    const previous = toPlanView(row)
    const { brief, proposal, quality } = previous
    if (row.content_hash !== planHash({ brief, proposal, quality }, row.workflow_hash, row.contract_version)) return []
    const frozen = frozenLegacyFormSource({ plan_id: row.plan_id, content_hash: row.content_hash }, previous.brief)
    return markers.some(source => source.message_id === frozen.message_id && source.text === frozen.text) ? [frozen] : []
  })
}

export function assertApprovedPlan(row: PlanRow, workflowId: string | null, workflowVersion: string | null, tx?:Pick<ReadTx,'get'>): TaskPlanView {
  const view = toPlanView(row)
  const { brief, proposal, quality } = view
  if (!quality.ready || proposal.workflow_id !== workflowId || proposal.workflow_version !== workflowVersion
    || row.content_hash !== planHash({ brief, proposal, quality }, row.workflow_hash, row.contract_version)) {
    throw new OrchError('CONFIRMATION_MISMATCH', '已启动任务的规划内容或固定流程绑定不符')
  }
  if(tx&&isProfileLedger(tx)){
    const scope=localBoundSource(tx,'plan',row.plan_id)
    if(!scope||!row.task_id||localBoundSource(tx,'task',row.task_id)!==scope)throw new OrchError('FORBIDDEN','已批准计划与任务来源不一致')
    assertEngineV2Contract(brief,proposal,row.workflow_hash,scope)
  }
  return view
}

/** Exact artifact obligations of a started, approved task step with no planned tools. */
export function approvedArtifactRequirements(tx: ReadTx, runId: string, nodeId: string) {
  const run = tx.get<{ task_id: string; workflow_id: string; version: string; workflow_definition_hash: string }>(
    'SELECT task_id,workflow_id,CAST(workflow_version AS TEXT) AS version,workflow_definition_hash FROM runs WHERE run_id=?', [runId],
  )
  if (!run?.workflow_definition_hash) return null
  const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE o.run_id=? AND o.task_id=?', [runId, run.task_id])
  if (!row || row.workflow_hash !== run.workflow_definition_hash) return null
  try {
    const { proposal } = assertApprovedPlan(row, run.workflow_id, run.version,tx)
    const step = proposal.steps.find((item) => item.node_id === nodeId)
    if (!step || !publicationKinds(nodeId,step.tools,proposal.deliverables).length) return null
    const rules: Array<{ file_name: string; minimum_bytes: number; textIndex?: number; textTitle?: string; exactExpression?: string }> = []
    for (const [index, item] of proposal.deliverables.entries()) {
      if (item.node_id !== nodeId) continue
      if (item.acceptance.kind === 'artifact') rules.push(item.acceptance)
      else if (item.acceptance.kind === 'chat/text_result') {
        rules.push({ file_name: textResultFileName(index), minimum_bytes: 1, textIndex: index, textTitle: item.title, ...(exactTextExpression(proposal,nodeId) && {exactExpression:exactTextExpression(proposal,nodeId)}) })
      } else return null
    }
    if (!rules.length) return null
    return { planId: row.plan_id, contentHash: row.content_hash, rules }
  } catch {
    return null
  }
}

/** Read only a confirmed plan that launched this exact run and pinned definition. */
export function readApprovedTaskPlanForRun(tx: Pick<Tx, 'get'>, runId: string): TaskPlanView | null {
  const bound = tx.get<{ task_id: string; workflow_id: string | null; workflow_version: string | null;
    workflow_definition_hash: string | null }>(`SELECT task_id,workflow_id,CAST(workflow_version AS TEXT) AS workflow_version,
    workflow_definition_hash FROM runs WHERE run_id=?`, [runId])
  if (!bound) return null
  const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE o.task_id = ? AND o.run_id = ?', [bound.task_id, runId])
  if (!row) return null
  if (row.workflow_hash !== bound.workflow_definition_hash) {
    throw new OrchError('CONFIRMATION_MISMATCH', '运行与已批准计划的流程哈希不符')
  }
  return assertApprovedPlan(row, bound.workflow_id, bound.workflow_version,tx)
}
