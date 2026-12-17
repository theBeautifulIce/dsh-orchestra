import { taskAccess } from './task-access.ts'
import { exactTextExpression } from './exact-text-result.ts'
import { requiresPanelLaunch } from './source-instructions.ts'
import { isSourceBoundPlanning, type SourceBoundProtocol } from './source-bound-planning.ts'
import type { TaskWorkflowPin } from './task-workflow-pin.ts'
import type { CommandHandoff } from './command-handoff.ts'
import { safeDevelopmentPath, type DevelopmentRule } from './development-contract.ts'
import { PLAN_RUNTIME_GUARD_LABELS, type PlanRuntimeGuard } from './plan-risk.ts'
import { operatorProposedStartupCondition } from './plan-quality-language.ts'
import type { EngineV2Contract } from './engine-v2-contract.ts'

// Presentation only: never use this projection as an authorization or an acceptance rule.
// Keep it independent of the service/React runtime so both approval surfaces use the same facts.
export type ReviewField = { label: string; value: string }
export type ReviewSection = { title: string; fields: ReviewField[]; technical?: true }
export type ReviewPlan = {
  plan_id: string; content_hash: string
  brief: { goal: string; requirements: readonly {text:string}[]; requirements_contract?: {
    start_policy:string; handoff?:CommandHandoff; workflow_references?:readonly TaskWorkflowPin[];
    constraints:readonly {kind:string;quote:string;id?:string;source_message_id?:string}[]; sources?:readonly {message_id:string;text:string}[]
  }; materials?: readonly {name:string;nodes:readonly string[];expires_ms:number;digest:string}[] }
  proposal: { title:string;workflow_id:string;workflow_version:string; planning_protocol?:SourceBoundProtocol; engine_contract?: EngineV2Contract;
    steps: readonly {node_id:string;description:string;role_binding?:{role_id:string;name?:string;version:number};fixed_role_reason?:string;source_fragment_ids?:readonly string[];depends_on:readonly string[];tools:readonly string[]}[];
    deliverables: readonly {title:string;node_id:string;goal_ids:readonly string[]; acceptance:
      | {kind:'artifact';file_name:string;minimum_bytes:number;development?:DevelopmentRule}
      | {kind:'tool_evidence';tool:string;exit_code:number;command_hash?:string}
      | {kind:'chat/text_result'}}[];
    risks: readonly {severity:'low'|'medium'|'high';description:string;mitigation:string;node_id?:string;runtime_guard?:PlanRuntimeGuard;guard_constraint_id?:string;precondition_unmet?:true;partial_result?:{quote:string;source_message_id:string}}[]
  }
}
export const reviewText = (value: string): string => value.replace(/[\p{Cc}\p{Cf}]+/gu,' ').trim()
const field=(label:string,value:string):ReviewField=>({label,value})
const severity = { high:'高', medium:'中', low:'低' } as const
const exactJson = (value: string | string[]) => JSON.stringify(value).replace(/[\p{Cc}\p{Cf}]/gu,c=>c.split('').map(x=>'\\u'+x.charCodeAt(0).toString(16).padStart(4,'0')).join(''))
const kindLabel = {artifact:'文件',tool_evidence:'工具证据','chat/text_result':'会话正文'} as const

function isProposedStartupCondition(proposal: ReviewPlan['proposal'], risk: ReviewPlan['proposal']['risks'][number]): boolean {
  return risk.precondition_unmet === true &&
    (Boolean(proposal.engine_contract) || isSourceBoundPlanning(proposal.planning_protocol))
}

function proposedConditionFields(plan: ReviewPlan, risk: ReviewPlan['proposal']['risks'][number]): ReviewField[] {
  const fields = [field(severity[risk.severity] + '风险 · 启动前待核对条件',
    operatorProposedStartupCondition(risk.description, risk.mitigation))]
  const step = plan.proposal.steps.find(item => item.node_id === risk.node_id)
  if (step) fields.push(field('关联步骤', step.node_id))
  const constraints = plan.brief.requirements_contract?.constraints ?? []
  const guard = risk.guard_constraint_id
    ? constraints.find(item => item.id === risk.guard_constraint_id)
    : undefined
  if (guard?.id) fields.push(field('保护约束编号', guard.id))
  const partial = risk.partial_result
  const gap = partial && constraints.find(item => item.kind === 'report_data_gap' &&
    item.source_message_id === partial.source_message_id && item.quote === partial.quote)
  if (gap) fields.push(field('局部交付依据', gap.id ? `已登记的用户要求 ${gap.id}` : '见已登记的用户要求。'))
  return fields
}

/** Lossless with respect to approval scope. Technical identities are shown once
 * per distinct value, rather than repeated inside every deliverable. Exact argv
 * stays JSON-encoded (not an executable shell string). No model-generated summary. */
// One sentence can bind several restrictions. Group only identical text
// from the same source for display, leaving every binding in the plan.
export function groupConstraintQuotes<T extends { source_message_id?: string; quote: string }>(constraints: readonly T[]) {
  const groups = new Map<string, [T, ...T[]]>()
  for (const constraint of constraints) {
    const key = JSON.stringify([constraint.source_message_id, constraint.quote])
    const group = groups.get(key)
    if (group) group.push(constraint)
    else groups.set(key, [constraint])
  }
  return [...groups.values()]
}

function constraintQuotes(brief: ReviewPlan['brief']) {
  return groupConstraintQuotes(brief.requirements_contract?.constraints ?? []).map(([first]) => first.quote)
}

export function buildPlanApprovalReview(plan:ReviewPlan): ReviewSection[] {
  const {brief,proposal}=plan
  const sections:ReviewSection[]=[]
  const managed=proposal.deliverables.flatMap(d=>d.acceptance.kind==='artifact'&&d.acceptance.development?[{node:d.node_id,rule:d.acceptance.development}]:[])
  const scope:ReviewField[]=[field('固定流程',`v${proposal.workflow_version} · ${proposal.steps.length} 步（固定版本）`)]
  if(managed.length){
    // The warning is visible even for a legacy or mixed plan; do not infer a sandbox.
    scope.push(field('执行边界',managed.every(x=>x.rule.execution_environment==='trusted-local-test')
      ?'独立 Git 工作副本；本机同一 OS 用户执行，不是操作系统安全沙箱。仅限获准的受信项目，不自动写回或推送原仓库。'
      :'独立代码修改与固定验证（历史策略，执行环境未记录，需核对）。'))
    for(const {node,rule} of managed){
      if(rule.role==='edit') scope.push(field('允许修改 · '+node,rule.files.join('、')))
      else {
        for(const c of rule.checks) scope.push(field('检查 · '+c.id,`${exactJson([c.bin,...c.args])}；目录 ${exactJson(c.cwd)}；限时 ${c.timeout_ms/1000} 秒`))
        scope.push(field('失败处理 · '+node,rule.max_repair_rounds===undefined?'历史策略未记录修复预算':rule.max_repair_rounds===0?'0 轮，真实失败后停止修改并保留证据':`最多 ${rule.max_repair_rounds} 轮；仅可修复 ${rule.repair_files?.join('、')||'无'}；重新执行全部固定检查`))
      }
    }
  }else{
    const tools=[...new Set(proposal.steps.flatMap(s=>s.tools))]
    scope.push(field('计划声明工具',tools.length?tools.join('、'):'未列出；不代表额外授权'))
  }
  for (const quote of constraintQuotes(brief)) scope.push(field('用户限制', quote))
  if (taskAccess(brief.requirements_contract).noWorkspaceRead) {
    scope.push(field('项目资料', '本次不读取工作区文件，包括 ORCHESTRA.md。如需引用项目说明，请在确认前提供必要内容。'))
  }
  for(const ref of brief.requirements_contract?.workflow_references??[]) scope.push(field('文字流程引用（非选择）',`${ref.name}${ref.version?' · v'+ref.version:''}；原文：${ref.quote}`))
  if(brief.requirements_contract?.workflow_references?.length) scope.push(field('请核对实际流程',`${proposal.workflow_id} · v${proposal.workflow_version}；文字引用不是已解析的固定版本。如需不同固定版本，请重新选择，不能将本次审批视为对其他版本的批准。`))
  if(requiresPanelLaunch(brief.requirements_contract))scope.push(field('启动方式','原请求仅规划；执行须另行确认。'))
  for(const m of brief.materials??[])scope.push(field('计划绑定材料',`${m.name} → ${m.nodes.join('、')}（授权有效至 ${Number.isFinite(new Date(m.expires_ms).valueOf())?new Date(m.expires_ms).toISOString():'未记录'}）`))
  sections.push({title:'执行范围与限制',fields:scope})
  const legacy=(brief.requirements_contract?.sources??[]).filter(s=>s.message_id.startsWith('legacy-form-'))
  if(legacy.length)sections.unshift({title:'历史草稿原始需求（请核对约束）',fields:legacy.map((s,i)=>field('历史原文 '+(i+1),s.text))})
  const handoff=brief.requirements_contract?.handoff
  if(handoff&&(handoff.panel_answer||handoff.references.length||handoff.omitted||handoff.non_text))sections.unshift({title:'本次命令与交接确认',fields:[field('本次交办原文',brief.requirements_contract?.sources?.find(s=>s.message_id===handoff.command_message_id)?.text??'（见原始交办）'),...(handoff.panel_answer?[field('本次补充',brief.requirements_contract?.sources?.find(s=>s.message_id===handoff.panel_answer?.message_id)?.text??'补充原文不可用')]:[]),field('待确认工作说明',handoff.proposed_brief),field('上下文覆盖',`采用 ${handoff.references.length} 条历史消息；未纳入 ${handoff.omitted} 条；涉及非文字材料 ${handoff.non_text} 条。请核对所需信息是否齐全；历史建议与授权不会自动生效。`),...handoff.references.map((r,i)=>field(`${r.role==='user'?'用户原文':'智能体历史建议（非授权）'} ${i+1}`,r.text))]})
  const delivery:ReviewField[]=[]
  const ordinary=proposal.deliverables.filter(d=>!(d.acceptance.kind==='artifact'&&d.acceptance.development))
  if(managed.length)delivery.push(field('宿主证据',`代码修改 ${managed.filter(x=>x.rule.role==='edit').length} 项、候选验证 ${managed.filter(x=>x.rule.role==='verify').length} 项；由宿主登记签名回执及实际成果，不需模型重复交付。`))
  for(const d of ordinary){const a=d.acceptance;delivery.push(field(d.title,a.kind==='artifact'?`文件 ${a.file_name} · 至少 ${a.minimum_bytes} 字节（${d.node_id}）`:a.kind==='tool_evidence'?`工具 ${a.tool}，要求退出码 ${a.exit_code}（${d.node_id}）`:`会话正文（${d.node_id}）${exactTextExpression(proposal,d.node_id)?"；精确表达式及整数结果校验":"；正文登记核验，内容仍需核对"}`))}
  if(managed.length&&!ordinary.length)delivery.push(field('额外业务交付','本计划未列出额外业务交付项。'))
  sections.push({title:'交付与验收',fields:delivery})
  sections.push({title:'风险与处理方式',fields:proposal.risks.length?proposal.risks.flatMap(r=>isProposedStartupCondition(proposal,r)
    ? proposedConditionFields(plan,r)
    : [
    field(`${severity[r.severity]}风险${r.precondition_unmet?(isSourceBoundPlanning(proposal.planning_protocol)?' · 启动前待核对条件':' · 启动前缺失条件'):r.runtime_guard?' · '+PLAN_RUNTIME_GUARD_LABELS[r.runtime_guard]:''}${r.node_id?' · '+r.node_id:''}`,r.description),field('应对',r.mitigation),...(r.guard_constraint_id?[field('保护约束编号',r.guard_constraint_id)]:[]),...(r.partial_result?[field('局部交付依据（原文）',r.partial_result.quote)]:[])
  ]):[field('风险记录','计划未列出风险，不代表没有风险。')]})
  if(isSourceBoundPlanning(proposal.planning_protocol))sections.push({title:'原始交办与实际步骤',fields:[
    ...(brief.requirements_contract?.sources??[]).map((s,i)=>field('原始需求 '+(i+1),s.text)),
    ...proposal.steps.map((s,i)=>field(`${i+1}. ${s.node_id} · 原文绑定`,`${s.description}${s.depends_on.length?'；依赖 '+s.depends_on.join('、'):''}${s.tools.length?'；工具 '+s.tools.join('、'):''}`)),
  ]})
  else sections.push({title:'目标与步骤',fields:[field('目标',brief.goal),...brief.requirements.map(r=>field('必须满足',r.text)),...proposal.steps.map((s,i)=>field(`${i+1}. ${s.node_id}`,`${s.description}${s.depends_on.length?'；依赖 '+s.depends_on.join('、'):''}${s.tools.length?'；工具 '+s.tools.join('、'):''}`))]})
  const assignments=proposal.steps.filter(s=>s.role_binding).map(s=>field(s.node_id,`${s.role_binding!.name??s.role_binding!.role_id} · v${s.role_binding!.version}${s.fixed_role_reason?' · '+s.fixed_role_reason:''}`))
  if(proposal.steps.length)sections.push({title:'承接角色',fields:[...assignments,
    field('分派规则','未绑定固定角色的智能体步骤由默认智能体执行。计划工具仍需通过项目授权和执行审批。')]})
  const technical:ReviewField[]=[field('流程编号与版本',`${proposal.workflow_id} · v${proposal.workflow_version}`),field('计划编号',plan.plan_id),field('计划 SHA-256',plan.content_hash)]
  const policies=new Map<string,{base:string;profile:string;nodes:string[]}>()
  const programs=new Map<string,{bin:string;digest:string;checks:string[]}>()
  for(const {node,rule} of managed){
    const key=JSON.stringify([rule.base,rule.profile_sha256]);const p=policies.get(key)??{base:rule.base,profile:rule.profile_sha256,nodes:[]};p.nodes.push(node);policies.set(key,p)
    for(const c of rule.checks){
      const key=JSON.stringify([c.bin,c.bin_sha256]);const p=programs.get(key)??{bin:c.bin,digest:c.bin_sha256??'未记录',checks:[]};p.checks.push(`${node}/${c.id}`);programs.set(key,p)
      technical.push(field(`命令指纹 · ${node}/${c.id}`,c.command_sha256))
    }
  }
  for(const p of policies.values())technical.push(field('适用步骤',p.nodes.join('、')),field('代码基线',p.base),field('策略 SHA-256',p.profile))
  for(const p of programs.values())technical.push(field('程序 SHA-256 · '+p.checks.join('、'),`${p.bin} · ${p.digest}`))
  for(const d of proposal.deliverables){const a=d.acceptance;technical.push(field('验收规则 · '+d.node_id,`${a.kind==='artifact'&&a.development?'宿主研发回执':d.title}；${kindLabel[a.kind]}；目标 ${d.goal_ids.join('、')}${a.kind==='artifact'?`；${a.file_name}；至少 ${a.minimum_bytes} 字节`:a.kind==='tool_evidence'?`；${a.tool}；退出码 ${a.exit_code}${a.command_hash?'；命令 SHA-256 '+a.command_hash:''}`:''}`))}
  for(const m of brief.materials??[])technical.push(field('材料指纹 · '+m.name,m.digest))
  sections.push({title:'技术核对信息',fields:technical,technical:true})
  return sections
}

// Native DSH provides only a scrollable reason string. Put a compact factual
// decision summary BEFORE the complete structured sections. Never replace the
// latter: long scopes/argv/risks must still be inspectable in full.
function previewList(values:readonly string[],max=160):string{
  const clean=values.map(reviewText)
  const chosen:string[]=[]
  for(const item of clean){if([...chosen,item].join('、').length>max)break;chosen.push(item)}
  return chosen.length===clean.length?chosen.join('、'):(chosen.length?chosen.join('、')+'；':'')+`另 ${clean.length-chosen.length} 项（详见完整内容）`
}
export function buildDevelopmentApprovalSummary(plan:ReviewPlan):ReviewField[]|undefined{
  const managed=plan.proposal.deliverables.flatMap(d=>d.acceptance.kind==='artifact'&&d.acceptance.development?[d.acceptance.development]:[])
  if(!managed.length)return undefined
  const files=[...new Set(managed.filter(r=>r.role==='edit').flatMap(r=>r.files))]
  const verifiers=managed.filter(r=>r.role==='verify')
  const checks=verifiers.flatMap(r=>r.checks)
  const checkLabels=checks.map(c=>`${c.id} (${c.args.length===1&&safeDevelopmentPath(c.args[0])?c.args[0]+' · ':''}${c.timeout_ms/1000}s)`)
  const budgets=verifiers.map(r=>r.max_repair_rounds===undefined?'未记录':r.max_repair_rounds===0?'0 轮，真实失败即停止':`最多 ${r.max_repair_rounds} 轮，仅 ${previewList(r.repair_files??[],80)||'无'}，重跑全部检查`)
  const risks=plan.proposal.risks,high=risks.filter(r=>r.severity==='high').length
  const fields=[field('允许修改',`${files.length} 个文件：${previewList(files)||'无'}`),field('固定检查',`${checks.length} 项：${previewList(checkLabels)||'无'}（精确命令见下方）`),field('修复预算',previewList(budgets)||'未记录'),field('执行边界',managed.every(r=>r.execution_environment==='trusted-local-test')?'独立 Git 副本；本机同一 OS 用户执行，非操作系统安全沙箱；限受信项目，不自动写回或推送原仓库。':'存在历史策略，执行环境未记录，须核对下方完整内容。')]
  const limits = constraintQuotes(plan.brief)
  if (limits.length) fields.push(field('用户限制', previewList(limits, 120)))
  const critical=risks.find(r=>r.severity==='high')
  const riskPreview=critical
    ? isProposedStartupCondition(plan.proposal,critical)
      ? operatorProposedStartupCondition(critical.description,critical.mitigation)
      : reviewText(critical.description)
    : ''
  fields.push(field('风险与交付',`${risks.length} 项风险（高 ${high} 项）${riskPreview?'：'+(riskPreview.length>64?riskPreview.slice(0,64)+'…':riskPreview):''}；完整风险、交付及技术依据见下方。`))
  return fields
}
