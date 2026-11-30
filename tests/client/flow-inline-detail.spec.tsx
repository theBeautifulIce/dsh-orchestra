// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { act } from 'react'
import { FlowInlineDetail } from '../../src/client/panel/flow-inline-detail.tsx'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { createApiClient } from '../../src/client/api/client.ts'
import { renderPanel, createFakeService, taskSummary, runSummary, nodeRunView, page, deferred, type FakeReply } from './harness.ts'

it('active tab is idempotent and acceptance status/title are not decoded as errors',async()=>{
 const task=taskSummary({task_id:'t1',current_run_id:'r1'}),run=runSummary({status:'succeeded',display_status:'succeeded',delivery_checks:{has_more:false,items:[{result_id:'c1',kind:'artifact',outcome:'passed',reason:'passed',evaluated_at:'2026-11-27T00:00:00Z',rule_version:'1',planned_title:'宿主核验回执'}]}})
 const service=createFakeService(({path})=>{
  if(path==='/v1/runs')return {ok:true,data:page([run])}
  if(path==='/v1/runs/get')return {ok:true,data:run}
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({title:'实际步骤'})])}
  if(path==='/v1/artifacts')return {ok:true,data:page([])}
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const view=await renderPanel(<FlowInlineDetail api={api} task={task} reloadVersion={0}/> )
 try{await view.flush();expect(view.text()).toContain('实际步骤');const button=(text:string)=>view.findAll('button').find(b=>b.textContent===text)!
  const before=service.calls.length;await view.click(button('步骤'));await view.flush();expect(view.text()).toContain('实际步骤');expect(service.calls.length).toBe(before)
  await view.click(button('成果'));await view.flush();expect(view.text()).toContain('宿主核验回执');expect(view.text()).toContain('验收通过');expect(view.text()).not.toContain('现有记录未能说明具体原因')
  const after=service.calls.length;await view.click(button('成果'));await view.flush();expect(view.text()).toContain('宿主核验回执');expect(service.calls.length).toBe(after)
 }finally{view.unmount()}
})


it('same-scope heartbeat keeps loaded history pages; pinned omitted history stays labelled correctly',async()=>{
 const task=taskSummary({task_id:'t1',current_run_id:'A',run_count:3})
 const record=(id:string)=>runSummary({task_id:'t1',run_id:id})
 const service=createFakeService(({path,params})=>{
  if(path==='/v1/runs')return {ok:true,data:params.get('cursor')?page([record('H')]):page([record('A')],'next')}
  const id=params.get('run_id')!
  if(path==='/v1/runs/get')return {ok:true,data:record(id)}
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({run_id:id,title:'步骤 '+id})])}
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const view=await renderPanel(<FlowInlineDetail api={api} task={task} initialRunId="H" reloadVersion={0}/>)
 try{
  await view.flush();const select=()=>view.container.querySelector<HTMLSelectElement>('select[aria-label="选择运行"]')!
  expect(select().value).toBe('H');expect(select().selectedOptions[0]?.textContent).toContain('已选历史运行')
  await view.click(view.findAll('button').find(b=>b.textContent==='更多运行')!);await view.flush()
  expect(select().options.length).toBe(2)
  await view.rerender(<FlowInlineDetail api={api} task={task} initialRunId="H" reloadVersion={1}/>);await view.flush()
  expect(select().value).toBe('H');expect(select().options.length).toBe(2);expect(service.calls.filter(c=>c.path==='/v1/runs').length).toBe(2)
 }finally{view.unmount()}
})

it('switching the ledger API resets pinned run and ignores the late old scope',async()=>{
 const old=deferred<FakeReply>(),task=taskSummary({current_run_id:'r1'})
 const make=(isOld:boolean)=>createFakeService(({path,params})=>{
  if(path==='/v1/runs')return {ok:true,data:page([runSummary()])}
  if(path==='/v1/runs/get')return {ok:true,data:runSummary({run_id:params.get('run_id')!})}
  if(path==='/v1/node-runs')return isOld?old.promise:{ok:true,data:page([nodeRunView({title:'新账本步骤'})])}
  throw Error(path)
 })
 const a=make(true),b=make(false),apiA=createResourcesApi(createApiClient('http://old.test',a.fetcher)),apiB=createResourcesApi(createApiClient('http://new.test',b.fetcher))
 const view=await renderPanel(<FlowInlineDetail api={apiA} task={task} initialRunId="historical" reloadVersion={0}/>)
 try{
  await view.flush();await view.rerender(<FlowInlineDetail api={apiB} task={task} reloadVersion={1}/>);await view.flush()
  expect(view.text()).toContain('新账本步骤');expect(b.calls.some(c=>c.params.get('run_id')==='historical')).toBe(false)
  await act(async()=>old.resolve({ok:true,data:page([nodeRunView({run_id:'historical',title:'旧账本步骤'})])}));await view.flush();expect(view.text()).not.toContain('旧账本步骤')
 }finally{view.unmount()}
})

it('a verified run permits navigation while its auxiliary steps are slow or unavailable, without authorizing writes',async()=>{
 const task=taskSummary({task_id:'t1',current_run_id:'r1'}),run=runSummary({task_id:'t1',run_id:'r1'}),slow=deferred<FakeReply>(),managed:string[]=[]
 const service=createFakeService(({path})=>{
  if(path==='/v1/runs')return {ok:true,data:page([run])}
  if(path==='/v1/runs/get')return {ok:true,data:run}
  if(path==='/v1/node-runs')return slow.promise
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const tree=(reloadVersion:number,readOnly=false)=><FlowInlineDetail api={api} task={task} reloadVersion={reloadVersion} readOnly={readOnly} onManage={(_button,id)=>managed.push(id!)}/>
 const view=await renderPanel(tree(0))
 try{
  await view.flush();const button=()=>view.container.querySelector<HTMLButtonElement>('.flow-inline-manage')!
  expect(button().disabled).toBe(false)
  const reads=service.calls.filter(c=>c.path==='/v1/node-runs').length
  await view.rerender(tree(1));await view.rerender(tree(2));await view.flush()
  expect(service.calls.filter(c=>c.path==='/v1/node-runs').length).toBe(reads)
  await view.click(button());expect(managed).toEqual(['r1'])
  await act(async()=>slow.reject(Error('fixture steps unavailable')));await view.flush()
  expect(button().disabled).toBe(false)
  await view.rerender(tree(2,true));expect(view.container.querySelector('.flow-inline-manage')).toBeNull()
 }finally{view.unmount()}
})
it('a mismatched auxiliary run cannot enable the management route',async()=>{
 const task=taskSummary({task_id:'t1',current_run_id:'r1'}),run=runSummary({task_id:'t1',run_id:'r1'})
 const service=createFakeService(({path})=>{
  if(path==='/v1/runs')return {ok:true,data:page([run])}
  if(path==='/v1/runs/get')return {ok:true,data:run}
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({run_id:'foreign'})])}
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const view=await renderPanel(<FlowInlineDetail api={api} task={task} reloadVersion={0} onManage={()=>{throw Error('wrong scope')}}/>)
 try{await view.flush();expect(view.container.querySelector<HTMLButtonElement>('.flow-inline-manage')!.disabled).toBe(true);expect(view.text()).toContain('步骤归属不匹配')}finally{view.unmount()}
})
