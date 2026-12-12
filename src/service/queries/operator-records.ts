import type { OperatorRecord, RecordKind } from '../../core/operator-records.ts'
import { isRecordKind } from '../../core/operator-records.ts'
import { OrchError } from '../../core/errors.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { profileQueryScope } from '../local-query-scope.ts'
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts'
import { withReadTx, type ReadCtx } from './read-tx.ts'
import { readDeliveryChecks } from './runs.ts'
import { acceptedArtifactTitle } from './artifacts.ts'
import { subject, safePayload } from './decision-subject.ts'
import { describeDecision } from '../../core/decision-display.ts'
import {readRunNodeDisplay} from './nodes.ts'
import { describeEvent } from './execution-history.ts'

type Entry = { id:string; at:string; run_id:string; task_id:string; task_title:string; node_run_id:string|null;
  current_run:number|null; label:string|null; status:string; hash:string|null; retained:string|null; size:number|null; payload:string|null; record_origin:string }
export type RecordPosition = { at:string; origin:string; id:string }
const resolutionActor = `(SELECT json_extract(e.payload_redacted,'$.actorKind') FROM events e
  WHERE e.type='decision.resolved' AND e.decision_id=d.decision_id AND e.run_id=d.run_id AND e.node_run_id IS d.node_run_id
  AND json_valid(e.payload_redacted) AND json_extract(e.payload_redacted,'$.decisionId')=d.decision_id
  AND json_extract(e.payload_redacted,'$.revision')=d.revision
  AND json_extract(e.payload_redacted,'$.resolvedBy')=d.resolved_by ORDER BY e.seq DESC LIMIT 1)`

function sourceRows(kind: RecordKind) {
  if (kind==='results') return `SELECT a.artifact_id id,a.created_at at,a.run_id,c.node_run_id,c.file_name label,'artifact' status,
    a.sha256 hash,a.retain_until retained,length(c.bytes) size,NULL payload
    FROM artifacts a LEFT JOIN artifact_contents c USING(artifact_id)`
  if (kind==='deliveries') return `SELECT d.result_id id,d.evaluated_at at,d.run_id,NULL node_run_id,
    d.kind label,d.outcome status,NULL hash,NULL retained,NULL size,NULL payload FROM run_acceptance_results d
    WHERE ${boundPlan}`
  if (kind==='human') return `SELECT d.decision_id id,d.created_at at,d.run_id,d.node_run_id,d.kind label,d.status,
    NULL hash,NULL retained,NULL size,json_object('subject',substr(${subject},1,500),
      'workflow',d.kind='pre_execution' AND json_extract(${safePayload},'$.node_type')='approval' AND
        EXISTS(SELECT 1 FROM node_runs n WHERE n.node_run_id=d.node_run_id AND n.run_id=d.run_id AND n.node_type='approval'),
      'resolution',d.closed_reason,'actor',d.resolved_by,'actorKind',${resolutionActor},'decided_at',d.decided_at,'revision',d.revision) payload
    FROM decisions d WHERE d.approver='human' OR (d.approver='either' AND
      (${resolutionActor}='human' OR EXISTS(SELECT 1 FROM human_decision_inbox h WHERE h.decision_id=d.decision_id)))
    UNION ALL SELECT 'role-human-'||e.id,e.created_at,n.run_id,e.node_run_id,'role_human','resolved',NULL,NULL,NULL,e.payload
    FROM node_run_events e JOIN node_runs n USING(node_run_id) WHERE e.type='approval.role_human' AND json_valid(e.payload)`
  const event=kind==='tools'?'executor.tool_scope':'approval.native_review'
  const actor=kind==='brain'?" AND json_extract(e.payload,'$.actor')='brain'":kind==='host'?" AND json_extract(e.payload,'$.actor') IN ('host','policy')":''
  return `SELECT cast(e.id as text) id,e.created_at at,n.run_id,e.node_run_id,n.node_id label,e.type status,
    NULL hash,NULL retained,NULL size,e.payload FROM node_run_events e JOIN node_runs n USING(node_run_id)
    WHERE e.type='${event}' AND length(e.payload)<=512000 AND json_valid(e.payload)${actor}`
}

type Access = {scope?:string;origin:string} | {sources:ReadonlyMap<string,string>}

const boundPlan = `d.plan_id=(SELECT p.plan_id FROM task_plans p JOIN start_run_operations o ON o.operation_id=p.launch_operation_id
  WHERE o.run_id=d.run_id ORDER BY p.created_at,p.plan_id LIMIT 1)
  AND d.content_hash=(SELECT content_hash FROM task_plans WHERE plan_id=d.plan_id)`

/** Search metadata only. This shortlist includes the planned deliverable key so that
 * a file's business name is discoverable. The normal acceptance reader below
 * then checks the exact plan, content hash, artifact, and displayed title. */
function titleCandidates(kind:RecordKind){
  const matches=`(instr(lower(d.deliverable_key),lower(?)) OR instr(lower(json_extract(d.evidence_json,'$.evidence.title')),lower(?))
    OR instr(lower(json_extract(d.evidence_json,'$.evidence.file_name')),lower(?)))`
  if(kind==='results')return `(q.run_id,q.id,q.hash) IN (SELECT d.run_id,json_extract(d.evidence_json,'$.evidence.artifact_id'),
    json_extract(d.evidence_json,'$.evidence.sha256') FROM run_acceptance_results d WHERE d.outcome='passed' AND ${matches} AND ${boundPlan})`
  return `q.id IN (SELECT d.result_id FROM run_acceptance_results d WHERE ${matches} AND ${boundPlan})`
}

export function readOperatorRecords(ctx:ReadCtx,kind:RecordKind,scope:string|undefined,origin:string,query:string,
  limit:number,after?:RecordPosition):OperatorRecord[]{
  return readOperatorPage(ctx,kind,{scope,origin},query,limit,after).map(entry=>entry.record)
}

export function readOperatorPage(ctx:ReadCtx,kind:RecordKind,access:Access,query:string,limit:number,after?:RecordPosition){
  const args:unknown[]=[], conditions:string[]=[]
  let origin:string, join='', prefix=''
  if('sources' in access){
    if(!access.sources.size)return []
    prefix='WITH permitted(scope,ledger) AS MATERIALIZED (SELECT key,value FROM json_each(?)) '
    args.push(JSON.stringify(Object.fromEntries(access.sources)))
    join=' JOIN local_task_sources owned ON owned.task_id=r.task_id JOIN permitted ON permitted.scope=owned.source_scope'
    origin='permitted.ledger'
  }else{
    origin='?'
    args.push(access.origin)
    if(access.scope){
      if(!ctx.tx.get('SELECT 1 FROM local_task_sources WHERE source_scope=? LIMIT 1',[access.scope]))return []
      conditions.push('r.task_id IN (SELECT task_id FROM local_task_sources WHERE source_scope=?)')
      args.push(access.scope)
    }
  }
  if(query){
    const fields=['t.title','q.label','q.id','r.task_id','r.run_id']
    if(kind==='brain'||kind==='host')fields.push("json_extract(q.payload,'$.tool')","json_extract(q.payload,'$.model.model')",
      "json_extract(q.payload,'$.model.provider')","json_extract(q.payload,'$.call_id')",
      "CASE json_extract(q.payload,'$.decision') WHEN 'allow' THEN '允许本次只读调用' WHEN 'deny' THEN '拒绝' WHEN 'ask' THEN '转人工审核' END")
    if(kind==='human')fields.push("json_extract(q.payload,'$.tool')","json_extract(q.payload,'$.call_id')","json_extract(q.payload,'$.subject')","json_extract(q.payload,'$.actor')","json_extract(q.payload,'$.resolution')")
    if(kind!=='results'&&kind!=='deliveries')fields.push('q.node_run_id',"json_extract(q.payload,'$.assigned_role')",
      "CASE json_extract(q.payload,'$.declared_effect') WHEN 'read' THEN '只读' WHEN 'workspace_write' THEN '修改工作区' WHEN 'external_write' THEN '写入外部系统' WHEN 'unknown' THEN '影响待核对' END")
    if(kind==='tools')fields.push("json_extract(q.payload,'$.tools')","json_extract(q.payload,'$.fixed_tools')","json_extract(q.payload,'$.denied')")
    const tests=fields.map(f=>`instr(lower(${f}),lower(?))`)
    args.push(...fields.map(()=>query))
    if(kind==='results'||kind==='deliveries'){tests.push(titleCandidates(kind));args.push(query,query,query)}
    conditions.push('('+tests.join(' OR ')+')')
  }
  const checks=new Map<string,ReturnType<typeof readDeliveryChecks>['items']>()
  const nodeNames=new Map<string,ReturnType<typeof readRunNodeDisplay>['nodes']>()
  function project(row:Entry):OperatorRecord {
    const rec:OperatorRecord={id:row.id,at:row.at,task_id:row.task_id,task_title:row.task_title,run_id:row.run_id,
      node_run_id:row.node_run_id,title:row.label??row.id,status:row.status,details:[]}
    if(kind==='results'){
      let accepted=checks.get(row.run_id)
      if(!accepted){accepted=readDeliveryChecks(ctx,row.run_id,true,true).items;checks.set(row.run_id,accepted)}
      const ref=accepted.find(item=>item.artifact_id===row.id&&item.sha256===row.hash)
      const title=acceptedArtifactTitle(accepted,row.id,row.hash!)
      rec.title=title??row.label??'已登记成果'
      rec.status=ref?.outcome??'registered'
      rec.current_run=row.current_run===1
      if(ref?.deliverable_key)rec.deliverable_key=ref.deliverable_key
      rec.artifact={artifact_id:row.id,run_id:row.run_id,created_at:row.at,sha256:row.hash!,retain_until:row.retained,
        expired:row.retained!==null&&Date.parse(row.retained)<=Date.now(),
        ...(row.label!==null&&row.size!==null&&{file_name:row.label,size_bytes:row.size,source_node_run_id:row.node_run_id}),...(title&&{title})}
    }else if(kind==='deliveries'){
      let accepted=checks.get(row.run_id)
      if(!accepted){accepted=readDeliveryChecks(ctx,row.run_id,true,true).items;checks.set(row.run_id,accepted)}
      const found=accepted.find(item=>item.result_id===row.id)
      rec.title=found?.title??found?.planned_title??found?.file_name??({'chat/text_result':'会话正文',artifact:'文件交付',tool_evidence:'工具证据'}[row.label??'']??'交付验收')
      rec.status=found?.outcome??'unverifiable'
      rec.current_run=row.current_run===1
      if(found?.deliverable_key)rec.deliverable_key=found.deliverable_key
      if(found?.reason)rec.details.push({label:'验收依据',value:found.reason})
    }else if(kind==='human'){
      const value=JSON.parse(row.payload!)
      if(row.label==='role_human'){
        rec.title='独立角色工具审批';rec.details=describeEvent('approval.role_human',row.payload)
        rec.details.unshift({label:'审批事项',value:value.tool})
        return rec
      }
      rec.decision_id=row.id
      rec.title=describeDecision({kind:row.label??'',workflow_approval:value.workflow===1}).title
      if(value.subject)rec.details.push({label:'审批事项',value:value.subject})
      if(value.actorKind==='human')rec.details.push({label:'处理主体',value:'人工'})
      else if(typeof value.actor==='string'&&value.actor.startsWith('system:'))rec.details.push({label:'处理主体',value:'系统收口'})
      for(const [key,label] of [['resolution','处理结论'],['actor','处理人'],['decided_at','处理时间'],['revision','修订']]){
        if(value[key!]!=null)rec.details.push({label:label!,value:String(value[key!]).slice(0,300)})
      }
    }else{
      rec.details=describeEvent(row.status,row.payload)
      let names=nodeNames.get(row.run_id)
      if(!names){names=readRunNodeDisplay(ctx.tx,row.run_id).nodes;nodeNames.set(row.run_id,names)}
      if(row.label)rec.details.unshift({label:'所属步骤',value:names.get(row.label)?.title??row.label})
      rec.title=(kind==='tools'?'步骤工具分配':rec.details.find(d=>d.label==='工具')?.value)??'工具审核'
      rec.status=rec.details.find(d=>d.label==='审核结论')?.value??(kind==='tools'?'已记录':'未记录结论')
    }
    return rec
  }
  const result:{origin:string;record:OperatorRecord}[]=[]
  const narrow=Boolean(query)&&(kind==='results'||kind==='deliveries')
  const batch=narrow?Math.max(32,limit):limit
  const needle=query.toLowerCase()
  let position=after
  do {
    const where=[...conditions], values=[...args]
    if(position){
      where.push('(q.at<? OR (q.at=? AND (record_origin>? OR (record_origin=? AND q.id>?))))')
      values.push(position.at,position.at,position.origin,position.origin,position.id)
    }
    const sql=`${prefix}SELECT q.*,t.title AS task_title,r.task_id,(t.current_run_id=r.run_id) AS current_run,${origin} AS record_origin FROM (${sourceRows(kind)}) q
      JOIN runs r ON r.run_id=q.run_id JOIN tasks t ON t.task_id=r.task_id${join}
      ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY q.at DESC,${'sources' in access?'record_origin,':''}q.id LIMIT ?`
    const rows=ctx.tx.all<Entry>(sql,[...values,batch])
    for(const row of rows){
      const record=project(row)
      if(!narrow||[record.title,row.label,record.id,record.task_id,record.task_title,record.run_id,record.artifact?.file_name,
        ...(kind==='deliveries'?[checks.get(row.run_id)?.find(c=>c.result_id===row.id)?.file_name]:[])
      ].some(value=>value?.toLowerCase().includes(needle)))result.push({origin:row.record_origin,record})
      if(result.length===limit)return result
    }
    const last=rows.at(-1)
    if(!last||rows.length<batch)return result
    position={at:last.at,origin:last.record_origin,id:last.id}
  }while(result.length<limit)
  return result
}

export function listSourceRecords(db:Db, params:{kind:string;query?:string;cursor?:string;limit?:number;localSourceScope?:string}) {
  if(!isRecordKind(params.kind))throw new OrchError('PAYLOAD_SCHEMA_INVALID','记录类别无效')
  const kind=params.kind, query=(params.query??'').trim(),limit=params.limit??20
  if(query.length>256||!Number.isSafeInteger(limit)||limit<1||limit>50)throw new OrchError('PAYLOAD_SCHEMA_INVALID','无效的记录查询')
  if(params.cursor&&params.cursor.length>2048)throw new OrchError('CURSOR_EXPIRED','记录位置无效，请从第一页重试')
  return withReadTx(db,ctx=>{
    const scope=profileQueryScope(ctx.tx,params.localSourceScope)
    const filter={scope:scope??'',kind,query,limit}
    const c=params.cursor?decodeCursor(params.cursor,'operator-records',filter):undefined
    const page=readOperatorRecords(ctx,kind,scope,'',query,limit+1,c&&{at:c.last_key,origin:'',id:c.last_id})
    const last=page[limit-1]
    return {items:page.slice(0,limit),as_of_seq:ctx.as_of_seq,next_cursor:page.length>limit&&last?
      encodeCursor(makeCursor('operator-records',filter,last.at,last.id,ctx.as_of_seq)):null}
  })
}
