import { scopeSources } from './collaboration-source.ts'
import { OrchError } from '../core/errors.ts'
import { makeTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import { localAuthorityScope } from './local-task-authority.ts'
import { assertLocalWorkflowAccess } from './local-workflow-directory.ts'
import { assertProfileOperationAccess } from './local-profile-operations.ts'

/** This is the private authenticated profile-to-engine HTTP port, NOT an
 * authority that can be supplied by a browser request. The host validates the
 * active source independently of persisted ownership on every invocation. */
export type LocalProfileHttpGateway = { db:Db; assertCurrent:(scope:string)=>void }
const denied=()=>new OrchError('FORBIDDEN','当前任务来源未获准执行此操作')
type Target = 'task'|'plan'|'run'|'node'|'artifact'|'decision'|'attestation'|'evidence'|'rework'|'verification'|'verificationScope'|'verificationAction'|'material'|'workflow'|'operation'
const lookup:Record<Exclude<Target,'workflow'|'operation'>,string>={
  task:'SELECT source_scope FROM local_task_sources WHERE task_id=?',
  plan:'SELECT source_scope FROM local_plan_sources WHERE plan_id=?',
  run:'SELECT t.source_scope FROM runs r JOIN local_task_sources t USING(task_id) WHERE r.run_id=?',
  node:'SELECT t.source_scope FROM node_runs n JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE n.node_run_id=?',
  artifact:'SELECT t.source_scope FROM artifacts a JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE a.artifact_id=?',
  decision:'SELECT t.source_scope FROM decisions d JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE d.decision_id=?',
  attestation:'SELECT t.source_scope FROM attestations a JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE a.attestation_id=?',
  evidence:'SELECT t.source_scope FROM tool_executions e JOIN node_runs n USING(node_run_id) JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE e.execution_id=?',
  rework:'SELECT t.source_scope FROM rework_requests q JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE q.request_id=?',
  verificationScope:'SELECT source_scope FROM ('+scopeSources+') WHERE scope_id=?',
  verificationAction:'SELECT s.source_scope FROM collaboration_requests q JOIN ('+scopeSources+') s USING(scope_id) WHERE q.request_id=?',
  verification:'SELECT t.source_scope FROM collaboration_requests q JOIN node_runs n ON n.node_run_id=q.target_node_run_id JOIN runs r USING(run_id) JOIN local_task_sources t USING(task_id) WHERE q.request_id=?',
  material:'SELECT p.source_scope FROM plan_materials m JOIN local_plan_sources p ON p.plan_id=m.draft WHERE m.id=?',
}
type Ref = [field:string,target:Target,optional?:boolean]
type Rule = {refs?:Ref[]; arrays?:Ref[]; query?:Ref[]; scopedQuery?:boolean; createWorkflow?:boolean; operation?:boolean}
const R=(...refs:Ref[]):Rule=>({refs})
const Q=(...query:Ref[]):Rule=>({query})
const S=(...query:Ref[]):Rule=>({query,scopedQuery:true})
// Deliberately explicit allowlist. Adding a route to the old single-ledger
// server never makes it available to a shared profile. Lists in this map must
// already apply a scoped predicate before pagination, not after the response.
const rules:Readonly<Record<string,Rule>>={
 'GET /v1/collaboration/scopes':S(),
 'GET /v1/collaboration/scopes/get':Q(['scope_id','verificationScope']),
 'POST /v1/collaboration/scopes':{arrays:[['node_run_ids','node']]},
 'POST /v1/collaboration/review':R(['request_id','verificationAction']),
 'POST /v1/collaboration/reassign':R(['request_id','verificationAction'],['target_node_run_id','node']),
 'GET /v1/tasks':S(), 'GET /v1/workspace/overview':S(),
 'GET /v1/tasks/get':Q(['task_id','task']), 'POST /v1/tasks/archive':R(['task_id','task']),
 'GET /v1/tasks/recovery-preview':Q(['task_id','task'],['run_id','run']),
 'POST /v1/tasks/control':R(['task_id','task']),
 'GET /v1/runs':S(['task_id','task',true],['workflow_id','workflow',true]),'GET /v1/runs/get':Q(['run_id','run']),
 'POST /v1/runs/stop':R(['task_id','task'],['run_id','run']),
 'GET /v1/run-trace':Q(['run_id','run'],['node_run_id','node',true]),
 'GET /v1/run-usage':Q(['run_id','run'],['role','node',true],['detail','node',true]),
 'GET /v1/node-runs':Q(['run_id','run']),'GET /v1/node-runs/get':Q(['node_run_id','node']),
 'GET /v1/artifacts':Q(['run_id','run']),'GET /v1/artifacts/get':Q(['artifact_id','artifact']),
 'GET /v1/artifacts/content':Q(['run_id','run'],['artifact_id','artifact']),
 'GET /v1/attestations/get':Q(['attestation_id','attestation']), 'GET /v1/evidence/get':Q(['evidence_id','evidence']),
 'GET /v1/decisions':S(['run_id','run',true]), 'GET /v1/decisions/get':Q(['decision_id','decision']),
 'POST /v1/decisions/acknowledge':R(['decisionId','decision']), 'POST /v1/decisions/resolve':R(['decisionId','decision']),
 'GET /v1/effects/review':Q(['node_run_id','node']), 'GET /v1/effects/unverified':S(['run_id','run',true]),
 'POST /v1/effects/resolve':R(['node_run_id','node'],['run_id','run',true],['evidence_id','evidence',true],['decision_id','decision',true]),
 'GET /v1/memory/batches':S(['task_id','task',true]), 'GET /v1/memory/items/get':S(),
 'GET /v1/management-records':S(),
 'GET /v1/activity':S(['run_id','run',true],['task_id','task',true]),
 'GET /v1/execution-history':Q(['run_id','run',true],['task_id','task',true],['node_run_id','node',true]),
 'GET /v1/events':S(),'GET /v1/events/stream':S(),
 'GET /v1/run-notes':Q(['run_id','run']),'POST /v1/run-notes':R(['run_id','run']),
 'GET /v1/run-coordination':Q(['run_id','run']),'POST /v1/run-coordination':Q(['run_id','run']),
 'GET /v1/model-escalation':Q(['run_id','run'],['node_run_id','node']),'POST /v1/model-escalation':R(['run_id','run'],['node_run_id','node']),
 'GET /v1/rework':Q(['run_id','run']), 'GET /v1/rework/get':Q(['request_id','rework']),
 'GET /v1/rework/holds':Q(['run_id','run']), 'GET /v1/rework/inspections':Q(['run_id','run']),
 'GET /v1/rework/topology':Q(['run_id','run']), 'GET /v1/rework/plan':Q(['request_id','rework']),
 'POST /v1/rework/request':{refs:[['run_id','run'],['target_node_run_id','node'],['source_artifact_id','artifact'],['verification_request_id','verification',true]],arrays:[['evidence_ids','evidence',true]]},
 'POST /v1/rework/review':{refs:[['request_id','rework'],['artifact_id','artifact',true]],arrays:[['evidence_ids','evidence',true]]},
 'POST /v1/rework/hold':R(['run_id','run'],['node_run_id','node'],['artifact_id','artifact',true]),
 'POST /v1/rework/inspect':R(['run_id','run'],['target_node_run_id','node'],['source_artifact_id','artifact']),
 'POST /v1/rework/plan':R(['request_id','rework']), 'POST /v1/rework/plan/approve':R(['request_id','rework']),
 'GET /v1/task-plans/progress':S(),'GET /v1/task-plans/capability':S(), 'GET /v1/task-plans/get':Q(['plan_id','plan']),
 'GET /v1/task-plans/drafts':S(['task_id','task',true]),'GET /v1/task-plans/by-task':Q(['task_id','task'],['run_id','run',true]),
 'POST /v1/task-plans':R(['workflow_id','workflow',true]), 'POST /v1/task-plans/confirm':R(['plan_id','plan']),
 'POST /v1/task-plans/assignment':R(['plan_id','plan']),
 'POST /v1/task-plans/discard':R(['plan_id','plan']), 'POST /v1/task-plans/materials':R(['plan_id','plan']),
 'POST /v1/task-plans/materials/revoke':R(['plan_id','plan'],['material_id','material']),
 'GET /v1/workflows/generate/capability':R(), 'POST /v1/workflows/generate':R(),
 'GET /v1/workflows':S(['owner_task_id','task',true]), 'GET /v1/workflows/get':Q(['workflow_id','workflow']),
 'GET /v1/workflows/versions/get':Q(['workflow_id','workflow']), 'GET /v1/workflows/test':Q(['workflow_id','workflow']),
 'POST /v1/workflows':{createWorkflow:true}, 'POST /v1/workflows/open-draft':R(['workflow_id','workflow']),
 'POST /v1/workflows/update':R(['workflow_id','workflow']), 'POST /v1/workflows/test':R(['workflow_id','workflow']),
 'POST /v1/workflows/status':R(['workflow_id','workflow']), 'POST /v1/workflows/publish':R(['workflow_id','workflow']),
 'GET /v1/operations/get':Q(['operation_id','operation']),
 // Explicit profile-level operator settings; per-workflow settings remain workspace scoped.
 'GET /v1/settings/result-review':R(), 'POST /v1/settings/result-review':R(),
 'GET /v1/settings/planning-timeouts':R(), 'POST /v1/settings/planning-timeouts':R(),
 'GET /v1/settings/execution-capacity':R(), 'POST /v1/settings/execution-capacity':R(),
 'GET /v1/settings/workflow-concurrency':Q(['workflow_id','workflow',true]), 'POST /v1/settings/workflow-concurrency':R(['workflow_id','workflow',true]),
 'GET /v1/settings/model-routing':R(), 'POST /v1/settings/model-routing':R(),
}
function target(tx:Pick<Tx,'get'>,scope:string,kind:Target,id:unknown,optional=false):void {
  if(id===undefined||id===null){if(optional)return;throw denied()}
  if(typeof id!=='string'||!id||id.length>256)throw denied()
  if(kind==='workflow'){assertLocalWorkflowAccess(tx,id,scope);return}
  if(kind==='operation'){assertProfileOperationAccess(tx,id,scope);return}
  if(tx.get<{source_scope:string}>(lookup[kind],[id])?.source_scope!==scope)throw denied()
}
export function authorizeLocalProfileHttp(gateway:LocalProfileHttpGateway,sourceScope:string|undefined,method:string,url:URL,raw?:unknown):string {
  if(!sourceScope)throw denied()
  const tx=makeTx(gateway.db.raw)
  if(!isProfileLedger(tx)||localAuthorityScope(tx,sourceScope)!==sourceScope)throw denied()
  gateway.assertCurrent(sourceScope)
  const route=`${method} ${url.pathname}`
  const rule=Object.hasOwn(rules,route)?rules[route]:undefined
  if(!rule)throw denied()
  const body=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:{}
  for(const [field,kind,optional] of rule.query??[]){
    if(url.searchParams.getAll(field).length>1)throw denied()
    target(tx,sourceScope,kind,url.searchParams.get(field),optional)
  }
  for(const [field,kind,optional] of rule.refs??[])target(tx,sourceScope,kind,body[field],optional)
  for(const [field,kind,optional] of rule.arrays??[]){const value=body[field];if(value===undefined&&optional)continue;if(!Array.isArray(value)||value.length>100)throw denied();for(const item of value)target(tx,sourceScope,kind,item)}
  if(route==='POST /v1/task-plans'&&body.revises!==undefined){
    if(!body.revises||typeof body.revises!=='object'||Array.isArray(body.revises))throw denied()
    target(tx,sourceScope,'plan',(body.revises as Record<string,unknown>).plan_id)
  }
  if(rule.createWorkflow&&typeof body.workflow_id==='string'&&tx.get('SELECT 1 FROM workflows WHERE workflow_id=?',[body.workflow_id]))target(tx,sourceScope,'workflow',body.workflow_id)
  const operation=body.operation_id
  if(typeof operation==='string'&&tx.get('SELECT 1 FROM inbox WHERE operation_id=?',[operation]))assertProfileOperationAccess(tx,operation,sourceScope)
  return sourceScope
}
