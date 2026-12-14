import { hasLocalExecutionAuthority } from './local-profile-authority.ts'
import { OrchError } from '../core/errors.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { SUBWORKFLOW_MAX_DEPTH } from '../core/workflow-limits.ts'
import type { WorkflowDefinition } from '../core/workflow-def.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { Tx } from '../infra/sqlite/driver.ts'

export type LocalWorkflowWorkspace = { workspace_id: string; workspace_path: string }
/** The caller supplies a host-authenticated scope, not a workflow's publisher or
 * a user/model supplied workspace name. In legacy mode the signed ledger owner
 * is the default. A shared authority must never default to its first source. */
export function localWorkflowWorkspace(tx: Pick<ReadTx,'get'>, sourceScope?: string): LocalWorkflowWorkspace | null {
  // Standalone services and historical read-only snapshots do not have local bindings.
  if (!hasLocalExecutionAuthority(tx)) return null
  const scope = sourceScope ?? tx.get<{source_scope:string}>('SELECT source_scope FROM local_legacy_source WHERE singleton=1')?.source_scope
  if (!scope) throw new OrchError('FORBIDDEN','工作流目录需要可信工作区来源')
  const row = tx.get<LocalWorkflowWorkspace>('SELECT workspace_id,workspace_path FROM local_execution_sources WHERE source_scope=?',[scope])
  if (!row) throw new OrchError('FORBIDDEN','工作流目录来源未经登记')
  return row
}
/** A constant SQL fragment, appended BEFORE LIMIT/count. Workflows created in a
 * different session of the SAME workspace are visible; same-name workflows in
 * another workspace do not create false ambiguity or leak into the planner. */
export function workspaceWorkflowFilter(workspace: LocalWorkflowWorkspace | null, equivalents = true): {sql:string;params:string[]} {
  const memberships = equivalents
    ? '(SELECT workflow_id,source_scope FROM local_workflow_sources UNION ALL SELECT workflow_id,source_scope FROM local_equivalent_workflow_sources)'
    : 'local_workflow_sources'
  return workspace ? {
    sql: ' AND EXISTS(SELECT 1 FROM ' + memberships + ' lws JOIN local_execution_sources les USING(source_scope)'
      + ' WHERE lws.workflow_id=w.workflow_id AND les.workspace_id=? AND les.workspace_path=?)',
    params: [workspace.workspace_id,workspace.workspace_path],
  } : {sql:'',params:[]}
}
export function assertWorkflowWorkspace(tx: Pick<ReadTx,'get'>, workflowId: string, workspace: LocalWorkflowWorkspace | null): void {
  if (!workspace) return
  const filter = workspaceWorkflowFilter(workspace)
  if (!tx.get('SELECT 1 FROM workflows w WHERE w.workflow_id=?'+filter.sql,[workflowId,...filter.params])) {
    throw new OrchError('FORBIDDEN','工作流不属于当前获准工作区')
  }
}
export function bindLocalWorkflowSource(tx: Tx, workflowId: string, scope: string): void {
  tx.run('INSERT INTO local_workflow_sources(workflow_id,source_scope) VALUES(?,?) ON CONFLICT(workflow_id) DO NOTHING',[workflowId,scope])
  if (tx.get<{source_scope:string}>('SELECT source_scope FROM local_workflow_sources WHERE workflow_id=?',[workflowId])?.source_scope !== scope) {
    throw new OrchError('FORBIDDEN','工作流已登记其他发布来源')
  }
}

/** Management visibility: reusable definitions are workspace-scoped, while a
 * task-local draft is private to its trusted task source. No caller-controlled
 * owner_task_id or session ID can widen this predicate. */
export function localWorkflowAccess(tx: Pick<ReadTx,'get'>, sourceScope?: string) {
  const workspace = localWorkflowWorkspace(tx, sourceScope)
  if (!workspace) return {workspace, scope: undefined, equivalents: false, sql:'', params:[] as string[]}
  const legacy = tx.get<{source_scope:string}>('SELECT source_scope FROM local_legacy_source WHERE singleton=1')?.source_scope
  const scope = sourceScope ?? legacy
  if (!scope) throw new OrchError('FORBIDDEN','工作流目录需要可信工作区来源')
  // Signed single-source history gained bindings in 083, equivalent memberships
  // in 087. Never infer an older schema from a missing table on a current ledger.
  const equivalents = legacy !== scope || !tx.get('SELECT 1 WHERE (SELECT MAX(version) FROM schema_migrations) BETWEEN 83 AND 86')
  const filter = workspaceWorkflowFilter(workspace, equivalents)
  return {workspace,scope,equivalents,sql:filter.sql + " AND (w.scope='reusable' OR EXISTS(SELECT 1 FROM local_task_sources ts WHERE ts.task_id=w.owner_task_id AND ts.source_scope=?))",params:[...filter.params,scope]}
}
export function assertLocalWorkflowAccess(tx: Pick<ReadTx,'get'>, workflowId:string, sourceScope?:string):void {
  const access=localWorkflowAccess(tx,sourceScope)
  if(access.scope && !tx.get('SELECT 1 FROM workflows w WHERE w.workflow_id=?'+access.sql,[workflowId,...access.params])) {
    throw new OrchError('WORKFLOW_NOT_FOUND','工作流不存在或未获授权')
  }
}
/** An equivalent publication is shared by content only, never by mutable settings. */
export function equivalentImportedWorkflow(tx:Pick<ReadTx,'get'>,workflowId:string):boolean {
  return !!tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_equivalent_workflow_sources'")
    && !!tx.get('SELECT 1 FROM local_equivalent_workflow_sources WHERE workflow_id=? LIMIT 1',[workflowId])
}
export function assertEditableWorkflow(tx:Pick<ReadTx,'get'>,workflowId:string):void {
  if(equivalentImportedWorkflow(tx,workflowId))throw new OrchError('WORKFLOW_VERSION_IMMUTABLE','此历史等价发布定义已按各原工作区只读复用；如需修改，请在本工作区新建独立流程')
}
/** A subworkflow pin is authorized by workspace and task ownership, never by
 * visibility in the global in-memory catalog or by its publishing session. */
export function localSubworkflowAllowed(tx: Pick<ReadTx,'get'>, workflowId:string, sourceScope?:string, ownerTaskId?:string|null):boolean {
  const access=localWorkflowAccess(tx,sourceScope)
  if (!access.scope) return true
  return !!tx.get("SELECT 1 FROM workflows w WHERE w.workflow_id=?"+access.sql+" AND (w.scope='reusable' OR w.owner_task_id=?)",[workflowId,...access.params,ownerTaskId??null])
}

/** Check the immutable *runtime* closure, not only the editor document. A
 * historical publication can lack doc_json, but must still have valid pins,
 * hash, workspace and task ownership. Every edge uses its parent's owner;
 * reusable definitions cannot acquire a dependency on a private task. */
export function assertLocalPublishedClosure(tx: Pick<ReadTx,'get'>, input:{workflowId:string;version:string|number;sourceScope?:string;ownerTaskId?:string|null;rootDepth?:number}):void {
  const access=localWorkflowAccess(tx,input.sourceScope)
  if (!access.scope) return
  const stack=new Set<string>()
  const checked=new Set<string>()
  const walk=(id:string,version:string,owner:string|null,depth:number)=>{
    if(depth>SUBWORKFLOW_MAX_DEPTH)throw new OrchError('SUBWORKFLOW_DEPTH_EXCEEDED','固定子流程层级超限')
    const key=JSON.stringify([id,version])
    if(stack.has(key))throw new OrchError('SUBWORKFLOW_CYCLE','固定子流程存在循环')
    if(!localSubworkflowAllowed(tx,id,access.scope,owner))throw new OrchError('FORBIDDEN','固定工作流不属于获准工作区或任务')
    const row=tx.get<{scope:string;owner_task_id:string|null;definition_json:string;content_hash:string}>(
      `SELECT w.scope,w.owner_task_id,v.definition_json,v.content_hash FROM workflows w JOIN workflow_versions v USING(workflow_id)
       WHERE w.workflow_id=? AND v.version=? AND v.published_by IS NOT NULL`,[id,version])
    if(!row)throw new OrchError('WORKFLOW_NOT_PUBLISHED','固定工作流版本不可用')
    // Validate permissions and depth even for cached graph nodes. A shared
    // child reached by a longer route or a different owner must not bypass them.
    const visit=JSON.stringify([id,version,owner,depth])
    if(checked.has(visit))return
    let def:WorkflowDefinition
    try{def=JSON.parse(row.definition_json) as WorkflowDefinition}catch{throw new OrchError('WORKFLOW_VERSION_IMMUTABLE','固定工作流定义不可解析')}
    if(!def||typeof def!=='object'||Array.isArray(def)||String(def.workflow_id??'default')!==id||String(def.workflow_version)!==version||!Array.isArray(def.nodes)) {
      throw new OrchError('WORKFLOW_VERSION_IMMUTABLE','固定工作流定义身份不一致')
    }
    const normalized={...def}
    if(normalized.workflow_id===undefined||String(normalized.workflow_id)==='default')delete normalized.workflow_id
    else normalized.workflow_id=String(normalized.workflow_id)
    if(sha256Hex(canonicalJson(normalized))!==row.content_hash)throw new OrchError('WORKFLOW_VERSION_IMMUTABLE','固定工作流定义哈希不一致')
    stack.add(key)
    const childOwner=row.scope==='task_local'?row.owner_task_id:null
    for(const node of def.nodes){
      if(node.type!=='subworkflow')continue
      const pin=node.subworkflow
      if(!pin||typeof pin.workflow_id!=='string'||!pin.workflow_id||!Number.isInteger(pin.pinned_version)||pin.pinned_version<1) {
        throw new OrchError('WORKFLOW_SUBWORKFLOW_VERSION_MISSING','子流程未固定发布版本')
      }
      walk(pin.workflow_id,String(pin.pinned_version),childOwner,depth+1)
    }
    stack.delete(key);checked.add(visit)
  }
  walk(input.workflowId,String(input.version),input.ownerTaskId??null,input.rootDepth??0)
}

/** An archived collision must not be silently resolved by a later same-name
 * publication or reuse of its original ID. The activation is immutable and
 * authenticated by the profile owner at startup; no caller can supply notices. */
function archivedWorkflowConflicts(tx:Pick<ReadTx,'get'>):{ledger_id:string;workflow_id:string;workflow_name:string}[] {
  const row=tx.get<{value:string}>("SELECT value FROM service_meta WHERE key='local_profile_cutover_v2'")
  if(!row)return []
  const record=JSON.parse(JSON.parse(row.value).body)
  return (record.archives??[]).filter((n:{code:string})=>n.code==='WORKFLOW_ID_COLLISION'||n.code==='WORKFLOW_DEPENDENCY_ARCHIVED')
}
export function assertArchivedWorkflowIdAvailable(tx:Pick<ReadTx,'get'>,id:string):void {
  if(archivedWorkflowConflicts(tx).some(n=>n.workflow_id===id))throw new OrchError('WORKFLOW_VERSION_CONFLICT','历史流程身份已保留，请使用新流程编号')
}
export function assertArchivedWorkflowPinAvailable(tx:Pick<ReadTx,'get'>,workspace:LocalWorkflowWorkspace|null,pin:string,match:'id'|'name_or_id'='name_or_id'):void {
  if(!workspace)return
  for(const n of archivedWorkflowConflicts(tx)){
    if(n.workflow_id!==pin&&(match==='id'||n.workflow_name!==pin))continue
    if(tx.get('SELECT 1 FROM local_execution_sources WHERE source_scope=? AND workspace_id=? AND workspace_path=?',[n.ledger_id,workspace.workspace_id,workspace.workspace_path])
      && !tx.get('SELECT 1 FROM local_equivalent_workflow_sources WHERE workflow_id=? AND source_scope=?',[n.workflow_id,n.ledger_id]))
      throw new OrchError('RESOLUTION_NOT_AVAILABLE','历史流程身份或依赖存在冲突，请核对历史迁移记录并明确选择新流程编号')
  }
}
