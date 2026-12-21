// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { RunMapButton } from '../../src/client/panel/run-map.tsx'
import { arrangeRun, mapMatches } from '../../src/client/panel/run-map-layout.ts'
import type { RunMap } from '../../src/core/run-trace.ts'
import { renderPanel, createFakeService } from './harness.ts'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'

function sample():RunMap {
  return {partial:false, steps:['分工','核对','排版','签收'].map((title,i)=>({
    id:'step'+i,...(i===1&&{revision:true,priorId:'original'}), status:'done', title, actor:i===3?'用户':'主编',attempt:1,
  })),edges:[[1,2],[1,3],[2,4],[3,4]]}
}

it('measures the critical length across branches without counting reviews as steps',()=>{
  const map=sample()
  map.steps[1]!.transfer={kind:'repair',via:'brain'}
  const {nodes,layers}=arrangeRun(map)
  expect(layers).toHaveLength(3)
  expect(nodes[3]!.before).toEqual([2,3])
  expect(mapMatches(nodes,'主脑').map(n=>n.number)).toEqual([2])
  expect(mapMatches(nodes,'2–3').map(n=>n.number)).toEqual([2,3])
  expect(mapMatches(nodes,'3-1')).toEqual([])
  expect(mapMatches(nodes,'返工').map(n=>n.number)).toEqual([2])
  expect(mapMatches(nodes,'用户').map(n=>n.number)).toEqual([2,4])
  expect(mapMatches(nodes,'04')[0]?.data.title).toBe('签收')
  expect(()=>arrangeRun({...map,edges:[[4,1],...map.edges]})).toThrow()
  expect(()=>arrangeRun({...map,edges:[[1,5]]})).toThrow()
})

it('opens one map for the selected run, replaces adjacent steps, and rejects a foreign snapshot',async()=>{
  const dialog=HTMLDialogElement.prototype
  const original=Object.getOwnPropertyDescriptors(dialog)
  Object.assign(dialog,{showModal(this:HTMLDialogElement){this.setAttribute('open','')},close(this:HTMLDialogElement){this.removeAttribute('open')}})
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}})
  const snapshot=sample()
  snapshot.steps[1]!.title='主编 · 核对'
  let task='t',failure=''
  const host=createFakeService(({params})=>failure
    ? {ok:false,error:{code:failure,message:'private',retryable:false}}
    : ({ok:true,data:{
    task_id:task,run_id:params.get('run_id'),map:params.get('map')==='full'?snapshot:undefined,step:1,total:4,
  }}))
  const api=createResourcesApi(createApiClient('http://localhost',host.fetcher))
  const inspect=vi.fn()
  const view=await renderPanel(<RunMapButton taskId="t" runId="old" api={api} inspect={inspect}/>)
  try {
    const click=async (selector:string)=>view.click(view.findAll(selector)[0]!)
    await click('button')
    await view.flush()
    expect(view.text()).toContain('最长 3 步')
    await click('.om-detail section:last-child button')
    expect(view.findAll('.om-inspect')[0]!.textContent?.match(/主编/g)).toHaveLength(1)
    expect(document.activeElement).toBe(view.findAll('.om-inspect')[0])
    await click('.om-detail section:first-child button')
    for(let i=0;i<8;i++){
      await click('.om-detail section:last-child button')
      await click('.om-detail section:first-child button')
    }
    expect(view.findAll('dialog')).toHaveLength(1)
    await click('button[aria-label="关闭全图"]')
    expect(view.findAll('dialog')).toHaveLength(0)
    expect(inspect).not.toHaveBeenCalled()
    await click('button')
    await view.flush()
    await click('.om-detail section:last-child button')
    await click('.om-inspect')
    expect(inspect).toHaveBeenCalledWith('step1',view.findAll('button')[0])
    await click('button')
    await view.flush()
    await click('.om-rework')
    expect(view.findAll('.om-rework[aria-pressed=true]')).toHaveLength(1)
    await view.click(view.findAll('button').find(e=>e.textContent==='查看上一版')!)
    expect(inspect).toHaveBeenLastCalledWith('original',view.findAll('button')[0])
    await click('button')
    await view.flush()
    expect(view.findAll('.om-rework[aria-pressed=true]')).toHaveLength(1)
    expect(view.findAll('.om-inspect')[0]!.textContent).toContain('核对')
    await click('button[aria-label="关闭全图"]')
    await view.rerender(<RunMapButton taskId="t" runId="different" api={api} inspect={inspect}/>)
    await click('button')
    await view.flush()
    expect(view.findAll('.om-rework[aria-pressed=true]')).toHaveLength(0)
    await click('button[aria-label="关闭全图"]')
    task='other'
    await click('button')
    await view.flush()
    expect(view.text()).toContain('无法确认')
    expect(view.findAll('.om-node')).toHaveLength(0)
    task='t'
    for (const [code,label] of [['NOT_FOUND','未找到可查看'],['RANGE_TOO_LARGE','超出全图读取范围']] as const) {
      failure=code
      await click('.om-title button')
      await view.flush()
      expect(view.text()).toContain(label)
      expect(view.text()).not.toContain('private')
      expect(view.findAll('.om-node')).toHaveLength(0)
    }
    failure=''
    snapshot.steps[0]!.transfer={kind:'repair',via:'brain'}
    await click('.om-title button')
    await view.flush()
    expect(view.text()).toContain('未查到用户决定')
    expect(view.findAll('svg > path[stroke-dasharray]')).toHaveLength(1)
    snapshot.steps[0]!.transfer.resolution='approved'
    await click('.om-title button')
    await view.flush()
    expect(view.text()).toContain('用户 · 批准')
    expect(view.findAll('svg > path[stroke-dasharray]')).toHaveLength(0)
  } finally {
    await view.unmount()
    vi.unstubAllGlobals()
    for (const key of ['showModal','close'] as const) {
      if(original[key]) Object.defineProperty(dialog,key,original[key]!)
      else Reflect.deleteProperty(dialog,key)
    }
  }
})

it.each([true,false])('keeps the review bound to one run, with model handoff only on the current run (%s)',async current=>{
  const dialog=HTMLDialogElement.prototype
  const original=Object.getOwnPropertyDescriptors(dialog)
  Object.assign(dialog,{showModal(this:HTMLDialogElement){this.setAttribute('open','')},close(this:HTMLDialogElement){this.removeAttribute('open')}})
  const {RunReview}=await import('../../src/client/panel/run-review.tsx')
  let foreign=false
  const host=createFakeService(({params,path})=>{
    const run=params.get('run_id')
    const map=sample()
    Object.assign(map.steps[1]!,{status:'queued',agent:true,model:'拟用模型 · 校对'})
    Object.assign(map.steps[3]!,{status:'queued',agent:false})
    if(path==='/v1/activity')return {ok:true,data:{
      items:[{run_id:foreign?'other':run,task_id:'t',seq:12,type:'decision.created',node_run_id:'step3',event_id:'e',occurred_at:'2026-12-16T01:00:00Z'}],
      page_info:{page:1,pages:1,through:12,count:1,counts:{all:1}},
    }}
    return {ok:true,data:{task_id:'t',run_id:foreign?'other':run,map,step:1,total:4}}
  })
  const api=createResourcesApi(createApiClient('http://localhost',host.fetcher))
  const inspect=vi.fn(),model=vi.fn()
  const view=await renderPanel(<RunReview api={api} taskId="t" runId="pinned" inspect={inspect} current={current} model={model}/>)
  const click=async(label:string)=>{
    await view.click(view.findAll('button').find(b=>b.textContent===label)!)
    await view.flush()
  }
  try{
    await click('回看过程')
    await view.click(view.findAll('.ae-entry')[0]!)
    await click('打开任务步骤')
    expect(inspect).toHaveBeenCalledWith('step3')
    await click('调整模型')
    expect(view.text()).toContain('拟用模型 · 校对')
    expect(view.findAll('button').filter(b=>b.textContent==='核对模型')).toHaveLength(current?1:0)
    if(current){
      await click('核对模型')
      expect(model).toHaveBeenCalledWith('step1',expect.any(HTMLButtonElement))
    } else await click('关闭')
    expect(view.findAll('dialog')).toHaveLength(0)
    foreign=true
    await click('回看过程')
    expect(view.text()).toContain('事件读取失败')
    await click('关闭')
    await click('调整模型')
    expect(view.text()).toContain('无法确认此运行')
    expect(view.findAll('.orr-item')).toHaveLength(0)
    expect(host.calls.every(c=>c.params.get('run_id')==='pinned')).toBe(true)
    expect(model).toHaveBeenCalledTimes(current?1:0)
  } finally {
    await view.unmount()
    for (const key of ['showModal','close'] as const) {
      if(original[key]) Object.defineProperty(dialog,key,original[key]!)
      else Reflect.deleteProperty(dialog,key)
    }
  }
})
