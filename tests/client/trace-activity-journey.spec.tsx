// @vitest-environment jsdom
import { act } from 'react'
import { it, expect } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { TaskRunSteps } from '../../src/client/panel/task-run-steps.tsx'
import { ActivityExplorer } from '../../src/client/panel/activity-explorer.tsx'
import { createFakeService, deferred, nodeRunView, renderPanel, runSummary, type PanelView, type FakeReply } from './harness.ts'

const apiFor = (svc: ReturnType<typeof createFakeService>) => createResourcesApi(createApiClient('https://local.test', svc.fetcher))
const button = (v: PanelView, name: string) => v.findAll('button').find(b=>b.textContent?.includes(name))!

it('keeps the expanded event stable on background updates, locates its context and returns to the filtered record', async () => {
  const svc = createFakeService(({params}) => {
    const seq = params.get('task_id') === 'other' ? 111 : 987
    const context = params.has('locate')
    return { ok: true, data: {
      items:[{seq, node_run_id:'nr986', run_id:'r1', task_id:params.get('task_id'), type:'approval.native_review', attention:true, occurred_at:'2026-12-17T00:00:00Z'}],
      page_info:{ page:context?3:1, through:1013, count:context?1013:1, pages:context?102:1, counts:{brain:1,all:1013} },
    } }
  })
  const api = apiFor(svc)
  const targets: unknown[]=[]
  const render = (version: number, id='t1')=><ActivityExplorer onOpen={(_id,_trigger,_run,action)=>targets.push(action)} api={api} reloadVersion={version} taskId={id} initialCategory="brain"/>
  const v=await renderPanel(render(0))
  try {
    await v.flush()
    const first=button(v,'E987')
    await v.click(first)
    expect(svc.calls).toHaveLength(1)
    await v.rerender(render(1))
    await v.flush()
    expect(svc.lastCall()?.params.get('through')).toBe('1013')
    expect(button(v,'E987')).toBe(first)
    expect(first.getAttribute('aria-expanded')).toBe('true')
    expect(first.textContent).not.toContain('异常')
    await v.click(button(v,'打开任务步骤'))
    expect(targets).toEqual([{kind:'progress',run_id:'r1',label:'查看步骤',node_run_id:'nr986'}])
    await v.click(button(v,'查看前后事件'))
    await v.flush()
    expect(v.text()).toContain('第 3 页')
    expect(svc.lastCall()?.params.get('locate')).toBe('987')
    await v.click(button(v,'返回检索结果'))
    await v.flush()
    expect(svc.lastCall()?.params.get('category')).toBe('brain')
    expect(document.activeElement).toBe(button(v,'E987'))
    await v.rerender(render(1,'other'))
    await v.flush()
    expect(v.text()).not.toContain('E987')
    expect(v.text()).toContain('E111')
    expect(svc.lastCall()?.params.has('through')).toBe(false)
  } finally { v.unmount() }
})

it('follows steps in one inspector, rejects stale results and hides a missing or foreign target', async () => {
  const delay=deferred<FakeReply>()
  const at = (id:string):FakeReply=>({ok:true,data:{
    task_id:'t1',run_id:'r1',start:981,step:Number(id.slice(2)),total:1120,completed:986,selected:id,current:id,
    items:[nodeRunView({node_run_id:id,title:'执行 '+id})],links:[{id:id==='nr985'?'nr984':'nr985',actor:'技术编辑',title:'核对版本',status:'done',attempt:1,evidence:'dependency',step:985}],
    section:'upstream',page:1,counts:{upstream:1},topology:true,
  }})
  const svc=createFakeService(({params})=>{
    const id=params.get('node_run_id')
    if(id==='nr985')return delay.promise
    if(params.get('step')==='991')return at('nr991')
    if(id==='nr999')return at('foreign')
    return at(id ?? 'nr987')
  })
  const api=apiFor(svc)
  const render=(id?:string)=><TaskRunSteps key={id} api={api} nodes={[nodeRunView({title:'旧步骤'})]} run={runSummary()} initialNodeRunId={id}/>
  const v=await renderPanel(render())
  try{
    await v.flush()
    await v.click(button(v,'核对版本'))
    await v.click(button(v,'下一组'))
    await v.flush()
    await act(async()=>delay.resolve(at('nr985')))
    await v.flush()
    expect(v.text()).toContain('执行 nr991')
    expect(v.findAll('.task-step-inspector')).toHaveLength(1)
    for(let i=0;i<5;i++){
      await v.click(button(v,'核对版本'))
      await v.flush()
      await v.click(button(v,'核对版本'))
      await v.flush()
      expect(v.text()).toContain('执行 nr984')
      await v.click(button(v,'返回来源步骤'))
      await v.flush()
    }
    expect(v.findAll('.task-step-inspector')).toHaveLength(1)
    expect(v.findAll('dialog')).toHaveLength(0)
    expect(v.text()).toContain('执行 nr991')
    await v.rerender(render('nr999'))
    await v.flush()
    expect(v.text()).toContain('暂时无法核对步骤关系')
    expect(v.text()).not.toContain('foreign')
    expect(v.text()).not.toContain('旧步骤')
    await v.click(button(v,'当前步骤'))
    await v.flush()
    expect(v.text()).toContain('执行 nr987')
  }finally{v.unmount()}
})
