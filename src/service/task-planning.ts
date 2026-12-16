import { roleFitHints } from '../core/role-fit-hints.ts'
import { assertRolesAcceptNewRun, pinRoles, resolveRole, roleCandidates, roleProjectKey } from './fixed-roles.ts'
import { roleIneligibility, rolePlanIneligibility } from '../core/role-eligibility.ts'
import { PLANNING_EVIDENCE_EVENT, withPlanningEvidence } from '../core/planning-evidence.ts'
import { createExplicitFormPreparation, assertLegacyFormSources, type FormSource } from '../core/explicit-form-intake.ts'
import { requiresPanelLaunch } from '../core/source-instructions.ts'
import { handoffPlanningSources, requiresHandoffReview } from '../core/command-handoff.ts'
import { handoffMaterialDigest, mayShowPlanningMaterial } from '../core/handoff-materials.ts'
import { DEV_PREFIX, type DevelopmentRuntimeGuard } from '../core/development-contract.ts'
import {
  bindWorkspaceFileRequirements,
  contractAgentRoster,
  requestedTaskTitle,
  requirementsContractSchema,
  mergeRequirementsContracts,
  type RequirementsContract,
} from '../core/task-requirements.ts'
import { canStartAtRequiredGate, rosterWorkflowIssue } from './task-requirement-checks.ts'
import { completeApprovalBindings, generatedApprovalLabels } from '../core/approval-binding-closure.ts'
import { safeOrcFields } from '../core/diagnostic-fields.ts'
import { taskAccess } from '../core/task-access.ts'
import {
  assertDraftActive,
  discardDraft,
  finishDraftRevision,
  readDraftEnding,
  type DraftRevision,
} from './task-plan-drafts.ts'
import { decodeCursor, encodeCursor, makeCursor } from './queries/cursor.ts'
import { saveMaterials, bindMaterials, revokeMaterial, materialGrant, saveHandoffDraftMaterials, readDraftMaterial, type PlanMaterial } from './plan-materials.ts'
import { restoreInterruptedIntakes } from './chat-intake.ts'
import { readPlanningProgress, bindPlanningProgress } from './chat-planning-progress.ts'
import { runIdempotentCommand, requestHashOf } from './commands/idempotency.ts'
import { z } from 'zod'
import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { uuidv7 } from '../core/ids.ts'
import {
  selectExecutionModel,
  type ModelComplexity,
  type ModelPlanningProfile,
  type ModelRecommendation,
  type ModelRoutingContext,
} from '../executor/model-routing.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { makeTx, withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { bindChatPlan, findChatPlan, type ChatTaskOrigin } from './chat-task-receipts.ts'
import { startTrustedTaskLocalRun } from './commands/start-run.ts'
import { createWorkflow, publishContextFor, publishDraft, runtimeProjection, testWorkflowDraft } from './commands/workflows.ts'
import { withReadTx, type ReadTx } from './queries/read-tx.ts'
import { createPlanningSettingsHost, withPlanningBudget, type PlanningTimeoutSnapshot } from './planning-settings.ts'
import type { NodeSpec } from './dispatcher.ts'
import type { TriggerRunReady } from './task-trigger-dispatch.ts'
import { reserveTaskInTx, createRunInTx } from './runs.ts'
import { localAuthorityScope, localBoundSource, assertLocalBoundSource, bindLocalPlanSource, selectBoundPlanningScope, scopedOperationFields } from './local-task-authority.ts'
import { localWorkflowWorkspace, workspaceWorkflowFilter, assertWorkflowWorkspace, assertArchivedWorkflowPinAvailable } from './local-workflow-directory.ts'
import { definitionHashOf, type WorkflowCatalog } from './workflows.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import {
  CURRENT_SOURCE_BOUND_PLANNING,
  isSourceBoundPlanning,
  planningSourceCatalog,
  planningSourceSpans,
  assertIndependentSourceScopes,
  planningSourceFragments,
  bindSourceSteps,
  completeFixedControlSteps,
  openConditionRisks,
  mayCorrectPlanningShape,
  safePlanningLabel,
  type SourceFragment,
} from '../core/source-bound-planning.ts'
import { exactTextExpression } from '../core/exact-text-result.ts'
import { bindPlanningQuotes, withQuotedSourceRanges } from '../core/planning-source-quotes.ts'
import { dshPlanningInput } from '../executor/planning-input.ts'
import { assertEngineV2Binding, assertEngineV2Contract, compileEngineV2Contract } from '../core/engine-v2-contract.ts'
import {
  modelCalibrationSchema,
  legacyProposalSchema,
  proposalSchema,
  sourceBoundProposalSchema,
  noCandidateSchema,
  type PlannerOutcome,
  planInputSchema,
  materialGrantSchema,
  materialRevokeSchema,
  type TaskPlanInput,
  type TaskPlanProposal,
  type PlanConfirm,
  type PlanningMaterialInput,
  type PlanInput,
  type WorkflowCandidate,
  type PlannerCorrection,
  type EmbeddedRoleSkills,
  type TaskPlanView,
} from './task-plan-schema.ts'
import {
  toolViolations,
  requestedApprovalSteps,
  missingApprovalSteps,
  evaluateTaskPlanQuality,
} from './task-plan-quality.ts'
import {
  type PublishedRow,
  PUBLISHED_SELECT,
  PINNED_VERSION_SELECT,
  CANDIDATE_POOL_LIMIT,
  CANDIDATE_LIMIT,
  type CandidateRow,
  CANDIDATE_SELECT,
  goalTokens,
  relevanceScore,
  compareWorkflowIds,
  readChoice,
  readChoiceSafe,
  candidateFromRuntime,
} from './task-plan-candidates.ts'
import {
  type Deliveries,
  publicationKinds,
  type PlanRow,
  PLAN_SELECT,
  toPlanView,
  planHash,
  readFrozenFormSources,
  assertApprovedPlan,
  readApprovedTaskPlanForRun,
} from './task-plan-snapshot.ts'
import { assignmentFor, singleWorkerDraft, singleWorkerProposal, type WorkerAssignment } from './worker-assignment.ts'
import { DEFAULT_RUNTIME_NODE_TYPES, buildAutoDoc, generateTaskDraft } from './task-plan-generation.ts'
import { callPlanningStage } from './planning-stage.ts'

export { callPlanningStage } from './planning-stage.ts'
export { approvedArtifactRequirements, readApprovedTaskPlanForRun } from './task-plan-snapshot.ts'
export { NATIVE_PRODUCER, deliveryCapabilityIssues, evaluateTaskPlanQuality } from './task-plan-quality.ts'
export {
  planInputSchema,
  planConfirmSchema,
  materialGrantSchema,
  materialRevokeSchema,
  type TaskPlanInput,
  type TaskPlanProposal,
  type PlanConfirm,
  type EmbeddedRoleSkills,
  type PlanQuality,
  type TaskPlanView,
} from './task-plan-schema.ts'

function roleAccess(tx: ReadTx, scope: string | undefined, brief: PlanInput, embedded?: EmbeddedRoleSkills) {
  const { restricted, noWorkspaceRead } = taskAccess(brief.requirements_contract)
  const workspace = noWorkspaceRead && embedded && scope ? localWorkflowWorkspace(tx, scope) : null
  const embeddedSkills = workspace && embedded ? embedded(roleProjectKey(workspace.workspace_id,workspace.workspace_path)) : []
  const chatOnly = brief.requirements_contract?.constraints.some(c => c.kind === 'chat_only')
  return { restricted, noWorkspaceRead, embeddedSkills, chatOnly }
}

function roleFitsStep(workflow: WorkflowCandidate, node: WorkflowCandidate['nodes'][number] | undefined,
  role: Parameters<typeof roleIneligibility>[0], tools: readonly string[], access: ReturnType<typeof roleAccess>,
  deliverables?: Deliveries, check = roleIneligibility): boolean {
  return node?.type === 'agent' && !check(role, {
    commands: node.declaredTools, selected: tools, ...access,
    attachmentAvailable: !access.chatOnly && (!deliverables || publicationKinds(node.id,tools,deliverables).includes('artifact')),
    development: workflow.workflowId.startsWith(DEV_PREFIX), allowsIndependent: node.allowsIndependentRole === true,
  })
}

export type TaskPlanningOptions = {
  ensureCommands?(): Promise<void>
  embeddedRoleSkills?: EmbeddedRoleSkills
  /** Trusted source context supplied by Desktop; not part of the request schema. */
  localSourceScope?: () => string | undefined
  /** Live host guard; checked before every scoped operation and final commit. */
  assertCurrentSource?: () => void
  developmentPlanningGuide?: (brief: PlanInput) => {editor:string[];verifier:string;extra_artifacts:Record<string,string[]>;host_owns_code_and_check_receipts:true;max_repair_rounds?:number;runtime_risk_guards?:readonly DevelopmentRuntimeGuard[];preservation_constraints?:readonly {id:string;quote:string;target:string}[]}
  /** Trusted host only: adds immutable development obligations, and revalidates them at launch. */
  bindDevelopment?: (brief: PlanInput, proposal: TaskPlanProposal, workflowHash: string | null,
    launch: boolean, workflow?: WorkflowCandidate) => TaskPlanProposal
  /** A tool-free adapter may interpret unstructured panel input before any plan or workflow is persisted. */
  interpret?: (input: TaskPlanInput, signal: AbortSignal, previous?: Pick<PlanInput, 'goal' | 'requirements' | 'requirements_contract' | 'workflow_id' | 'workflow_version'>, budget?:PlanningTimeoutSnapshot) => Promise<unknown>
  availablePlanningTiers?: () => readonly ModelComplexity[]
  propose(input: PlanInput & { workflows: WorkflowCandidate[]; fixed_roles?: ReturnType<typeof roleCandidates>; development_roles?: ReturnType<NonNullable<TaskPlanningOptions['developmentPlanningGuide']>>; model_profiles?: readonly ModelPlanningProfile[];
    planning_materials?: readonly PlanningMaterialInput[]; engine_v2_contract?: true; source_fragments?: readonly SourceFragment[]; source_spans?: readonly SourceFragment[]; planner_correction?: PlannerCorrection; available_model_tiers?: readonly ModelComplexity[]; model_calibration?: ReadonlyArray<Pick<TaskPlanProposal['steps'][number], 'node_id' | 'description' | 'complexity' | 'model_reason'>> }, signal: AbortSignal, onProgress?: () => void): Promise<unknown>
  timeoutMs?: number
  /** This planner reports nonempty provider output through onProgress. */
  streamProgress?: boolean
  /**
   * 自动生成任务专属流程的能力：没有可复用的合适流程时，由服务端生成 task_local 流程。
   * 不装配它就退回原来的口径：提示先发布至少一个可复用流程。
   */
  workflowGenerator?: (input: { goal: string; requirements_contract?: RequirementsContract; planning_materials?:readonly PlanningMaterialInput[] }, signal: AbortSignal, onProgress?: () => void) => Promise<unknown>
  workflowStreamProgress?: boolean
  /** 运行时允许的节点类型（发布层校验用）。 */
  runtimeNodeTypes?: ReadonlySet<string>
}
export function createTaskPlanningHost(db: Db, catalog: WorkflowCatalog, registry: ToolRegistry | undefined,
  options?: TaskPlanningOptions, planningProfiles?: () => readonly ModelPlanningProfile[] | Promise<readonly ModelPlanningProfile[]>,
  readTimeouts = createPlanningSettingsHost(db, {
    task: options ? options.streamProgress ? 'streaming' : 'fixed' : 'unavailable',
    automatic_workflow: options?.workflowGenerator ? options.workflowStreamProgress ? 'streaming' : 'fixed' : 'unavailable',
    standalone_workflow: 'unavailable',
  }, options?.timeoutMs).snapshot, initializeProgress = true) {
  if (initializeProgress) withTx(db, tx => restoreInterruptedIntakes(tx))
  const scopeOf = (requested?:string) => {
    options?.assertCurrentSource?.()
    return selectBoundPlanningScope(options?.localSourceScope?.(),requested)
  }
  const explicitTimeout = options?.timeoutMs
  if (explicitTimeout !== undefined && (!Number.isSafeInteger(explicitTimeout) || explicitTimeout < 1000 || explicitTimeout > 120_000)) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '主脑规划时限必须在 1 到 120 秒之间')
  }
  const viewOf = (row: PlanRow, tx: ReadTx, timestamp = Date.now()): TaskPlanView => {
    const view = toPlanView(row)
    view.material_states = (view.brief.materials ?? []).map(material => {
      const stored = tx.get<{ revoked: number; expires_ms: number }>(
        'SELECT revoked,expires_ms FROM plan_materials WHERE id=?', [material.id])
      return { id: material.id, expires_ms: stored?.expires_ms ?? material.expires_ms,
        state: !stored || stored.revoked ? 'revoked' : stored.expires_ms <= timestamp ? 'expired' : 'active' }
    })
    try {
      const definition = catalog.get(view.proposal.workflow_id, view.proposal.workflow_version)
      view.material_recipients = definition.nodes.filter(node => node.type === 'agent').map(node => node.node_id)
    } catch (error) {
      if (!(error instanceof OrchError) || error.code !== 'NOT_FOUND' || view.quality.ready) throw error
      view.material_recipients = []
    }
    return view
  }
  const get = (planId: string, actor: string, sourceScope?: string) => withReadTx(db, ({ tx, as_of_seq }) => {
    const scope=scopeOf(sourceScope)
    const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE p.plan_id = ? AND p.created_by = ?', [planId, actor])
    if (!row) throw new OrchError('NOT_FOUND', '没有对应的任务计划')
    assertLocalBoundSource(tx,'plan',planId,scope)
    return { row, view: viewOf(row, tx), as_of_seq }
  })
  /** 主脑提案：完整提案，或者显式的「没有可用候选」信号 */
  const prepareProposal = async (brief: PlanInput, workflows: WorkflowCandidate[], budget: PlanningTimeoutSnapshot,
    caller: AbortSignal, materials?:readonly PlanningMaterialInput[], sourceScope?:string, assignment?: WorkerAssignment): Promise<PlannerOutcome> => {
    const planner = options?.propose
    if (!planner) throw new OrchError('VERDICT_UNSUPPORTED', 'DSH 宿主尚未装配主脑规划服务')
    const profiles = assignment ? [] : await planningProfiles?.() ?? []
    const tiers = assignment ? undefined : options?.availablePlanningTiers?.()
    const controlledDevelopment = brief.workflow_id?.startsWith(DEV_PREFIX)
    const development_roles = controlledDevelopment ? options?.developmentPlanningGuide?.(brief) : undefined
    const engine_v2=withReadTx(db,({tx})=>isProfileLedger(tx))
    const sourceFragments = engine_v2 && brief.requirements_contract ? planningSourceFragments(handoffPlanningSources(brief.requirements_contract)) : undefined
    if (engine_v2 && !sourceFragments?.length) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '全局任务规划缺少可信原始需求')
    const { access, roles } = withReadTx(db, ({tx}) => {
      const candidates = controlledDevelopment || assignment ? [] : roleCandidates(tx,sourceScope)
      const access = roleAccess(tx, sourceScope, brief, candidates.length ? options?.embeddedRoleSkills : undefined)
      const roles = candidates.filter(role => workflows.some(workflow =>
        workflow.nodes.some(node => roleFitsStep(workflow, node, role, [], access))))
      return { access, roles }
    })
    const hints = roleFitHints(workflows, roles, (workflow, step, role) =>
      roleFitsStep(workflow, step, role, [], access))
    const offered = structuredClone({ ...brief, workflows, ...(roles.length&&{fixed_roles:roles}),
      ...(hints.length && { role_fit_hints: hints }),
      ...(materials?.length&&{planning_materials:materials}), ...(engine_v2&&{engine_v2_contract:true as const}), ...(sourceFragments && {source_fragments:sourceFragments,source_spans:planningSourceSpans(sourceFragments)}), ...(development_roles && { development_roles }), ...(profiles.length > 0 ? { model_profiles: profiles } : {}),
      ...(tiers && { available_model_tiers: tiers }) })
    const candidate = await callPlanningStage(
      async (signal, onProgress) => {
        const ask = (input:typeof offered & {planner_correction?:PlannerCorrection}) => onProgress ? planner(input, signal, onProgress) : planner(input, signal)
        // Use the same parent/span projection as the DSH child, including
        // independent pre-approval redaction of subspans. Snapshot before asking.
        const projected = sourceFragments ? dshPlanningInput(offered).payload as {source_fragments:SourceFragment[];source_spans:SourceFragment[]} : undefined
        const visible = projected ? [...projected.source_fragments,...projected.source_spans].map(({id,text})=>({id,text})) : []
        const original = assignment && sourceFragments
          ? singleWorkerProposal(assignment, workflows[0]!, sourceFragments) : await ask(offered)
        if (sourceFragments) {
          function compile(raw:unknown): { value:unknown } | PlannerCorrection {
            if (noCandidateSchema.safeParse(raw).success) return {value:raw}
            const parsed = sourceBoundProposalSchema.safeParse(raw)
            if (!parsed.success) return {fields:parsed.error.issues.map(issue=>issue.path.join('.')).slice(0,12)}
            const {steps,open_conditions,...rest}=parsed.data
            const selected=workflows.find(w=>w.workflowId===rest.workflow_id&&w.version===rest.workflow_version)
            if (!selected) return {fields:['workflow_id','workflow_version']}
            for (const step of steps) {
              if (!step.fixed_role_id && !step.fixed_role_version && !step.fixed_role_reason) continue
              const role = roles.find(role => role.role_id === step.fixed_role_id && role.version === step.fixed_role_version)
              const node = selected.nodes.find(node => node.id === step.node_id)
              if (!role || !roleFitsStep(selected, node, role, step.tools, access, rest.deliverables)) {
                return { fields: ['fixed_role_id', 'fixed_role_version'] }
              }
              if (!step.fixed_role_reason) return { fields: ['fixed_role_reason'] }
            }
            // A model-supplied host development receipt is never a structural correction.
            if (rest.deliverables.some(d=>d.acceptance.kind==='artifact'&&d.acceptance.development!==undefined))
              throw new OrchError('FORBIDDEN','主脑不能生成宿主研发回执授权',{reason:'development_plan_invalid'})
            try {
              const bindings=brief.requirements_contract && completeApprovalBindings(brief.requirements_contract,rest.constraint_bindings,selected.nodes)
              const baseCatalog=planningSourceCatalog(sourceFragments!)
              const cited=bindPlanningQuotes(steps,baseCatalog,visible)
              const catalog=withQuotedSourceRanges(baseCatalog,cited.flatMap(s=>s.source_fragment_ids))
              const bound=bindSourceSteps(completeFixedControlSteps<(typeof cited)[number]>(cited,selected.nodes,node=>({
                node_id:node.id,source_fragment_ids:[],goal_ids:[],tools:[],complexity:'routine',model_reason:'宿主固定控制步骤，不调用执行模型',
              })),selected.nodes,catalog)
              assertIndependentSourceScopes(bound,selected.nodes,catalog)
              return {value:{...rest,...(bindings!==undefined&&{constraint_bindings:bindings}),steps:bound,risks:openConditionRisks(open_conditions),planning_protocol:CURRENT_SOURCE_BOUND_PLANNING}}
            } catch(error) {
              if (!(error instanceof OrchError)||error.code!=='WORKFLOW_DEFINITION_INVALID') throw error
              const conflict=error.details.conflicting_nodes
              if (error.details.reason==='plan_source_quote_invalid') return {fields:safeOrcFields(error.details.fields),reason:'plan_source_quote_invalid'}
              return {fields:safeOrcFields(error.details.fields),...(error.details.reason==='plan_source_scope_overlap' && {
                reason:'plan_source_scope_overlap',...(Array.isArray(conflict)&&{conflicting_nodes:conflict.filter((id):id is string=>selected.nodes.some(n=>n.id===id))}),
              })}
            }
          }
          let compiled=compile(original)
          // One bounded structural correction within the existing stage deadline.
          // An asserted condition or unauthorized host marker never gets retried.
          if (!assignment && 'fields' in compiled && mayCorrectPlanningShape(original)) {
            signal.throwIfAborted()
            compiled=compile(await ask({...offered,planner_correction:compiled}))
          }
          if ('fields' in compiled) throw new OrchError('WORKFLOW_DEFINITION_INVALID','主脑未能返回可核对的原文绑定计划',{fields:compiled.fields,...(compiled.reason&&{reason:compiled.reason})})
          return compiled.value
        }
        const first = proposalSchema.safeParse(original)
        if (!first.success) return original
        if (!tiers?.length || !brief.requirements_contract?.constraints.some(c => c.kind === 'report_data_gap')) return original
        const riskNodes = new Set(first.data.risks.map(risk => risk.node_id))
        const targets = first.data.steps.filter(step => riskNodes.has(step.node_id) && !step.tools.length
          && step.preferred_model_ref === undefined && !tiers.includes(step.complexity))
          .map(({ node_id, description, complexity, model_reason }) => ({ node_id, description, complexity, model_reason }))
        if (!targets.length) return original
        signal.throwIfAborted()
        const input = { ...offered, model_calibration: targets }
        let calibration: unknown
        try {
          calibration = onProgress ? await planner(input, signal, onProgress) : await planner(input, signal)
        } catch {
          signal.throwIfAborted()
          // The original plan can still run its independently supported branches.
          return original
        }
        const review = modelCalibrationSchema.safeParse(calibration)
        if (!review.success) return original
        const revisions = new Map(review.data.steps.map(step => [step.node_id, step]))
        if (review.data.steps.length !== targets.length || !targets.every(step => revisions.has(step.node_id))) return original
        return { ...first.data, steps: first.data.steps.map(step => ({ ...step, ...revisions.get(step.node_id) })) }
      }, caller,
      { timeout: '主脑没有在时限内生成计划', failure: '主脑暂时未能产出计划', stage: 'plan_generation' },
      options?.streamProgress ? budget.taskStage : budget.task, options?.streamProgress ? budget.idle : null,
    )
    const parsed = (brief.requirements_contract ? proposalSchema : legacyProposalSchema).safeParse(candidate)
    if (parsed.success) {
      if(parsed.data.engine_contract!==undefined||parsed.data.risk_policy!==undefined||(!sourceFragments&&parsed.data.planning_protocol!==undefined))throw new OrchError('FORBIDDEN','主脑不能提交宿主编译标记')
      if (parsed.data.deliverables.some(item => item.acceptance.kind === 'artifact' && item.acceptance.development !== undefined)) {
        throw new OrchError('FORBIDDEN', '主脑不能生成宿主研发回执授权', { reason: 'development_plan_invalid' })
      }
      for (const step of parsed.data.steps) {
        if (step.preferred_model_ref === undefined) continue
        selectExecutionModel(profiles, { complexity: step.complexity, reason: step.model_reason,
          preferredModel: step.preferred_model_ref })
      }
      const title = requestedTaskTitle(brief.requirements_contract)
      return { kind: 'proposal', proposal: { ...parsed.data, title: title ?? safePlanningLabel(parsed.data.title, '新任务') } }
    }
    const none = noCandidateSchema.safeParse(candidate)
    if (none.success) return { kind: 'no_candidate', reason: none.data.reason }
    throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑返回的计划不符合约定结构', {
      fields: parsed.error.issues.map((issue) => issue.path.join('.')).slice(0, 12),
      validation_codes: parsed.error.issues.slice(0,12).map(issue=>issue.code),
    })
  }
  /**
   * 没有可复用的合适流程时：生成任务专属流程（task_local），再基于它产出一份完整计划。
   * 预留任务 + 建流程 + 发布 + 落计划在同一笔事务里：失败不留孤儿流程，也不留悬空预留任务。
   */
  const bindDraftMaterials=(tx:Tx,brief:PlanInput,proposal:TaskPlanProposal,workflow:WorkflowCandidate|undefined,actor:string,id:string,origin:ChatTaskOrigin|undefined):PlanInput=>{
    const nodes=proposal.steps.filter(step=>workflow?.nodes.some(node=>node.id===step.node_id&&node.type==='agent')).map(step=>step.node_id)
    const old=brief.materials??[]
    const materialIds=new Set([...old.map(pin=>pin.source?.material_id??pin.id),...(origin?.materials??[]).map(m=>m.id)])
    const assigned=new Map<string,string[]>()
    for(const step of proposal.steps){
      const refs=step.material_refs??[]
      if(new Set(refs).size!==refs.length||refs.some(ref=>!materialIds.has(ref))||(refs.length&&!nodes.includes(step.node_id)))throw new OrchError('CONFIRMATION_MISMATCH','材料分配须引用真实材料和执行节点')
      for(const ref of refs)assigned.set(ref,[...(assigned.get(ref)??[]),step.node_id])
    }
    // Every selected new material needs explicit planner-proposed recipients; no default broad grant.
    if((origin?.materials??[]).some(m=>!assigned.get(m.id)?.length))throw new OrchError('CONFIRMATION_REQUIRED','主脑未为必要材料确定可读步骤，不能启动',{reason:'material_assignment_missing',fields:['steps.material_refs']})
    // Old material grants never acquire new recipients merely because a plan was revised.
    for(const pin of old){readDraftMaterial(tx,actor,pin,Date.now());const requested=assigned.get(pin.source?.material_id??pin.id)??pin.nodes;if(requested.length!==pin.nodes.length||requested.some(node=>!pin.nodes.includes(node))||pin.nodes.some(node=>!nodes.includes(node)))throw new OrchError('CONFIRMATION_MISMATCH','调整后的步骤不再匹配材料授权；请核对材料范围后重新规划',{reason:'material_scope_mismatch',fields:['steps.material_refs']})}
    if(!origin?.materials?.length)return brief
    if(old.length||brief.requirements_contract?.start_policy!=='plan_only')throw new OrchError('FORBIDDEN','材料交接需要原始待确认计划且不得绕过审批')
    const pins=saveHandoffDraftMaterials(tx,actor,id,origin.materials,assigned,Date.now())
    return {...brief,materials:pins}
  }
  const proposeAuto = async (brief: PlanInput, actor: string, now: string, budget: PlanningTimeoutSnapshot, caller: AbortSignal,
    verifiedFrozenForms: readonly FormSource[], origin?: ChatTaskOrigin, revision?: DraftRevision,
    materials?: readonly PlanningMaterialInput[], assignment?: WorkerAssignment): Promise<ReturnType<typeof get>> => {
    const runtimeNodeTypes = options?.runtimeNodeTypes ?? DEFAULT_RUNTIME_NODE_TYPES
    const draft = assignment ? singleWorkerDraft(assignment) : await generateTaskDraft(brief, options, budget, caller, materials)
    const doc = buildAutoDoc(draft, registry, runtimeNodeTypes)
    const workflowId = 'tl_' + uuidv7().replace(/-/g, '')
    // The graph has passed structural publication validation. Canonicalize only
    // the labels of provably matched gates on this unpersisted generated draft.
    // No reusable or already published workflow ever enters this path. The
    // final projection/hash and ordinary quality/launch checks see one identity.
    const labels = generatedApprovalLabels(brief.requirements_contract,
      candidateFromRuntime(runtimeProjection(workflowId, '1', doc), doc, registry, catalog).nodes)
    for (const node of doc.nodes) {
      const name = labels.get(node.node_id)
      if (node.type === 'approval' && name !== undefined) {
        node.title = name
        node.config = { ...node.config, prompt: name }
      }
    }
    const runtime = runtimeProjection(workflowId, '1', doc)
    const workflowHash = definitionHashOf(runtime)
    const autoCandidate = candidateFromRuntime(runtime, doc, registry, catalog)
    // 2) 再让主脑基于新生成的流程产出一份完整计划（steps / deliverables / risks）
    const outcome = await prepareProposal(brief, [autoCandidate], budget, caller, materials, scopeOf(origin?.sourceScope), assignment)
    if (outcome.kind !== 'proposal') {
      throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑没有基于新生成的流程产出完整计划')
    }
    let { proposal } = outcome
    if (proposal.workflow_id !== autoCandidate.workflowId || proposal.workflow_version !== autoCandidate.version) {
      throw new OrchError('WORKFLOW_DEFINITION_INVALID', '主脑返回的计划没有选择本次生成的流程版本')
    }
    const compileScope=withReadTx(db,({tx})=>isProfileLedger(tx)?localAuthorityScope(tx,scopeOf(origin?.sourceScope)):undefined)
    const version = brief.requirements_contract ? 2 : 1
    const id = uuidv7()
    caller?.throwIfAborted()
    // 3) 预留任务 + 建流程 + 发布 + 落计划：同一笔事务
    const published = withTx(db, (tx) => {
      origin?.assertCurrent()
      const scope=localAuthorityScope(tx,scopeOf(origin?.sourceScope))
      if(isProfileLedger(tx)&&scope!==compileScope)throw new OrchError('FORBIDDEN','计划编译期间来源改变')
      const persistedBrief=bindDraftMaterials(tx,brief,proposal,autoCandidate,actor,id,origin)
      proposal={...proposal,steps:pinRoles(tx,compileScope,proposal.steps.map(({material_refs:_consumed,...step})=>step),autoCandidate.nodes)}
      if(compileScope)proposal={...proposal,engine_contract:compileEngineV2Contract(persistedBrief,proposal,workflowHash,compileScope)}
      const quality=evaluateTaskPlanQuality(persistedBrief,proposal,autoCandidate,false,verifiedFrozenForms)
      const hash=planHash({brief:persistedBrief,proposal,quality},workflowHash)
      const reserved = reserveTaskInTx(tx, { title: proposal.title, actor, now, operationId: uuidv7(), ...(scope && {localSourceScope:scope}) })
      createWorkflow(tx, {
        workflowId, name: doc.name, definition: doc, scope: 'task_local', ownerTaskId: reserved.task_id, actor, now, localSourceScope:scope,
      })
      const ctx = publishContextFor(tx, runtimeNodeTypes, scope, reserved.task_id)
      const test = testWorkflowDraft(tx, { workflowId, revision: 1, now, localSourceScope:scope }, ctx, registry)
      if (!test.passed) {
        throw new OrchError('WORKFLOW_VALIDATION_FAILED', '自动生成的流程未通过结构与模拟流转测试', { issues: test.issues.errors.slice(0, 12) })
      }
      const result = publishDraft(tx, {
        workflowId, revision: 1, baseVersion: 0, note: '自动生成的任务专属流程', actor, now, localSourceScope:scope,
      }, ctx, { requireTest: true, tools: registry, catalog })
      tx.run('INSERT INTO task_plans (plan_id, created_by, input_json, proposal_json, quality_json, workflow_hash, content_hash, launch_operation_id, created_at, owner_task_id, auto_workflow_id, contract_version)'
        + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, actor, JSON.stringify(persistedBrief), JSON.stringify(proposal), JSON.stringify(quality), workflowHash, hash, uuidv7(), now, reserved.task_id, workflowId, version])
      if(scope)bindLocalPlanSource(tx,id,scope)
      finishDraftRevision(tx, revision, id, actor, now)
      bindChatPlan(tx, origin, id)
      if (origin) bindPlanningProgress(tx, origin.requestKey, origin.sourceScope, id, proposal.title, Date.parse(now), Boolean(origin.consumeAnswer&&!quality.ready))
      appendEvent(tx, {
        type: 'task_plan.proposed',
        payload: { plan_id: id, content_hash: hash, quality_ready: quality.ready, auto_workflow_id: workflowId },
      })
      return { definition: result.definition, definition_hash: result.definition_hash }
    })
    // 4) 发布提交后把定义装进目录，后续 confirm / run 才找得到这条流程
    catalog.adopt(published.definition, published.definition_hash)
    return get(id, actor, origin?.sourceScope)
  }
  const propose = async (input: TaskPlanInput, actor: string, now: string, requestSignal?: AbortSignal, origin?: ChatTaskOrigin) => {
      const callerSignal = requestSignal && origin ? AbortSignal.any([requestSignal, origin.signal]) : requestSignal ?? origin?.signal
      callerSignal?.throwIfAborted()
      origin?.assertCurrent()
      const observationScope=scopeOf(origin?.sourceScope)
      const prepare=async()=>{
      const existing = origin && findChatPlan(db, origin)
      if (existing) return get(existing, actor, origin?.sourceScope)
      const parsedInput = planInputSchema.safeParse(input)
      if (!parsedInput.success) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '任务需求格式不正确', {
        fields: parsedInput.error.issues.slice(0, 12).map(issue => issue.path.join('.')),
      })
      input = parsedInput.data
      if(input.requirements_contract?.handoff&&!origin)throw new OrchError('FORBIDDEN','交接合同只能由认证会话命令生成')
      let priorMaterials:PlanMaterial[]|undefined
      let previous: Pick<PlanInput, 'goal' | 'requirements' | 'requirements_contract' | 'workflow_id' | 'workflow_version'> | undefined
      let verifiedFrozenForms: FormSource[] = []
      const revision = input.revises ? { reference: input.revises,
        requestHash: requestHashOf('task_plan.revise', input) } : undefined
      if (revision) {
        const end = withReadTx(db, ({ tx }) => {
          assertLocalBoundSource(tx,'plan',revision.reference.plan_id,scopeOf(origin?.sourceScope))
          const ending = readDraftEnding(tx, revision.reference, actor)
          if (!ending) assertDraftActive(tx, revision.reference, actor)
          return ending
        })
        if (end) {
          if (end.successor_id && end.request_hash === revision.requestHash) return get(end.successor_id, actor, origin?.sourceScope)
          throw new OrchError('CONFIRMATION_MISMATCH', '这份计划已调整或放弃，请读取当前计划')
        }
        const original = get(revision.reference.plan_id, actor, origin?.sourceScope).view.brief
        priorMaterials=original.materials
        verifiedFrozenForms = withReadTx(db, ({ tx }) => readFrozenFormSources(tx, revision.reference.plan_id, actor, observationScope, original))
        previous = { goal: original.goal, requirements: original.requirements,
          ...(original.workflow_id && { workflow_id: original.workflow_id }),
          ...(original.workflow_version && { workflow_version: original.workflow_version }),
          ...(original.requirements_contract && { requirements_contract: original.requirements_contract }) }
        if (original.requirements_contract && !input.requirements_contract && !options?.interpret) {
          throw new OrchError('PAYLOAD_SCHEMA_INVALID', '调整这份计划需要完整的结构化约束，请保留或明确更新原要求')
        }
      }
      if (!options?.propose) throw new OrchError('VERDICT_UNSUPPORTED', 'DSH 宿主尚未装配主脑规划服务')
      const budget = origin?.planningBudget??readTimeouts()
      const prepareWithinBudget=async(caller:AbortSignal)=>{
        let normalized = input
        if(previous && !previous.requirements_contract && options.interpret && input.requirements_contract)
          throw new OrchError('CONFIRMATION_REQUIRED','历史草稿须从原始需求重新准备待确认计划',{reason:'handoff_contract_invalid',fields:['requirements_contract']})
        if (!input.requirements_contract && options.interpret) {
          const interpreted = await callPlanningStage(signal => options.interpret!(structuredClone(input), signal, previous && structuredClone(previous),budget), caller,
            { timeout: '需求解释超过处理时限', failure: '暂时未能解释任务需求', stage: 'requirements_preparation' }, budget.task)
          const result = planInputSchema.safeParse(interpreted)
          if (!result.success || !result.data.requirements_contract) {
            throw new OrchError('PAYLOAD_SCHEMA_INVALID', '需求解释缺少完整的结构化约束，请补充后重新规划')
          }
          if (result.data.workflow_id !== input.workflow_id || result.data.workflow_version !== input.workflow_version) {
            throw new OrchError('CONFIRMATION_MISMATCH', '需求解释不能新增或改变表单明确选择的流程版本')
          }
          if (result.data.goal!==input.goal || canonicalJson(result.data.requirements)!==canonicalJson(input.requirements)
            || canonicalJson(result.data.revises??null)!==canonicalJson(input.revises??null)) {
            throw new OrchError('CONFIRMATION_MISMATCH','任务准备改变了原始表单或修订身份，未生成计划')
          }
          normalized = result.data
        }
        // The DSH adapter is mandatory for new text-only forms; direct typed
        // requests cannot bypass the legacy-source preservation rule.
        if(previous && !previous.requirements_contract && options.interpret){
          if(!normalized.requirements_contract)throw new OrchError('CONFIRMATION_REQUIRED','历史草稿需要新的结构化待确认契约')
          const migration = createExplicitFormPreparation(input, previous)
          assertLegacyFormSources(migration, normalized.requirements_contract)
          if (migration.previous?.legacy_source) verifiedFrozenForms = [migration.previous.legacy_source]
        }
        if (withReadTx(db,({tx})=>isProfileLedger(tx)) && !normalized.requirements_contract)
          throw new OrchError('PAYLOAD_SCHEMA_INVALID','全局任务规划缺少可信原始需求',{fields:['requirements_contract']})
        if (previous?.requirements_contract) {
          const next = normalized.requirements_contract ?? previous.requirements_contract
          try {
            const merged = mergeRequirementsContracts(previous.requirements_contract, next)
            const sourceTexts = new Map(merged.sources.map(source => [source.message_id, source.text]))
            const inherited = bindWorkspaceFileRequirements(verifiedFrozenForms, sourceTexts).requirements
            const fileRequirements = [...new Map([...(merged.workspace_file_requirements ?? []), ...inherited]
              .map(requirement => [JSON.stringify(requirement), requirement] as const)).values()]
            normalized = { ...normalized, requirements_contract: fileRequirements.length
              ? requirementsContractSchema.parse({ ...merged, workspace_file_requirements: fileRequirements }) : merged }
          } catch {
            throw new OrchError('PAYLOAD_SCHEMA_INVALID', '修订需求的来源或约束不一致，请重新核对原要求')
          }
        }
        if ((previous?.workflow_id && normalized.workflow_id && previous.workflow_id !== normalized.workflow_id)
          || (previous?.workflow_version && normalized.workflow_version && previous.workflow_version !== normalized.workflow_version)) {
          throw new OrchError('CONFIRMATION_MISMATCH', '修订须保留已明确指定的流程版本，改变流程请新建任务并重新确认')
        }
        normalized = { ...normalized,
          ...(previous?.workflow_id && { workflow_id: previous.workflow_id }),
          ...(previous?.workflow_version && { workflow_version: previous.workflow_version }) }
        const brief: PlanInput = { goal: normalized.goal, requirements: normalized.requirements.map((text, index) => ({ id: 'R' + (index + 1), text })),
          ...(normalized.workflow_id === undefined ? {} : { workflow_id: normalized.workflow_id }),
          ...(normalized.workflow_version === undefined ? {} : { workflow_version: normalized.workflow_version }),
          ...(normalized.requirements_contract && { requirements_contract: normalized.requirements_contract }),...(priorMaterials?.length&&{materials:priorMaterials}) }
        // Project from verified source pins before offering either planner a prompt.
        const materials:PlanningMaterialInput[]|undefined=origin?.materials?.length
          ? origin.materials.map(m=>({id:m.id,name:m.name,digest:handoffMaterialDigest(m.attachment_id),bytes:m.bytes,source_message_id:m.message_id,
            body:mayShowPlanningMaterial(brief.requirements_contract,m.message_id,m.name)?m.body:'〔批准后由获准执行步骤读取〕'}))
          : priorMaterials?.length?withReadTx(db,({tx})=>priorMaterials!.map(pin=>{const body=readDraftMaterial(tx,actor,pin,Date.now());return {id:pin.source?.material_id??pin.id,name:pin.name,digest:pin.digest,bytes:Buffer.byteLength(body,'utf8'),body:'〔旧计划材料仅获准执行节点读取，修订不得扩大授权〕'}})):undefined
        const assignment = !revision && !materials && origin?.assignment && withReadTx(db, ({tx}) => isProfileLedger(tx))
          ? assignmentFor(brief, origin.assignment) : undefined
        if (assignment) return proposeAuto(brief, actor, now, budget, caller, verifiedFrozenForms, origin, revision, materials, assignment)
        await options.ensureCommands?.()
        caller.throwIfAborted()
        origin?.assertCurrent()
        // 候选检索：先捞一个较大的池子，再按任务适配性排序，最后才截断
        const choices = withReadTx(db, ({ tx }) => {
          const workspace = localWorkflowWorkspace(tx, scopeOf(origin?.sourceScope))
          if (brief.workflow_id) assertArchivedWorkflowPinAvailable(tx,workspace,brief.workflow_id,'id')
          const filter = workspaceWorkflowFilter(workspace)
          const rows = brief.workflow_id
            ? tx.all<CandidateRow>(PUBLISHED_SELECT + filter.sql + ' AND w.workflow_id = ? AND v.version = '
              + (brief.workflow_version ? '?' : 'CAST(w.current_version AS TEXT)'),
              [...filter.params, ...(brief.workflow_version ? [brief.workflow_id, brief.workflow_version] : [brief.workflow_id])])
            : tx.all<CandidateRow>(CANDIDATE_SELECT + filter.sql + ' ORDER BY w.updated_at DESC, w.workflow_id LIMIT ' + CANDIDATE_POOL_LIMIT,filter.params)
          const tokens = goalTokens(brief)
          const roster = brief.requirements_contract && contractAgentRoster(brief.requirements_contract.sources)
          const approvals = brief.requirements_contract ? brief.requirements_contract.constraints.flatMap(
            c => c.kind === 'approval_before' && c.gate_name ? [c.gate_name] : []) : requestedApprovalSteps(brief)
          const scored = rows.flatMap((row) => {
            if (row.workflow_id.startsWith(DEV_PREFIX) && brief.workflow_id !== row.workflow_id) return []
            const choice = brief.workflow_id ? readChoice(catalog, registry, row, tx, null, scopeOf(origin?.sourceScope))
              : readChoiceSafe(catalog, registry, row, tx, null, scopeOf(origin?.sourceScope))
            return choice && (brief.workflow_id || (missingApprovalSteps(approvals, choice.workflow).length === 0
              && !rosterWorkflowIssue(roster, choice.workflow.nodes)))
              ? [{ choice, score: relevanceScore(tokens, row) }]
              : []
          })
          scored.sort((left, right) => right.score - left.score
            || compareWorkflowIds(left.choice.workflow.workflowId, right.choice.workflow.workflowId))
          // 指定了流程就只在这个流程（及版本）里选，不把别候选混进池子（P02）。
          const pinned = brief.workflow_id === undefined ? scored : scored.filter((item) =>
            item.choice.workflow.workflowId === brief.workflow_id
            && (brief.workflow_version === undefined || item.choice.workflow.version === brief.workflow_version))
          return pinned.slice(0, CANDIDATE_LIMIT).map((item) => item.choice)
        })
        if (brief.workflow_id !== undefined && choices.length === 0) {
          throw new OrchError('WORKFLOW_NOT_PUBLISHED', '你指定的流程没有可用的已发布版本，请确认流程编号与版本', {
            reason:'explicit_workflow_unavailable',workflow_id: brief.workflow_id, workflow_version: brief.workflow_version ?? null,
          })
        }
        // 候选池里一个都没有：走自动生成；没有生成能力就还是让调用方先去发布流程
        if (choices.length === 0) {
          if (!options.workflowGenerator) throw new OrchError('WORKFLOW_NOT_PUBLISHED', '没有适用流程且自动生成能力不可用', {reason:'automatic_workflow_unavailable'})
          return proposeAuto(brief, actor, now, budget, caller, verifiedFrozenForms, origin, revision, materials)
        }
        const outcome = await prepareProposal(brief, choices.map((item) => item.workflow), budget, caller,materials,scopeOf(origin?.sourceScope))
        // 主脑判定候选池里没有一个适合这次任务：走同一条自动生成路径
        if (outcome.kind === 'no_candidate') {
          if (brief.workflow_id) throw new OrchError('VERDICT_POLICY_UNMET', '所选固定流程不适用于本次目标，请调整目标或另选流程')
          return proposeAuto(brief, actor, now, budget, caller, verifiedFrozenForms, origin, revision, materials)
        }
        let proposal = outcome.proposal
        const selected = choices.find(({ workflow }) => workflow.workflowId === proposal.workflow_id && workflow.version === proposal.workflow_version)
        if (brief.workflow_id && !selected) {
          throw new OrchError('WORKFLOW_DEFINITION_INVALID', '规划器未使用指定的固定流程版本')
        }
        const workflowHash = selected?.hash ?? null
        if (proposal.workflow_id.startsWith(DEV_PREFIX)) {
          if (!selected || !options?.bindDevelopment) throw new OrchError('FORBIDDEN', '研发流程需要显式选择及本机已批准研发策略', { reason: 'development_workflow_mismatch' })
          proposal = options.bindDevelopment(brief, proposal, workflowHash, false, selected.workflow)
        }
        const compileScope=withReadTx(db,({tx})=>isProfileLedger(tx)?localAuthorityScope(tx,scopeOf(origin?.sourceScope)):undefined)
        const version = brief.requirements_contract ? 2 : 1
        const id = uuidv7()
        caller.throwIfAborted()
        withTx(db, (tx) => {
          origin?.assertCurrent()
          const scope=localAuthorityScope(tx,scopeOf(origin?.sourceScope))
          if(isProfileLedger(tx)&&scope!==compileScope)throw new OrchError('FORBIDDEN','计划编译期间来源改变')
          if(selected)assertWorkflowWorkspace(tx,proposal.workflow_id,localWorkflowWorkspace(tx,scope))
          const persistedBrief=bindDraftMaterials(tx,brief,proposal,selected?.workflow,actor,id,origin)
          proposal={...proposal,steps:pinRoles(tx,compileScope,proposal.steps.map(({material_refs:_consumed,...step})=>step),selected?.workflow.nodes)}
          if(compileScope)proposal={...proposal,engine_contract:compileEngineV2Contract(persistedBrief,proposal,workflowHash,compileScope)}
          const quality=evaluateTaskPlanQuality(persistedBrief,proposal,selected?.workflow,false,verifiedFrozenForms)
          const hash=planHash({brief:persistedBrief,proposal,quality},workflowHash)
          tx.run('INSERT INTO task_plans (plan_id, created_by, input_json, proposal_json, quality_json, workflow_hash, content_hash, launch_operation_id, created_at, owner_task_id, auto_workflow_id, contract_version)'
            + ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)',
            [id, actor, JSON.stringify(persistedBrief), JSON.stringify(proposal), JSON.stringify(quality), workflowHash, hash, uuidv7(), now, version])
          if(scope)bindLocalPlanSource(tx,id,scope)
          finishDraftRevision(tx, revision, id, actor, now)
          bindChatPlan(tx, origin, id)
          if (origin) bindPlanningProgress(tx, origin.requestKey, origin.sourceScope, id, proposal.title, Date.parse(now), Boolean(origin.consumeAnswer&&!quality.ready))
          appendEvent(tx, { type: 'task_plan.proposed', payload: { plan_id: id, content_hash: hash, quality_ready: quality.ready } })
        })
        return get(id, actor, origin?.sourceScope)
      }
      // Authenticated chat owns the outer deadline. Never restart its request clock.
      return origin?.planningBudget&&callerSignal?prepareWithinBudget(callerSignal):withPlanningBudget(budget.request,callerSignal,prepareWithinBudget)
      }
      return !origin&&observationScope ? withPlanningEvidence({source_scope:observationScope,request_key:null,entry:'panel'},
        payload=>withTx(db,tx=>appendEvent(tx,{type:PLANNING_EVIDENCE_EVENT,payload})),prepare) : prepare()
  }
  const launch = (planId: string, contentHash: string, actor: string, now: string, chat?: {
    origin: ChatTaskOrigin
    nativeApproval: boolean
    allowRequiredGateStart: boolean
  }) => {
      const { row, view } = get(planId, actor,chat?.origin.sourceScope)
      const scope=withReadTx(db,({tx})=>localBoundSource(tx,'plan',planId))
      const { brief, proposal, quality } = view
      if (contentHash !== row.content_hash || row.content_hash !== planHash({ brief, proposal, quality }, row.workflow_hash, row.contract_version)) {
        throw new OrchError('CONFIRMATION_MISMATCH', '待确认计划的内容已发生变化')
      }
      if(withReadTx(db,({tx})=>isProfileLedger(tx))){
        if(!scope)throw new OrchError('FORBIDDEN','计划缺少可信来源')
        assertEngineV2Contract(brief,proposal,row.workflow_hash,scope)
      }
      if (view.launch) return { ...view.launch, replayed: true }
      if (withReadTx(db,({tx})=>isProfileLedger(tx)) && proposal.planning_protocol !== CURRENT_SOURCE_BOUND_PLANNING) {
        throw new OrchError('CONFIRMATION_MISMATCH', '未启动的旧计划尚未使用新版职责分片契约，请从原请求重新规划并核对批准。')
      }
      if (brief.requirements_contract && !requirementsContractSchema.safeParse(brief.requirements_contract).success) {
        throw new OrchError('CONFIRMATION_REQUIRED', '原计划的执行范围需要重新核对，请在来源会话重新规划。')
      }
      if (row.contract_version === 1 && options?.interpret) {
        throw new OrchError('CONFIRMATION_REQUIRED', '旧计划未保存结构化需求，请重新规划并确认执行范围')
      }
      withReadTx(db, ({ tx }) => assertDraftActive(tx, { plan_id: planId, content_hash: contentHash }, actor))
      if (!quality.ready) throw new OrchError('VERDICT_POLICY_UNMET', '计划质量检查存在阻断项')
      const check = withReadTx(db, ({ tx }) => {
        const meta = tx.get<{ scope: string; status: string; owner_task_id: string | null }>(
          'SELECT scope, status, owner_task_id FROM workflows WHERE workflow_id = ?', [proposal.workflow_id]) ?? null
        // 任务专属流程查固定版本：版本有没有发布由可信启动自己判（未发布版本必须报 WORKFLOW_NOT_PUBLISHED）
        const published = meta && meta.status === 'active'
          ? tx.get<PublishedRow>((meta.scope === 'task_local' ? PINNED_VERSION_SELECT : PUBLISHED_SELECT)
            + ' AND w.workflow_id = ? AND v.version = ?', [proposal.workflow_id, proposal.workflow_version])
          : undefined
        return { meta, published }
      })
      const current = check.published ? withReadTx(db, ({ tx }) =>
        readChoice(catalog, registry, check.published!, tx, row.owner_task_id,scope)) : null
      // 新根运行准入：流程被停用就拒启动，错误要和"版本不匹配"分得开
      if (check.meta !== null && check.meta.status !== 'active') {
        throw new OrchError('FORBIDDEN', 'Workflow 已停用，无法启动新任务', { workflow_id: proposal.workflow_id })
      }
      if (!current || current.hash !== row.workflow_hash) {
        throw new OrchError('CONFIRMATION_MISMATCH', '固定流程版本或工具授权已变化，请重新规划')
      }
      withReadTx(db, ({ tx }) => assertRoleAssignments(tx, current.workflow, brief, proposal, scope, { embedded: options?.embeddedRoleSkills }))
      const frozenForms = withReadTx(db, ({ tx }) => readFrozenFormSources(tx, planId, actor, scope, brief))
      if (!evaluateTaskPlanQuality(brief, proposal, current.workflow, false, frozenForms).ready) {
        throw new OrchError('CONFIRMATION_MISMATCH', '这份计划已不符合启动要求，请从原请求重新准备并核对计划。')
      }
      if (proposal.workflow_id.startsWith(DEV_PREFIX)) {
        if (!options?.bindDevelopment) throw new OrchError('FORBIDDEN', '本机研发能力不可用')
        options.bindDevelopment(brief, proposal, row.workflow_hash, true, current.workflow)
        if (chat && !chat.nativeApproval) throw new OrchError('CONFIRMATION_REQUIRED', '隔离代码修改和候选代码执行必须由操作者确认计划')
      }
      if (chat) {
        chat.origin.assertCurrent()
        if (findChatPlan(db, chat.origin) !== planId) throw new OrchError('FORBIDDEN', '计划与当前会话消息的绑定不一致')
        const definition = catalog.get(proposal.workflow_id, proposal.workflow_version)
        if (requiresPanelLaunch(brief.requirements_contract)) {
          throw new OrchError('CONFIRMATION_REQUIRED', '这份计划只供预览，请在面板确认后启动')
        }
        const requiresContractApproval = requiresHandoffReview(brief.requirements_contract?.handoff) || brief.requirements_contract?.constraints.some(constraint => constraint.kind === 'approval_before' && constraint.scope === 'task')
        const needsApproval = definition.nodes.some((node) => node.side_effect_policy === 'irreversible'
          || node.side_effect_policy === 'compensable' || (node.type !== 'agent' && node.type !== 'wait'))
        // Only a fully covered, corroborated pure workflow may start at its
        // explicitly requested human gate when native popups are unavailable.
        // No step is approved here, and no task-level approval is waived.
        const gateOnlyStart = chat.allowRequiredGateStart && !brief.materials?.length
          && definition.nodes.every(node => node.type !== 'approval' || node.approval?.on_timeout === 'fail')
          && canStartAtRequiredGate(brief.requirements_contract, proposal, current.workflow.nodes.map(node => ({
            ...node, sideEffectPolicy: node.type === 'agent'
              ? catalog.initialAgentEffect(definition.nodes.find(item => item.node_id === node.id)!) : node.sideEffectPolicy,
          })))
        if (((needsApproval && !gateOnlyStart) || requiresContractApproval || Boolean(brief.materials?.length)) && !chat.nativeApproval) throw new OrchError('CONFIRMATION_REQUIRED', '此工作流需要批准计划后才能启动')
      }
      // 自动生成的是任务专属流程：只走服务端可信编排路径。
      // 任务号取自服务端落库的计划行，不来自请求体，客户端伪造不了。
      if (check.meta?.scope === 'task_local') {
        const ownerTaskId = row.owner_task_id
        if (!ownerTaskId) {
          throw new OrchError('FORBIDDEN', '任务专属流程缺少归属任务', { workflow_id: proposal.workflow_id })
        }
        const started = withTx(db, (tx) => {
          const prior = tx.get<{ task_id: string; run_id: string }>(
            'SELECT task_id,run_id FROM start_run_operations WHERE operation_id=?', [row.launch_operation_id])
          if (prior) return { ...prior, replayed: true }
          chat?.origin.assertCurrent()
          scopeOf(chat?.origin.sourceScope)
          assertLocalBoundSource(tx,'plan',planId,scope)
          if(scope)assertLocalBoundSource(tx,'task',ownerTaskId,scope)
          assertDraftActive(tx, { plan_id: planId, content_hash: contentHash }, actor)
          assertRolesAcceptNewRun(tx,proposal.steps)
          const result = startTrustedTaskLocalRun(tx, catalog, {
            taskId: ownerTaskId, workflowId: proposal.workflow_id, workflowVersion: proposal.workflow_version,
            taskTitle: proposal.title, autonomy: 'supervised', triggerKind: 'manual', operationId: row.launch_operation_id,
            allowReplay: true, now,
          })
          for (const material of brief.materials ?? []) bindMaterials(tx, materialGrant(actor, material.draft),
            [material], result.run_id, Date.parse(now))
          return result
        })
        return { task_id: started.task_id, run_id: started.run_id, replayed: started.replayed }
      }
      // The persisted operation ID is only visible here. The start receipt back-links the approved plan in the same commit as the new run.
      const params = { taskTitle: proposal.title, workflowId: proposal.workflow_id,
        workflowVersion: proposal.workflow_version, autonomy: 'supervised' as const, triggerKind: 'manual' as const,
        operationId: row.launch_operation_id, now, ...(scope && {localSourceScope:scope}) }
      catalog.requireWorkflowCapability(proposal.workflow_id)
      const started = withTx(db, tx => {
        const prior = tx.get<{ task_id: string; run_id: string }>(
          'SELECT task_id,run_id FROM start_run_operations WHERE operation_id=?', [row.launch_operation_id])
        if (prior) return { ...prior, replayed: true }
        chat?.origin.assertCurrent()
        scopeOf(chat?.origin.sourceScope)
        assertLocalBoundSource(tx,'plan',planId,scope)
        assertDraftActive(tx, { plan_id: planId, content_hash: contentHash }, actor)
        assertRolesAcceptNewRun(tx,proposal.steps)
        const result = createRunInTx(tx, catalog, params)
        for (const material of brief.materials ?? []) bindMaterials(tx, materialGrant(actor, material.draft),
          [material], result.run_id, Date.parse(now))
        return { ...result, replayed: false }
      })
      return { task_id: started.task_id, run_id: started.run_id, replayed: started.replayed }
  }
  return {
    enabled: options !== undefined,
    get requestTimeoutMs() { return readTimeouts().request },
    capturePlanningBudget:()=>readTimeouts(),
    get,
    progress(actor: string, since = Date.now() - 24*60*60_000) {
      return withReadTx(db, ({ tx, as_of_seq }) => ({ items: readPlanningProgress(tx, actor, since,localAuthorityScope(tx,scopeOf())), as_of_seq }))
    },
    grantMaterials(input: z.infer<typeof materialGrantSchema>, actor: string, now: string) {
      return withTx(db, tx => {
        const scope=localAuthorityScope(tx,scopeOf())
        assertLocalBoundSource(tx,'plan',input.plan_id,scope)
        return runIdempotentCommand(tx, { kind: 'plan.materials', operationId: input.operation_id,
        requestHash: requestHashOf('plan.materials', { ...input, actor, ...scopedOperationFields(tx,scope) }), now, localSourceScope:scope }, () => {
        const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE p.plan_id=? AND p.created_by=?', [input.plan_id,actor])
        if (!row) throw new OrchError('NOT_FOUND','没有对应的任务计划')
        const view = toPlanView(row)
        if (view.content_hash !== input.content_hash || row.content_hash !== planHash({brief:view.brief,proposal:view.proposal,quality:view.quality},row.workflow_hash,row.contract_version) || view.launch
          || tx.get('SELECT 1 FROM task_plan_draft_end WHERE plan_id=?',[input.plan_id]))
          throw new OrchError('CONFIRMATION_MISMATCH','计划已变化，请重新取回后授权')
        if(isProfileLedger(tx)){
          if(!scope)throw new OrchError('FORBIDDEN','计划缺少可信来源')
          assertEngineV2Binding(view.brief,view.proposal,row.workflow_hash,scope)
        }
        const def = catalog.get(view.proposal.workflow_id,view.proposal.workflow_version)
        const nodes = [...new Set(input.nodes)].sort()
        if (nodes.some(id => !view.proposal.steps.some(step => step.node_id===id)
          || !def.nodes.some(node => node.node_id===id && node.type==='agent')))
          throw new OrchError('FORBIDDEN','只能授权本计划中的实际执行步骤')
        if (new Set(input.items.map(item => item.name)).size !== input.items.length)
          throw new OrchError('PAYLOAD_SCHEMA_INVALID','同一次授权的材料名称不能重复')
        const pins = saveMaterials(tx, materialGrant(actor,input.plan_id), input.items, Date.parse(now))
        const currentMaterials = (view.brief.materials ?? []).filter(material => !input.items.some(item => item.name===material.name) && tx.get(
          'SELECT 1 FROM plan_materials WHERE id=? AND revoked=0 AND expires_ms>?',[material.id,Date.parse(now)]))
        const materials = [...currentMaterials, ...pins.map((pin,index) => ({ ...pin,
          name: input.items[index]!.name, nodes, expires_ms: Date.parse(now)+30*60_000, draft: input.plan_id }))]
        if (materials.length > 8) throw new OrchError('RANGE_TOO_LARGE','本计划最多授权 8 份材料')
        const brief: PlanInput = { ...view.brief, materials }
        const proposal=isProfileLedger(tx)&&scope?{...view.proposal,engine_contract:compileEngineV2Contract(brief,view.proposal,row.workflow_hash,scope)}:view.proposal
        const contentHash = planHash({ brief, proposal, quality:view.quality },row.workflow_hash,row.contract_version)
        const id=uuidv7()
        tx.run(`INSERT INTO task_plans (plan_id,created_by,input_json,proposal_json,quality_json,workflow_hash,
          content_hash,launch_operation_id,created_at,owner_task_id,auto_workflow_id,contract_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [id,actor,JSON.stringify(brief),JSON.stringify(proposal),row.quality_json,row.workflow_hash,contentHash,
            uuidv7(),now,row.owner_task_id,row.auto_workflow_id,row.contract_version])
        if(scope)bindLocalPlanSource(tx,id,scope)
        tx.run('INSERT INTO task_plan_draft_end(plan_id,successor_id,request_hash,ended_at) VALUES (?,?,?,?)',
          [input.plan_id,id,requestHashOf('plan.materials',{...input,actor}),now])
        tx.run('UPDATE chat_task_receipts SET plan_id=? WHERE plan_id=?',[id,input.plan_id])
        tx.run('UPDATE chat_planning_progress SET plan_id=?,title=?,updated_ms=? WHERE plan_id=?',[id,view.proposal.title,Date.parse(now),input.plan_id])
        appendEvent(tx,{ type:'task_plan.proposed',payload:{ plan_id:id,content_hash:contentHash,materials_count:materials.length } })
        const updated = tx.get<PlanRow>(PLAN_SELECT + ' WHERE p.plan_id=?', [id])!
        return viewOf(updated, tx, Date.parse(now))
      }).result })
    },
    revokeMaterial(input: z.infer<typeof materialRevokeSchema>, actor: string) {
      return withTx(db, tx => {
        assertLocalBoundSource(tx,'plan',input.plan_id,scopeOf())
        const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE p.plan_id=? AND p.created_by=?',[input.plan_id,actor])
        if (!row || row.content_hash!==input.content_hash) throw new OrchError('CONFIRMATION_MISMATCH','计划版本已变化')
        const material = toPlanView(row).brief.materials?.find(item=>item.id===input.material_id)
        if (!material) throw new OrchError('NOT_FOUND','这份计划没有对应材料')
        return { revoked: revokeMaterial(tx,materialGrant(actor,material.draft),material.id) > 0 }
      })
    },
    /** 未启动的计划草稿：只有原创建者能看到，用来取回、调整或放弃（P01）。 */
    listDrafts(actor: string, taskId?: string, page: { cursor?: string; limit?: number } = {}) {
      const limit = Math.min(Math.max(page.limit ?? 20, 1), 100)
      const sourceScope=withReadTx(db,({tx})=>localAuthorityScope(tx,scopeOf()))
      const filter = { actor, taskId: taskId ?? null, limit, ...(sourceScope && {sourceScope}) }
      const cursor = page.cursor ? decodeCursor(page.cursor, 'plan-drafts', filter) : undefined
      return withReadTx(db, ({ tx, as_of_seq }) => {
        const where = ["p.created_by=?", "NOT EXISTS (SELECT 1 FROM task_plan_draft_end e WHERE e.plan_id=p.plan_id)",
          "NOT EXISTS (SELECT 1 FROM start_run_operations o2 WHERE o2.operation_id=p.launch_operation_id)"]
        const params: unknown[] = [actor]
        if(sourceScope){where.push('EXISTS(SELECT 1 FROM local_plan_sources s WHERE s.plan_id=p.plan_id AND s.source_scope=?)');params.push(sourceScope)}
        if (taskId) { where.push('p.owner_task_id=?'); params.push(taskId) }
        if (cursor) {
          where.push('(p.created_at < ? OR (p.created_at = ? AND p.plan_id < ?))')
          params.push(cursor.last_key, cursor.last_key, cursor.last_id)
        }
        const rows = tx.all<PlanRow>(PLAN_SELECT + ' WHERE ' + where.join(' AND ')
          + ' ORDER BY p.created_at DESC, p.plan_id DESC LIMIT ?', [...params, limit + 1])
        const items = rows.slice(0, limit)
        const last = items.at(-1)
        return { items: items.map(row => viewOf(row, tx)), as_of_seq,
          next_cursor: rows.length > limit && last ? encodeCursor(makeCursor('plan-drafts', filter,
            last.created_at, last.plan_id, as_of_seq)) : null }
      })
    },
    discard(reference: { plan_id: string; content_hash: string }, actor: string, now: string) {
      return discardDraft(db, reference, actor, now,scopeOf())
    },
    getForTask(taskId: string, actor: string, runId?: string) {
      return withReadTx(db, ({ tx, as_of_seq }) => {
        const scope=scopeOf()
        const row = tx.get<PlanRow>(PLAN_SELECT
          + ' JOIN tasks t ON t.task_id=o.task_id JOIN runs r ON r.run_id=o.run_id AND r.task_id=t.task_id'
          + ' WHERE o.task_id=? AND p.created_by=? AND o.run_id=COALESCE(?,t.current_run_id)', [taskId, actor, runId ?? null])
        if (row) {
          assertLocalBoundSource(tx,'task',taskId,scope)
          assertLocalBoundSource(tx,'plan',row.plan_id,scope)
        }
        return { item: row ? viewOf(row, tx) : null, as_of_seq }
      })
    },
    propose: (input: TaskPlanInput, actor: string, now: string, signal?: AbortSignal) => propose(input, actor, now, signal),
    proposeFromChat: (input: TaskPlanInput, actor: string, now: string, origin: ChatTaskOrigin) => propose(input, actor, now, undefined, origin),
    confirm(input: PlanConfirm, actor: string, now: string) {
      if (input.confirmed !== true) throw new OrchError('CONFIRMATION_REQUIRED', '请核对计划后确认启动')
      return launch(input.plan_id, input.content_hash, actor, now)
    },
    launchFromChat(planId: string, contentHash: string, actor: string, now: string, origin: ChatTaskOrigin, nativeApproval = false, allowRequiredGateStart = false) {
      origin.assertCurrent()
      scopeOf(origin.sourceScope)
      if (findChatPlan(db, origin) !== planId) throw new OrchError('FORBIDDEN', '计划与当前会话消息的绑定不一致')
      return launch(planId, contentHash, actor, now, { origin, nativeApproval, allowRequiredGateStart })
    },
  }
}

export type TaskPlanningHost = ReturnType<typeof createTaskPlanningHost>

function assertRoleAssignments(tx: ReadTx, workflow: WorkflowCandidate, brief: PlanInput, proposal: TaskPlanProposal,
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
    const node = workflow.nodes.find(node => node.id === step.node_id)
    if (!roleFitsStep(workflow, node, role, step.tools, access, proposal.deliverables, check)) {
      throw new OrchError('CONFIRMATION_MISMATCH', '计划中的角色无法执行「' + (node?.title ?? step.node_id) + '」，请重新准备计划', { node_id: step.node_id })
    }
  }
}

/** The panel supplies no plan fields. Only a confirmed, still executable plan can be repeated. */
export function inspectTaskRestart(tx: ReadTx, catalog: WorkflowCatalog, registry: ToolRegistry | undefined,
  runId: string, taskId: string, actor: string, scope: string, embedded?: EmbeddedRoleSkills) {
  const view = readApprovedTaskPlanForRun(tx, runId)
  if (!view || view.launch?.task_id !== taskId || view.contract_version !== 2
    || view.proposal.planning_protocol !== CURRENT_SOURCE_BOUND_PLANNING || view.brief.materials?.length
    || !requirementsContractSchema.safeParse(view.brief.requirements_contract).success
    || view.brief.requirements_contract?.sources.some(s => s.message_id.startsWith('legacy-form-'))
    || view.proposal.workflow_id.startsWith(DEV_PREFIX) || (view.owner_task_id && view.owner_task_id !== taskId)) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '此任务需要重新准备原始需求、材料或专用执行环境')
  }
  const { brief, proposal } = view
  assertLocalBoundSource(tx, 'plan', view.plan_id, scope)
  const source = tx.get<{workflow_hash: string}>('SELECT workflow_hash FROM task_plans WHERE plan_id=? AND created_by=?', [view.plan_id, actor])
  if (!source) throw new OrchError('FORBIDDEN', '只允许原任务的创建人重跑')
  catalog.requireWorkflowCapability(proposal.workflow_id)
  const pinned = tx.get<PublishedRow>(PINNED_VERSION_SELECT
    + " WHERE w.status='active' AND v.published_by IS NOT NULL AND w.workflow_id=? AND v.version=?",
    [proposal.workflow_id, proposal.workflow_version])
  const choice = pinned && readChoice(catalog, registry, pinned, tx, view.owner_task_id ?? null, scope)
  if (!choice || choice.hash !== source.workflow_hash || !evaluateTaskPlanQuality(brief, proposal, choice.workflow, false).ready) {
    throw new OrchError('CONFIRMATION_MISMATCH', '固定流程版本或工具授权已变化，请重新准备计划')
  }
  const definition = catalog.get(proposal.workflow_id, proposal.workflow_version)
  if (definition.nodes.some(n => n.type !== 'agent' || n.parallel || catalog.initialAgentEffect(n) !== 'pure')) {
    throw new OrchError('RESOLUTION_NOT_AVAILABLE', '仅能原地重跑只读智能体任务，审批、写入和专用流程请重新规划')
  }
  assertRolesAcceptNewRun(tx, proposal.steps)
  assertRoleAssignments(tx, choice.workflow, brief, proposal, scope, { embedded })
  if (proposal.steps.some(step => step.role_binding)) {
    const roles = roleCandidates(tx, scope)
    if (proposal.steps.some(({ role_binding: b }) => b && !roles.some(role => role.role_id === b.role_id && role.version === b.version))) {
      throw new OrchError('WORKFLOW_REVISION_CONFLICT', '原角色已更新，请重新准备计划')
    }
  }
  return view
}

export function prepareTaskRestart(tx: Tx, catalog: WorkflowCatalog, registry: ToolRegistry | undefined,
  runId: string, taskId: string, actor: string, scope: string, now: string, embedded?: EmbeddedRoleSkills) {
  const view = inspectTaskRestart(tx, catalog, registry, runId, taskId, actor, scope, embedded)
  const planId = uuidv7(), operationId = uuidv7()
  tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,workflow_hash,content_hash,
      launch_operation_id,created_at,owner_task_id,auto_workflow_id,contract_version)
    SELECT ?,created_by,input_json,proposal_json,quality_json,workflow_hash,content_hash,?,?,owner_task_id,auto_workflow_id,contract_version
    FROM task_plans WHERE plan_id=? AND created_by=?`, [planId, operationId, now, view.plan_id, actor])
  bindLocalPlanSource(tx, planId, scope)
  return { view, planId, operationId }
}

/** The executor calls this inside its dispatch transaction, after the plan was confirmed and started. */
export function getTaskPlanRecommendation(db: Db, context: ModelRoutingContext): ModelRecommendation | null {
  const row = db.raw.prepare(PLAN_SELECT + ' WHERE o.task_id = ? AND o.run_id = ?').get(context.taskId, context.runId) as PlanRow | undefined
  if (!row) return null
  const { proposal } = assertApprovedPlan(row, context.workflowId, context.workflowVersion,makeTx(db.raw))
  const step = proposal.steps.find((item) => item.node_id === context.nodeId)
  if (!step) throw new OrchError('CONFIRMATION_MISMATCH', '已启动计划未登记该节点的复杂度建议')
  return { complexity: step.complexity, reason: step.model_reason,
    ...(step.preferred_model_ref === undefined ? {} : { preferredModel: step.preferred_model_ref }) }
}

/** Build bounded dispatch specs using only the approved version and its current registered tools. */
export function resolveApprovedPlanNodeSpecs(
  db: Db, catalog: WorkflowCatalog, registry: ToolRegistry, run: TriggerRunReady,
): Record<string, NodeSpec> | undefined {
  return withReadTx(db, ({ tx }) => {
    const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE o.task_id = ? AND o.run_id = ?', [run.task_id, run.run_id])
    if (!row) return undefined
    const { brief, proposal } = assertApprovedPlan(row, run.workflow_id, run.workflow_version,tx)
    // 已启动的运行只认自己固定下来的版本：流程被停用、后来又发了新版本，都不改变这次运行的绑定
    const pinned = tx.get<PublishedRow>(PINNED_VERSION_SELECT + ' WHERE w.workflow_id = ? AND v.version = ?',
      [run.workflow_id, run.workflow_version])
    const scope=localBoundSource(tx,'task',run.task_id)
    if(scope&&localBoundSource(tx,'plan',row.plan_id)!==scope)throw new OrchError('FORBIDDEN','已批准计划与运行来源不一致')
    const choice = pinned ? readChoiceSafe(catalog, registry, pinned, tx, run.task_id,scope) : null
    if (!choice || choice.hash !== row.workflow_hash) {
      throw new OrchError('CONFIRMATION_MISMATCH', '已批准计划的固定流程版本已不可用')
    }
    const quality = evaluateTaskPlanQuality(brief, proposal, choice.workflow, true)
    if (!quality.ready) {
      // 工具权限被撤是运行期阻断，不能伪装成版本不匹配
      const violations = toolViolations(registry, proposal, choice.workflow)
      if (violations.length > 0) {
        throw new OrchError('TOOL_NOT_ALLOWED', '运行期工具权限已被撤销，无法继续派发', { violations })
      }
      throw new OrchError('CONFIRMATION_MISMATCH', '已批准计划的固定流程或工具授权已变化')
    }
    assertRoleAssignments(tx, choice.workflow, brief, proposal, scope, 'dispatch')
    return Object.fromEntries(proposal.steps.map((step) => [step.node_id, {
      tools: step.tools.map((command) => ({ command, args: [], cwd: '.', timeoutMs: 15_000 })),
      input: {
        task_goal: isSourceBoundPlanning(proposal.planning_protocol) && brief.requirements_contract
          ? handoffPlanningSources(brief.requirements_contract).map(s=>s.text).join('\n') : brief.goal,
        ...(brief.requirements_contract && { requirements_contract: brief.requirements_contract }),
        requirements: isSourceBoundPlanning(proposal.planning_protocol) ? [] : brief.requirements.filter(({ id }) => step.goal_ids.includes(id)),
        ...(isSourceBoundPlanning(proposal.planning_protocol) && { source_bound_execution:true, source_fragment_ids:step.source_fragment_ids }),
        step: step.description,
        ...(exactTextExpression(proposal,step.node_id) && {exact_text_expression:exactTextExpression(proposal,step.node_id)}),
        deliverables: proposal.deliverables.flatMap((item, index) => item.node_id === step.node_id
          ? [{ ...item, ...(item.acceptance.kind === 'chat/text_result' && { deliverable_index: index }) }] : []),
        materials: (brief.materials ?? []).filter(material => material.nodes.includes(step.node_id))
          .map(({ id, digest, name, expires_ms }) => ({ id, digest, name, expires_ms })),
        risks: proposal.risks.filter((item) => item.node_id === step.node_id || item.node_id === undefined),
      },
    }]))
  })
}
