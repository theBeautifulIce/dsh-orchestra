// @vitest-environment jsdom
import { act } from 'react'
import { it, expect, vi } from 'vitest'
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

it('marks the last visible event and restores only its signed position, then follows the new handoff and returns',async()=>{
  const scope='c'.repeat(64), cursor='24.'+'f'.repeat(64), key='dsh-orchestra:read-position:'+scope
  const storage=new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)})
  let changed=false
  const reads:string[]=[]
  const svc=createFakeService(({params})=>{
    const since=params.get('since'),id=params.get('node_run_id')??'nr1'
    reads.push(since??'')
    return {ok:true,data:{
      task_id:'t1',run_id:'r1',start:1,step:id==='nr1'?1:2,total:2,completed:1,selected:id,current:id,
      items:[nodeRunView({node_run_id:id,title:'执行 '+id})],topology:true,
      input_recorded:true,section:'inputs',page:1,counts:{inputs:1},
      handoff:{actor:'技术编辑',pending:1,current:true},
      links:[{id:'nr2',actor:'技术编辑',title:'核对版本',status:'done',attempt:1,evidence:'input',step:2,delivery:'partial'}],
      digest:{scope,cursor,state:!since?'first':changed?'changed':'current',total:1,reviews:0,rework:1,outputs:0,
        recent:changed?[{id:'nr2',step:2,actor:'技术编辑',title:'核对版本',at:'2026-12-17T00:00:00Z',type:'rework.proposed'}]:[]}
    }}
  })
  const api=apiFor(svc)
  const page=(i:number)=><TaskRunSteps key={i} api={api} nodes={[nodeRunView({})]} run={runSummary()}/>
  const v=await renderPanel(page(1))
  try{
    await v.flush()
    expect(v.text()).toContain('仅取得部分返回回执')
    expect(v.text()).toContain('1 项返工未结')
    await v.click(button(v,'标记为已读'));await v.flush()
    expect(v.text()).toContain('上次标记后暂无新动态')
    expect(window.localStorage.getItem(key)).toBe(cursor)
    changed=true
    await v.rerender(page(2));await v.flush()
    expect(reads.at(-1)).toBe(cursor)
    expect(v.text()).toContain('上次标记后新增 1 条动态')
    await v.click(v.findAll('.rt-digest .rt-link')[0]!);await v.flush()
    expect(v.text()).toContain('执行 nr2')
    await v.click(button(v,'返回来源步骤'));await v.flush()
    expect(v.text()).toContain('执行 nr1')
  }finally{v.unmount();vi.unstubAllGlobals()}
})

it('recovers from a failed jump to the current version without losing the original page',async()=>{
  const svc=createFakeService(({params})=>{
    const id=params.get('node_run_id')??'nr987'
    if(id==='new27')return {ok:false,error:{code:'NOT_FOUND',message:'已变化',retryable:false}}
    const historical=id==='old27', step=historical?27:987
    return {ok:true,data:{
      task_id:'t1',run_id:'r1',start:step,step,total:1120,completed:986,selected:id,current:historical?'new27':id,
      items:[nodeRunView({node_run_id:id,title:'执行 '+id})],topology:true,
      input_recorded:true,section:'inputs',page:Number(params.get('page')??1),counts:{inputs:8},
      links:[{id:'old27',actor:'主编',title:'双语排版',status:'done',attempt:1,evidence:'input',step:27}]
    }}
  })
  const v=await renderPanel(<TaskRunSteps api={apiFor(svc)} nodes={[nodeRunView({})]} run={runSummary()}/>)
  const click=async(label:string)=>{await v.click(button(v,label));await v.flush()}
  try{
    await v.flush()
    await click('下一页')
    await click('双语排版')
    await click('查看当前执行')
    await click('返回上次定位')
    expect(v.text()).toContain('执行 old27')
    await click('返回来源步骤')
    expect(svc.lastCall()?.params.get('node_run_id')).toBe('nr987')
    expect(svc.lastCall()?.params.get('page')).toBe('2')
    expect(button(v,'返回来源步骤')).toBeUndefined()
    expect(v.findAll('.task-step-inspector')).toHaveLength(1)
  }finally{v.unmount()}
})

it('shows a fixed owner, follows a waiting step and restores the exact queue page',async()=>{
  const svc=createFakeService(({params})=>{
    const id=params.get('node_run_id')??'nr987',page=Number(params.get('work_page')??1)
    const lane=params.get('lane')??'running'
    const step=lane==='running'?987:page===2?995:988
    return {ok:true,data:{task_id:'t1',run_id:'r1',start:981,step:Number(id.slice(2)),total:1120,completed:986,selected:id,current:id,
      items:[nodeRunView({node_run_id:id,title:'执行 '+id})],section:'upstream',links:[],page:1,counts:{upstream:0},topology:true,
      work:{counts:{running:1,capacity:7},lane,live:true,page,pages:lane==='capacity'?2:1,
        items:[{id:'nr'+step,title:'稿件 '+step,actor:'内容编辑',step,status:lane==='running'?'started':'queued'}]}}}
  })
  const v=await renderPanel(<TaskRunSteps api={apiFor(svc)} nodes={[nodeRunView({})]} run={runSummary()}/>)
  try{
    const go=async(name:string)=>{await v.click(button(v,name));await v.flush()}
    await v.flush()
    await go('查看队列')
    await go('稿件 987')
    await go('等待名额')
    await go('下一页')
    expect(v.findAll('.rt-jobs strong')[0]?.textContent).toBe('内容编辑')
    await go('稿件 995')
    expect(v.findAll('.task-step-head')[0]?.textContent).toContain('执行 nr995')
    await go('返回来源步骤')
    expect(v.findAll('.rt-jobs b')[0]?.textContent).toBe('稿件 995')
    expect(document.activeElement).toBe(v.findAll('.rt-job')[0])
    expect(v.findAll('.task-step-head')[0]?.textContent).toContain('执行 nr987')
  }finally{v.unmount()}
})

it('reports the same active and dispatching counts in the current group',async()=>{
  const nodes=['started','dispatched','leased'].map((status,i)=>nodeRunView({node_id:'n'+i,node_run_id:'nr'+i,status,execution_state:status}))
  const v=await renderPanel(<TaskRunSteps nodes={nodes}/>)
  try{
    expect(v.text()).toContain('1 步执行中')
    expect(v.text()).toContain('2 步派发中')
  }finally{v.unmount()}
})

it('keeps handoff follow-up local, scopes it to the signed version and removes it without writing a task',async()=>{
  const local:Record<string,string>={}
  vi.stubGlobal('localStorage',{getItem:(k:string)=>local[k]??null,setItem:(k:string,v:string)=>{local[k]=v},removeItem:(k:string)=>{delete local[k]}})
  const {DeliveryFollow,DecisionPath}=await import('../../src/client/panel/trace-review.tsx')
  const role='独立复核员'
  type Trace=Parameters<typeof DeliveryFollow>[0]['trace']
  const base={task_id:'t1',run_id:'r1',selected:'nr1',current:'nr1',step:1,
    digest:{scope:'a'.repeat(64)},handoff:{actor:'主编'},
    transfer:{kind:'tool',summary:'核对范围',basis:'需要用户审批'},
    delivery:{stamp:'b'.repeat(64),files:1,state:'waiting',can_follow:true,
      consumers:[{actor:role,step:2,title:'复核交付',id:'nr2',confirmed:0,invalid:false}]}} as Trace
  const page=(trace:Trace)=><><DecisionPath trace={trace}/><DeliveryFollow key={trace.digest?.scope} trace={trace} busy={false} go={()=>{}}/></>
  const view=await renderPanel(page(base))
  try{
    await view.flush()
    expect(view.text()).toContain('主编→主脑→用户')
    await view.click(button(view,'跟进此版交接'))
    expect(view.text()).toContain('不会调用模型')
    await view.click(button(view,'确认跟进'))
    const keys=Object.keys(local).filter(k=>k.startsWith('dsh-orchestra:follow-handoff:'))
    expect(keys).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(keys[0]!)!)).toEqual({step:1,stamp:'b'.repeat(64)})
    await view.rerender(page({...base,delivery:{...base.delivery!,stamp:'c'.repeat(64)}}))
    expect(view.text()).toContain('版本或接收范围已变化')
    expect(view.text()).not.toContain('已开启本机跟进')
    await view.rerender(page({...base,transfer:{kind:'tool',via:'host',resolution:'rejected'}}))
    expect(view.text()).toContain('主编→宿主→用户')
    expect(view.text()).toContain('未获批准')
    await view.rerender(page({...base,digest:{...base.digest!,scope:'d'.repeat(64)},transfer:{kind:'workflow'}}));await view.flush()
    expect(view.text()).toContain('流程审批→用户')
    expect(view.text()).not.toContain('停止跟进')
    await view.rerender(page(base));await view.flush()
    await view.click(button(view,'停止跟进'))
    expect(localStorage.getItem(keys[0]!)).toBeNull()
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('reads six issues, checks live approval separately and returns to the verified event without picking its neighbour',async()=>{
  let changed=false
  const svc=createFakeService(({params})=>{
    const issues=params.has('mode')
    const seq=changed?34:87
    return {ok:true,data:{
      items:[{seq,type:'decision.created',event_id:'e'+seq,decision_id:'d1',run_id:'r1',task_id:'t1',occurred_at:'2026-12-20T12:00:00Z'}],
      page_info:{page:1,pages:1,through:110,count:1,counts:{all:1},...(issues&&{mode:'issues',groups:{[seq]:{kind:'decision',pending:changed?0:1,first:23,total:2}}})}
    }}
  })
  const api=apiFor(svc), approve=vi.fn()
  const v=await renderPanel(<ActivityExplorer grouped api={api} reloadVersion={0} onApprove={approve}/>)
  try{
    await v.flush()
    expect(svc.lastCall()?.params.get('limit')).toBe('6')
    await v.click(button(v,'查看审批'))
    expect(approve).toHaveBeenCalledWith('d1',expect.anything())
    await v.click(button(v,'查看完整经过'))
    await v.flush()
    expect(svc.lastCall()?.params.get('related')).toBe('87')
    expect(svc.lastCall()?.params.get('locate')).toBe('87')
    expect(svc.lastCall()?.params.get('through')).toBe('110')
    expect(svc.lastCall()?.params.get('limit')).toBe('7')
    changed=true
    await v.click(button(v,'返回检索结果'))
    await v.flush()
    expect(v.text()).toContain('原选记录不在当前页')
    expect(button(v,'查看审批')).toBeUndefined()
    expect(v.text()).not.toContain('E34')
    await v.click(button(v,'浏览当前页'))
    expect(v.text()).toContain('E34')
    expect(button(v,'查看审批')).toBeUndefined()
  }finally{v.unmount()}
})

it('pins the default first issue before approval even if it leaves the page on refresh',async()=>{
  let done=false
  const svc=createFakeService(({params})=>{
    const seq=done?7:99
    return {ok:true,data:{
      items:[{seq,type:'decision.created',decision_id:'d'+seq,task_id:'t1',run_id:'r1',occurred_at:'2026-12-20T12:00:00Z'}],
      page_info:{page:1,pages:2,through:Number(params.get('through')||(done?105:101)),count:7,counts:{all:7},
        mode:'issues',groups:{[seq]:{kind:'decision',pending:1,first:seq,total:1}}}
    }}
  })
  const api=apiFor(svc)
  const render=(version:number)=><ActivityExplorer api={api} grouped reloadVersion={version} onApprove={id=>{done=id==='d99'}}/>
  const v=await renderPanel(render(0))
  try{
    await v.flush()
    await v.click(button(v,'查看审批'))
    await v.rerender(render(1))
    await v.flush()
    expect(svc.lastCall()?.params.get('through')).toBe('101')
    expect(v.text()).toContain('原选记录不在当前页')
    expect(button(v,'查看审批')).toBeUndefined()
  }finally{v.unmount()}
})
