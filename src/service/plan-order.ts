import { OrchError } from '../core/errors.ts'
import { sha256Hex, canonicalJson } from '../core/canonical.ts'
import { uuidv7 } from '../core/ids.ts'
import type { AssignmentStep, AssignmentOptions, OrderChange } from '../core/plan-assignment.ts'
import { WorkflowDocSchema, validatePublishLayer } from '../core/workflow-doc.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { ToolRegistry } from '../executor/tools.ts'
import type { PlanInput, WorkflowCandidate } from './task-plan-schema.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { createWorkflow, publishContextFor, publishDraft, runtimeProjection, testWorkflowDraft } from './commands/workflows.ts'
import { definitionHashOf, type WorkflowCatalog } from './workflows.ts'
import { candidateFromRuntime } from './task-plan-candidates.ts'
import { reserveTaskInTx } from './runs.ts'

type Tools={catalog:WorkflowCatalog;registry?:ToolRegistry;runtimeNodeTypes?:ReadonlySet<string>}
const conflict=(message:string)=>new OrchError('CONFIRMATION_MISMATCH',message)
const supported=new Set(['agent','approval','wait'])
function ancestors(nodes:WorkflowCandidate['nodes'],id:string){
  const pending=[id],visited=new Set<string>()
  const byId=new Map(nodes.map(n=>[n.id,n]))
  while(pending.length){
    const key=pending.pop()!
    if(visited.has(key))continue
    visited.add(key)
    pending.push(...(byId.get(key)?.dependsOn??[]))
  }
  return visited
}
export function orderOptions(brief:PlanInput,w:WorkflowCandidate,steps:AssignmentStep[]):AssignmentOptions['order']{
  const locked=(reason:string)=>({choices:[],reason})
  if(brief.workflow_id||brief.workflow_version)return locked('原请求指定了流程。调整顺序需重新准备任务。')
  if(brief.materials?.length)return locked('已有指定范围的材料。请从原始请求重新核对交接范围。')
  if(w.nodes.some(n=>!supported.has(n.type))||['wf_release_v1','wf_gate_check_v1'].includes(w.workflowId))
    return locked('受控流程沿用已发布顺序。')
  const candidates=steps.filter(s=>!s.locked&&w.nodes.some(n=>n.id===s.id&&n.allowsIndependentRole))
  const prior=new Map(candidates.map(s=>[s.id,ancestors(w.nodes,s.id)]))
  const choices=candidates.flatMap(a=>candidates.filter(b=>!prior.get(b.id)!.has(a.id)&&!prior.get(a.id)!.has(b.id))
    .map((b):[number,number]=>[a.ordinal,b.ordinal]))
  return choices.length?{choices}:locked('没有可追加顺序的并行步骤。原依赖与审批保持不变。')
}

/** A user may only add an ordering edge. Rebuild a private workflow from the
 * original publication; never edit a template, remove a gate or trust client JSON. */
export function prepareOrder(tx:ReadTx,tools:Tools,original:WorkflowCandidate,hash:string,options:AssignmentOptions,order:OrderChange[]){
  const saved=tx.get<{doc_json:string}>('SELECT doc_json FROM workflow_versions WHERE workflow_id=? AND version=? AND content_hash=?',
    [original.workflowId,original.version,hash])
  const parsed=WorkflowDocSchema.safeParse(saved?.doc_json&&JSON.parse(saved.doc_json))
  if(!parsed.success||definitionHashOf(runtimeProjection(original.workflowId,original.version,parsed.data))!==hash)
    throw conflict('原流程文档与已发布版本不一致，请重新准备。')
  const doc=parsed.data
  const nodes=original.nodes.map(n=>({...n,dependsOn:[...n.dependsOn]}))
  const ordinal=new Map(options.steps.map(s=>[s.id,s.ordinal]))
  const changes=order.map(({before,after})=>{
    if(!options.order?.choices.some(([a,b])=>a===ordinal.get(before)&&b===ordinal.get(after))||
       ancestors(nodes,before).has(after)||ancestors(nodes,after).has(before))
      throw conflict('新增顺序存在循环、重复或涉及固定步骤，请核对。')
    nodes.find(n=>n.id===after)!.dependsOn.push(before)
    doc.edges.push({from:before,to:after})
    const label=(id:string)=>{const s=options.steps.find(s=>s.id===id)!;return '第 '+s.ordinal+' 步 '+s.title}
    return {title:'执行顺序 · '+label(after),before:'无此依赖',after:'新增前置 · '+label(before)}
  })
  const types=tools.runtimeNodeTypes??supported
  if(validatePublishLayer(doc,{registeredNodeTypes:types,publishedVersions:()=>false}).length)
    throw conflict('调整后的流程没有通过结构检查，请重新核对依赖。')
  const id='tl_'+sha256Hex(canonicalJson(['assignment-order/1',options.plan_id,options.content_hash,order])).slice(0,32)
  const runtime=runtimeProjection(id,'1',doc)
  tools.catalog.validateDefinition(runtime)
  return {doc,changes,workflow:candidateFromRuntime(runtime,doc,tools.registry,tools.catalog),hash:definitionHashOf(runtime)}
}

export function publishOrder(tx:Tx,tools:Tools,change:ReturnType<typeof prepareOrder>,actor:string,now:string,
  scope:string,owner:string|null,title:string){
  const workflowId=change.workflow.workflowId
  const ownerTaskId=owner??reserveTaskInTx(tx,{title,actor,now,operationId:uuidv7(),localSourceScope:scope}).task_id
  const base={workflowId,actor,now,localSourceScope:scope}
  createWorkflow(tx,{...base,ownerTaskId,name:change.doc.name,definition:change.doc,scope:'task_local'})
  const context=publishContextFor(tx,tools.runtimeNodeTypes??supported,scope,ownerTaskId)
  const test=testWorkflowDraft(tx,{...base,revision:1},context,tools.registry)
  if(!test.passed)throw conflict('新增依赖未通过流程测试，原草稿保持不变。')
  const published=publishDraft(tx,{...base,revision:1,baseVersion:0,note:'按本次任务分工增加前置步骤'},context,
    {requireTest:true,tools:tools.registry,catalog:tools.catalog})
  if(published.definition_hash!==change.hash)throw conflict('新流程与预览不一致，原草稿保持不变。')
  return {ownerTaskId,published}
}
