import { OrchError } from '../core/errors.ts'
import type { LegacyArchiveDetail,LegacyArchiveItem,LegacyArchiveItems,LegacyArchiveKind,LegacyArchiveSource,LegacyArchiveSources } from '../core/local-task-center.ts'
import { requireProfileActivation } from './engine-v2-cutover.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { withAuthorizedProfileReader } from './local-profile-reads.ts'
import { getAuthorizedLedger,publicOrigin,sourceState,type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader,type ReadTx } from './queries/read-tx.ts'

const PAGE=20
const pendingPlan=`NOT EXISTS (SELECT 1 FROM start_run_operations s WHERE s.operation_id=p.launch_operation_id) AND NOT EXISTS (SELECT 1 FROM task_plan_draft_end e WHERE e.plan_id=p.plan_id)`
const openDraft='d.published_version IS NULL'
const published="w.scope='reusable' AND v.published_by IS NOT NULL"
const missing=()=>new OrchError('NOT_FOUND','未找到可查看的历史迁移记录')
function goal(input:string){
  const brief=JSON.parse(input) as {goal?:unknown}
  return typeof brief?.goal==='string'?brief.goal.slice(0,200):'历史计划'
}
function briefText(input:string){
  const b=JSON.parse(input) as {goal?:unknown;requirements?:unknown;workflow_id?:unknown;workflow_version?:unknown}
  // Do not expose material grants, capability tokens, command receipts, or
  // the old approval hash as an executable plan. Preserve the original goal
  // and all requirement text for a newly planned, newly approved task.
  const requirements=Array.isArray(b?.requirements)?b.requirements.map(r=>typeof r==='string'?r:typeof r?.text==='string'?r.text:null).filter(r=>r!==null):[]
  return JSON.stringify({goal:b?.goal,requirements,workflow_id:b?.workflow_id,workflow_version:b?.workflow_version},null,2)
}
function content(title:string,data:string):LegacyArchiveDetail {
  if(Buffer.byteLength(data,'utf8')>2*1024*1024)throw new OrchError('RANGE_TOO_LARGE','历史原件较大，请从保留的原账本备份核对')
  return {title,content:data}
}
function readItems(tx:ReadTx,kind:LegacyArchiveKind,offset:number):LegacyArchiveItems{
  let rows:LegacyArchiveItem[]
  if(kind==='plan')rows=tx.all<{id:string;input_json:string;created_at:string}>(`SELECT p.plan_id id,p.input_json,p.created_at FROM task_plans p WHERE ${pendingPlan} ORDER BY p.created_at DESC,p.plan_id LIMIT ? OFFSET ?`,[PAGE+1,offset]).map(({input_json,...row})=>({...row,title:goal(input_json)}))
  else if(kind==='draft')rows=tx.all<LegacyArchiveItem>(`SELECT w.workflow_id id,w.name title,CAST(d.revision AS TEXT) version,d.updated_at created_at FROM workflow_drafts d JOIN workflows w USING(workflow_id) WHERE ${openDraft} ORDER BY d.updated_at DESC,w.workflow_id LIMIT ? OFFSET ?`,[PAGE+1,offset])
  else rows=tx.all<LegacyArchiveItem>(`SELECT w.workflow_id id,w.name title,v.version,v.created_at FROM workflow_versions v JOIN workflows w USING(workflow_id) WHERE ${published} ORDER BY w.workflow_id,v.version LIMIT ? OFFSET ?`,[PAGE+1,offset])
  return {items:rows.slice(0,PAGE),next_offset:rows.length>PAGE?offset+PAGE:null}
}
function readItem(tx:ReadTx,kind:LegacyArchiveKind,id:string,version?:string):LegacyArchiveDetail{
  if(kind==='plan'){
    const row=tx.get<{input_json:string}>(`SELECT p.input_json FROM task_plans p WHERE p.plan_id=? AND ${pendingPlan}`,[id]);if(!row)throw missing()
    return content(goal(row.input_json),briefText(row.input_json))
  }
  if(!version)throw missing()
  if(kind==='draft'){
    const row=tx.get<{name:string;doc_json:string}>(`SELECT w.name,d.doc_json FROM workflow_drafts d JOIN workflows w USING(workflow_id) WHERE w.workflow_id=? AND CAST(d.revision AS TEXT)=? AND ${openDraft}`,[id,version]);if(!row)throw missing()
    return content(row.name,JSON.stringify(JSON.parse(row.doc_json),null,2))
  }
  const row=tx.get<{name:string;content_hash:string;doc_json:string|null;definition_json:string}>(`SELECT w.name,v.content_hash,v.doc_json,v.definition_json FROM workflow_versions v JOIN workflows w USING(workflow_id) WHERE w.workflow_id=? AND v.version=? AND ${published}`,[id,version]);if(!row)throw missing()
  return content(row.name,JSON.stringify({workflow_id:id,version,content_hash:row.content_hash,document:row.doc_json===null?null:JSON.parse(row.doc_json),definition:JSON.parse(row.definition_json)},null,2))
}
/** On-demand, authorized historical reading only. Activation notices name no
 * credentials. The current registry is checked again at every request, and
 * the immutable cutover stamp must still agree with the original ledger. */
export function readLegacyArchive(directory:string,authority:LocalProfileAuthority,master:string,registry:LocalRegistry,input:{ledgerId?:string;kind?:string;id?:string;version?:string;offset?:number}):LegacyArchiveSources|LegacyArchiveItems|LegacyArchiveDetail {
  const active=withAuthorizedProfileReader(directory,authority,master,(_db,ctx,secret)=>{
    const record=requireProfileActivation(ctx.tx,authority,secret)
    return {...record,archives:record.archives?.map(n=>n.workflow_id && (n.code==='WORKFLOW_ID_COLLISION'||n.code==='WORKFLOW_DEPENDENCY_ARCHIVED')
      && ctx.tx.get('SELECT 1 FROM local_equivalent_workflow_sources WHERE workflow_id=? AND source_scope=?',[n.workflow_id,n.ledger_id])
      ? {...n,code:'WORKFLOW_DUPLICATE' as const}:n)}
  })
  const groups=new Map<string,Map<string,number>>()
  for(const n of active.archives??[]){const codes=groups.get(n.ledger_id)??new Map<string,number>();codes.set(n.code,(codes.get(n.code)??0)+n.count);groups.set(n.ledger_id,codes)}
  const offset=input.offset??0
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new OrchError('PAYLOAD_SCHEMA_INVALID','历史迁移分页无效')
  const backups=new Map(active.backups.map(b=>[b.ledger_id,b]))
  function read<T>(ledgerId:string,fn:(tx:ReadTx,origin:LegacyArchiveSource['origin'])=>T):T{
    const expected=backups.get(ledgerId);if(!expected||!groups.has(ledgerId))throw missing()
    return getAuthorizedLedger(directory,ledgerId,master,registry,authority.human,(db,origin,state)=>withReadTxOnReader(db,ctx=>{
      if(db.epoch!==expected.epoch||ctx.as_of_seq!==expected.as_of_seq)throw new OrchError('STALE_GENERATION','历史账本在切换后发生变化')
      const result=fn(ctx.tx,{...publicOrigin(origin,state),read_only:true})
      if(sourceState(origin,registry,authority.human)!==state)throw new OrchError('FORBIDDEN','历史账本授权已变化')
      return result
    }))
  }
  if(input.ledgerId){
    const kind=input.kind;if(kind!=='plan'&&kind!=='draft'&&kind!=='publication')throw new OrchError('PAYLOAD_SCHEMA_INVALID','历史记录类型无效')
    if(input.id!==undefined&&(!input.id||input.id.length>256)||(input.version!==undefined&&(!input.version||input.version.length>64)))throw new OrchError('PAYLOAD_SCHEMA_INVALID','历史记录身份无效')
    return read(input.ledgerId,tx=>input.id?readItem(tx,kind,input.id,input.version):readItems(tx,kind,offset))
  }
  const items:LegacyArchiveSource[]=[];let unavailable=0
  for(const [id,codes] of groups){
    try{items.push(read(id,(_tx,origin)=>({origin,notices:[...codes].map(([code,count])=>({code,count}))})))}catch{unavailable++}
  }
  return {items:items.slice(offset,offset+PAGE),next_offset:items.length>offset+PAGE?offset+PAGE:null,unavailable}
}
