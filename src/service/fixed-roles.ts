import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import { z } from 'zod'
import { uuidv7 } from '../core/ids.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { defaultRole, effectiveRole, roleDefinitionSchema, storedRoleSchema, roleGrade, type FixedRole, type RoleBinding } from '../core/fixed-role.ts'
import { markLedgerChanged, type Tx } from '../infra/sqlite/driver.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { localWorkflowWorkspace } from './local-workflow-directory.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { appendEvent } from '../infra/db/ledger.ts'

export const roleProjectKey=(id:string,path:string)=>sha256Hex(canonicalJson([id,path]))
const hash=(v:unknown)=>sha256Hex(canonicalJson(v))
type Row={role_id:string;version:number;digest:string;definition:string;deleted_at?:string|null}
const currentSQL='SELECT v.*,r.deleted_at FROM fixed_roles r JOIN fixed_role_versions v ON v.role_id=r.role_id AND v.version=r.revision'
const listedSQL=currentSQL+' WHERE r.deleted_at IS NULL'
export const roleEditScope=(keys:Iterable<string>)=>hash([...new Set(keys)].sort())
function decode(row:Row,forRepair=false) {
  const definition=(forRepair?storedRoleSchema:roleDefinitionSchema).parse(JSON.parse(row.definition))
  if(hash(definition)!==row.digest)throw new OrchError('CONFIRMATION_MISMATCH','角色版本指纹不一致')
  return definition
}
function directoryRole(row:Row,forRepair=false) {
  try { return decode(row,forRepair) }
  catch (error) {
    if(error instanceof z.ZodError || error instanceof SyntaxError || error instanceof OrchError && error.code==='CONFIRMATION_MISMATCH')return
    throw error
  }
}
function visibleDefinition(role:FixedRole,projects:Set<string>):FixedRole {
  return {...role,projects:role.projects.filter(p=>projects.has(p)),overrides:Object.fromEntries(Object.entries(role.overrides).filter(([p])=>projects.has(p)))}
}
function canManage(role:FixedRole,projects:Set<string>){return !role.projects.length||role.projects.some(p=>projects.has(p))}
function inProject(role:FixedRole,project:string){return !role.projects.length || role.projects.includes(project)}
export function assertRoleVisible(tx:ReadTx,id:string,workspaces:readonly {id:string;path:string}[]){
  const row=tx.get<Row>(listedSQL+' AND r.role_id=?',[id])
  if(!row||!canManage(decode(row),new Set(workspaces.map(w=>roleProjectKey(w.id,w.path)))))throw new OrchError('NOT_FOUND','角色不可见')
}
type RoleRevision = { role_id: string; version: number }

/** A scope change cannot grant access to earlier assignments. Soft deletion alone
 * does not revoke history. Read all pinned and current versions in one snapshot. */
export function roleRevisionVisibility(tx: ReadTx, workspaces: readonly { id: string; path: string }[],
  references: RoleRevision[]) {
  const projects = new Set(workspaces.map(w => roleProjectKey(w.id, w.path)))
  const rows = references.length ? tx.all<Row & { revision: number }>(
    `WITH requested AS (
       SELECT json_extract(value,'$[0]') AS id,json_extract(value,'$[1]') AS version FROM json_each(?)
     ), revisions AS (
       SELECT id,version FROM requested UNION
       SELECT role_id,revision FROM fixed_roles WHERE role_id IN (SELECT id FROM requested)
     )
     SELECT v.*,r.revision FROM revisions q JOIN fixed_role_versions v
       ON v.role_id=q.id AND v.version=q.version JOIN fixed_roles r ON r.role_id=q.id`,
    [JSON.stringify(references.map(ref => [ref.role_id, ref.version]))]) : []
  const live = new Set<string>()
  const allowed = new Map<string, Set<number>>()
  for (const row of rows) {
    const role = directoryRole(row)
    if (!role || !canManage(role, projects)) continue
    if (row.version === row.revision) live.add(row.role_id)
    const versions = allowed.get(row.role_id) ?? new Set<number>()
    versions.add(row.version)
    allowed.set(row.role_id, versions)
  }
  return (ref: RoleRevision) => live.has(ref.role_id) && allowed.get(ref.role_id)?.has(ref.version) === true
}

export function roleCandidates(tx:ReadTx,scope?:string) {
  if(!scope || !isProfileLedger(tx))return []
  const ws=localWorkflowWorkspace(tx,scope)
  if(!ws)return []
  const project=roleProjectKey(ws.workspace_id,ws.workspace_path)
  return tx.all<Row>(listedSQL+' ORDER BY r.role_id').flatMap(row=>{
    const role=directoryRole(row)
    if(!role)return []
    const current=effectiveRole(role,project)
    return role.enabled&&inProject(role,project)?[{role_id:row.role_id,version:row.version,name:role.name,brief:role.brief,tags:role.tags,tools:current.tools,plugins:current.plugins,skills:current.skills,mcp:current.mcp,endpoint:current.endpoint,template:{require_attachment:current.template.require_attachment}}]:[]
  })
}
export function pinRoles<T extends {node_id:string;fixed_role_id?:string;fixed_role_version?:number;role_binding?:RoleBinding}>(tx:ReadTx,scope:string|undefined,steps:T[],nodes?:readonly {id:string;type:string}[]) {
  return steps.map(step=>{
    if(step.role_binding)throw new OrchError('FORBIDDEN','角色绑定只能由宿主生成')
    if(!step.fixed_role_id && !step.fixed_role_version)return step
    if(!step.fixed_role_id||!step.fixed_role_version||!scope||!isProfileLedger(tx)||!nodes?.some(n=>n.id===step.node_id&&n.type==='agent'))
      throw new OrchError('FORBIDDEN','固定角色只能分配给当前项目的执行步骤')
    const ws=localWorkflowWorkspace(tx,scope)
    if(!ws)throw new OrchError('FORBIDDEN','无法核验分配角色的原项目')
    const project=roleProjectKey(ws.workspace_id,ws.workspace_path)
    const row=tx.get<Row>(listedSQL+' AND r.role_id=? AND r.revision=?',[step.fixed_role_id,step.fixed_role_version])
    if(!row)throw new OrchError('WORKFLOW_REVISION_CONFLICT','角色在规划期间发生变更，请重新规划')
    const role=decode(row)
    if(!role.enabled||!inProject(role,project))throw new OrchError('FORBIDDEN','角色不接受当前项目的新任务')
    return {...step,role_binding:{role_id:row.role_id,version:row.version,project,digest:row.digest,name:role.name},
      ...(effectiveRole(role,project).model && {preferred_model_ref:effectiveRole(role,project).model!})}
  })
}

/** A draft cannot start a new run after one of its roles stops taking work.
 * Existing start receipts and the attempts they authorized keep their pinned definitions. */
export function assertRolesAcceptNewRun(tx:ReadTx,steps:readonly {role_binding?:RoleBinding}[]) {
  const checked=new Set<string>()
  for(const {role_binding:binding} of steps){
    if(!binding)continue
    const key=canonicalJson([binding.role_id,binding.project])
    if(checked.has(key))continue
    checked.add(key)
    const row=tx.get<Row>(listedSQL+' AND r.role_id=?',[binding.role_id])
    const role=row&&decode(row)
    if(!role?.enabled||!inProject(role,binding.project))throw new OrchError('WORKFLOW_REVISION_CONFLICT','分配的角色已停用、删除或不再适用，请重新准备任务',{role_id:binding.role_id})
  }
}
export function resolveRole(tx:Pick<ReadTx,'get'>,binding:RoleBinding,scope:string) {
  const ws=localWorkflowWorkspace(tx,scope)
  if(!ws||roleProjectKey(ws.workspace_id,ws.workspace_path)!==binding.project)throw new OrchError('FORBIDDEN','绑定角色与原任务项目不符')
  const row=tx.get<Row>('SELECT * FROM fixed_role_versions WHERE role_id=? AND version=?',[binding.role_id,binding.version])
  if(!row||row.digest!==binding.digest)throw new OrchError('CONFIRMATION_MISMATCH','固定角色历史版本待核验')
  const definition=decode(row)
  return {...binding,name:definition.name,...effectiveRole(definition,binding.project)}
}
export type ResolvedRole=ReturnType<typeof resolveRole>
export function liveRoleScope(tx:ReadTx,r:ResolvedRole) {
  const row=tx.get<Row>(currentSQL+' WHERE r.role_id=?',[r.role_id])
  if(!row)return
  const current=decode(row)
  if(!inProject(current,r.project))return
  const live=effectiveRole(current,r.project)
  return {...r,memory:r.memory==='project'&&live.memory==='project'?'project' as const:'off' as const,
    tools:r.tools.filter(n=>live.tools.includes(n)),mcp:r.mcp.filter(n=>live.mcp.includes(n)),plugins:r.plugins.filter(n=>live.plugins.includes(n)),skills:r.skills.filter(n=>live.skills.includes(n))}
}
const revision=z.number().int().nonnegative()
const save=z.strictObject({action:z.literal('save'),role_id:z.uuid(),base:revision,edit_scope:z.string().regex(/^[a-f0-9]{64}$/).optional(),definition:roleDefinitionSchema})
const votes=z.strictObject({action:z.enum(['accept','undo','dismiss']),proposal_id:z.uuid(),fields:z.array(z.string().max(100)).min(1).max(40)})
const autoSuggest=z.strictObject({action:z.literal('auto-suggest'),role_id:z.uuid(),base:revision,enabled:z.boolean()})
const setEnabled=z.strictObject({action:z.literal('set-enabled'),role_id:z.uuid(),base:revision,enabled:z.boolean()})
const remove=z.strictObject({action:z.literal('delete'),role_id:z.uuid(),base:revision})
export const roleMutation=z.discriminatedUnion('action',[save,votes,autoSuggest,setEnabled,remove])
function writeRoleVersion(tx:Tx,id:string,base:number,definition:FixedRole,row?:Row,force=false) {
  // Include retained projects and overrides before advancing the immutable version.
  if(definition.projects.length>64 || Object.keys(definition.overrides).length>64)
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','包含当前不可见项目后，适用项目和项目专属设置各最多 64 项。请减少项目或恢复多余的专属设置。')
  definition=roleDefinitionSchema.parse(definition)
  const digest=hash(definition)
  if(!force&&row?.digest===digest && (row.version===base || row.version===base+1))return row.version
  if((row?.version??0)!==base)throw new OrchError('WORKFLOW_REVISION_CONFLICT','角色已被修改，请刷新后核对')
  if(row)tx.run('UPDATE fixed_roles SET revision=? WHERE role_id=? AND revision=?',[base+1,id,base])
  else tx.run('INSERT INTO fixed_roles(role_id,revision) VALUES (?,1)',[id])
  tx.run('INSERT INTO fixed_role_versions VALUES(?,?,?,?,?)',[id,base+1,canonicalJson(definition),digest,new Date().toISOString()])
  markLedgerChanged(tx)
  return base+1
}
function saveRole(tx:Tx,id:string,base:number,definition:FixedRole,projects:Set<string>) {
  if([...definition.projects,...Object.keys(definition.overrides)].some(id=>!projects.has(id)))throw new OrchError('FORBIDDEN','项目范围已变更，请刷新角色配置')
  const row=tx.get<Row>(currentSQL+' WHERE r.role_id=?',[id])
  if(row){
    const old=decode(row,true)
    if(row.deleted_at||!canManage(old,projects))throw new OrchError('NOT_FOUND','角色已删除或不可见')
    const retained=old.projects.filter(p=>!projects.has(p))
    if(retained.length&&!definition.projects.length)throw new OrchError('FORBIDDEN','角色含有当前不可管理的项目，无法修改为全部项目')
    definition={...definition,projects:[...new Set([...definition.projects,...retained])],overrides:{...Object.fromEntries(Object.entries(old.overrides).filter(([p])=>!projects.has(p))),...definition.overrides}}
  }
  return writeRoleVersion(tx,id,base,definition,row)
}
type Change={field:string;before:unknown;after:unknown;reason:string;state:'pending'|'accepted'|'dismissed'|'undone';applied_version?:number;inherited?:boolean;current?:unknown;conflict?:boolean}
const fieldKeys=Object.keys(roleDefinitionSchema.shape).filter(k=>k!=='optional_tools'&&k!=='optional_mcp').flatMap(k=>k==='template'?['template.max_results','template.expression','template.require_attachment']:[k])
export const fieldsOf=(d:FixedRole)=>Object.fromEntries(fieldKeys.map(k=>[k,k.startsWith('template.')?d.template[k.slice(9) as keyof FixedRole['template']]:d[k as keyof FixedRole]]))
export function applyField(d:FixedRole,k:string,value:unknown) {
  if(!fieldKeys.includes(k))throw new OrchError('PAYLOAD_SCHEMA_INVALID','未知角色字段')
  if(k.startsWith('template.'))Object.assign(d.template,{[k.slice(9)]:value})
  else Object.assign(d,{[k]:value})
}
export type RoleSuggestion={definition:FixedRole;reasons:Record<string,string>}
export function proposeRole(tx:Tx,scope:string,taskId:string,roleId:string|null,base:number,proposal:RoleSuggestion,project?:string) {
  if(!tx.get('SELECT 1 FROM local_task_sources WHERE task_id=? AND source_scope=?',[taskId,scope]))throw new OrchError('FORBIDDEN','建议缺少已授权任务依据')
  const prior=roleId?tx.get<Row>(listedSQL+' AND r.role_id=? AND r.revision=?',[roleId,base]):undefined
  if(roleId&&!prior)throw new OrchError('WORKFLOW_REVISION_CONFLICT','生成建议期间角色已更新')
  const next=roleDefinitionSchema.parse(proposal.definition)
  const original=prior?decode(prior):defaultRole
  if(project){const ws=localWorkflowWorkspace(tx,scope);if(!prior||!ws||roleProjectKey(ws.workspace_id,ws.workspace_path)!==project||!inProject(original,project))throw new OrchError('FORBIDDEN','建议只能修改依据任务所属项目的配置')}
  const before=fieldsOf(project?{...original,...effectiveRole(original,project)}:original),after=fieldsOf(next)
  const changes:Change[]=fieldKeys.filter(k=>!project||k==='instructions'||k.startsWith('template.')).filter(k=>canonicalJson(before[k])!==canonicalJson(after[k])).map(k=>({
    field:k,before:before[k]??null,after:after[k],...(project&&{inherited:(k.startsWith('template.') ? !Object.hasOwn(original.overrides[project]?.template ?? {}, k.slice(9)) : !Object.hasOwn(original.overrides[project] ?? {}, k))}),reason:z.string().trim().min(1).max(240).parse(proposal.reasons[k]),state:'pending'}))
  if(!changes.length)throw new OrchError('PAYLOAD_SCHEMA_INVALID','没有可采纳的变更')
  const receipts=tx.all(`SELECT t.current_run_id,a.deliverable_key,a.outcome,json_extract(a.evidence_json,\'$.evidence\') AS evidence FROM tasks t LEFT JOIN run_acceptance_results a ON a.run_id=t.current_run_id WHERE t.task_id=? ORDER BY a.deliverable_key`,[taskId])
  const evidenceKey=hash(receipts)
  const previous=tx.all<{proposal_id:string;changes:string}>('SELECT proposal_id,changes FROM fixed_role_proposals WHERE source_scope=? AND task_id=? AND role_id IS ? AND project IS ? AND evidence_key=? ORDER BY created_at DESC',[scope,taskId,roleId,project??null,evidenceKey])
  const fieldKey=(c:Change)=>hash([c.field,c.before,c.after])
  const suppressed=new Set<string>()
  const proposed=changes.map(fieldKey).sort()
  for(const p of previous){
    const old=JSON.parse(p.changes) as Change[]
    if(canonicalJson(old.map(fieldKey).sort())===canonicalJson(proposed))return p.proposal_id
    for(const c of old)if(c.state==='dismissed')suppressed.add(fieldKey(c))
  }
  const fresh=changes.filter(c=>!suppressed.has(fieldKey(c)))
  if(!fresh.length)return previous[0]!.proposal_id
  const id=uuidv7()
  tx.run('INSERT INTO fixed_role_proposals VALUES(?,?,?,?,?,?,?,?,?)',[id,roleId,base,project??null,scope,taskId,evidenceKey,JSON.stringify(fresh),new Date().toISOString()])
  return id
}
export function mutateRole(tx:Tx,input:z.infer<typeof roleMutation>,projects:Set<string>,authorized:Set<string>) {
  if(input.action==='save'){
    if((input.base>0||input.edit_scope!==undefined) && input.edit_scope!==roleEditScope(projects))
      throw new OrchError('WORKFLOW_REVISION_CONFLICT','可见项目已变化或编辑页面过旧。草稿尚未保存，请先复制修改，再重新加载角色。')
    return saveRole(tx,input.role_id,input.base,input.definition,projects)
  }
  if(input.action==='set-enabled'||input.action==='delete'){
    const row=tx.get<Row>(currentSQL+' WHERE r.role_id=?',[input.role_id])
    const role=row&&decode(row)
    if(!row||!role||!canManage(role,projects))throw new OrchError('NOT_FOUND','角色不可见')
    if(row.deleted_at){
      if(input.action==='delete'&&row.version===input.base+1)return row.version
      throw new OrchError('NOT_FOUND','角色已删除')
    }
    const deleting=input.action==='delete'
    if (deleting && tx.get('SELECT 1 FROM role_team_members WHERE role_id=? LIMIT 1', [row.role_id]))
      throw new OrchError('WORKFLOW_REVISION_CONFLICT','该角色仍有团队引用，请先从团队中移除')
    const enabled=input.action==='set-enabled'&&input.enabled
    const version=writeRoleVersion(tx,row.role_id,input.base,{...role,enabled},row,deleting)
    if(deleting){
      tx.run('UPDATE fixed_roles SET deleted_at=? WHERE role_id=?',[new Date().toISOString(),row.role_id])
      tx.run('DELETE FROM fixed_role_auto_preferences WHERE role_id=?',[row.role_id])
    }
    if(version!==row.version)appendEvent(tx,{type:deleting?'role.deleted':'role.status_changed',payload:{role_id:row.role_id,version,enabled}})
    return version
  }
  if(input.action==='auto-suggest'){
    const row=tx.get<Row>(listedSQL+' AND r.role_id=?',[input.role_id])
    if(!row||!canManage(decode(row),projects))throw new OrchError('NOT_FOUND','角色不可见')
    if(input.enabled){
      if(row.version!==input.base)throw new OrchError('WORKFLOW_REVISION_CONFLICT','角色已更新，请刷新后开启自动建议')
      const role=decode(row),visible=[...projects].filter(project=>inProject(role,project))
      if(!visible.length)throw new OrchError('FORBIDDEN','当前没有获授权的适用项目')
      tx.run(`INSERT INTO fixed_role_auto_preferences(role_id,consent_id,after_seq,projects)
        SELECT ?,?,COALESCE(MAX(seq),0),? FROM events WHERE true ON CONFLICT(role_id) DO NOTHING`,[row.role_id,uuidv7(),JSON.stringify(visible)])
    }else tx.run('DELETE FROM fixed_role_auto_preferences WHERE role_id=?',[row.role_id])
    markLedgerChanged(tx)
    return row.version
  }
  const p=tx.get<{role_id:string|null;base_version:number;project:string|null;changes:string;source_scope:string}>('SELECT * FROM fixed_role_proposals WHERE proposal_id=?',[input.proposal_id])
  if(!p||!authorized.has(p.source_scope))throw new OrchError('NOT_FOUND','建议或任务依据不可用')
  const changes=z.array(z.custom<Change>()).parse(JSON.parse(p.changes))
  const selected=changes.filter(c=>input.fields.includes(c.field))
  if(selected.length!==new Set(input.fields).size)throw new OrchError('PAYLOAD_SCHEMA_INVALID','建议字段无效')
  const id=p.role_id??input.proposal_id
  const row=tx.get<Row>(currentSQL+' WHERE r.role_id=?',[id])
  if(row&&(row.deleted_at||!canManage(decode(row),projects)))throw new OrchError('NOT_FOUND','建议所属角色已删除或不可见')
  const current=row?decode(row):structuredClone(defaultRole)
  if(p.project&&!projects.has(p.project))throw new OrchError('NOT_FOUND','建议所属项目已不可见')
  const edited=p.project?{...current,...structuredClone(effectiveRole(current,p.project))}:current
  const values=fieldsOf(edited)
  const pending=selected.filter(c=>input.action==='undo'?c.state==='accepted':c.state==='pending')
  if(!pending.length)return row?.version??0
  if(p.base_version===0&&input.action==='undo'&&pending.some(c=>['name','brief','projects'].includes(c.field)))throw new OrchError('FORBIDDEN','创建角色必填字段需在角色设定中编辑')
  if(!row&&input.action==='accept'){
    const required=changes.filter(c=>['name','brief','projects'].includes(c.field))
    if(required.some(c=>!selected.includes(c)))throw new OrchError('PAYLOAD_SCHEMA_INVALID','首次创建角色请一并采纳名称、简介和原项目范围')
  }
  for(const c of pending){
    if(input.action==='dismiss'){c.state='dismissed';continue}
    const undo=input.action==='undo'
    if(undo&&row&&c.applied_version && tx.all<Row>('SELECT * FROM fixed_role_versions WHERE role_id=? AND version>? ORDER BY version',[id,c.applied_version]).some(v=>{
      // Compare through historical over-limit rows without bypassing their digest.
      const history=decode(v,true)
      const prior=p.project?{...history,...effectiveRole(history,p.project)}:history
      return canonicalJson(fieldsOf(prior)[c.field])!==canonicalJson(c.after)
    }))throw new OrchError('WORKFLOW_REVISION_CONFLICT','采纳后该字段已被再次修改：'+c.field)
    if(row && canonicalJson(values[c.field])!==canonicalJson(undo?c.after:c.before))throw new OrchError('WORKFLOW_REVISION_CONFLICT','字段已变更，请核对：'+c.field)
    applyField(edited,c.field,undo?c.before:c.after)
    if(p.project){
      const override={...current.overrides[p.project]}
      if (c.field.startsWith('template.')) {
        const key = c.field.slice(9) as keyof FixedRole['template']
        const rules = { ...override.template }
        if (undo && c.inherited) delete rules[key]
        else Object.assign(rules, { [key]: edited.template[key] })
        if (Object.keys(rules).length) override.template = rules
        else delete override.template
      } else if (c.field === 'instructions') {
        if (undo && c.inherited) delete override.instructions
        else override.instructions = edited.instructions
      }
      if (Object.keys(override).length) current.overrides[p.project] = override
      else delete current.overrides[p.project]
    }
    c.state=undo?'undone':'accepted'
  }
  const version=input.action==='dismiss'?row?.version??0:saveRole(tx,id,row?.version??0,visibleDefinition(roleDefinitionSchema.parse(current),projects),projects)
  if(input.action==='accept')for(const c of pending)c.applied_version=version
  tx.run('UPDATE fixed_role_proposals SET changes=? WHERE proposal_id=?',[JSON.stringify(changes),input.proposal_id])
  return version
}
export const acceptedRoleContribution=`r.status='succeeded' AND r.run_id=t.current_run_id AND n.status='done'
    AND n.replacement_node_run_id IS NULL AND EXISTS(SELECT 1 FROM run_acceptance_results a WHERE a.run_id=r.run_id AND a.outcome='passed' AND
    (json_extract(a.evidence_json,'$.evidence.node_run_id')=n.node_run_id OR EXISTS(SELECT 1 FROM tool_executions e WHERE e.node_run_id=n.node_run_id AND e.attempt=c.attempt AND e.execution_id=json_extract(a.evidence_json,'$.evidence.matched_execution_id'))))
    AND NOT EXISTS(SELECT 1 FROM run_acceptance_results a WHERE a.run_id=r.run_id AND a.outcome<>'passed')`

const roleProjects=(workspaces:readonly {id:string;path:string}[])=>workspaces.map(w=>({id:roleProjectKey(w.id,w.path),workspace_id:w.id,label:w.path.split(/[\\/]/u).filter(Boolean).at(-1)??w.id}))

/** The assistant never needs task titles or evidence to edit a definition. */
export function roleConfigDirectory(tx:ReadTx,workspaces:readonly {id:string;path:string}[]){
  const projects=roleProjects(workspaces),keys=new Set(projects.map(p=>p.id))
  const roles=tx.all<Row>(listedSQL+' ORDER BY r.role_id').flatMap(row=>{
    const role=directoryRole(row)
    if(!role)return []
    return canManage(role,keys)?[{id:row.role_id,version:row.version,definition:visibleDefinition(role,keys),partialMembership:role.projects.some(p=>!keys.has(p))}]:[]
  })
  return {roles,projects}
}
type RoleReview = { role_id: string; node_run_id: string; evidence_json: string; evaluated_at: string }
type FirstReviewCount = { passed: number; reviewed: number; unknown: number }

function countFirstReview(count: FirstReviewCount, passed: boolean | null) {
  if (passed === null) { count.unknown++; return }
  count.reviewed++
  if (passed) count.passed++
}

// Several deliverables can belong to one role step. Re-evaluations replace the
// result row and append history; neither a second deliverable nor a retry is a new step.
function firstReviewCounts(reviews: readonly RoleReview[], now: number) {
  const since = now - 30 * 24 * 60 * 60 * 1000
  const first_review: FirstReviewCount = { passed: 0, reviewed: 0, unknown: 0 }
  const first_review_30d: FirstReviewCount = { passed: 0, reviewed: 0, unknown: 0 }
  const steps = new Map<string, { passed: boolean | null; firstAt: number | null; latestAt: number }[]>()
  for (const review of reviews) {
    const { evidence, history } = JSON.parse(review.evidence_json)
    const first = Array.isArray(history) ? history[0] : undefined
    const known = first && ['passed', 'failed'].includes(first.outcome) && first.evidence_digest === hash(evidence)
    const firstAt = typeof first?.evaluated_at === 'string' ? Date.parse(first.evaluated_at) : NaN
    const latestAt = Date.parse(review.evaluated_at)
    const samples = steps.get(review.node_run_id) ?? []
    samples.push({ passed: known ? first.outcome === 'passed' : null,
      firstAt: firstAt <= latestAt && firstAt <= now ? firstAt : null, latestAt })
    steps.set(review.node_run_id, samples)
  }
  for (const samples of steps.values()) {
    const passed = samples.every(s => s.passed !== null) ? samples.every(s => s.passed) : null
    countFirstReview(first_review, passed)
    if (samples.some(s => s.firstAt !== null && s.firstAt < since)) continue
    if (samples.every(s => s.firstAt !== null)) countFirstReview(first_review_30d, passed)
    else if (samples.some(s => s.latestAt >= since && s.latestAt <= now)) first_review_30d.unknown++
  }
  return { first_review, first_review_30d }
}

type DirectoryPage = {
  start?:number; search?:string; project?:string; tier?:string; enabled?:'yes'|'no'; history?:'proposals'
}
const pageSize = 12
function completionTotals(tx:ReadTx,visible:string, ids:string[]) {
  if (!ids.length) return []
  return tx.all<{role_id:string;source_scope:string;total:number}>(`SELECT c.role_id,s.source_scope,COUNT(DISTINCT t.task_id) total
    FROM fixed_role_contributions c JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt JOIN runs r USING(run_id) JOIN tasks t USING(task_id)
    JOIN local_task_sources s USING(task_id) WHERE c.role_id IN (SELECT value FROM json_each(?))
    AND s.source_scope IN (SELECT value FROM json_each(?)) AND ${acceptedRoleContribution}
    GROUP BY c.role_id,s.source_scope`,[JSON.stringify(ids),visible])
}

function roleAssignments(tx:ReadTx,visible:string, ids:string[], summary:boolean) {
  if (!ids.length) return []
  return tx.all<{role_id:string;task_id:string;title:string;run_id:string;status:string;source_scope:string;wait_reason:string|null}>(`
    SELECT json_extract(j.value,'$.role_binding.role_id') AS role_id,t.task_id,t.title,r.run_id,n.status,s.source_scope,w.reason AS wait_reason
    FROM local_task_sources s JOIN tasks t USING(task_id) JOIN runs r ON r.run_id=t.current_run_id
    JOIN node_runs n ON n.run_id=r.run_id
    JOIN start_run_operations o ON o.run_id=r.run_id AND o.task_id=t.task_id JOIN task_plans p ON p.launch_operation_id=o.operation_id
    JOIN json_each(p.proposal_json,'$.steps') j ON n.node_id=json_extract(j.value,'$.node_id')
    LEFT JOIN fixed_role_waits w ON w.node_run_id=n.node_run_id AND w.attempt=n.attempt AND n.status='queued'
    WHERE s.source_scope IN (SELECT value FROM json_each(?)) AND n.replacement_node_run_id IS NULL
    AND json_extract(j.value,'$.role_binding.role_id') IN (SELECT value FROM json_each(?))
    ${summary?"AND n.status IN ('queued','started','leased','dispatched','verifying','waiting','blocked_pre','blocked_post')":''}`,[visible,JSON.stringify(ids)])
}

function workloadOf(assigned:ReturnType<typeof roleAssignments>) {
  const active=assigned.filter(a=>['started','leased','dispatched','verifying'].includes(a.status)).length
  const queued=assigned.filter(a=>a.status==='queued'&&!a.wait_reason).length
  const waiting=assigned.filter(a=>a.wait_reason||['waiting','blocked_pre','blocked_post'].includes(a.status)).length
  return {active,queued,waiting}
}

export function roleWorkload(tx:ReadTx, sources:Map<string,TaskLedgerOrigin>, workspaces:readonly {id:string;path:string}[], id:string) {
  assertRoleVisible(tx,id,workspaces)
  const visible=JSON.stringify([...sources.keys()])
  const completed=completionTotals(tx,visible,[id]).reduce((n,c)=>n+c.total,0)
  return {completed,...workloadOf(roleAssignments(tx,visible,[id],true))}
}

export function roleDirectory(tx:ReadTx,sources:Map<string,TaskLedgerOrigin>,workspaces:readonly {id:string;path:string}[],
  summary=false,focus?:string,proposalOffset=0,page:DirectoryPage={}){
  const visible=JSON.stringify([...sources.keys()])
  const projectKeys=new Set(workspaces.map(w=>roleProjectKey(w.id,w.path)))
  const allRows=tx.all<Row>(listedSQL+' ORDER BY r.role_id')
  const visibleRoles=new Map<string,FixedRole>()
  const repairs=new Set<string>()
  const editScope=roleEditScope(projectKeys)
  let unreadable=0
  const targets=allRows.flatMap(row=>{
    const role=directoryRole(row,true)
    if(!role){unreadable++;return []}
    if(!canManage(role,projectKeys))return []
    visibleRoles.set(row.role_id,role)
    if(role.projects.length>64||Object.keys(role.overrides).length>64){repairs.add(row.role_id);return []}
    return [{id:row.role_id,definition:{name:role.name,brief:role.brief,projects:role.projects.filter(p=>projectKeys.has(p))}}]
  })
  const detail=focus && focus!=='new' ? focus : undefined
  if(detail&&!visibleRoles.has(detail))throw new OrchError('NOT_FOUND','角色不可见')
  const search=page.search?.trim().toLowerCase()
  let filtered=allRows.filter(({role_id:id})=>{
    const role=visibleRoles.get(id)
    if(!role)return false
    if(detail)return id===detail
    return (!page.enabled || role.enabled===(page.enabled==='yes')) &&
      (!page.project || (projectKeys.has(page.project)&&inProject(role,page.project))) &&
      (!search || [role.name,role.brief,...role.tags].some(value=>value.toLowerCase().includes(search)))
  })
  // Only a grade filter needs completion counts outside the displayed page.
  const graded=page.tier&&!detail?completionTotals(tx,visible,filtered.map(row=>row.role_id)):undefined
  if(graded){
    const totals=new Map<string,number>()
    for(const c of graded)totals.set(c.role_id,(totals.get(c.role_id)??0)+c.total)
    filtered=filtered.filter(row=>roleGrade(totals.get(row.role_id)??0)===page.tier)
  }
  const start=summary?Math.min(page.start??0,Math.max(0,Math.ceil(filtered.length/pageSize)-1)*pageSize):0
  const directoryRows=summary?filtered.slice(start,start+pageSize):filtered
  const ids=directoryRows.map(row=>row.role_id)
  const pageIds=JSON.stringify(ids)
  const autoEnabled=new Set(ids.length&&tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='fixed_role_auto_preferences'")
    ?tx.all<{role_id:string}>('SELECT role_id FROM fixed_role_auto_preferences WHERE role_id IN (SELECT value FROM json_each(?))',[pageIds]).map(row=>row.role_id):[])
  const completedByRole=summary?(graded??completionTotals(tx,visible,ids)):[]
  const history=summary?[]:tx.all<{role_id:string;task_id:string;title:string;run_id:string;source_scope:string;accepted:number}>(`SELECT c.role_id,t.task_id,t.title,r.run_id,s.source_scope,MAX(CASE WHEN ${acceptedRoleContribution} THEN 1 ELSE 0 END) AS accepted
    FROM fixed_role_contributions c JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt JOIN runs r USING(run_id) JOIN tasks t USING(task_id)
    JOIN local_task_sources s USING(task_id) WHERE s.source_scope IN (SELECT value FROM json_each(?))
    GROUP BY c.role_id,t.task_id,r.run_id ORDER BY r.created_at DESC`,[visible])
  const assignments=roleAssignments(tx,visible,ids,summary)
  const reviews=summary&&!detail?[]:tx.all<RoleReview>(`SELECT c.role_id,n.node_run_id,a.evidence_json,a.evaluated_at
    FROM fixed_role_contributions c JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt JOIN runs r USING(run_id) JOIN local_task_sources s USING(task_id)
    JOIN run_acceptance_results a ON a.run_id=r.run_id AND (json_extract(a.evidence_json,'$.evidence.node_run_id')=n.node_run_id OR EXISTS(SELECT 1 FROM tool_executions e
    WHERE e.node_run_id=n.node_run_id AND e.attempt=c.attempt AND e.execution_id=json_extract(a.evidence_json,'$.evidence.matched_execution_id')))
    WHERE c.role_id IN (SELECT value FROM json_each(?)) AND s.source_scope IN (SELECT value FROM json_each(?))`,[pageIds,visible])
  const evidenceTasks=summary&&!focus?[]:tx.all<{task_id:string;title:string}>('SELECT t.task_id,t.title FROM tasks t JOIN local_task_sources s USING(task_id) WHERE s.source_scope IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM run_acceptance_results a WHERE a.run_id=t.current_run_id) ORDER BY t.created_at DESC LIMIT 100',[visible])
  const byRole=<T extends {role_id:string}>(items:T[])=>{
    const grouped=new Map<string,T[]>()
    for(const item of items){let list=grouped.get(item.role_id);if(!list){list=[];grouped.set(item.role_id,list)}list.push(item)}
    return grouped
  }
  const histories=byRole(history), assignedRoles=byRole(assignments), reviewedRoles=byRole(reviews), counts=byRole(completedByRole)
  const now = Date.now()
  const suggestions=summary&&!focus&&!page.history?[]:tx.all<{proposal_id:string;role_id:string|null;project:string|null;task_id:string;task_title:string|null;changes:string;created_at:string}>(
    `SELECT p.proposal_id,p.role_id,p.project,p.task_id,t.title AS task_title,p.changes,p.created_at
    FROM fixed_role_proposals p
    LEFT JOIN fixed_roles owner ON owner.role_id=COALESCE(p.role_id,p.proposal_id)
    LEFT JOIN local_task_sources s ON s.task_id=p.task_id AND s.source_scope=p.source_scope
    LEFT JOIN tasks t ON t.task_id=s.task_id
    WHERE p.source_scope IN (SELECT value FROM json_each(?))
    AND ((p.role_id IS NULL AND owner.role_id IS NULL) OR owner.role_id IN (SELECT value FROM json_each(?)))
    ${focus==='new'?'AND p.role_id IS NULL':focus?'AND (p.role_id=? OR p.proposal_id=?)':''}
    AND (p.project IS NULL OR p.project IN (SELECT value FROM json_each(?))) ORDER BY p.created_at DESC,p.proposal_id ${summary?'LIMIT 21 OFFSET ?':''}`,
    [visible,JSON.stringify([...visibleRoles.keys()]),...(focus&&focus!=='new'?[focus,focus]:[]),JSON.stringify([...projectKeys]),...(summary?[proposalOffset]:[])])
  return {compact:summary,targets,...(unreadable?{unreadable}:{}),enabled_count:[...visibleRoles].filter(([id,role])=>role.enabled&&!repairs.has(id)).length,
    page:summary?{start,total:filtered.length,limit:pageSize}:undefined,proposal_next:summary&&suggestions.length>20?proposalOffset+20:null,evidenceTasks,projects:roleProjects(workspaces),
    roles:directoryRows.filter(row=>visibleRoles.has(row.role_id)).map(row=>{
      const tasks=(histories.get(row.role_id)??[]).map(({source_scope,...h})=>({...h,origin:sources.get(source_scope)!}))
      const totals:Record<string,number>=Object.create(null),entries=counts.get(row.role_id)??[]
      for(const c of entries){const ws=sources.get(c.source_scope)!.workspace_id;totals[ws]=(totals[ws]??0)+c.total}
      const completed=summary?entries.reduce((n,c)=>n+c.total,0):new Set(tasks.filter(t=>t.accepted).map(t=>t.task_id)).size
      const assigned=assignedRoles.get(row.role_id)??[]
      if(!summary){
        const runs=new Set(tasks.map(t=>t.run_id))
        for(const a of assigned)if(!runs.has(a.run_id)){runs.add(a.run_id);tasks.push({role_id:a.role_id,task_id:a.task_id,title:a.title,run_id:a.run_id,accepted:0,origin:sources.get(a.source_scope)!})}
      }
      const {active,queued,waiting}=workloadOf(assigned)
      const reviewsForRole = firstReviewCounts(reviewedRoles.get(row.role_id)??[], now)
      const stored=visibleRoles.get(row.role_id)!,def=visibleDefinition(stored,projectKeys),compact=summary&&focus!==row.role_id
      const reasons=compact?[]:assigned.flatMap(a=>a.wait_reason?[a.wait_reason]:[])
      const waits=summary?[...new Set(reasons)].slice(0,20):reasons
      const definition=compact?{...defaultRole,name:def.name,brief:def.brief,tags:def.tags,enabled:def.enabled,projects:def.projects}:def
      return {summary,compact,...(!compact&&{edit_scope:editScope}),...(repairs.has(row.role_id)&&{needs_repair:true}),workspace_completed:totals,auto_suggest:autoEnabled.has(row.role_id),
        partial_membership:stored.projects.length!==def.projects.length,
        ...reviewsForRole,active,queued,waiting,waits,id:row.role_id,version:row.version,definition,tasks,completed,grade:roleGrade(completed)}
    }),proposals:(summary?suggestions.slice(0,20):suggestions).map(p=>{
      const stored=visibleRoles.get(p.role_id??p.proposal_id)
      const visibleRole=stored?visibleDefinition(stored,projectKeys):defaultRole
      const current=fieldsOf(p.project?{...visibleRole,...effectiveRole(visibleRole,p.project)}:visibleRole)
      const changes=(JSON.parse(p.changes) as Change[]).filter(c=>!['projects','overrides'].includes(c.field)||[c.before,c.after].every(v=>!v||(Array.isArray(v)?v:Object.keys(v)).every(k=>projectKeys.has(k))))
      return {...p,...(page.history&&stored&&{role_name:visibleRole.name}),changes:changes.map(c=>({...c,current:current[c.field],conflict:c.state==='pending'&&canonicalJson(current[c.field])!==canonicalJson(c.before)}))}
    })}
}
