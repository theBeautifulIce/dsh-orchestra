import { basename, isAbsolute, relative, sep } from 'node:path'
import { z } from 'zod'
import { sha256Hex } from '../core/canonical.ts'

type Trace={call_id:string;tool:string;started:boolean;succeeded:boolean}
export type LocalReadProof=Readonly<{name:string;sha256:string;callId:string}>
// The host's read preview can show every line number while hiding the tail
// of an individual line. Its per-line limit is configurable. Reject the
// marker even if it happens to be a literal part of the source document.
const complete = { truncated:z.literal(false).optional() }
const readLine=z.object({
  ...complete, number:z.number().int().positive(),
  text:z.string().max(65536).refine(s=>!/\.\.\. \(line truncated to \d+ chars\)\s*$/u.test(s)),
})
const readResult=z.object({type:z.literal('tool/result'),data:z.object({
  message:z.object({role:z.literal('tool'),toolCallId:z.string().min(1),isError:z.literal(false)}),
  meta:z.object({...complete,path:z.string().min(1),offset:z.literal(1),totalLines:z.number().int().positive().max(540),
    lines:z.array(readLine).max(540)}),
})})

// Only the bridge supplies this argument. Require a completed read in this
// attempt and the corresponding full native result, never a model assertion.
export function exportReadProof(trace:readonly Trace[],events:readonly unknown[],root:string|undefined):LocalReadProof|undefined {
  const reads=trace.filter(t=>t.tool==='read'&&t.started&&t.succeeded)
  if(!root||!isAbsolute(root)||reads.length!==1)return
  const callId=reads[0]!.call_id
  if(trace.filter(t=>t.call_id===callId).length!==1)return
  let proof:LocalReadProof|undefined
  for(const raw of events){
    if((raw as {type?:string}|null)?.type!=='tool/result')continue
    const event=readResult.safeParse(raw)
    if(!event.success||event.data.data.message.toolCallId!==callId)continue
    const {path,lines,totalLines}=event.data.data.meta
    const name=relative(root,path)
    if(proof||!isAbsolute(path)||isAbsolute(name)||name.includes(sep)||name!==basename(path)
      ||!/\.txt$/iu.test(name)||totalLines!==lines.length||lines.some((line,i)=>line.number!==i+1))return
    proof={name,callId,sha256:sha256Hex(lines.map(line=>line.text).join('\n'))}
  }
  return proof
}
