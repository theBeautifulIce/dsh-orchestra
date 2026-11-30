import { z } from 'zod'
import { developmentConstraintConflict, citedDevelopmentPreservations } from '../core/development-access.ts'
import { developmentPhase, developmentActions, developmentCheckStatuses } from '../core/development-progress.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { DEV_PREFIX, DEVELOPMENT_RUNTIME_GUARDS, developmentReceiptName, reservedDevelopmentArtifact, isDigest, safeDevelopmentPath, repairableCheckFailure, type DevelopmentRule } from '../core/development-contract.ts'
import { appendEvent, appendNodeRunEvent, chainIsIntact, readChain, readChainHead } from '../infra/db/ledger.ts'
import { withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { DevelopmentWriteRejected, openDevelopmentJob, preflightDevelopment, loadDevelopmentProfile, ruleForProfile, readDevelopmentFile, writeDevelopmentFile, sealDevelopment, verifyDevelopmentJob, repairDevelopmentJob, listDevelopmentFiles, type DevelopmentProfile, type Job } from '../executor/development-runner.ts'
import { registerRunArtifactInTx } from './artifact-store.ts'
import { recordArtifactPublication } from './artifact-completion.ts'
import { assertReworkExecutionAllowed } from './rework-runtime.ts'
import { assertReworkPublication } from './rework-manifest.ts'
import { readApprovedTaskPlanForRun, type TaskPlanView, type TaskPlanProposal } from './task-planning.ts'
import type { ProjectContextSource } from './project-shared-context.ts'
import { withReadTx, type ReadTx } from './queries/read-tx.ts'
import { DEV_OPEN_EVENT, DEV_RECEIPT_EVENT, DEV_REPAIR_EVENT, DEV_BLOCKED_EVENT, developmentEvidenceRefs, readDevelopmentEvidence, developmentHostReport, currentDevelopmentNode, readDevelopmentPlan, readDevelopmentReceipt, validDevelopmentResult, inputDevelopmentReceipts, boundDevelopmentInputs, type DevelopmentReceipt, type DevBinding, type DevNode, type ArtifactRef, type InputRef } from './development-ledger.ts'

const denied = (message:string,reason?:string):never=>{throw new OrchError('FORBIDDEN',message,reason?{reason}:{})}
const pathSchema=z.string().refine(safeDevelopmentPath)
const inputSchema=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('info')}),z.strictObject({action:z.literal('list'),prefix:z.string().refine(v=>v===''||safeDevelopmentPath(v)).default(''),after:pathSchema.nullable().default(null)}),z.strictObject({action:z.literal('read'),path:pathSchema}),
  z.strictObject({action:z.literal('write'),path:pathSchema,expected_sha256:z.string().refine(isDigest).nullable(),text:z.string().max(262144).nullable()}),
  z.strictObject({action:z.literal('seal')}),z.strictObject({action:z.literal('verify')}),
  z.strictObject({action:z.literal('read_evidence'),artifact_id:z.string().min(1).max(256),sha256:z.string().refine(isDigest),offset:z.number().int().nonnegative().default(0),check_id:z.string().min(1).max(64).optional(),stream:z.enum(['stdout','stderr']).optional()}),
])
export type DevelopmentRole='analysis'|'edit'|'verify'
export type DevelopmentPort={role(nodeRunId:string):DevelopmentRole|undefined;preflight(nodeRunId:string,signal:AbortSignal):Promise<void>;settlement?(binding:DevBinding):ReturnType<typeof developmentHostReport>;release(binding:DevBinding):void;call(binding:DevBinding,input:unknown,signal:AbortSignal,assertCurrent:()=>void):Promise<unknown>}

function profileFor(source:ProjectContextSource|undefined):DevelopmentProfile{
  if(!source?.isAuthorized())return denied('研发能力需要当前已授权的工作区','development_workspace_unauthorized')
  const file=process.env.DSH_ORCHESTRA_DEVELOPMENT_PROFILE
  if(!file)return denied('未配置操作者批准的研发策略；本任务不可执行研发写入','development_profile_missing')
  let profile:DevelopmentProfile
  try{profile=loadDevelopmentProfile(file,source.workspaceRoot)}catch(error){throw new OrchError('FORBIDDEN',error instanceof Error?error.message.slice(0,600):'研发策略不可用',{reason:'development_preflight_failed'})}
  if(!profile.workflow_id.startsWith(DEV_PREFIX))return denied('研发流程 ID 必须使用 '+DEV_PREFIX+' 前缀')
  return profile
}
/** Trusted role/extra output hints only; actual approval still binds the entire profile. */
export function developmentPlanningGuide(source:ProjectContextSource|undefined,brief:TaskPlanView['brief']){
  const p=profileFor(source)
  if(brief.workflow_id!==p.workflow_id||(brief.workflow_version!==undefined&&brief.workflow_version!==p.workflow_version))return denied('所选研发流程不匹配本机已批准策略','development_workflow_mismatch')
  const preservation_constraints=citedDevelopmentPreservations(brief.requirements_contract,p)
  return {editor:Object.keys(p.editor).sort(),verifier:p.verifier,extra_artifacts:p.extra_artifacts??{},host_owns_code_and_check_receipts:true as const,
    max_repair_rounds:p.max_repair_rounds,preservation_constraints,
    runtime_risk_guards:DEVELOPMENT_RUNTIME_GUARDS.filter(g=>g==='development_check_result'||(g==='development_preserve_inputs'&&preservation_constraints.length>0)||(p.max_repair_rounds===0?g==='development_stop_on_failure':g==='development_repair_gate'))}
}
export function bindDevelopmentProposal(source:ProjectContextSource|undefined,brief:TaskPlanView['brief'],proposal:TaskPlanProposal,workflowHash:string|null,launch=false,workflow?:{nodes:readonly {id:string;type:string;sideEffectPolicy?:string;declaredTools:string[]}[]}):TaskPlanProposal{
  const declared=proposal.deliverables.filter(d=>d.acceptance.kind==='artifact'&&d.acceptance.development!==undefined)
  if(!proposal.workflow_id.startsWith(DEV_PREFIX)){
    if(declared.length||brief.requirements_contract?.constraints.some(c=>c.kind==='development_repair_budget'))return denied('普通流程不能声明研发回执或修复预算','development_plan_invalid')
    return proposal
  }
  const p=profileFor(source)
  if(brief.workflow_id!==p.workflow_id||proposal.workflow_id!==p.workflow_id||proposal.workflow_version!==p.workflow_version||workflowHash!==p.workflow_hash
    ||brief.workflow_version!==undefined&&brief.workflow_version!==p.workflow_version)return denied('研发任务必须由操作者明确选择已批准的固定研发流程及版本','development_workflow_mismatch')
  if(!brief.requirements_contract)throw new OrchError('FORBIDDEN','研发执行缺少已核对的任务约束',{reason:'development_contract_missing'})
  for(const c of brief.requirements_contract.constraints){
    const conflict=developmentConstraintConflict(c,p)
    if(conflict)throw new OrchError('FORBIDDEN','研发执行与约束 '+c.id+' ('+c.kind+') 不兼容或无法证明保护范围',{reason:conflict==='conflict'?'development_constraint_conflict':'development_constraint_unproven',constraint_id:c.id,constraint_kind:c.kind})
  }
  if(workflow&&workflow.nodes.some(n=>n.type!=='agent'||n.sideEffectPolicy!=='pure'||n.declaredTools.length))return denied('研发模板仅允许普通 pure Agent 节点；所有真实写入均由隔离研发工具管理','development_plan_invalid')
  if(proposal.steps.some(step=>step.tools.length))return denied('研发流程只允许宿主批准的独立工具，不能附带任意固定命令','development_plan_invalid')
  const verify=proposal.steps.find(step=>step.node_id===p.verifier)
  if(!verify||Object.keys(p.editor).some(id=>!verify.depends_on.includes(id))||proposal.steps.some(step=>step.depends_on.includes(p.verifier)))return denied('验证步骤须直接依赖所有编辑节点并位于流程末端','development_plan_invalid')
  let ordinary=proposal.deliverables.filter(d=>!(d.acceptance.kind==='artifact'&&d.acceptance.development!==undefined))
  if(ordinary.some(d=>d.acceptance.kind==='artifact'&&reservedDevelopmentArtifact(d.acceptance.file_name)))return denied('研发专属回执和补丁名称不允许由模型声明','development_plan_invalid')
  if(!launch&&declared.length)return denied('研发验收规则只允许由宿主登记，模型不能自报授权','development_plan_invalid')
  // At proposal time the profile, not filename/semantic regexes, owns the edit
  // and verify outputs. Ordinary analysis nodes are unchanged. Old launched
  // plans retain their exact approved obligations, rather than being rewritten.
  let risks=proposal.risks
  if(!launch){
    const managed=new Set([...Object.keys(p.editor),p.verifier])
    const omitted=ordinary.filter(d=>managed.has(d.node_id)&&!(d.acceptance.kind==='artifact'&&(p.extra_artifacts?.[d.node_id]??[]).includes(d.acceptance.file_name)))
    // Do not hide malformed planner references by normalizing them away.
    if(omitted.some(d=>{const step=proposal.steps.find(s=>s.node_id===d.node_id);return !step||d.goal_ids.some(id=>!step.goal_ids.includes(id))}))return denied('冗余交付项引用了错误的步骤或目标，请重新规划','development_plan_invalid')
    ordinary=ordinary.filter(d=>!omitted.includes(d))
    if(omitted.length){
      if(risks.length>=20)return denied('计划风险条目过多，无法展示研发交付调整，请重新规划','development_plan_invalid')
      risks=[...risks,{severity:'low',description:('研发步骤已替换 '+omitted.length+' 项未独立授权的模型交付：'+omitted.map(d=>d.title).join('、')).slice(0,480),mitigation:'代码补丁和验证回执由宿主登记。若确实要求独立文档，请拒绝本计划，配置精确 extra_artifacts 或另设分析节点后重新规划。'}]
    }
    const explicit=ordinary.filter(d=>managed.has(d.node_id))
    const keys=explicit.map(d=>d.acceptance.kind==='artifact'?d.node_id+':'+d.acceptance.file_name.toLowerCase():'')
    if(new Set(keys).size!==keys.length)return denied('同一研发节点的额外交付文件重复，请重新规划','development_plan_invalid')
  }
  const mandatory:TaskPlanProposal['deliverables']=[]
  for(const id of [...Object.keys(p.editor).sort(),p.verifier]){
    const step=proposal.steps.find(s=>s.node_id===id),rule=ruleForProfile(p,id)
    if(!step||!step.goal_ids.length||!rule)return denied('研发节点未绑定任务目标','development_plan_invalid')
    const name=developmentReceiptName(rule.role)
    if(ordinary.some(d=>d.node_id===id&&d.acceptance.kind==='artifact'&&reservedDevelopmentArtifact(d.acceptance.file_name)))return denied('研发回执、补丁及日志由宿主生成，不能重复安排模型发布','development_plan_invalid')
    mandatory.push({title:rule.role==='edit'?'宿主核验的隔离代码修改回执':'固定候选版本与全部验证回执',node_id:id,goal_ids:step.goal_ids,acceptance:{kind:'artifact',file_name:name,minimum_bytes:1,development:rule}})
  }
  if(ordinary.length+mandatory.length>20)return denied('计划交付项过多，请减少非必要重复报告','development_plan_invalid')
  const bound:TaskPlanProposal={...proposal,...(!launch?{risk_policy:'host-facts-v1' as const}:{}),risks,deliverables:[...ordinary,...mandatory]}
  if(launch&&canonicalJson(bound)!==canonicalJson(proposal))return denied('研发策略或已确认的验收规则已经改变，请重新规划','development_plan_invalid')
  return bound
}
function readNode(tx:ReadTx,nodeRunId:string){return tx.get<DevNode & {workflow_id:string|null;node_type:string;side_effect_policy:string;owner_epoch:number|null;lease_expires_at:string|null;fence_state:string|null;cancel_requested_at:string|null;node_cancel_requested_at:string|null;run_status:string;workflow_definition_hash:string|null}>(`SELECT n.node_run_id,n.node_id,n.run_id,n.attempt,n.action_generation,n.executor_session_id,n.status,n.replacement_node_run_id,n.node_type,n.side_effect_policy,n.owner_epoch,n.lease_expires_at,n.fence_state,n.cancel_requested_at AS node_cancel_requested_at,r.cancel_requested_at,r.status AS run_status,r.workflow_id,r.workflow_definition_hash FROM node_runs n JOIN runs r USING(run_id) WHERE n.node_run_id=?`,[nodeRunId])}
type DevelopmentSource=ProjectContextSource|((nodeRunId:string)=>ProjectContextSource|undefined)|undefined
function roleOf(tx:ReadTx,source:DevelopmentSource,nodeRunId:string){
  const node=readNode(tx,nodeRunId);if(!node)return undefined
  if(!node.workflow_id?.startsWith(DEV_PREFIX))return undefined
  const plan=readApprovedTaskPlanForRun(tx,node.run_id)
  if(!plan||!plan.proposal.steps.some(s=>s.node_id===node.node_id)||node.node_type!=='agent'||node.side_effect_policy!=='pure')return denied('研发流程必须从已确认计划中的纯隔离执行节点启动')
  const actual=typeof source==='function'?source(nodeRunId):source
  bindDevelopmentProposal(actual,plan.brief,plan.proposal,node.workflow_definition_hash,true)
  const p=profileFor(actual),rule=ruleForProfile(p,node.node_id)
  if(plan.proposal.deliverables.some(d=>d.acceptance.kind==='artifact'&&d.acceptance.development&&d.acceptance.development.profile_sha256!==p.digest))return denied('研发策略在授权核对期间改变')
  return {node,plan,profile:p,role:(rule?.role??'analysis') as DevelopmentRole,rule}
}
/** Recheck the approved profile and original attempt at settlement, not just at tool entry. */
export function assertDevelopmentSettlementAuthority(tx:ReadTx,source:ProjectContextSource|undefined,b:DevBinding){
  const a=roleOf(tx,source,b.node_run_id)
  if(!a?.rule||a.node.attempt!==b.attempt||a.node.action_generation!==b.action_generation||a.node.executor_session_id!==b.executor_session_id
    ||!['started','verifying'].includes(a.node.status)||a.node.run_status!=='running'||a.node.cancel_requested_at||a.node.node_cancel_requested_at||a.node.replacement_node_run_id||a.node.fence_state==='armed')return denied('研发收口授权已失效')
}
export function createDevelopmentHost(db:Db,secret:string,source:DevelopmentSource):DevelopmentPort{
  const jobs=new Map<string,Job>(),busy=new Set<string>()
  // Deliberately attempt-local. A process restart or missing state must not
  // resume an uncertain write. Existing opened/round events fence replay.
  const repairs=new Map<string,{round:number;previous:{candidate:string;tree:string;files:string[]};seenTrees:string[];inputs:InputRef[];diagnostic:{failure:string;output:string;logs:ArtifactRef;checks:DevelopmentReceipt['checks']}}>()
  function authority(tx:ReadTx,b:DevBinding){
    const a=roleOf(tx,source,b.node_run_id)
    if(!a)return denied('节点没有研发授权')
    const {node}=a,now=new Date().toISOString(),chain=readChain(tx,node.node_run_id)
    if(node.attempt!==b.attempt||node.action_generation!==b.action_generation||node.executor_session_id!==b.executor_session_id||node.status!=='started'||node.run_status!=='running'||node.cancel_requested_at||node.node_cancel_requested_at||node.replacement_node_run_id||node.owner_epoch!==db.epoch||!node.lease_expires_at||Date.parse(node.lease_expires_at)<=Date.parse(now)||node.fence_state==='armed'
      ||currentDevelopmentNode(tx,node.run_id,node.node_id)?.node_run_id!==node.node_run_id||!chainIsIntact(secret,chain,readChainHead(tx,node.node_run_id),true)
      ||!chain.some(e=>{if(e.type!=='executor.model_confirmed')return false;const p=JSON.parse(e.payload);return p.state==='confirmed'&&p.attempt===b.attempt&&p.action_generation===b.action_generation}))return denied('研发执行尝试失效、租约过期或链校验失败')
    const plan=readDevelopmentPlan(tx,node.run_id)
    if(!plan)return denied('研发计划无有效绑定')
    return {...a,b,now,chain,devPlan:plan}
  }
  function fact(tx:Tx,a:ReturnType<typeof authority>,type:string,payload:Record<string,unknown>){
    const detail={...payload,...a.b,run_id:a.node.run_id,node_id:a.node.node_id,plan_id:a.devPlan.plan_id,plan_hash:a.devPlan.content_hash,profile_sha256:a.profile.digest,base:a.profile.base}
    appendNodeRunEvent(tx,secret,a.node.node_run_id,type,detail)
    appendEvent(tx,{type,runId:a.node.run_id,nodeRunId:a.node.node_run_id,payload:detail})
  }
  function register(tx:Tx,a:ReturnType<typeof authority>,name:string,bytes:Buffer):ArtifactRef{
    assertReworkPublication(tx,a.node.node_run_id,name)
    const id='dev_'+sha256Hex(canonicalJson([a.b,a.devPlan.content_hash,name]))
    return {...registerRunArtifactInTx(tx,{artifactId:id,runId:a.node.run_id,nodeRunId:a.node.node_run_id,fileName:name,bytes,evidenceIndex:{kind:'orchestra.development.v1',attempt:a.b.attempt,action_generation:a.b.action_generation,plan_hash:a.devPlan.content_hash}},a.now),file_name:name}
  }
  function finish(tx:Tx,a:ReturnType<typeof authority>,partial:Omit<DevelopmentReceipt,keyof DevBinding|'version'|'run_id'|'node_id'|'plan_id'|'plan_hash'|'rule'>){
    if(!a.rule)return denied('分析节点没有研发交付权限')
    const receipt:DevelopmentReceipt={...partial,...a.b,version:1,run_id:a.node.run_id,node_id:a.node.node_id,plan_id:a.devPlan.plan_id,plan_hash:a.devPlan.content_hash,rule:a.rule}
    const ref=register(tx,a,developmentReceiptName(a.rule.role),Buffer.from(canonicalJson(receipt)))
    appendNodeRunEvent(tx,secret,a.node.node_run_id,DEV_RECEIPT_EVENT,{receipt,ref})
    appendEvent(tx,{type:DEV_RECEIPT_EVENT,runId:a.node.run_id,nodeRunId:a.node.node_run_id,payload:{...a.b,role:a.rule.role,outcome:receipt.outcome,base:a.rule.base,candidate:receipt.candidate,tree:receipt.tree,receipt_sha256:ref.sha256,artifact_id:ref.artifact_id,reason:receipt.reason,checks:receipt.checks.map(c=>({id:c.id,exit_code:c.exit_code,command_sha256:c.command_sha256}))}})
    if(receipt.outcome==='passed')recordArtifactPublication(tx,secret,a.b,a.node,ref.file_name,ref)
    return {receipt,ref}
  }
  return {
    role(nodeRunId){return withReadTx(db,({tx})=>roleOf(tx,source,nodeRunId)?.role)},
    async preflight(nodeRunId,signal){
      const a=withReadTx(db,({tx})=>roleOf(tx,source,nodeRunId));if(!a)return
      try{await preflightDevelopment(a.profile,signal)}catch(error){
        throw new OrchError('FORBIDDEN',error instanceof Error?error.message.slice(0,600):'研发前置检查失败',{reason:'development_preflight_failed'})
      }
      const next=withReadTx(db,({tx})=>roleOf(tx,source,nodeRunId))
      if(!next||next.profile.digest!==a.profile.digest)return denied('研发授权在前置检查期间变化')
    },
    settlement(binding){return withReadTx(db,({tx})=>{const a=authority(tx,binding);return a.rule?developmentHostReport(tx,secret,binding,a.now):null})},
    release(binding){const key=canonicalJson(binding);jobs.delete(key);repairs.delete(key)},
    async call(b,input,signal,assertCurrent){
      const parsed=inputSchema.safeParse(input);if(!parsed.success)throw new OrchError('PAYLOAD_SCHEMA_INVALID','研发工具参数不符合约定')
      const request=parsed.data,key=canonicalJson(b)
      if(busy.has(key))throw new OrchError('COMMAND_BUSY','同一研发尝试正在执行其他操作')
      busy.add(key)
      const check=()=>{signal.throwIfAborted();assertCurrent()}
      const current=()=>{check();return withTx(db,tx=>{const a=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id);return a})}
      let mutation=false
      try{
        let a=current()
        const prior=withReadTx(db,({tx})=>readDevelopmentReceipt(tx,secret,a.node,a.devPlan,a.now))
        const repair=repairs.get(key), repairFiles=repair?a.profile.repair_files.filter(f=>repair.previous.files.includes(f)):[]
        const refs=withReadTx(db,({tx})=>developmentEvidenceRefs(tx,secret,a.node,a.devPlan))
        const scopedEvent=(type:string)=>a.chain.filter(e=>e.type===type).map(e=>JSON.parse(e.payload)).find(p=>p.attempt===b.attempt&&p.action_generation===b.action_generation&&p.executor_session_id===b.executor_session_id&&p.plan_hash===a.devPlan.content_hash)
        const opened=scopedEvent(DEV_OPEN_EVENT),block=scopedEvent(DEV_BLOCKED_EVENT)
        const blocked=Boolean(block||opened&&!jobs.has(key)&&!prior)
        const phase=developmentPhase(a.role,{sealed:Boolean(prior),repair:Boolean(repair),blocked})
        const verifiedPrior=prior?withReadTx(db,({tx})=>validDevelopmentResult(tx,secret,a.node,a.devPlan,a.now)):null
        const sealedStatus=prior?(verifiedPrior?prior.receipt.outcome:'blocked'):null
        const allowed_actions=sealedStatus==='blocked'?['info',...(refs.length?['read_evidence']:[])]:developmentActions(phase,a.role,refs.length>0)
        const blockReason=block?.reason??(blocked?'旧研发目录状态不确定，请由操作者创建新尝试':null)
        const next_action=phase==='sealed'?(sealedStatus==='passed'?'宿主已封存，不需再次发布或验证；按确认计划提交确需的额外文件后结束本轮；宿主在确认停止后核验并收口。':sealedStatus==='failed'?'真实检查失败已封存；只读证据后结束本轮，不再修改。':'回执已封存但结果无法确认；只读证据，停止并报告阻断，不得继续修改。'):phase==='blocked'?'停止本次工具调用，报告具体阻断；由操作者修复环境后创建新尝试。':phase==='ready_verify'?'直接调用 verify；list 仅查看已绑定上游修改路径，不创建候选。':phase==='repair_required'?'只修改本轮 allowed_files，随后 verify 重跑全部固定检查。':phase==='ready_edit'?'读取已批准文件并 CAS write，完成后 seal。':'读取固定基线，完成分析。'
        const ordinary_deliverables=a.plan.proposal.deliverables.flatMap((d,index)=>d.node_id===a.node.node_id&&!(d.acceptance.kind==='artifact'&&d.acceptance.development)?[{index,title:d.title,acceptance:d.acceptance}]:[])
        const view={role:a.role,phase,allowed_actions,next_action,ordinary_deliverables,reason:blockReason,base:a.profile.base,files:a.rule?.files??[],checks:a.rule?.checks??[],evidence:refs,sealed:sealedStatus,settlement_status:sealedStatus,max_repair_rounds:a.rule?.max_repair_rounds??0,repair:repair?{round:repair.round,candidate:repair.previous.candidate,files:repairFiles,...repair.diagnostic}:null}
        const summary=(checks:DevelopmentReceipt['checks'],terminal:boolean)=>developmentCheckStatuses(a.rule?.checks??[],checks,terminal)
        if(request.action==='info')return {...view,check_statuses:summary(sealedStatus==='blocked'?[]:prior?.receipt.checks??repair?.diagnostic.checks??[],Boolean(prior||repair||blocked)),...(prior&&{receipt:prior.receipt,ref:prior.ref})}
        if(request.action==='read_evidence'){
          const result=withReadTx(db,({tx})=>readDevelopmentEvidence(tx,secret,a.node,a.devPlan,a.now,request))
          if(!result)return denied('仅可读取当前尝试的已签名研发证据；编号、哈希、日志流或偏移无效')
          current();return result
        }
        if(!allowed_actions.includes(request.action))return {status:phase==='blocked'?'blocked':'operation_unavailable',...view}
        if(prior)return {status:sealedStatus,receipt:prior.receipt,ref:prior.ref,check_statuses:summary(prior.receipt.checks,true),...view}
        if(phase==='ready_verify'&&request.action==='list'){
          const inputs=withReadTx(db,({tx})=>{const i=inputDevelopmentReceipts(tx,secret,a.node.run_id,a.devPlan,a.rule!,a.now);return i&&boundDevelopmentInputs(tx,b.node_run_id,i)?i:null})
          if(!inputs)return {status:'blocked',reason:'缺少已绑定的当前编辑成果，请报告阻断；不得生成或猜测候选',allowed_actions:['info'],next_action:'由操作者重新派发验证步骤'}
          const all=[...new Set(inputs.flatMap(i=>i.files))].sort().filter(f=>!request.prefix||f===request.prefix||f.startsWith(request.prefix+'/'))
          const rest=all.filter(f=>request.after===null||f>request.after),files=rest.slice(0,200)
          current();return {...view,scope:'bound_upstream_changes',files,total:all.length,next_after:rest.length>files.length?files.at(-1):null,inputs:inputs.map(({files:_files,patch:_patch,...ref})=>ref)}
        }
        let job=jobs.get(key)
        if(!job){
          mutation=true
          withTx(db,tx=>{const live=authority(tx,b);fact(tx,live,DEV_OPEN_EVENT,{role:live.role})})
          try{job=await openDevelopmentJob(a.profile,signal)}catch(error){
            check()
            const reason=error instanceof Error?error.message.slice(0,500):'研发目录初始化失败'
            withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id);fact(tx,live,DEV_BLOCKED_EVENT,{reason,role:live.role})})
            return {status:'blocked',phase:'blocked',reason,allowed_actions:['info'],next_action:'初始化失败，不要再次 list/read/write/verify；由操作者修复 Git/目录权限后创建新尝试。'}
          }
          a=current();jobs.set(key,job)
        }
        if(request.action==='read'){const result=readDevelopmentFile(job,request.path);current();return result}
        if(request.action==='list'){const result=await listDevelopmentFiles(job,request.prefix,request.after,signal);current();return result}
        if(request.action==='write'){
          mutation=true;check();const result=writeDevelopmentFile(job,repair?repairFiles:a.rule!.files,request.path,request.expected_sha256,request.text)
          withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id);fact(tx,live,'development.file_written',{path:result.path,sha256:result.sha256,replayed:result.replayed,...(repair?{repair_round:repair.round,previous_candidate:repair.previous.candidate}:{})})});return result
        }
        if(request.action==='seal'){
          mutation=true;const result=await sealDevelopment(job,a.rule!.files,signal);check()
          return withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id);const patch=register(tx,live,'orchestra-dev.patch',result.patch)
            const r=finish(tx,live,{outcome:'passed',tree:result.tree,files:result.files,patch,inputs:[],checks:[]});jobs.delete(key);return {...r,status:'passed',phase:'sealed',allowed_actions:['info','read_evidence','seal'],evidence:[r.ref,patch],next_action:'宿主已登记补丁及回执。无额外获批文件时直接结束本轮，无需普通 publish、重新 seal 或模型 JSON。'}})
        }
        if(request.action==='verify'){
          mutation=true
          const inputs=withReadTx(db,({tx})=>inputDevelopmentReceipts(tx,secret,a.node.run_id,a.devPlan,a.rule!,a.now))
          if(!inputs)return denied('缺少所有当前有效编辑节点的宿主回执')
          // Never consume newer patches that the dispatcher did not bind to this exact attempt.
          withReadTx(db,({tx})=>{if(!boundDevelopmentInputs(tx,b.node_run_id,inputs))denied('验证步骤的已确认输入与当前补丁/回执不一致，请重新派发')})
          const inputRefs=inputs.map(({files:_files,patch:_patch,...ref})=>ref)
          if(repair&&canonicalJson(repair.inputs)!==canonicalJson(inputRefs))return denied('修复期间上游输入已变化；须创建新尝试')
          const round=repair?.round??0
          const result=repair?await repairDevelopmentJob(job,repair.previous,round,repair.seenTrees,signal,()=>{current()}):await verifyDevelopmentJob(job,inputs,signal,()=>{current()});check()
          const settled=withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id)
            const latest=inputDevelopmentReceipts(tx,secret,live.node.run_id,live.devPlan,live.rule!,live.now)
            if(!latest||!boundDevelopmentInputs(tx,b.node_run_id,latest)||canonicalJson(latest.map(({files:_f,patch:_p,...ref})=>ref))!==canonicalJson(inputRefs))return denied('测试期间上游代码版本已变化')
            const metadata=result.checks.map(({stdout:_out,stderr:_err,...r})=>r)
            const logBytes=Buffer.from(JSON.stringify(result.checks.map(c=>({id:c.id,stdout:c.stdout.toString('base64'),stderr:c.stderr.toString('base64')}))))
            const allowRepair=!result.passed&&repairableCheckFailure(metadata)&&round<live.profile.max_repair_rounds&&live.profile.repair_files.some(f=>result.files.includes(f))&&logBytes.length<=8*1024*1024
            if(allowRepair){
              const patch=register(tx,live,`orchestra-dev-round-${round}.patch`,result.patch)
              const logs=register(tx,live,`orchestra-dev-round-${round}-checks.json`,logBytes)
              fact(tx,live,DEV_REPAIR_EVENT,{round,candidate:result.candidate,tree:result.tree,files:result.files,inputs:inputRefs,patch,logs,checks:metadata,check_total:live.rule!.checks.length})
              // Only set in-memory continuation after the durable transaction returns.
              return {repairRequired:true as const,round,candidate:result.candidate,tree:result.tree,files:result.files,patch,logs,checks:metadata,
                failure:result.checks.at(-1)?.stderr.toString('utf8').slice(-4000)??'',output:result.checks.at(-1)?.stdout.toString('utf8').slice(-4000)??''}
            }
            const patch=register(tx,live,'orchestra-dev-candidate.patch',result.patch)
            const logs=logBytes.length<=8*1024*1024?register(tx,live,'orchestra-dev-checks.json',logBytes):undefined
            return finish(tx,live,{outcome:result.passed&&logs?'passed':'failed',candidate:result.candidate,tree:result.tree,files:result.files,patch,logs,inputs:inputRefs,checks:metadata,repair_rounds:round,...(!logs?{reason:'验证日志超过可登记上限'}:!result.passed?{reason:'固定验证失败或修复预算已用完；不再自动修改'}:{})})
          })
          if('repairRequired' in settled){
            repairs.set(key,{round:round+1,previous:{candidate:result.candidate,tree:result.tree,files:result.files},seenTrees:[...(repair?.seenTrees??[]),result.tree],inputs:inputRefs,diagnostic:{failure:settled.failure,output:settled.output,logs:settled.logs,checks:settled.checks}})
            return {...settled,status:'repair_required',phase:'repair_required',allowed_actions:['info','list','read','write','verify','read_evidence'],evidence:[settled.patch,settled.logs],check_statuses:summary(settled.checks,true),next_round:round+1,max_repair_rounds:a.profile.max_repair_rounds,allowed_files:a.profile.repair_files.filter(f=>result.files.includes(f)),next_action:'根据真实失败日志定位原因，只修改 allowed_files 中必要的文件；read 后 CAS write，再 verify 重跑全部固定检查。不得更改测试标准或扩大权限。'}
          }
          jobs.delete(key);repairs.delete(key)
          a=current()
          const valid=withReadTx(db,({tx})=>validDevelopmentResult(tx,secret,a.node,a.devPlan,a.now))
          const status=valid?settled.receipt.outcome:'blocked'
          return {...settled,status,phase:'sealed',allowed_actions:status==='blocked'?['info','read_evidence']:['info','read_evidence','verify'],evidence:[settled.ref,...(settled.receipt.patch?[settled.receipt.patch]:[]),...(settled.receipt.logs?[settled.receipt.logs]:[])],check_statuses:summary(status==='blocked'?[]:settled.receipt.checks,true),next_action:status==='passed'?'宿主已登记验证结果；无需再发布验证报告。完成获批额外交付后结束本轮；宿主依据回执判定。':status==='failed'?'真实验证失败；只读证据后结束本轮，由宿主核验失败，不再修改。':'回执已封存但结果无法确认；只读证据并报告阻断，不得继续修复。'}
        }
        return denied('未知研发操作')
      }catch(error){
        // A filesystem/process result without a committed receipt is never resumed or claimed successful.
        if(mutation&&!(error instanceof DevelopmentWriteRejected)){
          jobs.delete(key);repairs.delete(key)
          if(!signal.aborted){try{check();withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id);fact(tx,live,DEV_BLOCKED_EVENT,{role:live.role,reason:error instanceof Error?error.message.slice(0,500):'研发操作中断'})})}catch{/* no writes after lost authority */}}
        }
        // No success on lost authority; if still active, persist bounded failure facts for the operator.
        if(mutation&&!(error instanceof DevelopmentWriteRejected)&&!signal.aborted&&(request.action==='seal'||request.action==='verify')){
          try{check();return withTx(db,tx=>{const live=authority(tx,b);assertReworkExecutionAllowed(tx,b.node_run_id)
            if(readDevelopmentReceipt(tx,secret,live.node,live.devPlan,live.now))throw error
            const r=finish(tx,live,{outcome:'failed',files:[],inputs:[],checks:[],reason:error instanceof Error?error.message.slice(0,500):'研发执行未完成'});return {...r,status:'blocked',phase:'sealed',allowed_actions:['info','read_evidence'],evidence:[r.ref],check_statuses:developmentCheckStatuses(live.rule?.checks??[],[],true),next_action:'执行异常，停止修改并报告阻断；不能认定真实检查失败。'}})}catch{/* preserve original error and open event */}
        }
        throw error
      }finally{busy.delete(key)}
    },
  }
}
