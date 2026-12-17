// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { DshTaskCenter } from '../../src/client/dsh-task-center.tsx'
import { LegacyArchive } from '../../src/client/panel/legacy-archive.tsx'
import type { GlobalTaskPage, TaskLedgerOrigin } from '../../src/core/local-task-center.ts'
import { decisionView, deferred, renderPanel, taskSummary } from './harness.ts'
const origin:TaskLedgerOrigin={ledger_id:'a'.repeat(64),workspace_id:'w',session_id:'s',source_state:'available'}
function response(data:GlobalTaskPage){return Response.json({ok:true,schema_version:1,as_of_seq:0,data})}
function result(p:URLSearchParams):GlobalTaskPage{
 const offset=p.has('cursor')?2:1
 const task=taskSummary({task_id:'t'+offset,title:'任务 '+offset,lane:'running',current_run_id:null})
 return {items:p.get('view')==='decisions'?[]:[{origin,task_id:task.task_id,task}],decisions:[{origin,decision_id:'d1',task_id:'t1',run_id:'r1',title:'审批任务',kind:'pre_execution',target_summary:'请核对本次采购数据并批准',workflow_approval:true,confirm_required:true,status:'pending',created_at:'2026-11-27T00:00:00Z'}],next_cursor:offset===1&&p.get('view')!=='decisions'?'task-2':null,decision_next_cursor:'decision-2',lane_counts:{running:2,attention:0,upcoming:0,finished:0},total:2,pending_decisions:2,workspaces:[{id:'w',label:'研发'}],ledger_count:1,unavailable_ledgers:0,captured_at:'2026-11-27T00:00:00Z'}
}

it('总览断线展示带时间的只读快照，权限撤回立即清除摘要与标题', async () => {
  let mode = 'ok'
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input),'http://dsh.test').searchParams.get('path')!
    if (mode === 'network') throw new TypeError('offline')
    if (mode === 'denied') return Response.json({ok:false,error:{code:'FORBIDDEN',message:'无权查看',retryable:false}},{status:403})
    return response(result(new URL(path,'http://local').searchParams))
  }))
  const panel = await renderPanel(<DshTaskCenter/>)
  const go = async (label:string) => {
    await panel.click(panel.findAll('button').find(b=>b.textContent===label)!)
    await panel.flush()
  }
  try {
    vi.useFakeTimers()
    await panel.click(panel.findAll('button').find(b=>b.textContent==='总览')!)
    await act(async()=>{await vi.advanceTimersByTimeAsync(10)})
    expect(panel.text()).toContain('任务 1')
    mode='network'
    await act(async()=>{await vi.advanceTimersByTimeAsync(4000)})
    vi.useRealTimers()
    const stale=panel.container.querySelector('[aria-label="上次总览快照"]')
    expect(stale?.textContent).toContain('任务 1')
    expect(stale?.querySelector('time')?.dateTime).toBe('2026-11-27T00:00:00Z')
    expect(stale?.querySelector('a,button')).toBeNull()
    mode='denied'
    await go('重试')
    expect(panel.text()).not.toContain('任务 1')
    expect(panel.container.querySelector('[aria-label="上次总览快照"]')).toBeNull()
  } finally {panel.unmount();vi.useRealTimers();vi.unstubAllGlobals()}
})

it('总览只展示待处理任务，翻页保留范围，清除或从全部任务进入不继承范围', async () => {
  const calls: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://dsh.test').searchParams.get('path')!
    const p = new URL(path, 'http://local').searchParams
    calls.push(p)
    const data = result(p)
    const attention = taskSummary({ task_id:'verify', title:'技术稿待验收', lane:'attention', current_run_id:null })
    if (p.get('lane') === 'attention') data.items = []
    data.items.push({ origin, task_id:attention.task_id, task:attention })
    return response({ ...data, lane_counts:{...data.lane_counts,attention:1}, total:3 })
  }))
  const panel = await renderPanel(<DshTaskCenter/>)
  async function go(label: string) {
    await panel.click(panel.findAll('button').find(b => b.textContent?.includes(label))!)
    await panel.flush()
  }
  try {
    await go('总览')
    await go('待处理任务')
    expect(calls.at(-1)?.get('lane')).toBe('attention')
    expect(panel.text()).toContain('技术稿待验收')
    expect(panel.text()).not.toContain('任务 1')
    await go('下一页')
    expect(calls.at(-1)?.get('lane')).toBe('attention')
    expect(calls.at(-1)?.get('cursor')).toBe('task-2')
    await go('清除状态筛选')
    expect(calls.at(-1)?.has('lane')).toBe(false)
    expect(calls.at(-1)?.has('cursor')).toBe(false)
    expect(panel.text()).toContain('任务 1')
    await go('总览')
    await go('待处理任务')
    await go('总览')
    await go('全部任务')
    expect(calls.at(-1)?.get('view')).toBe('tasks')
    expect(calls.at(-1)?.has('lane')).toBe(false)
  } finally { panel.unmount(); vi.unstubAllGlobals() }
})
it('keeps task and approval cursors separate and resets them on switching lists',async()=>{
 const calls:URLSearchParams[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{const u=new URL(String(input),'http://dsh.test');const p=new URL(u.searchParams.get('path')!,'http://local').searchParams;calls.push(p);return response(result(p))}))
 const view=await renderPanel(<DshTaskCenter/>)
 try{await view.flush();await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.at(-1)?.get('cursor')).toBe('task-2');expect(view.text()).toContain('任务 2')
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(b=>b.textContent==='审批中心')!);await view.flush();expect(calls.at(-1)?.get('view')).toBe('decisions');expect(calls.at(-1)?.has('cursor')).toBe(false);expect(view.text()).toContain('请核对本次采购数据并批准');expect(view.text()).toContain('需要二次确认');expect(view.findAll('button').some(b=>b.textContent==='办理审批')).toBe(true)
  await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.at(-1)?.get('decision_cursor')).toBe('decision-2');expect(calls.at(-1)?.has('cursor')).toBe(false)
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(b=>b.textContent==='任务')!);await view.flush();expect(calls.at(-1)?.get('view')).toBe('tasks');expect(calls.at(-1)?.has('decision_cursor')).toBe(false);expect(view.text()).toContain('任务 1')
 }finally{view.unmount();vi.unstubAllGlobals()}
})
it('keeps a result search within its category and clears it when entering approvals', async () => {
  const requests: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), 'http://dsh.test').searchParams.get('path')!
    const params = new URL(path, 'http://local').searchParams
    requests.push(params)
    return response({ ...result(params), records: [] })
  }))
  const panel = await renderPanel(<DshTaskCenter/>)
  const button = (label: string) => panel.findAll('button').find(el => el.textContent === label)!
  try {
    await panel.click(button('结果管理'))
    const input = panel.container.querySelector<HTMLInputElement>('input[aria-label="搜索记录"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '洞察简报')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await panel.click(button('搜索'))
    await panel.click(button('交付验收'))
    expect(requests.at(-1)?.get('query')).toBe('洞察简报')
    await panel.click(button('审批中心'))
    expect(requests.at(-1)?.get('view')).toBe('decisions')
    expect(requests.at(-1)?.has('query')).toBe(false)
    expect(panel.container.querySelector<HTMLInputElement>('form input')?.value).toBe('')
  } finally {
    panel.unmount()
    vi.unstubAllGlobals()
  }
})

it('opens only the selected approval in a resizable drawer and restores the second page and focus', async () => {
  const requests: URLSearchParams[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input),'http://test').searchParams.get('path')!
    const params = new URL(path,'http://local').searchParams
    requests.push(params)
    const onSecond = params.has('cursor')
    return response({...result(params), next_cursor:onSecond?null:'more',records:Array.from({length:3},(_,i)=>({
      origin,id:(onSecond?'second':'first')+i,run_id:'r1',node_run_id:'step',task_id:'t1',at:'2026-12-04T00:00:00Z',
      title:'工具分配',task_title:'审阅公开文件',status:'已记录',details:[
        {label:'所属步骤',value:'步骤 '+i},{label:'可用工具数',value:'72'},{label:'可用工具',value:'仅详情显示的长工具 '+i}]
    }))})
  }))
  const panel=await renderPanel(<DshTaskCenter/>)
  const button=(s:string)=>panel.findAll('button').find(b=>b.textContent===s)!
  try {
    await panel.click(button('审批中心')); await panel.click(button('工具分配')); await panel.flush()
    await panel.click(button('下一页')); await panel.flush()
    const opener=panel.findAll('.approval-row-open')[1]! as HTMLButtonElement
    expect(panel.text()).not.toContain('仅详情显示的长工具')
    opener.focus(); await panel.click(opener)
    const drawer=panel.container.querySelector('dialog[open]')!
    expect(drawer.textContent).toContain('仅详情显示的长工具 1')
    expect(drawer.textContent).not.toContain('仅详情显示的长工具 0')
    await panel.click(button('下一项')); expect(drawer.textContent).toContain('仅详情显示的长工具 2')
    await panel.click(button('上一项')); expect(drawer.textContent).toContain('仅详情显示的长工具 1')
    await panel.click(button('展开宽度')); expect(drawer.getAttribute('data-wide')).toBe('true')
    await act(async()=>{drawer.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})
    expect(panel.container.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
    expect(requests.at(-1)?.get('cursor')).toBe('more')
  } finally {panel.unmount();vi.unstubAllGlobals()}
})

it('returns to first page once after a real cursor expiration and keeps the notice visible',async()=>{
 const calls:URLSearchParams[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{const u=new URL(String(input),'http://dsh.test');const p=new URL(u.searchParams.get('path')!,'http://local').searchParams;calls.push(p);if(p.has('cursor'))return Response.json({ok:false,schema_version:1,as_of_seq:0,error:{code:'CURSOR_EXPIRED',message:'changed',retryable:false}},{status:410});return response(result(p))}))
 const view=await renderPanel(<DshTaskCenter/>)
 try{await view.flush();await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.filter(p=>p.has('cursor'))).toHaveLength(1);expect(calls.at(-1)?.has('cursor')).toBe(false);expect(view.text()).toContain('列表已变化，已返回第一页。');expect(view.text()).toContain('任务 1')
 }finally{view.unmount();vi.unstubAllGlobals()}
})

it('已核实停止的审批显示结果待核验，未核实的审批保留超时提示', async () => {
 vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
  const outer = new URL(String(input), 'http://dsh.test')
  const params = new URL(outer.searchParams.get('path')!, 'http://local').searchParams
  const page = result(params)
  const recovery = { ...page.decisions[0]!, kind: 'action_overrun', workflow_approval: false,
   target_summary: ('这次执行已达到等待时限。' + '补'.repeat(500)).slice(0, 500), summary_truncated: true }
  return response({ ...page, decisions: [
   { ...recovery, decision_id: 'verified', host_stop_confirmed: true },
   { ...recovery, decision_id: 'unverified' },
  ] })
 }))
 const view = await renderPanel(<DshTaskCenter/>)
 try {
  await view.flush()
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(b => b.textContent === '审批中心')!)
  await view.flush()
  const [verified, unverified] = view.findAll('.approval-row')
  expect(verified?.textContent).toContain('执行已停止，结果待核验')
  expect(verified?.textContent).toContain('本次执行已经停止，最终结果仍待核验。')
  expect(verified?.textContent).not.toContain('查看完整事项')
  expect(verified?.textContent).toContain('办理审批')
  expect(unverified?.textContent).toContain('执行超时，等待处理')
  expect(unverified?.textContent).toContain('查看完整事项')
 } finally { view.unmount(); vi.unstubAllGlobals() }
})

it.each([
 {state:'active' as const,available:undefined},
 {state:'blocked' as const,available:true},
])('reads archived plans on demand when the engine is $state, keeps them read only, and returns to all tasks',async({state,available})=>{
 const calls:{path:string;method:string}[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const u=new URL(String(input),'http://dsh.test'),path=u.searchParams.get('path')!,p=new URL(path,'http://local');calls.push({path,method:init?.method??'GET'})
  if(p.pathname!=='/v1/local-task-center/legacy-archive')return response({...result(p.searchParams),engine_state:state,legacy_archive_available:available,engine_message:'旧草案已保留为历史'})
  const data=!u.searchParams.has('ledgerId')?{items:[{origin:{...origin,read_only:true},notices:[{code:'UNSTARTED_PLAN',count:1}]}],next_offset:null,unavailable:1}:p.searchParams.has('id')?{title:'旧计划',content:'原始需求，只读'}:{items:[{id:'p1',title:'旧计划',created_at:'2026-11-27T00:00:00Z'}],next_offset:null}
  return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 }))
 const view=await renderPanel(<DshTaskCenter/>),button=(text:string)=>view.findAll('button').find(b=>b.textContent===text)!
 try{await view.flush();expect(calls.filter(c=>c.path.includes('legacy-archive'))).toHaveLength(0);await view.click(button('查看历史迁移记录'));await view.flush();expect(view.text()).toContain('未启动计划 1');await view.click(button('查看'));await view.flush();expect(view.text()).toContain('旧计划');await view.click(button('查看原内容'));await view.flush();expect(view.text()).toContain('原始需求，只读');await view.click(button('返回记录列表'));await view.flush();expect(view.text()).not.toContain('原始需求，只读');await view.click(button('返回全部任务'));await view.flush();expect(view.text()).toContain('任务 1');expect(calls.every(c=>c.method==='GET')).toBe(true)}finally{view.unmount();vi.unstubAllGlobals()}
})

it.each([0, 1])('shows the empty migration history only when all ledgers can be verified (unavailable=%i)', async unavailable => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    ok: true, schema_version: 1, as_of_seq: 0, data: {items: [], next_offset: null, unavailable},
  })))
  const view = await renderPanel(<LegacyArchive onClose={() => {}}/>)
  try {
    await view.flush()
    expect(view.text().includes('没有可查看的历史迁移记录')).toBe(unavailable === 0)
    expect(view.text().includes('无法确认访问权限')).toBe(unavailable > 0)
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})

it('opens the full approval on the read port across runtime loss and recovery', async () => {
 let state: 'active'|'blocked' = 'active'
 let management: boolean|undefined
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false)
 const calls: {scope:string|null; ledger:string|null; path:string; method:string}[] = []
 const full = '原始审批全文，仅供核对的末尾标记'
 vi.stubGlobal('fetch', vi.fn(async (input:RequestInfo|URL, init?:RequestInit) => {
  const outer = new URL(String(input),'http://dsh.test').searchParams
  const inner = new URL(outer.get('path')!,'http://local')
  calls.push({scope:outer.get('scope'),ledger:outer.get('ledgerId'),path:inner.pathname,method:init?.method??'GET'})
  if(outer.get('scope')==='task-manage')return Response.json({
   ok:false,schema_version:1,as_of_seq:0,error:{code:'SERVICE_UNAVAILABLE',message:'执行组件已释放',retryable:true},
  },{status:503})
  const data = inner.pathname==='/v1/local-task-center'
   ? {...result(inner.searchParams),engine_state:state,management_available:management,engine_message:'引擎状态',legacy_archive_available:false}
   : inner.pathname==='/v1/tasks/get' ? taskSummary()
   : inner.pathname==='/v1/decisions/get' ? decisionView({target_summary:full,payload:{node_type:'approval'}})
   : {ok:true,scope:'task-center',engine_state:state,management_available:management}
  return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 }))
 const view=await renderPanel(<DshTaskCenter/>)
 const button=(label:string)=>view.findAll('button').find(item=>item.textContent===label)
 try {
  await view.flush()
  expect(button('查看历史迁移记录')).toBeUndefined()
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(item=>item.textContent?.includes('审批中心'))!)
  await view.flush()
  expect(button('办理审批')).toBeDefined()
  state='blocked'
  await view.click(view.findAll('.approval-row-open')[0]!)
  await view.flush()
  expect(view.text()).toContain(full)
  expect(button('办理此审批')).toBeUndefined()
  expect(calls.filter(call=>call.path==='/v1/decisions/get')).toEqual([
   {scope:'task-center',ledger:origin.ledger_id,path:'/v1/decisions/get',method:'GET'},
  ])
  vi.useFakeTimers()
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'))})
  const beforePoll=calls.length
  management=true
  await act(async()=>{await vi.advanceTimersByTimeAsync(4000)})
  expect(button('办理此审批')).toBeDefined()
  expect(calls.slice(beforePoll).map(call=>call.path)).toEqual(['/health'])
  management=false
  await act(async()=>{await vi.advanceTimersByTimeAsync(4000)})
  expect(button('办理此审批')).toBeUndefined()
  hidden.mockReturnValue(true)
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'))})
  const whileHidden=calls.length
  await act(async()=>{await vi.advanceTimersByTimeAsync(10000)})
  expect(calls).toHaveLength(whileHidden)
  vi.useRealTimers()
  hidden.mockReturnValue(false)
  await act(async()=>{document.dispatchEvent(new Event('visibilitychange'))})
  expect(button('返回全部任务')).toBeUndefined()
  await view.click(button('返回审批中心')!)
  await view.flush()
  expect(view.findAll('.approval-row-open')).toHaveLength(1)
  expect(button('办理审批')).toBeUndefined()
  // A staging notice can mask the engine state while the existing legacy writer drains.
  management=true
  await view.click(button('刷新')!)
  await view.flush()
  expect(button('办理审批')).toBeDefined()
  expect(calls.every(call=>call.scope==='task-center'&&call.method==='GET')).toBe(true)
  await view.click(button('办理审批')!)
  await view.flush()
  expect(calls.some(call=>call.scope==='task-manage'&&call.ledger===origin.ledger_id)).toBe(true)
  management=false
  await view.click(button('查看只读记录')!)
  await view.flush()
  expect(view.text()).toContain(full)
  expect(button('办理此审批')).toBeUndefined()
  expect(calls.every(call=>call.method==='GET')).toBe(true)
 } finally {view.unmount();vi.useRealTimers();hidden.mockRestore();vi.unstubAllGlobals()}
})

it('opens a global overview from a selected source without carrying source filters and returns to approvals',async()=>{
 const calls:{scope:string|null;path:URL;method:string}[]=[]
 const sourceFetcher=vi.fn(async(input:RequestInfo|URL)=>{
  const url=new URL(String(input),'http://source.test'),path=url.searchParams.get('path')??url.pathname
  const data=path==='/health'?{ok:true,phase:'S6'}:path==='/v1/task-plans/capability'?{enabled:true}:{items:[],next_cursor:null}
  return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 })
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false)
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const outer=new URL(String(input),'http://dsh.test').searchParams,path=new URL(outer.get('path')!,'http://local')
  calls.push({scope:outer.get('scope'),path,method:init?.method??'GET'})
  const data=path.pathname==='/v1/local-task-center'?{...result(path.searchParams),items:[],decisions:[],total:7,lane_counts:{running:5,attention:1,upcoming:1,finished:0},next_cursor:null,decision_next_cursor:null}:path.pathname==='/v1/decisions/get'?decisionView({target_summary:'来源审批全文'}):path.pathname==='/v1/tasks/get'?taskSummary():{ok:true,scope:'task-center',engine_state:'active',management_available:true}
  return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 }))
 const view=await renderPanel(<DshTaskCenter sourceFetcher={sourceFetcher}/>),button=(label:string)=>view.findAll('button').find(item=>item.textContent===label)
 try{
  await view.flush()
  await view.click(button('任务')!)
  await view.flush()
  await view.click(button('总览')!)
  await view.flush()
  expect(view.text()).toContain('全部获授权工作区的任务、待办和交付结果。')
  expect(document.querySelector('h1')?.textContent).toContain('总览')
  expect(view.findAll('[aria-current="page"]').some(item=>item.textContent?.includes('总览'))).toBe(true)
  const overview=calls.at(-1)!
  expect(overview.scope).toBe('task-center')
  expect(overview.method).toBe('GET')
  expect(overview.path.searchParams.get('view')).toBe('overview')
  for(const key of ['workspace','workspaceId','workspace_id','sessionId','session_id','query','archived','cursor','decision_cursor'])expect(overview.path.searchParams.has(key)).toBe(false)
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(item=>item.textContent?.includes('审批中心'))!)
  await view.flush()
  expect(view.findAll('nav[aria-label="主菜单"] [aria-current="page"]').some(item=>item.textContent?.includes('审批中心'))).toBe(true)
  expect(document.querySelector('h1')?.textContent).toContain('审批中心')
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(item=>item.textContent?.includes('任务'))!)
  await view.flush()
  await view.click(button('补充交办 / 新建任务 / 来源工具')!)
  await view.flush()
  expect(sourceFetcher).toHaveBeenCalled()
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(item=>item.textContent?.includes('总览'))!)
  await view.flush()
  expect(document.querySelector('h1')?.textContent).toContain('总览')
  expect(view.findAll('nav[aria-label="主菜单"] [aria-current="page"]').some(item=>item.textContent?.includes('总览'))).toBe(true)
  expect(calls.at(-1)?.path.searchParams.get('view')).toBe('overview')
  expect(calls.every(call=>call.scope==='task-center'&&call.method==='GET')).toBe(true)
 }finally{view.unmount();hidden.mockRestore();vi.unstubAllGlobals()}
})

it.each([[0,0,true],[0,2,false],[1,2,true]] as const)(
 'distinguishes empty, unreadable and partial overview counts (read=%i unavailable=%i)',
 async (readable, unavailable, showCounts) => {
  vi.stubGlobal('fetch',vi.fn(async()=>response({...result(new URLSearchParams()),items:[],decisions:[],total:0,
    lane_counts:{attention:0,running:0,upcoming:0,finished:0},pending_decisions:0,ledger_count:readable,unavailable_ledgers:unavailable})))
  const view=await renderPanel(<DshTaskCenter/>)
  try {
    await view.click(view.findAll('nav button').find(item=>item.textContent==='总览')!); await view.flush()
    expect(Boolean(view.container.querySelector('.ops-overview-signal'))).toBe(showCounts)
    expect(Boolean(view.container.querySelector('time'))).toBe(showCounts)
    expect(view.text().includes('数量暂无法确认')).toBe(!showCounts)
    if (unavailable) expect(view.text()).toContain('账本无法读取或确认归属')
  } finally {view.unmount();vi.unstubAllGlobals()}
})

it('keeps the selected preview bound to its ledger when an earlier notice finishes after the click',async()=>{
  const other = {...origin,ledger_id:'b'.repeat(64),workspace_id:'other',session_id:'other-session'}
  const makeRow=(owner:TaskLedgerOrigin,title:string)=>({origin:owner,task_id:'same',task:taskSummary({task_id:'same',title,current_run_id:null,run_count:0,lane:'finished'})})
  const a=makeRow(origin,'甲的记录'), b=makeRow(other,'乙的记录')
  const late=deferred<Response>(), detailLedgers:string[]=[]
  const envelope=(data:unknown)=>Response.json({ok:true,schema_version:1,as_of_seq:0,data})
  let lookups=0
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const outer=new URL(String(input),'http://dsh.test').searchParams, target=new URL(outer.get('path')!,'http://local')
    if (target.pathname==='/v1/local-task-center/origin') {lookups++;return late.promise}
    if (target.pathname==='/v1/tasks/get') {const id=outer.get('ledgerId')!;detailLedgers.push(id);return envelope(id===other.ledger_id?b.task:a.task)}
    if (target.pathname==='/health') return envelope({ok:true,scope:'task-center',management_available:false})
    if (target.pathname==='/v1/local-task-center') return response({...result(target.searchParams),items:[a,b],decisions:[],
      total:2,lane_counts:{running:0,attention:0,upcoming:0,finished:2},next_cursor:null,decision_next_cursor:null})
    return envelope({items:[],next_cursor:null})
  }))
  const view=await renderPanel(<DshTaskCenter/>)
  try {
    await view.click(view.findAll('nav button').find(item=>item.textContent==='总览')!);await view.flush()
    await view.rerender(<DshTaskCenter initialLocation={{kind:'task',workspaceId:origin.workspace_id,sessionId:origin.session_id,taskId:'same',runId:'run-A'}}/>)
    await view.flush();expect(lookups).toBe(1)
    await view.click(view.findAll('button').find(item=>item.textContent==='乙的记录')!);await view.flush()
    await act(async()=>late.resolve(envelope(origin)));await view.flush()
    expect(view.container.querySelector('h2')?.textContent).toBe('乙的记录')
    expect(detailLedgers).toEqual([other.ledger_id])
    await view.click(view.findAll('button').find(item=>item.textContent==='返回总览')!);await view.flush()
    expect(view.container.querySelector('h1')?.textContent).toBe('总览')
  } finally {view.unmount();vi.unstubAllGlobals()}
})

it('opens global effect review with no selected session and sends evidence queries only to the original ledger', async () => {
  const calls: URL[]=[]
  vi.stubGlobal('fetch',vi.fn(async (input: RequestInfo|URL) => {
    const url=new URL(String(input),'http://dsh.test'), target=new URL(url.searchParams.get('path')!,'http://local')
    calls.push(url)
    if(target.pathname==='/v1/effects/review') return Response.json({ok:true,schema_version:1,as_of_seq:0,data:{node_run_id:'node-a',run_id:'run-a',evidence:[]}})
    return response({...result(target.searchParams),effects:[{origin,task_id:'task-a',title:'待核对付款',run_id:'run-a',
      node_run_id:'node-a',node_id:'收款核对',status:'indeterminate_side_effect',side_effect_policy:'irreversible',sort_at:'2026-12-01T00:00:00Z'}]})
  }))
  const view=await renderPanel(<DshTaskCenter />)
  try {
    await view.click(view.findAll('button').find(b=>b.textContent==='操作核验')!)
    await view.flush()
    expect(view.text()).toContain('待核对付款')
    await view.click(view.findAll('button').find(b=>b.textContent==='核对系统证据')!)
    await view.flush()
    expect(view.text()).toContain('目前没有能用于这次核实的系统证据')
    const query=calls.find(u=>u.searchParams.get('path')?.startsWith('/v1/effects/review'))!
    expect(query.searchParams.get('scope')).toBe('task-manage')
    expect(query.searchParams.get('ledgerId')).toBe(origin.ledger_id)
    expect(query.searchParams.get('sessionId')).toBeNull()
  } finally {view.unmount();vi.unstubAllGlobals()}
})

async function check(fn:(v:Awaited<ReturnType<typeof renderPanel>>,go:(name:string)=>Promise<void>,calls:URLSearchParams[])=>Promise<void>,fail=false){
 const calls:URLSearchParams[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
 const u=new URL(String(input),'http://dsh.test');const path=new URL(u.searchParams.get('path')!,'http://local')
 if(path.pathname==='/v1/local-task-center'){
  const p=path.searchParams; calls.push(p)
  if(fail && p.get('view')==='decisions' && calls.filter(x=>x.get('view')==='decisions').length===2) throw Error('one missed poll')
  const r=result(p); return response({...r,records:[],decisions:r.decisions.map(d=>({...d,decision_id:p.has('decision_cursor')?'d2':'d1'}))})
 }
 if(fail&&['/v1/tasks/get','/v1/decisions/get'].includes(path.pathname)){
   if(calls.filter(x=>x.get('view')==='decisions').length>1)throw Error('still offline')
   const data=path.pathname==='/v1/tasks/get'?taskSummary():decisionView({target_summary:'采购物料详细说明',payload:{node_type:'approval'}})
   return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 }
 return Response.json({ok:false,code:'NOT_FOUND',message:'isolated fixture'})
 }))
 const v=await renderPanel(<DshTaskCenter/>)
 async function go(name:string){const b=v.findAll('button').find(b=>b.textContent===name);if(!b)throw Error(name+' not found '+v.text().slice(0,340));await v.click(b);await v.flush()}
 try{await v.flush();await fn(v,go,calls)}finally{v.unmount();vi.unstubAllGlobals()}
}
it('keeps the selected category on a repeated click',()=>check(async(v,go,calls)=>{
 await go('结果管理');const n=calls.length;const before=v.text().includes('没有找到匹配');await go('成果文件')
 expect([before,v.text().includes('没有找到匹配'),calls.length-n]).toEqual([true,true,0])
 expect(n).toBeGreaterThan(0)
}))
it('preserves approval 2nd page when leaving management',()=>check(async(v,go,calls)=>{
 await go('审批中心');await go('下一页');const before=calls.at(-1)?.get('decision_cursor'); await go('办理审批');await go('返回审批中心')
 expect(calls.at(-1)?.get('decision_cursor')).toBe(before)
 expect(v.text()).toContain('返回第一页')
 expect(before).toBe('decision-2')
}))
it('stops background scans in a detached settings view',()=>check(async(v,go,calls)=>{
 await go('设置');const n=calls.length;await act(async()=>{await new Promise(r=>setTimeout(r,4300))})
 expect(calls).toHaveLength(n)
}))
it('preserves pending approval detail across a transient list failure',()=>check(async(v,go)=>{
 await go('审批中心');await v.click(v.container.querySelector<HTMLButtonElement>('.approval-row-open')!); await v.flush()
 expect(v.text()).toContain('采购物料详细说明')
 const open=v.container.querySelector('.approval-drawer');await act(async()=>{await new Promise(r=>setTimeout(r,4220))})
 expect(open).toBeTruthy()
 expect(v.container.querySelector('.approval-drawer')).toBe(open)
 expect(v.text()).toContain('采购物料详细说明')
 expect(v.text()).toContain('本次索引未能确认')
 expect(v.text()).not.toContain('办理审批')
},true))

it('groups versions only within a ledger and filters verified current results on the current page',async()=>{
  const row={origin,run_id:'r1',id:'a',task_id:'t1',task_title:'同名任务',node_run_id:null,at:'2026-12-12T00:00:00Z',
    title:'日报',details:[],deliverable_key:'report|日报',status:'passed',current_run:true}
  vi.stubGlobal('fetch',vi.fn(async()=>response({...result(new URLSearchParams()),records:[row,
    {...row,run_id:'r0',id:'b',current_run:false},{...row,origin:{...origin,ledger_id:'b'.repeat(64)},status:'failed'}]})))
  const panel=await renderPanel(<DshTaskCenter/>)
  try{
    await panel.flush()
    await panel.click(panel.findAll('button').find(b=>b.textContent==='结果管理')!)
    await panel.flush()
    expect(panel.findAll('.record-versions')).toHaveLength(2)
    expect(panel.text()).toContain('对比本页 2 条记录')
    await panel.click(panel.container.querySelector<HTMLInputElement>('.record-actions input')!)
    expect(panel.findAll('.record-item')).toHaveLength(1)
    expect(panel.text()).not.toContain('历史运行')
  }finally{panel.unmount();vi.unstubAllGlobals()}
})

it('keeps a long source inside the resource page without automatically opening the first authorized project',async()=>{
 const label='工作区 '+('长名称'.repeat(42))+' / 会话 1'
 const fetcher=vi.fn(async()=>Response.json({ok:false}))
 vi.stubGlobal('fetch',vi.fn(async()=>response(result(new URLSearchParams()))))
 const v=await renderPanel(<DshTaskCenter resourceSources={[{id:'source',label,fetcher}]} />)
 try {
  for(const name of ['Workflow 管理','记忆','事件日志']){
   await v.click(v.findAll('button').find(b=>b.textContent===name)!)
   await v.flush()
   if(name==='Workflow 管理'){
     expect(v.container.querySelector('.ops-source-selector')).toBeNull()
     await v.click(v.findAll('button').find(b=>b.textContent==='新建或编辑')!)
   }
   const picker=v.container.querySelector<HTMLSelectElement>('.ops-resource-page .ops-source-selector select.ops-field')!
   expect(picker.value).toBe('')
   expect(picker.options[1]?.title).toBe(label)
   expect(fetcher).not.toHaveBeenCalled()
  }
 }finally{v.unmount();vi.unstubAllGlobals()}
})
