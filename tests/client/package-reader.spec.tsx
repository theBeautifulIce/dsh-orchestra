import {it,expect} from 'vitest'
import type { ResourcesApi } from '../../src/client/api/resources.ts'
import { readPackage } from '../../src/client/panel/package-index.ts'

function fixture(fault=''){
  let calls=0
  const api={
    getRun:async()=>({data:{run_id:'r',task_id:fault==='task'?'other':'t'},as_of_seq:40}),
    listRunArtifacts:async()=>{
      calls++
      const entry={run_id:fault==='run'?'other':'r',artifact_id:fault==='repeat'?'f':'f'+calls,sha256:'b'.repeat(64)}
      return {as_of_seq:fault==='snapshot'&&calls>1?41:40,data:{
        items:[entry],has_more:calls===1||fault==='loop',next_cursor:calls===1||fault==='loop'?'b':null,
      }}
    },
  } as unknown as ResourcesApi
  return {read:()=>readPackage(api,'t','r',new AbortController().signal),calls:()=>calls}
}

it('enumerates authorized package pages without treating a truncated index as complete',async()=>{
  const state=fixture()
  expect((await state.read()).files.map(a=>a.artifact_id)).toEqual(['f1','f2'])
  expect(state.calls()).toBe(2)
})
it.each(['task','run','repeat','snapshot','loop'])('refuses a stale or foreign package %s',async fault=>{
  const state=fixture(fault)
  await expect(state.read()).rejects.toThrow()
  if(fault==='task')expect(state.calls()).toBe(0)
})
