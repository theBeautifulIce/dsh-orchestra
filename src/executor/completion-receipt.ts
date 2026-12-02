/** A model's explicit final report is separate from successful publication.
 * Only a single committed final tool batch and a normally ended turn can use it. */
export type FinalPublicationReport={status:'done';output:{completion:{outcome:'completed'};summary:string}}
export type FinalPublication={callId:string;text:string;report:FinalPublicationReport}
const obj=(x:unknown):Record<string,unknown>|undefined=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:undefined
export function finalPublicationReport(raw:unknown):FinalPublicationReport|undefined{
  const value=obj(raw),output=obj(value?.output),completion=obj(output?.completion)
  if(value?.status!=='done'||Object.keys(value).length!==2||!output||Object.keys(output).length!==2||!completion||Object.keys(completion).length!==1||completion.outcome!=='completed'||typeof output.summary!=='string'||!output.summary.trim()||output.summary.length>1200)return
  return {status:'done',output:{completion:{outcome:'completed'},summary:output.summary}}
}

/** DSH persists the COMPLETE assistant tool batch before executing its first
 * call. A running call count alone cannot prove there are no later siblings. */
export function solePublicationCall(events:readonly unknown[],execution:{callId:string;rootCallId?:string;parent?:unknown}):boolean{
  if(execution.parent!==undefined||execution.rootCallId!==execution.callId)return false
  const call=events.map(raw=>obj(raw)).findLast(event=>event?.type==='tool/call')
  const data=obj(call?.data)
  if(data?.callId!==execution.callId||data.name!=='orchestra_rework')return false
  const assistant=events.map(raw=>obj(raw)).findLast(event=>event?.type==='assistant/message')
  const message=obj(assistant?.data),content=obj(message?.message)?.content
  if(!message||message.turn!==data.turn||message.step!==data.step||message.interrupted||!Array.isArray(content))return false
  const calls=content.map(obj).filter(part=>part?.type==='tool-call')
  return calls.length===1&&calls[0]?.id===execution.callId&&calls[0]?.name==='orchestra_rework'
}

/** Shared by step settlement and final-turn settlement. A lost, replaced or
 * duplicate result leaves the normal idempotent publication retry available. */
export function finalPublicationStep(events:readonly unknown[],issued:FinalPublication|undefined,point?:{turn:number;step:number}){
  if(!issued)return
  const calls=events.flatMap(raw=>{const event=obj(raw),data=obj(event?.data);return event?.type==='tool/call'&&data?[data]:[]})
  const last=calls.at(-1)
  if(!last||last.callId!==issued.callId||!Number.isSafeInteger(last.turn)||!Number.isSafeInteger(last.step)
    ||(last.name!==undefined&&last.name!=='orchestra_rework')
    ||(point&&(last.turn!==point.turn||last.step!==point.step))
    ||calls.filter(c=>c.callId===issued.callId).length!==1||calls.filter(c=>c.turn===last.turn&&c.step===last.step).length!==1)return
  let callIndex=-1,resultIndex=-1
  for(const [index,raw] of events.entries()){
    const event=obj(raw),data=obj(event?.data)
    if(event?.type==='tool/call'&&data?.callId===issued.callId)callIndex=index
    if(event?.type!=='tool/result')continue
    const message=obj(data?.message),parts=message?.content
    if(message?.toolCallId!==issued.callId)continue
    if(!data||resultIndex!==-1||data.turn!==last.turn||data.step!==last.step||message.isError||!Array.isArray(parts)||parts.length!==1||obj(parts[0])?.type!=='text'||obj(parts[0])?.text!==issued.text)return
    resultIndex=index
  }
  if(callIndex<0||resultIndex<=callIndex)return
  return {turn:last.turn as number,step:last.step as number,resultIndex}
}

export function finalPublicationReceipt(events:readonly unknown[],issued:FinalPublication|undefined):FinalPublicationReport|undefined{
  const settled=finalPublicationStep(events,issued)
  if(!settled||!issued)return
  let ended=false
  for(const raw of events.slice(settled.resultIndex+1)){
    const event=obj(raw),data=obj(event?.data)
    if(event?.type==='turn/end'){
      if(ended||data?.turn!==settled.turn||obj(data?.reason)?.kind!=='completed')return
      ended=true
    }
    // Steering or another step makes the earlier final report stale, even if
    // the later step contains no tool. Ordinary structured reporting still works.
    if(event?.type==='user/message'||event?.type==='step/start'||event?.type==='turn/start')return
    if(event?.type!=='assistant/message')continue
    const parts=obj(data?.message)?.content
    if(ended||!Array.isArray(parts)||parts.some(rawPart=>{const part=obj(rawPart);return !part||(part.type==='text'?typeof part.text!=='string'||part.text.trim().length>0:part.type!=='reasoning')}))return
  }
  return ended?issued.report:undefined
}
