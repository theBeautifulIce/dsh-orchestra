import { sha256Hex, canonicalJson } from './canonical.ts'
import { OrchError } from './errors.ts'

/** Native DSH file references, never a user/model-provided filesystem path. */
export type HandoffMaterialRef = { id: string; message_id: string; part: number; attachment_id: string; name: string; bytes: number; kind: 'file'|'image'; status: 'readable_text'|'unsupported' }
export type HandoffMaterial = HandoffMaterialRef & { body: string }
const object = (v: unknown): Record<string,unknown>|undefined => v && typeof v==='object' && !Array.isArray(v) ? v as Record<string,unknown> : undefined
export const MAX_HANDOFF_MATERIALS = 8
export const MAX_HANDOFF_MATERIAL_BYTES = 64 * 1024
const textExtensions = new Set(['txt','md','csv'])
const invalid = (message: string, reason = 'material_reference_invalid') => new OrchError('CONFIRMATION_REQUIRED',message,{reason,fields:['materials']})

type MaterialScope = {
  sources: readonly { message_id: string; text: string }[]
  constraints: readonly { kind: string; source_message_id?: string }[]
  handoff?: { command_message_id:string }
}

// An attached file authorizes the stated task. A missing model field cannot
// cancel a review boundary in the authenticated text. An acknowledgement
// such as “只确认收到材料” does not put the later explicit handoff on hold.
export function sourceRequiresMaterialReview(text: string): boolean {
  const reviewWindow = /(?:审批|批准|核准|确认|同意|授权)(?:(?:这份|本次|该)?(?:计划|方案|流程))?(?:之|以)?(?:前(?!后)|后(?!前))|(?:未获|未经|等待|等到|须经|需经)(?:我的?|本人|用户|人工|操作人)?(?:确认|同意|批准|审批|授权)|(?:先让我|先由我|让我先|待我|等我|由我)(?:再次)?(?:确认|核准|同意|批准|授权)(?!收到)|(?:先|需要|必须)(?:人工)?(?:确认|审阅|批准)(?:这份|本次|该)?(?:计划|方案)/u
  const reviewWindowEn = /\b(?:until|unless|without|before|after|once|only if)\b[^.!?\n]{0,75}\b(?:approv\w*|confirm\w*|authori[sz]\w*|consent)\b|\b(?:requires?|needs?|await(?:ing)?|wait(?:ing)? for|pending)\s+(?:(?:my|user|operator|explicit|human)\s+)*(?:approval|confirmation|consent|authori[sz]ation)\b/iu
  return reviewWindow.test(text) || reviewWindowEn.test(text)
}

const startWork = /^(?:请\s*)?(?:开始做吧|开始执行|按上述要求开始|开始工作|start(?: the task)?|go ahead)[。.!！]?$/iu
const acknowledgement = /^(?:现在|本轮|此时)?(?:只|仅)(?:需)?确认收到(?:附件|材料|原件)$/u
const waitForCommand = /^(?:等待|等到|等)我(?:再次|明确)?(?:发送|发出|输入)\s*\/orc(?:\s*命令)?$/iu
const stagedLimit = /^(?:暂不|不)(?:计算|执行|交办|启动任务|创建任务)$/u
const workspaceRestriction = /^(?:不(?:读取?|访问)工作区(?:其他|其它)?文件|不(?:创建|写入)工作区文件|不调用外部工具|不联网)$/u
// Only affirmative operations and data nouns. No free-form suffix, conditions,
// quoted examples or unknown words can become a grant. Other tasks can still
// plan with metadata and use their existing content-bound approval for execution.
const materialNoun = '(?:该|这份)?(?:原始材料|输入材料|附件|材料|原件|表格)'
const dataSubject = '(?:审批记录|报销单在审批前后的金额|(?:A[、与和]B(?:两项)?)?(?:金额(?:合计)?|合计)|记录数|总额)'
const deliver = '(?:并交付(?:一行)?(?:结果|报告)?)?'
const sourceOperation = new RegExp('^(?:请)?(?:只根据|根据|依据|按照|按)' + materialNoun + '(?:核对|计算|统计|汇总|整理)(?:' + dataSubject + ')?' + deliver + '$','u')
const materialOperation = new RegExp('^(?:请)?(?:核对|统计|计算|汇总|整理)' + materialNoun + '(?:(?:里|中)(?:的)?' + dataSubject + ')?' + deliver + '$','u')
const explicitPlanningRead = new RegExp('^(?:我)?允许主脑在规划时读取' + materialNoun + '(?:的?(?:正文|内容))?$','u')
const calculation = /^(?:请)?计算[（(]?\d+(?:\.\d+)?(?:[+\-−×÷*/][（(]?\d+(?:\.\d+)?[）)]?)+[）)]?$/u
const deliveryClause = /^(?:只在|在)聊天中交付(?:一行)?(?:结果|报告)$/u
const materialDeclaration = /^(?:附件)?原始材料是(?:本次|后续)任务唯一输入材料$/u
const ordinaryEnglish = /^(?:please\s+)?(?:summari[sz]e|check|total|calculate)\s+(?:the\s+)?(?:amounts?|total|approval register|records?)\s+(?:in|from)\s+(?:the\s+)?(?:attachment|file)$/iu
const columnSummary = /^(?:请)?(?:统计|核对|汇总)(?:这份)?(?:附件|材料|表格)(?:中|里)(?:的)?(?:「[^「」\n]{1,80}」|“[^“”\n]{1,80}”)(?:列|字段|一栏)(?:的)?(?:总额|金额|合计|记录数)?$/u

function supportsEarlyRead(text: string, name: unknown, released: boolean): boolean {
  let instruction = text.trim()
  if (released && /^(?:稍后|后续)(?:使用|核对)(?:这份|该)?原始材料[。.]?$/u.test(instruction)) return true
  // Substitute only an exact, host-bound file name, never an arbitrary region
  // of a source message. Other names remain usable as metadata.
  if (typeof name === 'string' && /^[a-z0-9_-][a-z0-9_.-]{0,100}\.(?:csv|txt|md)$/iu.test(name))
    instruction = instruction.replaceAll(name,'原始材料')
  const clauses = instruction.split(/[。；;，,！!?？\n]|\.(?!\d)/u).map(clause=>clause.trim()).filter(Boolean)
  if (released && waitForCommand.test(clauses.at(-1) ?? '')) {
    const start = clauses.findIndex(clause=>acknowledgement.test(clause))
    if (start >= 0 && clauses.slice(start+1,-1).every(clause=>clause.split('、').every(part=>stagedLimit.test(part.trim())))) clauses.splice(start)
  }
  let hasOperation = false
  for (const raw of clauses) {
    const clause = raw.replace(/\s+/gu,'').replace(/^后续任务目标[：:]/u,'')
    if (ordinaryEnglish.test(raw) || columnSummary.test(clause) || sourceOperation.test(clause) ||
      materialOperation.test(clause) || explicitPlanningRead.test(clause) || calculation.test(clause) || clause==='核对交付') {
      hasOperation = true
      continue
    }
    if (!materialDeclaration.test(clause) && !deliveryClause.test(clause) &&
      !clause.split('、').every(part=>workspaceRestriction.test(part))) return false
  }
  return hasOperation
}

export function mayShowPlanningMaterial(contract: MaterialScope | undefined, sourceMessageId: unknown, name?: unknown): boolean {
  if (!contract || typeof sourceMessageId !== 'string' || !contract.sources.some(source=>source.message_id===sourceMessageId) ||
    contract.constraints.some(constraint=>constraint.kind==='approval_before')) return false
  const command = contract.sources.find(source=>source.message_id===contract.handoff?.command_message_id)
  const released = command !== undefined && command.message_id !== sourceMessageId && startWork.test(command.text.trim())
  return contract.sources.every(source=>released && source===command ||
    supportsEarlyRead(source.text,name,released && source.message_id===sourceMessageId))
}

/** DSH's durable file ID is a protocol reference, distinct from a bare content
 * digest. Keep the full reference for the host reader and extract only its
 * digest for byte verification, planning pins and evidence fields. */
export function handoffMaterialDigest(attachmentId: string): string {
  const digest = /^sha256:([a-f0-9]{64})$/u.exec(attachmentId)?.[1]
  if (!digest) throw invalid('材料引用不符合当前宿主的原生文件协议')
  return digest
}

export function nativeHandoffMaterials(value: unknown): {refs:HandoffMaterialRef[]; unknown:number} {
  const msg=object(value), source=object(msg?.source)
  if (!msg || msg.role!=='user' || typeof msg.id!=='string' || !msg.id || msg.id.length>128 || source?.kind!=='user' || source.principal!==undefined || typeof source.rpcId!=='string' || !source.rpcId || !Array.isArray(msg.content)) return {refs:[],unknown:0}
  const refs:HandoffMaterialRef[]=[]; let unknown=0
  for (const [part,raw] of msg.content.entries()) {
    const block=object(raw), attachment=object(block?.attachment)
    if(block?.type==='text')continue
    if ((block?.type!=='file'&&block?.type!=='image') || !attachment || typeof attachment.attachmentId!=='string' || !/^sha256:[a-f0-9]{64}$/u.test(attachment.attachmentId) || typeof attachment.bytes!=='number' || !Number.isSafeInteger(attachment.bytes) || attachment.bytes<1) {unknown++;continue}
    const name=typeof attachment.name==='string'?attachment.name:'image'
    if(!name || name.length>120 || /[/\\\x00-\x1f]/u.test(name)){unknown++;continue}
    const base: Omit<HandoffMaterialRef,'id'|'status'>={message_id:msg.id,part,attachment_id:attachment.attachmentId,name,bytes:attachment.bytes,kind:block.type}
    const readable=block.type==='file' && attachment.bytes<=MAX_HANDOFF_MATERIAL_BYTES && name.includes('.') && textExtensions.has(name.split('.').at(-1)!.toLowerCase())
    refs.push({...base,id:sha256Hex(canonicalJson(base)),status:readable?'readable_text':'unsupported'})
  }
  return {refs,unknown}
}

/** Never silently drop a current attachment or substitute a model path. Historical
 * selection may name only a member of the frozen, same-session inventory. */
export function selectHandoffMaterials(currentId:string, refs:readonly HandoffMaterialRef[], selected:readonly string[], omitted:number, unknown:number, sourceIds:readonly string[]=[]): HandoffMaterialRef[] {
  if(new Set(selected).size!==selected.length || selected.some(id=>!refs.some(ref=>ref.id===id)))throw invalid('交接引用了未登记的来源材料')
  if(omitted || unknown)throw invalid('本次会话材料清单不完整，不能确认主脑所需材料；请在现有会话明确并重新提供所需材料后交办','material_inventory_incomplete')
  const chosen=refs.filter(ref=>ref.message_id===currentId||selected.includes(ref.id)||sourceIds.includes(ref.message_id))
  if(chosen.length>MAX_HANDOFF_MATERIALS || chosen.reduce((n,r)=>n+r.bytes,0)>MAX_HANDOFF_MATERIAL_BYTES || chosen.some(ref=>ref.status!=='readable_text'))throw invalid('本次所需材料超出已支持的 UTF-8 文本读取范围，尚未交给主脑；请核对材料或提供可读取的文本','material_unsupported_or_limit')
  if(new Set(chosen.map(r=>r.name)).size!==chosen.length)throw invalid('存在同名材料，无法在当前计划授权中无歧义地区分版本','material_name_conflict')
  return chosen
}

type Reader = (ref:{attachmentId:string;name:string;bytes:number},signal:AbortSignal)=>AsyncIterable<Uint8Array>
export async function readHandoffMaterials(refs:readonly HandoffMaterialRef[],reader:Reader|undefined,signal:AbortSignal,current:()=>void):Promise<HandoffMaterial[]> {
  if(!refs.length)return []
  if(refs.length>MAX_HANDOFF_MATERIALS||refs.reduce((total,ref)=>total+ref.bytes,0)>MAX_HANDOFF_MATERIAL_BYTES)
    throw invalid('本次材料总量超过已支持的读取范围','material_unsupported_or_limit')
  if(!reader)throw invalid('当前宿主未提供已验证的原生材料读取能力','material_reader_unavailable')
  const result:HandoffMaterial[]=[]
  for(const ref of refs){
    current();signal.throwIfAborted()
    const digest=handoffMaterialDigest(ref.attachment_id)
    if(ref.status!=='readable_text'||ref.kind!=='file'||ref.bytes>MAX_HANDOFF_MATERIAL_BYTES)throw invalid('所需材料类型尚不能安全读取','material_unsupported_or_limit')
    const chunks:Buffer[]=[];let size=0
    try {
      for await(const chunk of reader({attachmentId:ref.attachment_id,name:ref.name,bytes:ref.bytes},signal)){
        current();signal.throwIfAborted();size+=chunk.byteLength
        if(size>ref.bytes)throw invalid('材料字节数与原始引用不一致','material_integrity_mismatch')
        chunks.push(Buffer.from(chunk))
      }
      current();signal.throwIfAborted()
      const data=Buffer.concat(chunks)
      if(size!==ref.bytes||sha256Hex(data)!==digest)throw invalid('材料内容与冻结版本不一致','material_integrity_mismatch')
      // BOM and invalid UTF-8 may make the persisted digest differ. Require an exact round trip.
      const body=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data)
      if(!body||body.includes('\0')||!Buffer.from(body,'utf8').equals(data))throw invalid('材料不是完整可核验的 UTF-8 文本','material_unsupported_or_limit')
      result.push({...ref,body})
    } catch(error){
      signal.throwIfAborted();current();if(error instanceof OrchError)throw error
      // Only bounded official codes reach public diagnostics; paths, raw host
      // messages and material bodies stay out of session/ledger error feedback.
      const code=object(error)?.code
      if(code==='ATTACHMENT_NOT_FOUND')throw invalid('来源材料原件已不可用；任务尚未启动','material_original_missing')
      if(code==='ATTACHMENT_CORRUPT')throw invalid('宿主原件未通过完整性校验；任务尚未启动','material_integrity_mismatch')
      if(code==='INVALID_ATTACHMENT_REF')throw invalid('宿主拒绝了原生文件引用；任务尚未启动')
      if(code==='ATTACHMENT_FILES_UNSUPPORTED')throw invalid('当前宿主不支持原生文件读取；任务尚未启动','material_reader_unavailable')
      if(code==='ATTACHMENT_PROJECTION_UNSUPPORTED')throw invalid('当前宿主无法读取这种材料；任务尚未启动','material_unsupported_or_limit')
      throw invalid('无法读取或核验来源材料；任务尚未启动','material_read_failed')
    }
  }
  return result
}

/** Verify the trusted reader's complete response before any model sees bytes. */
export function assertHandoffMaterialRead(refs:readonly HandoffMaterialRef[],items:readonly HandoffMaterial[]):void {
  if(items.length!==refs.length||items.some((item,i)=>{const {body,...metadata}=item;return typeof body!=='string'||canonicalJson(metadata)!==canonicalJson(refs[i])||Buffer.byteLength(body,'utf8')!==item.bytes||sha256Hex(body)!==handoffMaterialDigest(item.attachment_id)||body.includes('\0')}))throw invalid('来源材料读取结果与冻结清单不一致','material_integrity_mismatch')
}
