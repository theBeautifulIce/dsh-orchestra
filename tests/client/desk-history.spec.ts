import { expect, it } from 'vitest'
import type { ResourcesApi } from '../../src/client/api/resources.ts'
import { readDeskHistory } from '../../src/client/panel/desk-history.ts'
import type { DeskScope } from '../../src/client/panel/desk-scope.ts'

const fixture=(mode='valid')=>{
  const calls:string[]=[]
  const scope={items:['a','b'].map(ledger_id=>({row:{origin:{ledger_id},task_id:'t',task:{current_run_id:'now'}}}))} as DeskScope
  const source=(id:string)=>({
    async listRuns({cursor}:{cursor?:string}){
      calls.push('list')
      return {data:{items:cursor?[{task_id:mode==='wrong'?'other':'t',run_id:'old'}]:[{task_id:'t',run_id:'now'}],next_cursor:!cursor||mode==='repeat'?'x':null}}
    },
    async runUsage({run_id,brain_page}:{run_id:string;brain_page:number}){
      calls.push(id+':'+run_id)
      const items=Array.from({length:5},(_,i)=>({kind:'tool',at:'2026-12-'+(run_id==='old'?'17':'18')+'T10:1'+(9-i)+':00Z',basis:id}))
      const start=4*(brain_page-1)
      return {as_of_seq:mode==='mixed'&&id==='a'?brain_page:2,
        data:{task_id:'t',run_id:mode==='alias'&&id==='b'?'elsewhere':run_id,group:'steps',order:'sequence',
          brain:{page:brain_page,count:items.length,items:items.slice(start,start+4)}}}
    },
  } as unknown as ResourcesApi)
  return {calls,read:(history=true,signal=new AbortController().signal)=>readDeskHistory(scope,source,history,signal,()=>{})}
}
it('keeps identical run ids from different origins separate across history and receipt pages',async()=>{
  const f=fixture()
  expect((await f.read(false)).actions).toHaveLength(10)
  expect(f.calls).not.toContain('list')
  const result=await f.read()
  expect(result.runs).toBe(4)
  expect(result.actions).toHaveLength(20)
  expect(new Set(result.actions.map(a=>a.key)).size).toBe(20)
  expect(result.actions[10]?.run).toBe('old')
  expect(result.actions.every(a=>a.row.origin.ledger_id===a.action.basis)).toBe(true)
})
it.each(['mixed','alias'])('does not mix receipt pages with %s snapshots',async mode=>{
  const result=await fixture(mode).read()
  expect(result.skipped).toBe(2)
  expect(result.actions).toHaveLength(10)
  expect(new Set(result.actions.map(a=>a.action.basis)).size).toBe(1)
})
it.each(['repeat','wrong'])('rejects %s history before loading details',async mode=>{
  const f=fixture(mode)
  expect((await f.read()).actions).toHaveLength(0)
  expect(f.calls).toEqual(['list','list','list','list'])
})
it('stops the walk on exit',async()=>{
  const f=fixture()
  await expect(f.read(true,AbortSignal.abort())).rejects.toThrow()
  expect(f.calls).toHaveLength(0)
})
