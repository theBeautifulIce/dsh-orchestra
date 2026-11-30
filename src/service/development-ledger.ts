import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { classifyDevelopmentCheck, DEV_PREFIX, developmentRule, developmentReceiptName, isDigest, isGitId, repairableCheckFailure, type DevelopmentRule } from '../core/development-contract.ts'
import { chainIsIntact, readChain, readChainHead } from '../infra/db/ledger.ts'
import type { ReadTx } from './queries/read-tx.ts'

export const DEV_RECEIPT_EVENT='development.receipt'
export const DEV_OPEN_EVENT='development.opened'
export const DEV_REPAIR_EVENT='development.repair_required'
export const DEV_BLOCKED_EVENT='development.blocked'
export type DevBinding={node_run_id:string;attempt:number;action_generation:number;executor_session_id:string}
export type DevNode=Omit<DevBinding,'executor_session_id'> & {executor_session_id:string|null;run_id:string;node_id:string;status:string;replacement_node_run_id:string|null}
export type ArtifactRef={artifact_id:string;sha256:string;file_name:string;size_bytes:number}
export type InputRef={node_id:string;node_run_id:string;attempt:number;receipt_artifact_id:string;receipt_sha256:string;patch_artifact_id:string;patch_sha256:string}
export type DevelopmentReceipt=DevBinding & {
  version:1;run_id:string;node_id:string;plan_id:string;plan_hash:string;rule:DevelopmentRule;
  outcome:'passed'|'failed';tree?:string;candidate?:string;files:string[];patch?:ArtifactRef;logs?:ArtifactRef;
  repair_rounds?:number;inputs:InputRef[];checks:Array<{id:string;command_sha256:string;exit_code:number|null;signal:string|null;timed_out:boolean;truncated:boolean;unchanged:boolean;stdout_sha256:string;stderr_sha256:string}>;reason?:string
}
export type DevelopmentPlan={plan_id:string;content_hash:string;rules:Map<string,DevelopmentRule>}
/** Only immutable launched plan rows are considered. The host separately revalidates the complete plan hash. */
export function readDevelopmentPlan(tx:Pick<ReadTx,'get'>,runId:string):DevelopmentPlan|null {
  const row=tx.get<{plan_id:string;content_hash:string;input_json:string;proposal_json:string;quality_json:string;contract_version:number;workflow_hash:string;workflow_id:string;workflow_version:string}>(`SELECT p.plan_id,p.content_hash,p.input_json,p.proposal_json,p.quality_json,p.contract_version,p.workflow_hash,r.workflow_id,CAST(r.workflow_version AS TEXT) AS workflow_version FROM task_plans p JOIN start_run_operations o ON o.operation_id=p.launch_operation_id JOIN runs r ON r.run_id=o.run_id AND r.task_id=o.task_id WHERE r.run_id=? AND p.workflow_hash=r.workflow_definition_hash`,[runId])
  if(!row||!row.workflow_id?.startsWith(DEV_PREFIX))return null
  const brief=JSON.parse(row.input_json),proposal=JSON.parse(row.proposal_json) as {workflow_id:string;workflow_version:string;deliverables?:Array<{node_id:string;acceptance?:Record<string,unknown>}>},quality=JSON.parse(row.quality_json)
  if(row.contract_version!==2||brief?.workflow_id!==row.workflow_id||quality?.ready!==true||proposal.workflow_id!==row.workflow_id||proposal.workflow_version!==row.workflow_version
    ||sha256Hex(canonicalJson({schema:row.contract_version,brief,proposal,quality,workflow_hash:row.workflow_hash}))!==row.content_hash)throw new Error('研发计划绑定不完整')
  const rules=new Map<string,DevelopmentRule>()
  for(const d of proposal.deliverables??[]){const a=d.acceptance;if(a?.development===undefined)continue;const rule=developmentRule(a.development)
    if(!rule||rule.checks.some(({command_sha256,...c})=>sha256Hex(canonicalJson(c))!==command_sha256)||a.kind!=='artifact'||a.file_name!==developmentReceiptName(rule.role)||rules.has(d.node_id))throw new Error('研发验收契约损坏')
    rules.set(d.node_id,rule)
  }
  const verifiers=[...rules.entries()].filter(([,r])=>r.role==='verify'),editors=[...rules.entries()].filter(([,r])=>r.role==='edit').map(([id])=>id).sort()
  if(verifiers.length!==1||!editors.length||[...rules.values()].some(r=>r.profile_sha256!==verifiers[0]![1].profile_sha256||r.base!==verifiers[0]![1].base||r.execution_environment!==verifiers[0]![1].execution_environment||canonicalJson(r.edit_nodes)!==canonicalJson(editors)))throw new Error('研发计划角色绑定不一致')
  if(verifiers[0]![1].repair_files?.some(path=>!editors.some(id=>rules.get(id)!.files.includes(path))))throw new Error('研发修复范围超出编辑授权')
  return {plan_id:row.plan_id,content_hash:row.content_hash,rules}
}
/** Ordinary file revision cannot represent immutable, attempt-bound host evidence.
 * Missing/corrupt approved contracts must not be mistaken for ordinary nodes. */
export function developmentFileReworkKind(tx:Pick<ReadTx,'get'>,runId:string,nodeRunId:string):'ordinary'|'managed'|'unverified'{
  const run=tx.get<{workflow_id:string|null}>('SELECT workflow_id FROM runs WHERE run_id=?',[runId])
  if(!run?.workflow_id?.startsWith(DEV_PREFIX))return 'ordinary'
  try{
    const node=tx.get<{node_id:string}>('SELECT node_id FROM node_runs WHERE run_id=? AND node_run_id=?',[runId,nodeRunId])
    const plan=readDevelopmentPlan(tx,runId)
    return !node||!plan?'unverified':plan.rules.has(node.node_id)?'managed':'ordinary'
  }catch{return 'unverified'}
}
export function currentDevelopmentNode(tx:Pick<ReadTx,'get'>,runId:string,nodeId:string):DevNode|undefined {
  return tx.get<DevNode>(`SELECT node_run_id,run_id,node_id,attempt,action_generation,executor_session_id,status,replacement_node_run_id FROM node_runs WHERE run_id=? AND node_id=? AND replacement_node_run_id IS NULL ORDER BY attempt DESC,seq DESC,node_run_id DESC LIMIT 1`,[runId,nodeId])
}
export function artifactBytes(tx:Pick<ReadTx,'get'>,runId:string,nodeRunId:string,ref:ArtifactRef,now:string):Buffer|null{
  if(!ref||typeof ref.artifact_id!=='string'||typeof ref.file_name!=='string'||!isDigest(ref.sha256)||!Number.isSafeInteger(ref.size_bytes)||ref.size_bytes<1||ref.size_bytes>8*1024*1024)return null
  const row=tx.get<{bytes:Uint8Array;sha256:string;retain_until:string|null}>(`SELECT c.bytes,a.sha256,a.retain_until FROM artifacts a JOIN artifact_contents c USING(artifact_id) WHERE a.run_id=? AND c.node_run_id=? AND a.artifact_id=? AND c.file_name=?`,[runId,nodeRunId,ref.artifact_id,ref.file_name])
  if(!row||row.sha256!==ref.sha256||row.bytes.byteLength!==ref.size_bytes||row.retain_until!==null&&!(Date.parse(row.retain_until)>Date.parse(now)))return null
  const bytes=Buffer.from(row.bytes);return sha256Hex(bytes)===ref.sha256?bytes:null
}
/** Only references explicitly attested by this attempt's intact chain. A generic
 * artifact row (even with matching filename) never authorizes self-evidence. */
export function developmentEvidenceRefs(tx:ReadTx,secret:string,node:DevNode,plan:DevelopmentPlan):ArtifactRef[]{
  const rule=plan.rules.get(node.node_id),current=currentDevelopmentNode(tx,node.run_id,node.node_id)
  if(!rule||!secret||!node.executor_session_id||!current||current.node_run_id!==node.node_run_id||current.attempt!==node.attempt||current.action_generation!==node.action_generation||current.executor_session_id!==node.executor_session_id)return []
  const chain=readChain(tx,node.node_run_id)
  if(!chainIsIntact(secret,chain,readChainHead(tx,node.node_run_id),true))return []
  const bound=(p:Record<string,unknown>)=>p.run_id===node.run_id&&p.node_id===node.node_id&&p.node_run_id===node.node_run_id&&p.attempt===node.attempt&&p.action_generation===node.action_generation&&p.executor_session_id===node.executor_session_id&&p.plan_id===plan.plan_id&&p.plan_hash===plan.content_hash
  try{
  const refs=new Map<string,ArtifactRef>()
  const add=(ref:ArtifactRef|undefined)=>{if(ref&&typeof ref.artifact_id==='string'&&isDigest(ref.sha256)&&typeof ref.file_name==='string'&&Number.isSafeInteger(ref.size_bytes)&&ref.size_bytes>0&&ref.size_bytes<=8*1024*1024)refs.set(ref.artifact_id,ref)}
  for(const e of chain){
    if(e.type!==DEV_REPAIR_EVENT&&e.type!==DEV_RECEIPT_EVENT)continue
    const p=JSON.parse(e.payload)
    if(e.type===DEV_REPAIR_EVENT&&bound(p)&&p.profile_sha256===rule.profile_sha256&&p.base===rule.base&&rule.role==='verify'){add(p.patch);add(p.logs)}
    if(e.type===DEV_RECEIPT_EVENT&&p.receipt&&bound(p.receipt)&&canonicalJson(p.receipt.rule)===canonicalJson(rule)){add(p.ref);add(p.receipt.patch);add(p.receipt.logs)}
  }
  return [...refs.values()]
  }catch{return []}
}
/** Offset is in UTF-16 code units of the displayed decoded text. The raw
 * artifact digest is always verified first; log streams are decoded for display. */
export function readDevelopmentEvidence(tx:ReadTx,secret:string,node:DevNode,plan:DevelopmentPlan,now:string,request:{artifact_id:string;sha256:string;offset:number;check_id?:string;stream?:'stdout'|'stderr'}){
  const ref=developmentEvidenceRefs(tx,secret,node,plan).find(r=>r.artifact_id===request.artifact_id&&r.sha256===request.sha256)
  if(!ref)return null
  const bytes=artifactBytes(tx,node.run_id,node.node_run_id,ref,now);if(!bytes)return null
  let text:string
  if(request.check_id!==undefined||request.stream!==undefined){
    if(!request.check_id||!request.stream||!ref.file_name.endsWith('-checks.json'))return null
    let rows: Array<{id:string;stdout:string;stderr:string}>
    try{rows=JSON.parse(bytes.toString('utf8'))}catch{return null}
    const row=Array.isArray(rows)&&rows.find(x=>x&&x.id===request.check_id)
    if(!row||typeof row[request.stream]!=='string')return null
    text=Buffer.from(row[request.stream],'base64').toString('utf8')
  }else text=bytes.toString('utf8')
  if(!Number.isSafeInteger(request.offset)||request.offset<0||request.offset>text.length)return null
  let end=Math.min(text.length,request.offset+8192)
  if(end<text.length&&/[\uD800-\uDBFF]/u.test(text[end-1]??''))end--
  return {...ref,offset:request.offset,text:text.slice(request.offset,end),next_offset:end<text.length?end:null,check_id:request.check_id??null,stream:request.stream??null}
}
type ReceiptCheck=DevelopmentReceipt['checks'][number]
function validCheckLogs(tx:ReadTx,node:DevNode,ref:ArtifactRef,checks:ReceiptCheck[],now:string){
  const bytes=artifactBytes(tx,node.run_id,node.node_run_id,ref,now)
  if(!bytes)return false
  const logs=JSON.parse(bytes.toString('utf8')) as Array<{id:string;stdout:string;stderr:string}>
  return Array.isArray(logs)&&logs.length===checks.length&&logs.every((l,i)=>l.id===checks[i]!.id&&typeof l.stdout==='string'&&typeof l.stderr==='string'&&sha256Hex(Buffer.from(l.stdout,'base64'))===checks[i]!.stdout_sha256&&sha256Hex(Buffer.from(l.stderr,'base64'))===checks[i]!.stderr_sha256)
}
function validRepairHistory(tx:ReadTx,node:DevNode,plan:DevelopmentPlan,r:DevelopmentReceipt,rule:DevelopmentRule,chain:ReturnType<typeof readChain>,now:string){
  const scoped=chain.filter(e=>[DEV_OPEN_EVENT,DEV_REPAIR_EVENT,'development.file_written'].includes(e.type)).map(e=>({seq:e.seq,type:e.type,p:JSON.parse(e.payload)})).filter(e=>e.p?.attempt===node.attempt&&e.p?.action_generation===node.action_generation)
  const rounds=scoped.filter(e=>e.type===DEV_REPAIR_EVENT)
  const open=scoped.find(e=>e.type===DEV_OPEN_EVENT)?.seq
  const final=chain.find(e=>e.type===DEV_RECEIPT_EVENT&&JSON.parse(e.payload).receipt?.attempt===node.attempt&&JSON.parse(e.payload).receipt?.action_generation===node.action_generation)?.seq
  if(rule.execution_environment!=='trusted-local-test')return rounds.length===0&&r.repair_rounds===undefined
  if(!Number.isSafeInteger(r.repair_rounds)||r.repair_rounds!==rounds.length||rounds.length>(rule.max_repair_rounds??0))return false
  if(open===undefined||final===undefined||open>=final)return false
  const trees=new Set<string>([r.tree!]),candidates=new Set<string>([r.candidate!])
  for(const [i,event] of rounds.entries()){
    const x=event.p,next=rounds[i+1]?.seq??final
    if(event.seq<=open||event.seq>=next||next>final)return false
    const writes=scoped.filter(e=>e.type==='development.file_written'&&e.seq>event.seq&&e.seq<next)
    if(!writes.some(e=>e.p.replayed===false)||writes.some(e=>e.p.repair_round!==i+1||e.p.previous_candidate!==x.candidate||e.p.plan_hash!==plan.content_hash||e.p.executor_session_id!==r.executor_session_id||!rule.repair_files?.includes(e.p.path)||!r.files.includes(e.p.path)))return false
    if(x.round!==i||x.run_id!==node.run_id||x.node_id!==node.node_id||x.node_run_id!==node.node_run_id||x.executor_session_id!==r.executor_session_id||x.plan_id!==plan.plan_id||x.plan_hash!==plan.content_hash||x.profile_sha256!==rule.profile_sha256||x.base!==rule.base
      ||!isGitId(x.candidate)||!isGitId(x.tree)||trees.has(x.tree)||candidates.has(x.candidate)||canonicalJson(x.inputs)!==canonicalJson(r.inputs)||canonicalJson([...x.files].sort())!==canonicalJson([...r.files].sort())
      ||!Array.isArray(x.checks)||x.checks.length>rule.checks.length||x.checks.some((c:ReceiptCheck,j:number)=>c.id!==rule.checks[j]?.id||c.command_sha256!==rule.checks[j]?.command_sha256||!isDigest(c.stdout_sha256)||!isDigest(c.stderr_sha256))||!repairableCheckFailure(x.checks)
      ||x.patch?.file_name!==`orchestra-dev-round-${i}.patch`||x.logs?.file_name!==`orchestra-dev-round-${i}-checks.json`||!artifactBytes(tx,node.run_id,node.node_run_id,x.patch,now)||!validCheckLogs(tx,node,x.logs,x.checks,now))return false
    trees.add(x.tree);candidates.add(x.candidate)
  }
  return true
}
export function readDevelopmentReceipt(tx:ReadTx,secret:string,node:DevNode,plan:DevelopmentPlan,now:string):{receipt:DevelopmentReceipt;ref:ArtifactRef;patch:Buffer|null}|null {
  const rule=plan.rules.get(node.node_id);if(!rule||!secret)return null
  try{
    const chain=readChain(tx,node.node_run_id);if(!chainIsIntact(secret,chain,readChainHead(tx,node.node_run_id),true))return null
    const events=chain.filter(e=>e.type===DEV_RECEIPT_EVENT).map(e=>JSON.parse(e.payload) as {receipt:DevelopmentReceipt;ref:ArtifactRef}).filter(e=>e.receipt.attempt===node.attempt&&e.receipt.action_generation===node.action_generation)
    if(events.length!==1)return null
    const {receipt:r,ref}=events[0]!
    if(!chain.some(e=>{if(e.type!==DEV_OPEN_EVENT)return false;const p=JSON.parse(e.payload);return p.attempt===node.attempt&&p.action_generation===node.action_generation&&p.executor_session_id===r.executor_session_id&&p.plan_hash===plan.content_hash}))return null
    if(r.version!==1||r.run_id!==node.run_id||r.node_id!==node.node_id||r.node_run_id!==node.node_run_id||r.plan_id!==plan.plan_id||r.plan_hash!==plan.content_hash
      ||typeof r.executor_session_id!=='string'||!r.executor_session_id||node.executor_session_id!==null&&r.executor_session_id!==node.executor_session_id
      ||canonicalJson(r.rule)!==canonicalJson(rule)||!['passed','failed'].includes(r.outcome)||ref.file_name!==developmentReceiptName(rule.role))return null
    const body=artifactBytes(tx,node.run_id,node.node_run_id,ref,now)
    if(!body||body.toString('utf8')!==canonicalJson(r))return null
    const patch=r.patch?artifactBytes(tx,node.run_id,node.node_run_id,r.patch,now):null
    if(r.outcome==='passed'){
      if(!patch||!isGitId(r.tree)||!Array.isArray(r.files)||!r.files.length||new Set(r.files).size!==r.files.length)return null
      if(rule.role==='edit'&&(r.patch?.file_name!=='orchestra-dev.patch'||!r.files.every(f=>rule.files.includes(f))||r.inputs.length||r.checks.length))return null
      if(rule.role==='verify'){
        if(r.patch?.file_name!=='orchestra-dev-candidate.patch'||!isGitId(r.candidate)||!r.logs||r.logs.file_name!=='orchestra-dev-checks.json'||!artifactBytes(tx,node.run_id,node.node_run_id,r.logs,now)
          ||r.checks.length!==rule.checks.length||r.checks.some((c,i)=>c.id!==rule.checks[i]!.id||c.command_sha256!==rule.checks[i]!.command_sha256||classifyDevelopmentCheck(c)!=='passed'||!isDigest(c.command_sha256)||!isDigest(c.stdout_sha256)||!isDigest(c.stderr_sha256)))return null
        // Verify exact bytes, every intermediate failed round, and the final
        // candidate independently of the model's report.
        if(!validCheckLogs(tx,node,r.logs,r.checks,now)||!validRepairHistory(tx,node,plan,r,rule,chain,now))return null
      }
    }
    return {receipt:r,ref,patch}
  }catch{return null}
}
export function inputDevelopmentReceipts(tx:ReadTx,secret:string,runId:string,plan:DevelopmentPlan,rule:DevelopmentRule,now:string){
  const inputs:Array<InputRef & {files:string[];patch:Buffer}>=[]
  for(const nodeId of rule.edit_nodes){
    const node=currentDevelopmentNode(tx,runId,nodeId),edit=plan.rules.get(nodeId)
    if(!node||node.status!=='done'||edit?.role!=='edit'||edit.profile_sha256!==rule.profile_sha256||edit.base!==rule.base)return null
    const found=readDevelopmentReceipt(tx,secret,node,plan,now)
    if(!found||found.receipt.outcome!=='passed'||!found.patch||!found.receipt.patch)return null
    inputs.push({node_id:nodeId,node_run_id:node.node_run_id,attempt:node.attempt,receipt_artifact_id:found.ref.artifact_id,receipt_sha256:found.ref.sha256,patch_artifact_id:found.receipt.patch.artifact_id,patch_sha256:found.receipt.patch.sha256,files:found.receipt.files,patch:found.patch})
  }
  return inputs
}
export function boundDevelopmentInputs(tx:Pick<ReadTx,'get'>,consumer:string,inputs:readonly InputRef[]):boolean{
  return inputs.every(i=>[[i.patch_artifact_id,i.patch_sha256],[i.receipt_artifact_id,i.receipt_sha256]].every(([id,hash])=>!!tx.get('SELECT 1 FROM artifact_consumptions WHERE consumer_node_run_id=? AND upstream_node_run_id=? AND artifact_id=? AND artifact_hash=?',[consumer,i.node_run_id,id,hash])))
}
export function validDevelopmentResult(tx:ReadTx,secret:string,node:DevNode,plan:DevelopmentPlan,now:string){
  const found=readDevelopmentReceipt(tx,secret,node,plan,now)
  if(!found)return null
  if(found.receipt.outcome==='failed'){
    const r=found.receipt,rule=r.rule
    // A generic failed seal (exception, lost authority, missing logs, timeout or
    // drift) is NOT proof of a deterministic test failure. It remains blocked.
    if(rule.role!=='verify'||!found.patch||r.patch?.file_name!=='orchestra-dev-candidate.patch'||!isGitId(r.tree)||!isGitId(r.candidate)
      ||!r.logs||r.logs.file_name!=='orchestra-dev-checks.json'||!Array.isArray(r.files)||!r.files.length||new Set(r.files).size!==r.files.length
      ||!Array.isArray(r.checks)||r.checks.length>rule.checks.length||!repairableCheckFailure(r.checks)
      ||r.checks.some((c,i)=>c.id!==rule.checks[i]?.id||c.command_sha256!==rule.checks[i]?.command_sha256||!isDigest(c.stdout_sha256)||!isDigest(c.stderr_sha256)))return null
    try{if(!validCheckLogs(tx,node,r.logs,r.checks,now)||!validRepairHistory(tx,node,plan,r,rule,readChain(tx,node.node_run_id),now))return null}catch{return null}
  }
  if(found.receipt.rule.role==='verify'){
    const inputs=inputDevelopmentReceipts(tx,secret,node.run_id,plan,found.receipt.rule,now)
    if(!inputs||!boundDevelopmentInputs(tx,node.node_run_id,inputs)||canonicalJson([...new Set(inputs.flatMap(i=>i.files))].sort())!==canonicalJson([...found.receipt.files].sort())||canonicalJson(inputs.map(({files:_files,patch:_patch,...ref})=>ref))!==canonicalJson(found.receipt.inputs))return null
  }
  return found
}
/** Independent service-side done gate: no report, generic artifact or successful unrelated tool can stand in for a development receipt. */
export function developmentCompletionAllowed(tx:ReadTx,secret:string,row:{run_id:string;node_id:string;node_run_id:string;node_type:string},now:string):boolean{
  if(row.node_type!=='agent')return true
  const run=tx.get<{workflow_id:string|null}>('SELECT workflow_id FROM runs WHERE run_id=?',[row.run_id])
  if(!run?.workflow_id?.startsWith(DEV_PREFIX))return true
  try{
    const plan=readDevelopmentPlan(tx,row.run_id)
    if(!plan?.rules.size)return false
    const rule=plan.rules.get(row.node_id);if(!rule)return true
    const node=currentDevelopmentNode(tx,row.run_id,row.node_id)
    return !!node&&node.node_run_id===row.node_run_id&&validDevelopmentResult(tx,secret,node,plan,now)?.receipt.outcome==='passed'
  }catch{return false}
}

/** A durable, exact-attempt result is the only source of managed completion.
 * This helper does not grant permission to transition state or prove host stop. */
export function developmentHostReport(tx:ReadTx,secret:string,b:DevBinding,now:string){
  try{
    const identity=tx.get<{run_id:string;node_id:string}>('SELECT run_id,node_id FROM node_runs WHERE node_run_id=?',[b.node_run_id])
    if(!identity)return null
    const node=currentDevelopmentNode(tx,identity.run_id,identity.node_id),plan=readDevelopmentPlan(tx,identity.run_id)
    if(!node||!plan||node.node_run_id!==b.node_run_id||node.attempt!==b.attempt||node.action_generation!==b.action_generation||node.executor_session_id!==b.executor_session_id)return null
    const found=validDevelopmentResult(tx,secret,node,plan,now)
    if(!found)return null
    const r=found.receipt,ok=r.outcome==='passed'
    return {status:ok?'done' as const:'failed' as const,output:{
      completion:ok?{outcome:'completed' as const}:{outcome:'failed' as const,reason:'固定候选检查失败（'+r.checks.at(-1)?.id+'）',next_action:'查看已封存日志；如需继续，批准新的研发尝试。',missing:[]},
      summary:ok?(r.rule.role==='edit'?'宿主已封存代码修改':'宿主已封存通过的固定候选及全部检查'):'宿主已封存真实检查失败',
      development_receipt_sha256:found.ref.sha256,development_artifact_id:found.ref.artifact_id,repair_rounds:r.repair_rounds??0,evidence_trace:[]
    }}
  }catch{return null}
}
