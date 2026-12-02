import { describe, expect, it, vi } from 'vitest'
import { sha256Hex } from '../../src/core/canonical.ts'
import { nativeHandoffMaterials, handoffMaterialDigest, readHandoffMaterials, assertHandoffMaterialRead } from '../../src/core/handoff-materials.ts'
import { describeChatError, isChatErrorReason } from '../../src/service/chat-error-display.ts'
import { OrchError } from '../../src/core/errors.ts'

// Frozen wire fixture from the official dsh-v0.2.2-rc.5 contract, not from
// Orchestra's parser. file-store.ts blob cf4c56edb10329daff8716f6ed9c8f65cc4c57b9
// emits AttachmentId(`sha256:${sha256}`); session/prompt persists that file ref.
const body='项目,金额\nA,125\nB,75'
const bytes=Buffer.from(body,'utf8')
const digest='f4f1030af9a681d45a8541dbe7c68c89e830a9fae945d55f507ce9c6d2b860f8'
const file={attachmentId:'sha256:'+digest,name:'inputs.csv',bytes:24}
const message={id:'native-source-message',role:'user',source:{kind:'user',rpcId:'native-request'},content:[
  {type:'text',text:'/orc 核对这份材料'}, {type:'file',attachment:file},
]}
const ref=nativeHandoffMaterials(message).refs[0]!
const signal=new AbortController().signal

it('accepts the official durable reference while keeping the bare digest separate',()=>{
  expect(bytes.byteLength).toBe(24)
  expect(sha256Hex(bytes)).toBe(digest)
  expect(nativeHandoffMaterials(message)).toMatchObject({unknown:0,refs:[{attachment_id:file.attachmentId,message_id:message.id,part:1,status:'readable_text'}]})
  expect(handoffMaterialDigest(ref.attachment_id)).toBe(digest)
})

it('passes the unmodified native reference to the host and verifies split UTF-8 bytes',async()=>{
  const seen: unknown[]=[]
  const items=await readHandoffMaterials([ref],async function*(native,receivedSignal){
    seen.push(native)
    expect(receivedSignal).toBe(signal)
    // A strict host rejects bare hashes; it never gets a filesystem path.
    expect(native).toEqual(file)
    yield bytes.subarray(0,2)
    yield bytes.subarray(2)
  },signal,()=>{})
  expect(seen).toEqual([file])
  expect(items).toEqual([{...ref,body}])
  expect(()=>assertHandoffMaterialRead([ref],items)).not.toThrow()
})

describe.each([digest,'SHA256:'+digest,'sha256:'+digest.toUpperCase(),'sha256:'+digest+'\r','sha512:'+digest,'../'+digest])('unsupported native reference %s',attachmentId=>{
  it('cannot fall back to a legacy ID or reach the reader',async()=>{
    const invalid={...ref,attachment_id:attachmentId}
    const reader=vi.fn(async function*(){yield bytes})
    const found=nativeHandoffMaterials({...message,content:[{type:'file',attachment:{...file,attachmentId}}]})
    expect(found).toEqual({refs:[],unknown:1})
    expect(()=>handoffMaterialDigest(attachmentId)).toThrow(OrchError)
    await expect(readHandoffMaterials([invalid],reader,signal,()=>{})).rejects.toMatchObject({details:{reason:'material_reference_invalid'}})
    expect(reader).not.toHaveBeenCalled()
  })
})

it.each([
  ['same-length replacement',Buffer.alloc(24)],
  ['truncated bytes',bytes.subarray(0,-1)],
  ['extra bytes',Buffer.concat([bytes,Buffer.from('!')])],
] as const)('rejects %s before any body is returned',async(_name,data)=>{
  await expect(readHandoffMaterials([ref],async function*(){yield data},signal,()=>{})).rejects.toMatchObject({details:{reason:'material_integrity_mismatch'}})
})

it('rechecks full metadata and content at the host-to-planner boundary',()=>{
  for(const item of [{...ref,body:body.replace('125','126')},{...ref,body,message_id:'other-session-message'},{...ref,body,attachment_id:'sha256:'+'0'.repeat(64)}])
    expect(()=>assertHandoffMaterialRead([ref],[item])).toThrow(OrchError)
})

it.each([
  ['ATTACHMENT_NOT_FOUND','material_original_missing'],
  ['ATTACHMENT_CORRUPT','material_integrity_mismatch'],
  ['INVALID_ATTACHMENT_REF','material_reference_invalid'],
  ['ATTACHMENT_READ_FAILED','material_read_failed'],
  ['ATTACHMENT_FILES_UNSUPPORTED','material_reader_unavailable'],
  ['ATTACHMENT_PROJECTION_UNSUPPORTED','material_unsupported_or_limit'],
  ['UNKNOWN_PRIVATE_HOST_CODE','material_read_failed'],
] as const)('preserves a bounded diagnosis for %s without exposing host paths',async(code,reason)=>{
  let failure: unknown
  try {
    await readHandoffMaterials([ref],async function*(){throw Object.assign(new Error('PRIVATE/path/token/material'),{code})},signal,()=>{})
  } catch(error){failure=error}
  expect(failure).toMatchObject({code:'CONFIRMATION_REQUIRED',details:{reason,fields:['materials']}})
  expect(String(failure)+JSON.stringify(failure)).not.toContain('PRIVATE')
  expect(isChatErrorReason(reason)).toBe(true)
  const display=describeChatError({state:'error',code:'CONFIRMATION_REQUIRED',retryable:false,reason},'start')
  expect(display.body).not.toContain('PRIVATE')
  expect(display.heading).not.toContain('没有可查询的任务回执')
})

it('keeps cancellation authoritative over a late native read failure',async()=>{
  const controller=new AbortController(),cancel=new Error('cancelled')
  await expect(readHandoffMaterials([ref],async function*(){
    controller.abort(cancel)
    throw Object.assign(new Error('PRIVATE'),{code:'ATTACHMENT_NOT_FOUND'})
  },controller.signal,()=>{})).rejects.toBe(cancel)
})
