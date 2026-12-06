import type { ReadTx } from './queries/read-tx.ts'
import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import { OrchError } from '../core/errors.ts'
import { acceptedRoleContribution, assertRoleVisible } from './fixed-roles.ts'

export function readRoleArt(tx:ReadTx,id:string,revision:number,thumb:boolean,workspaces:readonly {id:string;path:string}[]){
  assertRoleVisible(tx,id,workspaces)
  const row=tx.get<{image:string|null}>(`SELECT ${thumb?'COALESCE(thumbnail,art)':'art'} image FROM fixed_roles WHERE role_id=? AND art_revision=?`,[id,revision])
  if(!row)throw new OrchError('WORKFLOW_REVISION_CONFLICT','立绘已更新，请刷新角色目录')
  return row
}

export function readRoleHistory(tx:ReadTx,id:string,sources:Map<string,TaskLedgerOrigin>,workspaces:readonly {id:string;path:string}[],workspace:string|undefined,offset:number){
  assertRoleVisible(tx,id,workspaces)
  const visible=JSON.stringify([...sources].filter(([,o])=>!workspace||o.workspace_id===workspace).map(([scope])=>scope))
  const rows=tx.all<{role_id:string;task_id:string;title:string;run_id:string;source_scope:string;accepted:number}>(`
    WITH admitted AS (SELECT value scope FROM json_each(?)),
    related AS (
      SELECT r.run_id,t.task_id,t.title,s.source_scope,r.created_at,MAX(CASE WHEN ${acceptedRoleContribution} THEN 1 ELSE 0 END) accepted
      FROM fixed_role_contributions c JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt
      JOIN runs r USING(run_id) JOIN tasks t USING(task_id) JOIN local_task_sources s USING(task_id) JOIN admitted ON scope=s.source_scope
      WHERE c.role_id=? GROUP BY r.run_id
      UNION ALL
      SELECT r.run_id,t.task_id,t.title,s.source_scope,r.created_at,0
      FROM local_task_sources s JOIN admitted ON scope=s.source_scope JOIN tasks t USING(task_id) JOIN runs r ON r.run_id=t.current_run_id
      JOIN start_run_operations o ON o.run_id=r.run_id AND o.task_id=t.task_id JOIN task_plans p ON p.launch_operation_id=o.operation_id
      JOIN json_each(p.proposal_json,'$.steps') j JOIN node_runs n ON n.run_id=r.run_id AND n.node_id=json_extract(j.value,'$.node_id')
      WHERE n.replacement_node_run_id IS NULL AND json_extract(j.value,'$.role_binding.role_id')=?)
    SELECT ? role_id,task_id,title,run_id,source_scope,MAX(accepted) accepted FROM related GROUP BY run_id
    ORDER BY created_at DESC,run_id DESC LIMIT 21 OFFSET ?`,[visible,id,id,id,offset])
  return {items:rows.slice(0,20).map(({source_scope,...row})=>({...row,origin:sources.get(source_scope)!})),next:rows.length>20?offset+20:null}
}
