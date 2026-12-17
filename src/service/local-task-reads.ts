import { reworkBrowse } from './rework-register.ts'
import { authorizeLocalProfileHttp } from './local-profile-http.ts'
import { nodeListParams } from './http-query-params.ts'
import { OrchError, okEnvelope } from '../core/errors.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import { getTaskSummarySnapshot } from './queries/tasks.ts'
import { getRun, listRuns } from './queries/runs.ts'
import { listNodes, getNodeSnapshot } from './queries/nodes.ts'
import { listRunArtifacts, getArtifactContent, getArtifactSnapshot } from './queries/artifacts.ts'
import { createRunNotes } from './run-notes.ts'
import { createHumanRunCoordination } from './run-coordination.ts'
import { activityBrowseParams } from './queries/activity-browse.ts'
import { readRunTrace, traceParams } from './queries/run-trace.ts'
import { readRunUsage, usageParams } from './queries/run-usage.ts'
import { listExecutionHistory } from './queries/execution-history.ts'
import { listEventHistory } from './queries/list_events.ts'
import { listDecisions, getDecisionSnapshot } from './queries/decisions.ts'
import { createReworkHost } from './rework-coordinator.ts'
export const LOCAL_TASK_READS=new Set(['/v1/run-notes','/v1/run-coordination','/v1/activity','/v1/execution-history','/v1/run-usage','/v1/run-trace','/v1/tasks/get','/v1/runs','/v1/runs/get','/v1/node-runs','/v1/node-runs/get','/v1/artifacts','/v1/artifacts/get','/v1/artifacts/content','/v1/decisions','/v1/decisions/get','/v1/rework'])
export function localTaskRead(db:Db,target:URL,human:string,secret:string,localSourceScope?:string){
 if(localSourceScope)authorizeLocalProfileHttp({db,assertCurrent:()=>{}},localSourceScope,'GET',target)
 const p=target.searchParams,required=(key:string)=>{const v=p.get(key);if(!v||v.length>256)throw new OrchError('PAYLOAD_SCHEMA_INVALID',`缺少 ${key}`);return v},opt=(key:string)=>p.get(key)??undefined,limit=()=>{const n=Number(p.get('limit')??50);if(!Number.isSafeInteger(n)||n<1||n>100)throw new OrchError('PAYLOAD_SCHEMA_INVALID','分页大小无效');return n},now=Date.now()
 const item=<T>(x:{item:T;as_of_seq:number})=>okEnvelope(x.as_of_seq,x.item)
 switch(target.pathname){
 case '/v1/run-notes':
 case '/v1/run-coordination':{
   const reader=target.pathname==='/v1/run-notes'?createRunNotes(db,secret):createHumanRunCoordination(db,secret)
   const {as_of_seq,...data}=reader.listHuman(required('run_id'),human)
   return okEnvelope(as_of_seq,data)
 }
 case '/v1/tasks/get':return item(getTaskSummarySnapshot(db,required('task_id'),now,human))
 case '/v1/run-trace':{const r=readRunTrace(db,traceParams(target),undefined,{secret,actor:human,source:localSourceScope});return okEnvelope(r.as_of_seq,r.data)}
 case '/v1/run-usage':{const r=readRunUsage(db,secret,usageParams(target));return okEnvelope(r.as_of_seq,r.data)}
 case '/v1/execution-history':{const r=listExecutionHistory(db,{taskId:opt('task_id'),runId:opt('run_id'),nodeId:opt('node_run_id'),before:p.has('before')?Number(p.get('before')):undefined,limit:limit(),filter:opt('filter')});return okEnvelope(r.as_of_seq,r)}
 case '/v1/activity':{const r=listEventHistory(db,{...activityBrowseParams(target),localSourceScope,taskId:opt('task_id'),runId:opt('run_id'),beforeSeq:p.has('before_seq')?Number(p.get('before_seq')):undefined,limit:limit(),filter:opt('filter')});return okEnvelope(r.as_of_seq,r)}
 case '/v1/runs':{const r=listRuns(db,{task_id:required('task_id'),limit:limit(),cursor:opt('cursor'),localSourceScope});return okEnvelope(r.as_of_seq,{items:r.items,next_cursor:r.next_cursor})}
 case '/v1/runs/get':{const r=getRun(db,required('run_id'),{includeAcceptanceArtifactIds:true});return okEnvelope(r.as_of_seq,r)}
 case '/v1/node-runs':{
   const { limit: pageSize, cursor, only } = nodeListParams(target)
   const r = listNodes(db, required('run_id'), pageSize, undefined, cursor, only)
   return okEnvelope(r.as_of_seq, {items:r.items, next_cursor:r.next_cursor, has_more:r.has_more})
 }
 case '/v1/node-runs/get':return item(getNodeSnapshot(db,required('node_run_id')))
 case '/v1/artifacts':{const r=listRunArtifacts(db,required('run_id'),now,{cursor:opt('cursor'),fileName:opt('file_name')});return okEnvelope(r.as_of_seq,{items:r.items,next_cursor:r.next_cursor,has_more:r.has_more})}
 case '/v1/artifacts/get':return item(getArtifactSnapshot(db,required('artifact_id'),now))
 case '/v1/artifacts/content':{const m=p.get('mode');if(m!=='preview'&&m!=='download')throw new OrchError('PAYLOAD_SCHEMA_INVALID','成果读取方式无效');return item(getArtifactContent(db,required('run_id'),required('artifact_id'),m,now))}
 case '/v1/decisions':{const r=listDecisions(db,{run_id:required('run_id'),query:opt('query'),status:opt('status'),limit:limit(),cursor:opt('cursor'),humanInbox:p.get('inbox')==='human',localSourceScope,ledgerSecret:secret});return okEnvelope(r.as_of_seq,{items:r.items,next_cursor:r.next_cursor})}
 case '/v1/decisions/get':return item(getDecisionSnapshot(db,required('decision_id'),now,false,undefined,secret))
 case '/v1/rework':{const {as_of_seq,...page}=createReworkHost(db,secret,{humanOnly:true}).list(human,required('run_id'),reworkBrowse(target));return okEnvelope(as_of_seq,page)}
 default:throw new OrchError('NOT_FOUND','此操作需要活动来源的管理入口')
 }
}
