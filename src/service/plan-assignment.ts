import { orderOptions, prepareOrder, publishOrder } from './plan-order.ts'
import { requireIndependentAssignments } from './independent-assignment.ts'
import { draftModels, pinAlternatives, type RouteSource } from './plan-model-options.ts'
import { DEV_PREFIX } from '../core/development-contract.ts'
import { assertEngineV2Contract, compileEngineV2Contract } from '../core/engine-v2-contract.ts'
import { OrchError } from '../core/errors.ts'
import { uuidv7 } from '../core/ids.ts'
import { planAssignmentCommand, type AssignmentDiff, type AssignmentIntent, type AssignmentOptions,
  type AssignmentReply, type PlanAssignmentCommand } from '../core/plan-assignment.ts'
import { CURRENT_SOURCE_BOUND_PLANNING } from '../core/source-bound-planning.ts'
import { contractAgentRoster } from '../core/task-requirements.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { withTx, type Db } from '../infra/sqlite/driver.ts'
import { requestHashOf, runIdempotentCommand } from './commands/idempotency.ts'
import { assertRolesAcceptNewRun, pinRoles, roleCandidates } from './fixed-roles.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { assertLocalBoundSource, bindLocalPlanSource, localAuthorityScope, scopedOperationFields } from './local-task-authority.ts'
import { localWorkflowWorkspace } from './local-workflow-directory.ts'
import { carryPlanObservation } from './plan-usage.ts'
import { readDraftMaterial } from './plan-materials.ts'
import { withReadTx, type ReadTx } from './queries/read-tx.ts'
import { teamDirectory } from './role-teams.ts'
import { PINNED_VERSION_SELECT, readChoice, type PublishedRow } from './task-plan-candidates.ts'
import { assertDraftActive, finishDraftRevision, type DraftReference } from './task-plan-drafts.ts'
import { evaluateTaskPlanQuality } from './task-plan-quality.ts'
import { assertRoleAssignments, roleAccess, roleFitsStep } from './task-plan-roles.ts'
import type { EmbeddedRoleSkills, PlanInput, TaskPlanProposal, TaskPlanView } from './task-plan-schema.ts'
import { planHash, PLAN_SELECT, readFrozenFormSources, toPlanView, type PlanRow } from './task-plan-snapshot.ts'
import type { WorkflowCatalog } from './workflows.ts'

type Services = {
  db: Db; catalog: WorkflowCatalog; registry?: ToolRegistry; scopeOf(): string | undefined
  runtimeNodeTypes?:ReadonlySet<string>; executionModels?:RouteSource; embedded?: EmbeddedRoleSkills; viewOf(row: PlanRow, tx: ReadTx, timestamp: number): TaskPlanView
}
function conflict(message: string): never { throw new OrchError('CONFIRMATION_MISMATCH', message) }
function invalid(message: string): never { throw new OrchError('PAYLOAD_SCHEMA_INVALID', message) }

function directory(tx: ReadTx, scope: string) {
  const ws = localWorkflowWorkspace(tx, scope)
  if (!ws) throw new OrchError('FORBIDDEN', '请从原任务的工作区调整分工')
  return teamDirectory(tx, [{ id: ws.workspace_id, path: ws.workspace_path }]).teams.filter(t => t.definition.enabled)
}

/** Resolve the current directory only for scoped rows on the visible draft page. */
export function draftListing(viewOf:(row:PlanRow,tx:ReadTx)=>TaskPlanView,scope?:string){
  let visible:ReturnType<typeof teamDirectory>|undefined
  let versions:Map<string,number>|undefined
  return (row:PlanRow,tx:ReadTx)=>{
    const view=viewOf(row,tx)
    const stamp=view.brief.assignment_stamp
    if(!stamp||!scope||!isProfileLedger(tx))return view
    versions??=new Map(roleCandidates(tx,scope).map(role=>[role.role_id,role.version]))
    const roleNotice=view.proposal.steps.some(({role_binding:b})=>b&&versions!.get(b.role_id)!==b.version)
      ?'执行角色已变更':undefined
    const pin=stamp.team
    if(!pin)return roleNotice?{...view,team_notice:roleNotice}:view
    if(!visible){
      const ws=localWorkflowWorkspace(tx,scope)
      if(!ws)return {...view,team_notice:'团队在当前项目不可用'}
      visible=teamDirectory(tx,[{id:ws.workspace_id,path:ws.workspace_path}])
    }
    const team=visible.teams.find(t=>t.id===pin.id)
    const team_notice=!team?'原团队不可用':!team.definition.enabled?'原团队已停用':
      team.revision!==pin.revision?'当前团队为「'+team.definition.name+'」v'+team.revision:
      roleNotice
    return team_notice?{...view,team_notice}:view
  }
}

/** Explicit edits are frozen in the brief and steps. An old approval is never applied to a changed directory. */
export function assertAssignmentCurrent(tx: ReadTx, scope: string | undefined, brief: PlanInput, proposal: TaskPlanProposal) {
  const stamp = brief.assignment_stamp
  if (!stamp) return
  if (stamp.version !== 1 || !scope || !isProfileLedger(tx)) conflict('计划分工缺少可信来源，请重新准备')
  const roles = new Map(roleCandidates(tx, scope).map(role => [role.role_id, role.version]))
  for (const { role_binding: binding } of proposal.steps) {
    if (binding && roles.get(binding.role_id) !== binding.version) conflict('角色版本或可用范围已变化，请重新核对分工')
  }
  const pin = stamp.team
  if (!pin) return
  const team = directory(tx, scope).find(t => t.id === pin.id && t.revision === pin.revision)
  if (!team || !pin.nodes?.length) conflict('团队版本或可用范围已变化，请重新核对分工')
  for (const id of pin.nodes) {
    const binding = proposal.steps.find(step => step.node_id === id)?.role_binding
    if (!binding || !team.definition.members.some(m => m.kind === 'existing' &&
      m.role_id === binding.role_id && m.version === binding.version)) conflict('团队分工已变化，请重新核对')
  }
}

function context(tx: ReadTx, systems: Services, actor: string, base: DraftReference, scope: string, time: number) {
  assertDraftActive(tx, base, actor)
  const row = tx.get<PlanRow>(PLAN_SELECT + ' WHERE p.plan_id=? AND p.created_by=?', [base.plan_id, actor])
  if (!row) throw new OrchError('NOT_FOUND', '未找到这份计划')
  const { brief, proposal, quality } = toPlanView(row)
  const contract = brief.requirements_contract
  if (!contract || row.contract_version !== 2 || proposal.planning_protocol !== CURRENT_SOURCE_BOUND_PLANNING
    || !quality.ready || !row.workflow_hash || row.content_hash !== planHash({ brief, proposal, quality }, row.workflow_hash, 2))
    conflict('请先按原始要求准备一份通过检查的新版计划')
  assertEngineV2Contract(brief, proposal, row.workflow_hash, scope)
  if (proposal.workflow_id.startsWith(DEV_PREFIX)) conflict('受控研发任务的编辑和验证分工由研发契约固定')
  if (row.owner_task_id) assertLocalBoundSource(tx, 'task', row.owner_task_id, scope)
  const published = tx.get<PublishedRow>(PINNED_VERSION_SELECT
    + " WHERE w.status='active' AND v.published_by IS NOT NULL AND w.workflow_id=? AND v.version=?",
    [proposal.workflow_id, proposal.workflow_version])
  const choice = published && readChoice(systems.catalog, systems.registry, published, tx, row.owner_task_id, scope)
  if (!choice || choice.hash !== row.workflow_hash) conflict('原流程或工具授权已变化，请重新准备')
  const workflow = choice.workflow
  const titles = new Map(tx.all<{ id: string; title: string }>(
    `SELECT json_extract(node.value,'$.node_id') id, json_extract(node.value,'$.title') title
       FROM workflow_versions w, json_each(CASE WHEN json_valid(w.doc_json) THEN w.doc_json END,'$.nodes') node
      WHERE w.workflow_id=? AND w.version=? AND w.content_hash=? AND node.type='object'
        AND json_type(node.value,'$.title')='text'`,
    [proposal.workflow_id, proposal.workflow_version, row.workflow_hash]).map(n => [n.id, n.title]))
  const frozen = readFrozenFormSources(tx, row.plan_id, actor, scope, brief)
  if (!evaluateTaskPlanQuality(brief, proposal, workflow, false, frozen).ready) conflict('原计划需要重新核对')
  for (const material of brief.materials ?? []) readDraftMaterial(tx, actor, material, time)
  const roles = roleCandidates(tx, scope)
  const teams = directory(tx, scope)
  const access = roleAccess(tx, scope, brief, systems.embedded)
  const roster = contractAgentRoster(contract.sources)
  const closed = roster?.closed || contract.constraints.some(c => c.kind === 'no_extra_agents')
  const mentioned = roles.filter(r => contract.sources.some(s => s.text.includes(r.name)))
  const modelChoices=draftModels(tx,scope,brief,systems.executionModels)
  const steps = proposal.steps.flatMap((step, i) => {
    const node = workflow.nodes.find(n => n.id === step.node_id)
    if (node?.type !== 'agent') return []
    const existing = step.role_binding
    const locked = closed || existing?.name && contract.sources.some(s => s.text.includes(existing.name!))
      ? '原要求已限定人员，请从原请求重新规划' : undefined
    const eligible = locked ? [] : roles.filter(r =>
      (!mentioned.length || mentioned.includes(r)) &&
      roleFitsStep(workflow, node, r, step.tools, access, proposal.deliverables) &&
      (r.endpoint === 'local' || !brief.materials?.some(m => m.nodes.includes(node.id)))
    ).map(r => r.role_id)
    const alternatives=modelChoices(step)
    const prior=brief.assignment_stamp?.models?.find(m=>m.node_id===node.id)
    const base=alternatives[0]?.base.ref??prior?.base.ref
    const models=base?{base,prior:prior?.alternative.ref,alternatives:alternatives.map(m=>m.alternative.ref)}:undefined
    return [{ id: node.id, models, fromTeam: brief.assignment_stamp?.team?.nodes?.includes(node.id), title: titles.get(node.id) || step.description.slice(0,100), ordinal: i + 1, eligible, locked,
      current_role_id:existing?.role_id,current: existing?.name ?? '默认执行者', dependencies: node.dependsOn.map(id => titles.get(id) || id) }]
  })
  const options: AssignmentOptions = { kind:'options', plan_id:row.plan_id, content_hash:row.content_hash,
    steps, teams, order:roster?.parallelCount?{choices:[],reason:'原要求指定并行执行，保留原顺序。'}:orderOptions(brief,workflow,steps), roles:roles.map(r => ({ id:r.role_id, version:r.version, name:r.name, endpoint:r.endpoint })) }
  return { options, brief, proposal, workflow, frozen, row, workflowHash: row.workflow_hash }
}

function compile(tx: ReadTx, systems: Services, ctx: ReturnType<typeof context>, intent: AssignmentIntent, scope: string) {
  const { options, frozen } = ctx
  const revision=intent.order&&prepareOrder(tx,systems,ctx.workflow,ctx.workflowHash,options,intent.order)
  const workflow=revision?.workflow??ctx.workflow,workflowHash=revision?.hash??ctx.workflowHash
  const prior = ctx.brief.assignment_stamp?.team
  const target = intent.team ?? (intent.assignments.length ? undefined : prior)
  const team = target && options.teams.find(t => t.id === target.id && t.revision === target.revision)
  if (target && !team) conflict('原团队已变化，请重新指定标记为原团队的步骤，或重新规划')
  const replacing = prior && (prior.id !== team?.id || prior.revision !== team.revision)
  const selected = new Map(intent.assignments.map(a => [a.node_id, a]))
  const restricted = new Map(intent.restrict.map(r => [r.id, r.nodes]))
  if (selected.size !== intent.assignments.length || restricted.size !== intent.restrict.length) invalid('不能重复指定同一项')
  const changes: AssignmentDiff[] = revision?.changes??[]
  if (replacing) {
    if (!prior.nodes?.length || prior.nodes.some(id => !selected.has(id))) conflict('更换或解除团队时，请重新指定原团队的全部步骤')
    changes.push({ title:'本次执行团队', before:prior.name+' v'+prior.revision,
      after:team ? team.definition.name+' v'+team.revision : '解除团队绑定，按项目角色执行' })
  }
  const materials = ctx.brief.materials?.map(material => {
    const nodes = restricted.get(material.id)
    if (!nodes) return material
    restricted.delete(material.id)
    if (material.source || new Set(nodes).size !== nodes.length || nodes.length >= material.nodes.length ||
      nodes.some(node => !material.nodes.includes(node))) invalid('只能缩小面板授权材料的可读范围，交办原件需保留原绑定')
    const labels = (ids: string[]) => ids.map(id => options.steps.find(s => s.id === id)?.title ?? id).join('、')
    changes.push({ title: '材料 · ' + material.name, before: labels(material.nodes), after: labels(nodes) })
    return { ...material, nodes }
  })
  if (restricted.size) invalid('材料不属于这份计划')
  const pin = team && { id: team.id, revision: team.revision, name: team.definition.name,
    nodes: options.steps.filter(s => selected.has(s.id) || (!replacing && s.fromTeam)).map(s => s.id) }
  const brief: PlanInput = { ...ctx.brief, ...(materials && { materials }),
    assignment_stamp: { version: 1, ...(pin && { team: pin }) } }
  const steps = ctx.proposal.steps.map(original => {
    const step=revision?{...original,depends_on:workflow.nodes.find(n=>n.id===original.node_id)!.dependsOn}:original
    const change = selected.get(step.node_id)
    if (!change) return step
    selected.delete(step.node_id)
    const spec = options.steps.find(s => s.id === step.node_id)
    const role = options.roles.find(r => r.id === change.role_id && r.version === change.version)
    const member = team?.definition.members.find(m => m.kind === 'existing' && m.role_id === change.role_id && m.version === change.version)
    if (!role || !spec?.eligible.includes(role.id) || (team && !member)) conflict(spec?.locked ?? '步骤、角色版本或团队资格已变化，请重新选择')
    const { role_binding: old, preferred_model_ref: oldModel, ...rest } = step
    const [pinned] = pinRoles<TaskPlanProposal['steps'][number]>(tx, scope, [{ ...rest, fixed_role_id:role.id, fixed_role_version:role.version,
      fixed_role_reason: team ? '用户指定 · ' + team.definition.name : '用户指定本次分工' }], workflow.nodes)
    if (!pinned?.role_binding) conflict('角色无法固定到当前项目')
    changes.push({ title: spec.title, before: spec.current + (old ? ' v'+old.version : ''), after: role.name+' v'+role.version,
      model: pinned.preferred_model_ref ?? (oldModel ? '按任务模型策略重新选择' : undefined), duty: member?.duty,
      materials: materials?.filter(m => m.nodes.includes(step.node_id)).map(m => m.name) })
    return pinned
  })
  const models=pinAlternatives(tx,scope,ctx.brief,systems.executionModels,steps,options.steps,intent,changes)
  if(models)brief.assignment_stamp!.models=models
  if (selected.size || !changes.length || (team && (!prior || replacing) && !intent.assignments.length)) invalid('请指定本次要调整的执行步骤')
  const agents = steps.filter(s => options.steps.some(a => a.id === s.node_id))
  requireIndependentAssignments(team,agents.map(s=>s.role_binding?.role_id))
  if (intent.order) {
    const independent=new Set(team?.definition.members.flatMap(m=>m.kind==='existing'&&m.independent?[m.role_id]:[]))
    const linked=new Set(intent.order.flatMap(edge=>[edge.before,edge.after]))
    if(agents.some(s=>linked.has(s.node_id)&&s.role_binding&&independent.has(s.role_binding.role_id)))
      conflict('独立复核岗位不支持追加交接，请撤销关联的前置调整。')
  }
  const proposal: TaskPlanProposal = { ...ctx.proposal, workflow_id:workflow.workflowId, workflow_version:workflow.version, steps }
  proposal.engine_contract = compileEngineV2Contract(brief, proposal, workflowHash, scope)
  assertAssignmentCurrent(tx, scope, brief, proposal)
  assertRolesAcceptNewRun(tx, steps)
  assertRoleAssignments(tx, workflow, brief, proposal, scope, { embedded: systems.embedded })
  const quality = evaluateTaskPlanQuality(brief, proposal, workflow, false, frozen)
  if (!quality.ready) conflict('分工不符合原任务约束，已保留原计划')
  const hash = planHash({ brief, proposal, quality }, workflowHash, 2)
  return { brief, proposal, quality, hash, changes, team: pin,revision,workflowHash }
}

export function editPlanAssignment(systems: Services, request: PlanAssignmentCommand, actor: string, now: string): AssignmentReply {
  const input = planAssignmentCommand.parse(request)
  const base = { plan_id: input.plan_id, content_hash: input.content_hash }
  const timestamp = Date.parse(now)
  const scopeFor = (tx: ReadTx) => {
    const scope = localAuthorityScope(tx, systems.scopeOf())
    if (!scope || !isProfileLedger(tx)) throw new OrchError('FORBIDDEN','仅支持已绑定项目的新计划')
    assertLocalBoundSource(tx, 'plan', base.plan_id, scope)
    return scope
  }
  if (input.action !== 'apply') return withReadTx(systems.db, ({tx}) => {
    const scope = scopeFor(tx)
    const ctx = context(tx, systems, actor, base, scope, timestamp)
    if (input.action === 'options') return ctx.options
    const preview = compile(tx, systems, ctx, input, scope)
    return { kind:'preview', ...base, preview_hash:preview.hash, changes:preview.changes, team:preview.team } as const
  })
  let published:ReturnType<typeof publishOrder>['published']|undefined
  const savedId=withTx(systems.db, tx => {
    const scope = scopeFor(tx)
    const requestHash = requestHashOf('plan.assignment', { ...input, actor, ...scopedOperationFields(tx,scope) })
    const { result } = runIdempotentCommand(tx, { kind:'plan.assignment', operationId:input.operation_id,
      requestHash, now, localSourceScope:scope }, () => {
      const ctx = context(tx, systems, actor, base, scope, timestamp)
      const next = compile(tx, systems, ctx, input, scope)
      if (next.hash !== input.preview_hash) conflict('预览已过期，原计划未修改')
      const id = uuidv7()
      const ordered=next.revision&&publishOrder(tx,systems,next.revision,actor,now,scope,ctx.row.owner_task_id,next.proposal.title)
      published=ordered?.published
      tx.run(`INSERT INTO task_plans (plan_id,created_by,input_json,proposal_json,quality_json,workflow_hash,
        content_hash,launch_operation_id,created_at,owner_task_id,auto_workflow_id,contract_version) VALUES (?,?,?,?,?,?,?,?,?,?,?,2)`,
        [id,actor,JSON.stringify(next.brief),JSON.stringify(next.proposal),JSON.stringify(next.quality),next.workflowHash,
          next.hash,uuidv7(),now,ordered?.ownerTaskId??ctx.row.owner_task_id,published?.workflow_id??ctx.row.auto_workflow_id])
      bindLocalPlanSource(tx,id,scope)
      finishDraftRevision(tx, {reference:base,requestHash}, id, actor, now)
      const {idempotencyKey,planning}=carryPlanObservation(tx,id,base)
      appendEvent(tx,{type:'task_plan.assignment_updated',idempotencyKey,payload:{plan_id:id,planning,previous_plan_id:base.plan_id,
        content_hash:next.hash,team_id:next.team?.id,team_revision:next.team?.revision,changes:next.changes.length}})
      return { id }
    })
    assertLocalBoundSource(tx,'plan',result.id,scope)
    return result.id
  })
  if(published)systems.catalog.adopt(published.definition,published.definition_hash)
  return withReadTx(systems.db,({tx})=>{
    const scope=scopeFor(tx)
    assertLocalBoundSource(tx,'plan',savedId,scope)
    const row = tx.get<PlanRow>(PLAN_SELECT+' WHERE p.plan_id=? AND p.created_by=?',[savedId,actor])
    if (!row) conflict('请重新读取最新草稿')
    return { kind:'applied' as const, plan:systems.viewOf(row,tx,timestamp) }
  })
}
