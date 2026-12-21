import { sha256Hex, canonicalJson } from './canonical.ts'
import { OrchError } from './errors.ts'
import { nativeHandoffMaterials, type HandoffMaterialRef } from './handoff-materials.ts'
import type { PlanningTimeoutDiagnostic } from './diagnostic-fields.ts'
import { taskCommandInput } from './task-command.ts'
import { withholdsTaskLaunch } from './source-instructions.ts'

export { safeOrcFields, safeOrcIssueCodes, orcIssueFields } from './diagnostic-fields.ts'
export type OrcFailurePhase = 'command_parse'|'command_check'|'replay'|'input'|'snapshot'|'profile'|'service'|'journal'|'handoff'|'workflow'|'proposal'|'approval'|'launch'|'record_started'
export type OrcFailure = { request_key: string; phase: OrcFailurePhase; code: string; validation_fields: string[];
  reason?: string; planning_issue?: string; validation_codes?: string[]; planning_timeout?: PlanningTimeoutDiagnostic; run_state: 'not_started'|'check_receipt'; persistence: 'journal'|'session_only'|'write_failed';
  ledger_persistence?: 'recorded'|'not_recorded'|'write_failed' }
export function orcRunState(phase: OrcFailurePhase): OrcFailure['run_state'] {
  // A failed replay, historical intake lookup, or launch is not proof that no run exists.
  return phase === 'replay' || phase === 'profile' || phase === 'approval' || phase === 'launch' || phase === 'record_started' ? 'check_receipt' : 'not_started'
}

/** Only /orc plus task text is a current entry. Historical --new/--plan
 * syntax is decoded solely so its exact old receipt can be found. It cannot
 * authorize a fresh task. */
export type OrcCommand = { body: string; context: boolean; planOnly: boolean; legacyOptions?: true }

export function parseOrcCommand(text: string): OrcCommand | undefined {
  const input = taskCommandInput(text)
  if (!input) return
  if (input.invalid) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '请核对任务命令的分隔符', { reason: 'orc_separator_invalid' })
  let body = input.body, context = true, planOnly = false
  const seen = new Set<string>()
  while (body.startsWith('--')) {
    const flag = body.split(/\s/u, 1)[0]!
    if (flag === '--') { seen.add(flag); body = body.slice(2).trimStart(); break }
    if (seen.has(flag) || (flag !== '--new' && flag !== '--plan'))
      throw new OrchError('PAYLOAD_SCHEMA_INVALID', '任务交办只需 /orc 和任务内容',{reason:'orc_flag_invalid',fields:['flags']})
    seen.add(flag)
    if (flag === '--new') context = false
    else planOnly = true
    body = body.slice(flag.length).trimStart()
  }
  return { body: body.trim(), context, planOnly, ...(seen.size && {legacyOptions:true as const}) }
}

export type HandoffMessage = { message_id: string; role: 'user' | 'assistant'; text: string }
type UserTextSuffix = { count: number; sha256: string }
type MaterialSourceTextProof = {
  message_id: string
  text_sha256: string | null
  following_user_text: UserTextSuffix
}
export type HandoffSnapshot = { protocol: 'orc-handoff-v1'; current: HandoffMessage; context: HandoffMessage[];
  panel_answer?: {message_id:string;text:string};
  omitted: number; nonText: number; plan_only: boolean; snapshot_sha256: string; previous_user_message_id?: string;
  materials?: HandoffMaterialRef[]; materials_omitted?: number; current_materials_unknown?: number;
  material_source_texts?: MaterialSourceTextProof[] }
export type HandoffReference = HandoffMessage & { sha256: string }
export type CommandHandoff = { protocol: 'orc-handoff-v1'; command_message_id: string; snapshot_sha256: string;
  panel_answer?: {message_id:string;sha256:string};
  proposed_brief: string; references: HandoffReference[]; omitted: number; non_text: number; adopted_message_id?: string;
  task_title?: { name:string; source_message_id:string; quote:string } }

export function adoptsPreviousInstruction(text: string): boolean {
  return /^(?:(?:请\s*)?(?:按|按照|根据)\s*(?:上一条|上条)\s*(?:消息|要求|指令)\s*(?:办|办理|执行|处理|来做)|(?:please\s+)?(?:follow|carry out)\s+(?:my|the)\s+(?:previous|last)\s+(?:instruction|request|message))[。.!！]?$/iu.test(text.trim())
}

/** Only the authenticated current command and its explicitly adopted user
 * instruction can impose this hard launch restriction. No model reply can lift it. */
export function sourceRequiresPlanOnly(snapshot: HandoffSnapshot): boolean {
  if (snapshot.plan_only || withholdsTaskLaunch(snapshot.current.text)) return true
  if (!snapshot.previous_user_message_id || !adoptsPreviousInstruction(snapshot.current.text)) return false
  const adopted = snapshot.context.find(message => message.role === 'user' && message.message_id === snapshot.previous_user_message_id)
  return !!adopted && withholdsTaskLaunch(adopted.text)
}
// Freeze a bounded same-session history. The transport retrieves relevant
// originals in bounded pages before the final handoff model call.
const MAX_CONTEXT_MESSAGES = 128
const MAX_CONTEXT_BYTES = 96000
export const HANDOFF_WIRE_BYTES = 28000
export const HANDOFF_MAX_PAGES = 4
export const HANDOFF_MAX_REFERENCES = 16
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
function authenticMessage(value: unknown, role: 'user' | 'assistant'): HandoffMessage | undefined {
  const msg = object(value), source = object(msg?.source)
  if (!msg || msg.role !== role || typeof msg.id !== 'string' || msg.id.length < 1 || msg.id.length > 128 || !Array.isArray(msg.content)) return
  if (role === 'user' && (source?.kind !== 'user' || source.principal !== undefined || typeof source.rpcId !== 'string' || !source.rpcId)) return
  if (role === 'assistant' && source?.kind !== 'model') return
  const text = msg.content.flatMap(p => { const block=object(p); return block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [] }).join('\n')
  return {message_id: msg.id, role, text}
}

const emptyUserTextSuffix: UserTextSuffix = { count: 0, sha256: sha256Hex('orc-material-user-text-suffix-v1') }
function prependUserText(suffix: UserTextSuffix, messageId: string, textSha256: string): UserTextSuffix {
  return { count: suffix.count+1, sha256: sha256Hex(canonicalJson([messageId,textSha256,suffix.sha256])) }
}

function materialSourceTextProofs(current: HandoffMessage, originals: readonly HandoffMessage[], materials: readonly HandoffMaterialRef[]): MaterialSourceTextProof[] {
  const remaining = new Set(materials.map(ref=>ref.message_id))
  const proofs: MaterialSourceTextProof[] = []
  let suffix = emptyUserTextSuffix
  if (remaining.delete(current.message_id)) {
    proofs.push({message_id:current.message_id,text_sha256:current.text.trim()?sha256Hex(current.text):null,following_user_text:suffix})
  }
  // Scan the unbounded side of the text window once, storing one fixed-size
  // suffix proof per retained material source and no extra message bodies.
  for (let index=originals.length-1; index>=0 && remaining.size; index--) {
    const source = originals[index]!
    if (source.role!=='user') continue
    const textSha256 = source.text.trim()?sha256Hex(source.text):null
    if (remaining.delete(source.message_id)) {
      proofs.push({message_id:source.message_id,text_sha256:textSha256,following_user_text:suffix})
    }
    if (textSha256!==null) suffix = prependUserText(suffix,source.message_id,textSha256)
  }
  return proofs
}

/** Only durable text from the same native session, never plugin notices, tool
 * calls/results, hidden reasoning or another source. Freeze before the model
 * call, and cut before the exact current command if it already exists. */
export function captureOrcHandoff(events: readonly unknown[], currentId: string, command: OrcCommand, laterIds: readonly string[] = [], currentMessage?: unknown): HandoffSnapshot {
  if (command.legacyOptions) throw new OrchError('PAYLOAD_SCHEMA_INVALID','旧命令选项只用于已登记回执核对，请直接使用 /orc 交办',{reason:'orc_flag_invalid',fields:['flags']})
  const current: HandoffMessage = {message_id:currentId, role:'user', text:command.body}
  const originals: HandoffMessage[] = []; let nonText=0, textCount=0
  let previousUserId: string | undefined
  const inventory=new Map<string,HandoffMaterialRef>(); let missingMaterials=0, currentUnknown=0
  const addMaterials=(message:unknown,current=false)=>{
    const found=nativeHandoffMaterials(message)
    if(current)currentUnknown+=found.unknown
    else missingMaterials+=found.unknown
    for(const ref of found.refs){
      const key=ref.message_id+':'+ref.part
      const prior=inventory.get(key)
      if(prior&&prior.id!==ref.id)throw new OrchError('PAYLOAD_SCHEMA_INVALID','来源材料引用发生冲突',{reason:'orc_snapshot_conflict',fields:['materials']})
      inventory.set(key,ref)
    }
  }
  const seen = new Map<string,HandoffMessage>()
  if (command.context) for (const raw of events) {
    const event=object(raw), data=object(event?.data)
    const role=event?.type==='user/message'?'user':event?.type==='assistant/message'?'assistant':undefined
    if (!role || !data) continue
    const message=role==='user'?data:object(data.message)
    const parsed=authenticMessage(message,role)
    if (!parsed) continue
    if (role === 'user') {
      if (parsed.message_id===currentId) {if(!currentMessage)addMaterials(message,true);break}
      if (laterIds.includes(parsed.message_id)) break
      addMaterials(message)
    }
    const previous=seen.get(parsed.message_id)
    if(previous){
      if(previous.role!==parsed.role||previous.text!==parsed.text)throw new OrchError('PAYLOAD_SCHEMA_INVALID','来源会话存在内容冲突的消息身份，无法安全交接',{reason:'orc_snapshot_conflict',fields:['context','message_id']})
      continue
    }
    seen.set(parsed.message_id,parsed)
    if (role === 'user') {
      // A material-only message is still the user's previous turn, even when
      // it cannot supply an instruction or be selected as a text reference.
      previousUserId = parsed.message_id
      if (Array.isArray(message?.content) && message.content.some(part => object(part)?.type !== 'text')) nonText++
    }
    // Earlier commands remain historical evidence: a new command never
    // resumes their runs or inherits their approval. Blank user turns are
    // retained here so attachment-only sources have an exact suffix anchor.
    if (parsed.text.trim()) textCount++
    else if (role !== 'user') continue
    originals.push(parsed)
  }
  // Keep complete originals; oversize messages are counted as omitted, not
  // cut into misleading quotes or allowed to hide all earlier messages.
  const selected:HandoffMessage[]=[]; let bytes=0
  for (let index=originals.length-1; index>=0; index--) {
    const m = originals[index]!
    if (!m.text.trim()) continue
    const size=Buffer.byteLength(JSON.stringify(m),'utf8')
    if(m.text.length>8000||size>HANDOFF_WIRE_BYTES-12000)continue
    if(selected.length>=MAX_CONTEXT_MESSAGES||bytes+size>MAX_CONTEXT_BYTES) break
    selected.push(m); bytes+=size
  }
  selected.reverse()
  if(currentMessage){addMaterials(currentMessage,true)}
  const allMaterials=[...inventory.values()]
  const materials=allMaterials.filter(m=>m.message_id===currentId).concat(allMaterials.filter(m=>m.message_id!==currentId).slice(-32))
  // Bound metadata independently of the textual history. Missing current items cannot be dropped.
  if(materials.filter(m=>m.message_id===currentId).length>8)throw new OrchError('RANGE_TOO_LARGE','本次附件超过可交接数量上限',{reason:'handoff_context_unresolved',fields:['materials']})
  const base={protocol:'orc-handoff-v1' as const,current,context:selected,omitted:textCount-selected.length,nonText:nonText+(materials.some(m=>m.message_id===currentId)||currentUnknown?1:0),plan_only:command.planOnly,
    ...(previousUserId && adoptsPreviousInstruction(current.text) && {previous_user_message_id:previousUserId}),
    ...(materials.length&&{materials,material_source_texts:materialSourceTextProofs(current,originals,materials)}), ...(missingMaterials+allMaterials.length-materials.length>0&&{materials_omitted:missingMaterials+allMaterials.length-materials.length}),...(currentUnknown&&{current_materials_unknown:currentUnknown})}
  return {...base,snapshot_sha256:sha256Hex(canonicalJson(base))}
}

export function resolveHandoffReferences(snapshot:HandoffSnapshot, ids:readonly string[]):HandoffReference[] {
  const valid=new Map(snapshot.context.map(m=>[m.message_id,m]))
  if (new Set(ids).size!==ids.length||ids.some(id=>!valid.has(id)))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','上下文交接引用了不属于本次来源会话快照的消息',{reason:'handoff_reference_invalid',fields:['source_message_ids']})
  const selected=new Set(ids)
  return snapshot.context.filter(m=>selected.has(m.message_id)).map(m=>({...m,sha256:sha256Hex(m.text)}))
}

/** The current authenticated message is inserted by the host exactly once. A
 * redundant single current ID is harmless; duplicate and foreign IDs remain errors. */
export function resolveFinalHandoffReferences(snapshot:HandoffSnapshot, ids:readonly string[]):HandoffReference[] {
  if(new Set(ids).size!==ids.length)throw new OrchError('PAYLOAD_SCHEMA_INVALID','上下文交接引用编号重复',{reason:'handoff_reference_invalid',fields:['source_message_ids']})
  return resolveHandoffReferences(snapshot,ids.filter(id=>id!==snapshot.current.message_id))
}

/** The compiler supplies references in frozen event order, excluding the
 * current command. An attachment-only source has no selectable text anchor,
 * so compare its proof against the last N selected authenticated user texts. */
export function hasCompleteMaterialSourceContext(snapshot: HandoffSnapshot, materials: readonly HandoffMaterialRef[], references: readonly HandoffReference[]): boolean {
  const historical = new Set(materials.map(ref=>ref.message_id))
  historical.delete(snapshot.current.message_id)
  if (!historical.size) return true

  const proofs = new Map(snapshot.material_source_texts?.map(proof=>[proof.message_id,proof]))
  const selected = new Map<string,{sha256:string;followingCount:number}>()
  const suffixes = [emptyUserTextSuffix]
  let suffix = emptyUserTextSuffix
  for (let index=references.length-1; index>=0; index--) {
    const ref = references[index]!
    if (ref.role!=='user') continue
    selected.set(ref.message_id,{sha256:ref.sha256,followingCount:suffix.count})
    suffix = prependUserText(suffix,ref.message_id,ref.sha256)
    suffixes.push(suffix)
  }
  for (const id of historical) {
    const proof = proofs.get(id)
    if (!proof?.following_user_text) return false
    const count = proof.following_user_text.count
    if (!Number.isSafeInteger(count) || count<0) return false
    const actual = suffixes[count]
    if (!actual || actual.sha256!==proof.following_user_text.sha256) return false
    const source = selected.get(id)
    if (proof.text_sha256===null ? source!==undefined : !source || source.sha256!==proof.text_sha256 || source.followingCount!==count)
      return false
  }
  return true
}

/** The model-proposed brief is a *separate* plan source, not authenticated user
 * text. Only a content-bound human approval can make its plan executable. */
export function handoffPlanningSources(contract:{sources:readonly {message_id:string;text:string}[];handoff?:CommandHandoff}) {
  if(!contract.handoff||(!contract.handoff.panel_answer&&!contract.handoff.references.length&&!contract.handoff.omitted&&!contract.handoff.non_text))return contract.sources
  return [...contract.sources,{message_id:'handoff:'+sha256Hex(contract.handoff.command_message_id),text:'交接提案（仅供计划确认，不构成额外授权）：\n'+contract.handoff.proposed_brief}]
}

/** The JSON transport itself is bounded at 32 KiB. Keep margin for the
 * current request and counters, so a selected page never exceeds that cap. */
export function handoffContextPages(snapshot:HandoffSnapshot):HandoffMessage[][] {
  const pages:HandoffMessage[][]=[]
  let page:HandoffMessage[]=[]
  const limit=HANDOFF_WIRE_BYTES-Buffer.byteLength(JSON.stringify({...snapshot,context:[]}),'utf8')
  if(limit<1000)throw new OrchError('PAYLOAD_SCHEMA_INVALID','本次交办文字过长，无法安全交接',{reason:'handoff_context_limit',fields:['context']})
  for(const m of snapshot.context){
    if(Buffer.byteLength(JSON.stringify([m]),'utf8')>limit)continue
    if(Buffer.byteLength(JSON.stringify([...page,m]),'utf8')>limit){pages.push(page);page=[]}
    page.push(m)
  }
  if(page.length)pages.push(page)
  return pages.slice(-HANDOFF_MAX_PAGES)
}
/** Selection returns only IDs, never invented quotes or authority. The final
 * compiler uses the immutable original snapshot hash, and counts every omitted
 * message, including those not covered by the bounded scan. */
export function selectHandoffPage(snapshot:HandoffSnapshot,page:readonly HandoffMessage[],raw:unknown):string[]{
  const obj=object(raw),ids=obj?.source_message_ids
  if(!obj||Object.keys(obj).length!==1||!Array.isArray(ids)||ids.length>HANDOFF_MAX_REFERENCES||ids.some(x=>typeof x!=='string'))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','历史检索必须只返回有效消息编号',{reason:'handoff_reference_invalid',fields:['source_message_ids']})
  const values=ids as string[],allowed=new Set(page.map(m=>m.message_id))
  if(new Set(values).size!==values.length||values.some(id=>!allowed.has(id)))
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','历史检索引用了本页以外的消息',{reason:'handoff_reference_invalid',fields:['source_message_ids']})
  resolveHandoffReferences(snapshot,values)
  return values
}
export function narrowHandoffSnapshot(snapshot:HandoffSnapshot,ids:readonly string[]):HandoffSnapshot{
  const references=resolveHandoffReferences(snapshot,ids)
  const next={...snapshot,context:references.map(({sha256:_,...m})=>m),omitted:snapshot.omitted+snapshot.context.length-references.length}
  if(references.length>HANDOFF_MAX_REFERENCES||Buffer.byteLength(JSON.stringify(next),'utf8')>HANDOFF_WIRE_BYTES)
    throw new OrchError('PAYLOAD_SCHEMA_INVALID','本次历史交接涉及过多原文，请明确本次相关的需求或材料后重新 /orc',{reason:'handoff_context_limit'})
  return next
}
/** Use the existing exact current-message ID as an explicit current-only
 * source selection, not as new permission. A missing/partial selection, any
 * inaccessible history or non-text material retains the prior review rule. */
export function handoffOmittedCount(snapshot:HandoffSnapshot,ids:readonly string[],brief:string,referenceCount:number):number {
  const onlyCurrent=ids.length===1&&ids[0]===snapshot.current.message_id&&brief===snapshot.current.text
    &&referenceCount===0&&snapshot.omitted===0&&snapshot.nonText===0
  return onlyCurrent?0:snapshot.omitted+snapshot.context.length-referenceCount
}
export function requiresHandoffReview(handoff:CommandHandoff|undefined):boolean{
  return Boolean(handoff&&(handoff.panel_answer||handoff.references.length||handoff.omitted||handoff.non_text))
}
