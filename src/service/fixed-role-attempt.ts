import { isProfileLedger } from './local-profile-authority.ts'
import { resolveRole } from './fixed-roles.ts'
import { resolvePinnedNodeId } from './rework-extra-steps.ts'
import { readApprovedTaskPlanForRun } from './task-planning.ts'
import { localBoundSource } from './local-task-authority.ts'
import { OrchError } from '../core/errors.ts'
import type { ReadTx } from './queries/read-tx.ts'

/** No role information is taken from node input, panel parameters or reports. */
export function fixedRoleForNode(tx:ReadTx,nodeRunId:string) {
  if(!isProfileLedger(tx))return
  const node=tx.get<{run_id:string;task_id:string}>(`SELECT n.run_id,r.task_id FROM node_runs n JOIN runs r USING(run_id)
    JOIN start_run_operations o ON o.run_id=r.run_id AND o.task_id=r.task_id JOIN task_plans p ON p.launch_operation_id=o.operation_id
    WHERE n.node_run_id=? AND n.node_type='agent' AND EXISTS(SELECT 1 FROM json_each(p.proposal_json,'$.steps') WHERE json_type(value,'$.role_binding')='object')`,[nodeRunId])
  if(!node)return
  const plan=readApprovedTaskPlanForRun(tx,node.run_id)
  const nodeId=resolvePinnedNodeId(tx,nodeRunId)
  const binding=plan?.proposal.steps.find(s=>s.node_id===nodeId)?.role_binding
  if(!binding)return
  const scope=localBoundSource(tx,'task',node.task_id)
  if(!scope||localBoundSource(tx,'plan',plan!.plan_id)!==scope)throw new OrchError('FORBIDDEN','无法核验角色所属来源')
  return {...resolveRole(tx,binding,scope),task_id:node.task_id,run_id:node.run_id}
}
