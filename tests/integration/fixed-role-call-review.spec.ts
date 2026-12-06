import {expect,it,vi} from 'vitest'
import {createRoleCallReviewer} from '../../src/executor/fixed-role-review.ts'
import type {RoleJob} from '../../src/executor/fixed-role-runtime.ts'
import type {NativeReviewReceipt} from '../../src/core/execution-permissions.ts'
const job={node_run_id:'node',attempt:1,action_generation:2} as RoleJob
it.each([true,false])('binds one human response to a single call, including denial (%s)',async allowed=>{
  const human=vi.fn(async()=>allowed),record=vi.fn(),recordHuman=vi.fn()
  let active=true
  const context={session:'child',instruction:'Read the approved material',signal:new AbortController().signal,
    live:()=>{if(!active)throw Error('revoked')}}
  const reviewer=createRoleCallReviewer({job,sourceSession:'source',record,recordHuman,
    policy:()=>({mode:'user',effect:'read',policy:{sideEffectPolicy:'pure'}}),brain:async()=>{throw Error('unexpected')},human})
  const call={stage:'review',callId:'one',tool:'bili_video',args:{id:1},host:'allow'}
  expect(await reviewer(call,context)).toBe(allowed)
  expect(human).toHaveBeenCalledTimes(1);expect(recordHuman).toHaveBeenCalledWith(expect.objectContaining({decision:allowed?'allow':'deny',source_session_id:'source'}))
  await expect(reviewer(call,context)).rejects.toThrow()
  const spend={...call,stage:'consume'}
  await expect(reviewer({...spend,args:{id:2}},context)).rejects.toThrow()
  await expect(reviewer(spend,{...context,session:'other'})).rejects.toThrow()
  if(allowed)expect(await reviewer(spend,context)).toBe(true)
  await expect(reviewer(spend,context)).rejects.toThrow()
  active=false;await expect(reviewer({...call,callId:'two'},context)).rejects.toThrow()
})
it('worker host rejection and revoked human approval cannot produce an executable ticket',async()=>{
  const receipts:NativeReviewReceipt[]=[];let live=true
  const context={session:'s',instruction:'read',signal:new AbortController().signal,live:()=>{if(!live)throw Error('revoked')}}
  const approve=createRoleCallReviewer({job,sourceSession:'mother',policy:()=>({mode:'brain',effect:'read',policy:{sideEffectPolicy:'pure'}}),
    record:r=>receipts.push(r),recordHuman:()=>{throw Error('unexpected')},brain:()=>{throw Error('unavailable')},human:async()=>{live=false;return true}})
  const call={stage:'review',callId:'worker-blocked',tool:'bili_video',args:{},host:'deny'}
  expect(await approve(call,context)).toBe(false);expect(receipts[0]).toMatchObject({decision:'deny',actor:'host'})
  await expect(approve({...call,callId:'needs-human',host:'ask'},context)).rejects.toThrow('revoked')
  live=true;await expect(approve({...call,callId:'needs-human',host:'ask',stage:'consume'},context)).rejects.toThrow()
})
