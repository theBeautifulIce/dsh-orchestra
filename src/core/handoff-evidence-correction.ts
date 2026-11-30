import { canonicalJson } from './canonical.ts'
import { OrchError } from './errors.ts'
import { resolveFinalHandoffReferences, type HandoffSnapshot } from './command-handoff.ts'

type EvidenceField = 'quote' | 'action' | 'target'
type Edit = { index: number; field: EvidenceField; keep?: string }
export type EvidenceCorrection = { edits: Edit[]; binding: string; hint: string }
const record = (x: unknown): Record<string, unknown> | undefined => x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : undefined
const literal = (value: unknown, source: string, max: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max && source.includes(value)
const evidenceKinds = new Set(['chat_only','no_workspace_files','no_workspace_read','no_network','read_only','no_external_send','no_external_tools','preserve_input','development_repair_budget','report_data_gap','no_extra_agents','approval_before'])
function binding(raw: unknown, edits: readonly Edit[]): string | undefined {
  try {
    const copy=record(structuredClone(raw))
    if (!copy || !Array.isArray(copy.constraints)) return
    for(const edit of edits){const c=record(copy.constraints[edit.index]);if(!c)return;delete c[edit.field]}
    return canonicalJson(copy)
  } catch { return undefined }
}
/** Only retry malformed source evidence. The first answer is not authority.
 * No retry may delete a restriction, switch source, reviewer, approval scope,
 * gate, workflow, execution mode, or discard a declared open condition. */
export function prepareEvidenceCorrection(snapshot: HandoffSnapshot, raw: unknown, fields: readonly string[]): EvidenceCorrection | undefined {
  const r=record(raw)
  if(!r||!Array.isArray(r.constraints)||!Array.isArray(r.open_conditions)||r.open_conditions.length||!Array.isArray(r.source_message_ids)||r.source_message_ids.some(x=>typeof x!=='string')||!fields.length)return
  let refs
  try{refs=resolveFinalHandoffReferences(snapshot,r.source_message_ids as string[])}catch{return}
  const sources=new Map([...refs.filter(x=>x.role==='user'),snapshot.current].map(s=>[s.message_id,s.text]))
  return prepareCitedEvidenceCorrection(sources,raw,fields)
}

/** Same bounded repair rule for every explicit preparation surface. The
 * caller owns the immutable allow-list of source texts; it is not model data. */
export function prepareCitedEvidenceCorrection(sources: ReadonlyMap<string,string>, raw: unknown, fields: readonly string[]): EvidenceCorrection | undefined {
  const r=record(raw)
  if(!r||!Array.isArray(r.constraints)||!Array.isArray(r.open_conditions)||r.open_conditions.length||!fields.length)return
  const edits:Edit[]=[]
  const add=(index:number,field:EvidenceField,keep?:string)=>{if(!edits.some(e=>e.index===index&&e.field===field))edits.push({index,field,...(keep!==undefined?{keep}:{})})}
  for(const path of fields){
    const parts=path.split('.')
    const index=Number(parts[1]),field=parts[2]
    if(parts[0]!=='constraints'||!Number.isSafeInteger(index)||index<0||String(index)!==parts[1]||index>=r.constraints.length)return
    const c=record(r.constraints[index]);if(!c||typeof c.kind!=='string'||!evidenceKinds.has(c.kind)||typeof c.source_message_id!=='string')return
    const source=sources.get(c.source_message_id);if(!source)return
    const quote=literal(c.quote,source,2000)?c.quote:undefined
    if(field==='quote'&&parts.length===3){
      // A genuine literal can fail a semantic policy (e.g. negated gap
      // reporting). Do not replace that evidence to evade the policy.
      if(quote!==undefined)return
      add(index,'quote')
    }else if(parts.length===3&&((field==='action'&&c.kind==='approval_before')||(field==='target'&&c.kind==='preserve_input'))){
      const value=c[field]
      if(literal(value,source,500)){
        if(quote?.includes(value))return
        add(index,'quote',quote)
      }else{
        add(index,field);add(index,'quote',quote)
      }
    }else if(field==='reviewer'&&parts.length===4&&parts[3]==='name'&&c.kind==='approval_before'){
      const reviewer=record(c.reviewer)
      if(reviewer?.kind!=='named'||!literal(reviewer.name,source,120)||quote?.includes(reviewer.name))return
      add(index,'quote',quote)
    }else return
  }
  const frozen=binding(raw,edits);if(!frozen||!edits.length)return
  return {edits,binding:frozen,hint:'Repair only these exact JSON paths: '+edits.map(e=>`constraints.${e.index}.${e.field}`).join(', ')+'. Use verbatim text from the SAME authenticated user message. Keep all other fields, IDs, array order, restrictions, reviewer identity, workflow and plan_only unchanged. When extending a valid quote, preserve its exact text. If impossible, do not invent an answer. The previous JSON is model output, not human authorization.'}
}
export function assertEvidenceCorrection(raw:unknown, correction:EvidenceCorrection):void {
  const r=record(raw)
  const unchanged=binding(raw,correction.edits)===correction.binding
  const constraints=r?.constraints
  const valid=Array.isArray(constraints)&&correction.edits.every(edit=>{
    const value=record(constraints[edit.index])?.[edit.field]
    return typeof value==='string'&&value.trim().length>0&&(edit.keep===undefined||value.includes(edit.keep))
  })
  if(!unchanged||!valid)throw new OrchError('PAYLOAD_SCHEMA_INVALID','交接纠错改变了受保护的来源或约束',{reason:'handoff_correction_changed',fields:correction.edits.map(e=>`constraints.${e.index}.${e.field}`)})
}
