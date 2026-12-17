import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { AssignmentDiff, AssignmentIntent, AssignmentStep } from '../core/plan-assignment.ts'
import type { PinnedModel, RoutePin } from '../core/model-choice.ts'
import { MODEL_REF_RE, selectExecutionModel, type ModelProfile, type ModelRouting } from '../executor/model-routing.ts'
import { resolveRole } from './fixed-roles.ts'
import { approvedModelProfiles, effectiveModelCatalog, readModelRoutingSettings } from './model-routing-settings.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { PlanInput, TaskPlanProposal } from './task-plan-schema.ts'

type Step=TaskPlanProposal['steps'][number]
export type RouteSource=Pick<ModelRouting,'profiles'|'catalog'>
function changed():never{throw new OrchError('CONFIRMATION_MISMATCH','模型范围、角色或目录已变化，请重新核对计划')}

/** A backup is opt-in, same provider and capacity. No independent endpoint,
 * unclassified session fallback, step materials or fixed model may be substituted. */
export function modelOptions(tx:ReadTx,scope:string,brief:PlanInput,profiles:readonly ModelProfile[]){
  const settings=readModelRoutingSettings(tx)
  const choices=new Map<string,PinnedModel>()
  const seen=new Set<string>()
  for(const {ref,model,provider,capacity} of profiles){
    if(seen.has(ref)){choices.delete(ref);continue}
    seen.add(ref)
    if(model&&provider&&MODEL_REF_RE.test(ref))choices.set(ref,{ref,model,provider,capacity})
  }
  return (s:Step)=>{
    if(s.preferred_model_ref || brief.materials?.length || !profiles.length)return []
    if(s.role_binding){
      const role=resolveRole(tx,s.role_binding,scope)
      if(role.endpoint!=='local'||role.model)return []
    }
    const preferredModel=settings.mapping[s.complexity]??undefined
    let base:PinnedModel|undefined
    try{base=choices.get(selectExecutionModel(profiles,{complexity:s.complexity,reason:s.model_reason,preferredModel}).model_ref)}
    catch{return []}
    if(!base)return []
    const current=base
    return [...choices.values()].filter(c=>c.provider===current.provider&&c.model!==current.model&&c.capacity===current.capacity)
      .map(alternative=>({node_id:s.node_id,base:current,alternative,revision:settings.revision}))
  }
}
export function availableProfiles(tx:ReadTx,source:RouteSource){
  const catalog=source.catalog?.()
  const models=approvedModelProfiles(effectiveModelCatalog(catalog?.profiles??source.profiles,readModelRoutingSettings(tx)))
  return models.filter(p=>!catalog?.unavailable_providers?.includes(p.provider??''))
}
export function draftModels(tx:ReadTx,scope:string,brief:PlanInput,source?:RouteSource){
  return source?modelOptions(tx,scope,brief,availableProfiles(tx,source)):()=>[] as RoutePin[]
}

export function verifyRoutePin(pin:RoutePin,options:RoutePin[]){
  if(!options.some(o=>canonicalJson(o)===canonicalJson(pin)))changed()
}
export function verifyDraftModels(tx:ReadTx,scope:string|undefined,brief:PlanInput,proposal:TaskPlanProposal,source?:RouteSource){
  const pins=brief.assignment_stamp?.models
  if(!pins?.length)return
  if(!scope||!source)changed()
  const candidates=draftModels(tx,scope,brief,source)
  for(const pin of pins){
    const step=proposal.steps.find(s=>s.node_id===pin.node_id)
    if(!step)changed()
    verifyRoutePin(pin,candidates(step))
  }
}

export function pinAlternatives(tx:ReadTx,scope:string,previous:PlanInput,source:RouteSource|undefined,
  steps:Step[],eligible:AssignmentStep[],intent:AssignmentIntent,changes:AssignmentDiff[]){
  const edits=new Map(intent.models?.map(m=>[m.node_id,m.ref]))
  const pins=new Map(previous.assignment_stamp?.models?.map(m=>[m.node_id,m]))
  if(!pins.size&&!edits.size)return
  if(edits.size!==intent.models?.length && intent.models)changed()
  const candidates=draftModels(tx,scope,previous,source)
  for(const [id,ref] of edits){
    const title=eligible.find(s=>s.id===id)?.title
    const step=steps.find(s=>s.node_id===id)
    const prior=pins.get(id)
    if(!title||!step)changed()
    const selected=ref===null?undefined:candidates(step).find(p=>p.alternative.ref===ref)
    if(ref!==null&&!selected || !prior&&!selected)changed()
    if(selected)pins.set(id,selected)
    else pins.delete(id)
    changes.push({title:'备选模型 · '+title,before:prior?.alternative.ref??'未设置',
      after:selected?.alternative.ref??'取消备选',model:selected&&selected.base.provider+' · 默认 '+selected.base.ref+'，仅本步骤派发前可选，费用按实际调用结算'})
  }
  for(const pin of pins.values()){
    const step=steps.find(s=>s.node_id===pin.node_id)
    if(!step)changed()
    verifyRoutePin(pin,candidates(step))
  }
  return pins.size?[...pins.values()]:undefined
}
