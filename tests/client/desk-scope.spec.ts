import { expect, it } from 'vitest'
import { deskScope } from '../../src/client/panel/desk-scope.ts'
import type { ApiClient } from '../../src/client/api/client.ts'
import type { ResourcesApi } from '../../src/client/api/resources.ts'

function fixture(problem=''){
  const source=(ledger:string)=>({
    runUsage:async()=>({data:{
      task_id:problem==='wrong'&&ledger==='a'?'unrelated':'task',run_id:'r',group:'steps',order:'sequence',items:[],
      total:{tokens:ledger==='a'?11:22,token_partial:false},
      brain:{tokens:2,partial:false,planned:true,page:1,count:1,items:[{kind:'plan'}]},
    }})
  }) as unknown as ResourcesApi
  const client={get:async (_:string,q:{cursor?:string})=>({data:{
    ledger_count:2,unavailable_ledgers:0,captured_at:'2026-12-18T06:38:00Z',next_cursor:q.cursor?null:'second',
    lane_counts:{running:problem==='missing'?3:2,attention:0,upcoming:0,finished:0},
    items:[{origin:{ledger_id:q.cursor&&problem!=='repeat'?'b':'a'},task_id:'task',task:{
      task_id:'task',lane:'running',current_run_id:'r'
    }}],
  }})} as unknown as ApiClient
  return (controller=new AbortController(),onPage=()=>{})=>deskScope(client,source,'active','',controller.signal,onPage)
}

it('follows the independent cursor and counts same-ID tasks in separate sources once each',async()=>{
  const report=await fixture()()
  expect(report.total).toEqual({tokens:37,brain:4,partial:false})
  expect(report.items.map(i=>i.row.origin.ledger_id)).toEqual(['a','b'])
  expect(report.items[1]?.journal?.items[0]?.kind).toBe('plan')
})
it('fails closed on duplicate and missing rows and excludes foreign run receipts',async()=>{
  for(const fault of ['repeat','missing'])await expect(fixture(fault)()).rejects.toThrow()
  const report=await fixture('wrong')()
  expect(report.total.tokens).toBe(24)
  expect(report.unreadable).toBe(1)
  expect(report.items[0]?.journal).toBeUndefined()
})
it('does not finish a cancelled scope with the next cursor',async()=>{
  const controller=new AbortController()
  await expect(fixture()(controller,()=>controller.abort())).rejects.toThrow()
})
