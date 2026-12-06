import { z } from 'zod'
import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { defaultRole, effectiveRole, roleDefinitionSchema } from '../core/fixed-role.ts'
import { withTx, type Db } from '../infra/sqlite/driver.ts'
import { withReadTx, type ReadCtx } from './queries/read-tx.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import type { LocalRegistry } from './local-task-ownership.ts'
import { profileReadSources } from './local-profile-reads.ts'
import { proposeRole, roleProjectKey } from './fixed-roles.ts'

const shortDelivery=z.strictObject({summary:z.string().max(60),results:z.array(z.string().max(80)).max(3)})
const request=z.strictObject({action:z.literal('suggest'),project:z.string().regex(/^[0-9a-f]{64}$/u).optional(),task_id:z.string().min(1).max(128),role_id:z.uuid().nullable(),base:z.number().int().nonnegative()})
export async function generateRoleSuggestion(db:Db,authority:LocalProfileAuthority,registry:LocalRegistry,raw:unknown,assertCurrent:()=>void,
  complete:(evidence:Record<string,unknown>,signal:AbortSignal,checkEvidence:()=>void)=>Promise<unknown>,signal:AbortSignal,guard?:(ctx:ReadCtx)=>void,pinnedVersion?:number){
  const input=request.parse(raw)
  function read(ctx:ReadCtx){
    assertCurrent();signal.throwIfAborted();guard?.(ctx)
    const task=ctx.tx.get<{title:string;current_run_id:string;source_scope:string}>('SELECT t.title,t.current_run_id,s.source_scope FROM tasks t JOIN local_task_sources s USING(task_id) WHERE t.task_id=?',[input.task_id])
    const binding=[...profileReadSources(ctx,authority,registry).values()].find(s=>s.origin.identity===task?.source_scope)
    if(!task||!binding)throw new OrchError('NOT_FOUND','任务依据已不可用')
    const project=roleProjectKey(binding.origin.workspaceId,binding.origin.workspacePath)
    const outcomes=ctx.tx.all<{deliverable_key:string;outcome:string;reason:string|null}>('SELECT substr(deliverable_key,1,160) AS deliverable_key,outcome,substr(reason,1,240) AS reason FROM run_acceptance_results WHERE run_id=? ORDER BY deliverable_key LIMIT 20',[task.current_run_id])
    if(!outcomes.length)throw new OrchError('FORBIDDEN','任务尚无验收记录')
    const row=input.role_id?ctx.tx.get<{definition:string}>('SELECT v.definition FROM fixed_role_versions v JOIN fixed_roles r ON r.role_id=v.role_id AND r.revision=v.version WHERE r.role_id=? AND r.revision=? AND r.deleted_at IS NULL',[input.role_id,input.base]):undefined
    if(input.role_id&&!row)throw new OrchError('WORKFLOW_REVISION_CONFLICT','角色版本已变化')
    const definition=row?roleDefinitionSchema.parse(JSON.parse(row.definition)):{...defaultRole,projects:[project]}
    if(input.project&&(!input.role_id||input.project!==project))throw new OrchError('FORBIDDEN','项目建议需使用原项目的任务依据')
    if(definition.projects.length&&!definition.projects.includes(project))throw new OrchError('FORBIDDEN','依据任务超出角色所属项目')
    const deliveries=ctx.tx.all<{role_version:number;delivery:string}>(`SELECT c.role_version,c.delivery FROM fixed_role_contributions c
      JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt
      JOIN fixed_roles r ON r.role_id=c.role_id JOIN fixed_role_versions v ON v.role_id=r.role_id AND v.version=r.revision
      WHERE n.run_id=? AND n.replacement_node_run_id IS NULL AND n.status='done' AND c.delivery IS NOT NULL
        AND (? IS NULL OR c.role_id=?) AND (? IS NULL OR c.role_version=?)
        AND (json_array_length(v.definition,'$.projects')=0 OR ? IN (SELECT value FROM json_each(v.definition,'$.projects')))
      ORDER BY n.seq,n.node_run_id LIMIT 12`,[task.current_run_id,input.role_id,input.role_id,pinnedVersion??null,pinnedVersion??null,project])
      .flatMap(row=>{const parsed=shortDelivery.safeParse(JSON.parse(row.delivery));return parsed.success?[{role_version:row.role_version,...parsed.data}]:[]})
    const pinned=pinnedVersion&&input.role_id?ctx.tx.get<{definition:string}>('SELECT definition FROM fixed_role_versions WHERE role_id=? AND version=?',[input.role_id,pinnedVersion]):undefined
    const settings=pinned?effectiveRole(roleDefinitionSchema.parse(JSON.parse(pinned.definition)),project):undefined
    return {scope:task.source_scope,project,definition:input.project?{...definition,...effectiveRole(definition,project)}:definition,task:task.title.slice(0,240),outcomes,deliveries,
      ...(settings?{pinned:{version:pinnedVersion,instructions:settings.instructions,template:settings.template}}:{})}
  }
  const evidence=withReadTx(db,read)
  const checkEvidence=()=>withReadTx(db,ctx=>{
    if(canonicalJson(read(ctx))!==canonicalJson(evidence))throw new OrchError('WORKFLOW_REVISION_CONFLICT','建议生成期间依据已变化')
  })
  const allowed=['name','brief','tags','instructions','template'] as const
  const draft=Object.fromEntries(allowed.map(k=>[k,evidence.definition[k]]))
  const proposal=z.strictObject({definition:roleDefinitionSchema,reasons:z.record(z.string(),z.string().max(240))}).parse(await complete({current:{...defaultRole,...draft},task:evidence.task,outcomes:evidence.outcomes,deliveries:evidence.deliveries,...(evidence.pinned&&{pinned:evidence.pinned})},signal,checkEvidence))
  return withTx(db,tx=>{
    const current=read({tx,as_of_seq:0})
    if(canonicalJson(current)!==canonicalJson(evidence))throw new OrchError('WORKFLOW_REVISION_CONFLICT','建议生成期间依据已变化')
    const next={...current.definition,...Object.fromEntries(allowed.map(k=>[k,proposal.definition[k]]))}
    // Permissions and project settings are never granted through model-authored diffs.
    const reasons={...proposal.reasons}
    for(const k of ['enabled','projects','overrides','tools','plugins','skills','mcp','model','memory','endpoint'])reasons[k]??='沿用原项目的初始配置'
    return proposeRole(tx,current.scope,input.task_id,input.role_id,input.base,{definition:next,reasons},input.project)
  })
}
