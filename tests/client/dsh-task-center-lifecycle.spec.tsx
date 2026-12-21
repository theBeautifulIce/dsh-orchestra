// @vitest-environment jsdom
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { act, createElement, type ReactElement } from 'react'
import { expect, it, vi } from 'vitest'
import { apply, inject, type DshPanelContext } from '../../src/client/dsh-sidebar.tsx'
import type { DshLocalPanelSources } from '../../src/client/dsh-local-panel.tsx'
import type { GlobalTaskPage, GlobalTaskRow } from '../../src/core/local-task-center.ts'
import { decisionView, deferred, page, renderPanel, runSummary, taskSummary } from './harness.ts'

function store<T>(initial: T) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (value: T) => { snapshot = value; for (const listener of listeners) listener() } }
}
const row = (id: string, workspace: string): GlobalTaskRow => ({
  origin: { ledger_id: (workspace === 'alpha' ? 'a' : 'b').repeat(64), workspace_id: workspace, session_id: id, source_state: 'available' },
  task_id: id, task: taskSummary({ task_id: id, title: `${workspace} 任务 ${id}`, current_run_id: null, run_count: 0, lane: 'upcoming' }),
})
function result(params: URLSearchParams): GlobalTaskPage {
  return { items: params.has('cursor') ? [row('B2', 'beta')] : [row('A', 'alpha'), row('B', 'beta')], decisions: [],
    next_cursor: params.has('cursor') ? null : 'page-2', decision_next_cursor: null, lane_counts: { running: 0, attention: 0, upcoming: 3, finished: 0 },
    total: 3, pending_decisions: 0, workspaces: [{ id: 'alpha', label: '甲工作区' }, { id: 'beta', label: '乙工作区' }],
    ledger_count: 2, unavailable_ledgers: 0, captured_at: '2026-12-01T00:00:00.000Z' }
}
const response = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data })

it('keeps four global task views and routes duplicate task IDs to the selected workspace', async()=>{
  const calls:URLSearchParams[]=[]
  const items=[row('same','alpha'),row('same','beta')]
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    calls.push(query)
    const path=new URL(query.get('path')!,'http://orchestra.invalid').pathname
    if(path==='/v1/local-task-center')return response({...result(new URLSearchParams()),items})
    if(path==='/health')return response({ok:true,scope:'task-center',management_available:true})
    if(path==='/v1/tasks/get')return response(items[1]!.task)
    return response(page([]))
  }))
  const test=await fixture(),view=test.view
  try{
    await view.flush()
    for(const label of ['看板','流程','队列','列表']){
      const group=view.container.querySelector('[aria-label="任务视图"]')!
      const button=Array.from(group.querySelectorAll('button')).find(b=>b.textContent===label)!
      await view.click(button)
      expect(button.getAttribute('aria-pressed')).toBe('true')
    }
    const target=view.findAll('tr').find(tr=>tr.textContent?.includes('beta 任务 same'))!
    await view.click(Array.from(target.querySelectorAll('button')).find(b=>b.textContent==='办理任务')!)
    await view.flush()
    const commands=calls.filter(q=>q.get('scope')==='task-manage')
    expect(commands.length).toBeGreaterThan(0)
    expect(commands.every(q=>q.get('ledgerId')===items[1]!.origin.ledger_id)).toBe(true)
  }finally{view.unmount();await test.plugin.dispose();vi.unstubAllGlobals()}
})

it('快捷操作绑定当前账本，封存任务的删除需确认并能从回收站恢复', async () => {
  const live=row('same','alpha'), history=row('same','beta')
  live.task={...live.task,current_run_id:'run-A',current_run_status:'running',controls:{revision:0,paused_at:null,deleted_at:null}}
  history.origin={...history.origin,read_only:true}
  history.filing={folder:0,revision:0,changed_at:''}
  const writes:{scope:string|null;ledger:string|null;path:string;action:unknown}[]=[]
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    const endpoint=new URL(query.get('path')!,'http://orchestra.invalid')
    if(endpoint.pathname==='/v1/local-roles' && JSON.parse(String(init?.body)).action==='team-list')return response({teams:[],roles:[]})
    if(init?.method==='POST'){
      const body=JSON.parse(String(init.body))
      writes.push({scope:query.get('scope'),ledger:query.get('ledgerId'),path:endpoint.pathname,action:body.action??body.folder})
      if(query.get('scope')==='task-library'){
        expect(body.expected_revision).toBe(history.filing!.revision)
        history.filing={folder:body.folder,revision:history.filing!.revision+1,changed_at:'2026-12-04T00:00:00Z'}
      }else{
        expect(body.expected_run_id).toBe('run-A')
        expect(body.expected_revision).toBe(live.task.controls!.revision)
        live.task={...live.task,controls:{paused_at:body.action==='pause'?'2026-12-04T00:00:00Z':null,deleted_at:null,revision:live.task.controls!.revision+1}}
      }
      return response({})
    }
    if(endpoint.pathname==='/v1/local-task-center'){
      const folder=Number(endpoint.searchParams.get('archived')??0)
      return response({...result(new URLSearchParams()),engine_state:'active',management_available:true,
        items:[...(folder===0?[live]:[]),...(history.filing!.folder===folder?[history]:[])],next_cursor:null})
    }
    if(endpoint.pathname==='/health')return response({ok:true,scope:'task-center',management_available:true})
    return response(page([]))
  }))
  const test=await fixture(),view=test.view
  const button=(label:string,scope:ParentNode=view.container)=>Array.from(scope.querySelectorAll('button')).find(b=>b.textContent===label)!
  const group=(task:GlobalTaskRow)=>view.container.querySelector('[aria-label="'+task.task.title+'的快捷操作"]')!
  try {
    await view.flush()
    expect(view.text()).toContain('任务监管')
    await view.click(view.findAll('button').find(b=>b.textContent==='任务')!)
    await view.flush()
    expect(view.text()).toContain('我的任务')
    await view.click(button('列表',view.container.querySelector('[aria-label="任务视图"]')!))
    expect(button('删除',group(live)).disabled).toBe(true)
    await view.click(button('暂停',group(live)));await view.flush()
    await view.click(button('继续',group(live)));await view.flush()
    await view.click(button('删除',group(history)))
    await view.click(button('取消',group(history)))
    expect(writes).toHaveLength(2)
    await view.click(button('删除',group(history)));await view.click(button('确认删除',group(history)));await view.flush()
    await view.click(button('回收站'));await view.flush()
    await view.click(button('恢复到归档箱',group(history)));await view.flush()
    await view.click(button('归档箱'));await view.flush()
    await view.click(button('取回',group(history)));await view.flush()
    expect(writes).toEqual([
      ...['pause','resume'].map(action=>({scope:'task-manage',ledger:live.origin.ledger_id,path:'/v1/tasks/control',action})),
      ...[2,1,0].map(action=>({scope:'task-library',ledger:history.origin.ledger_id,path:'/v1/local-task-library',action})),
    ])
  } finally {view.unmount();await test.plugin.dispose();vi.unstubAllGlobals()}
})

async function fixture() {
  const host = new Context(), entries = new Map<string, () => ReactElement>()
  const slots: DshPanelContext['slots'] = {
    inject(_name, mount) { return mount() },
    register(slot, component) { expect(entries.has(slot.name)).toBe(false); entries.set(slot.name, component); return () => { entries.delete(slot.name) } },
  }
  host.provide('slots', slots)
  const plugin = host.plugin({ apply, inject } as unknown as Plugin)
  await plugin.await()
  await expect.poll(() => entries.has('main')).toBe(true)
  const main = entries.get('main')!
  const view = await renderPanel(createElement(main))
  const sessions = { list: store<ReturnType<DshLocalPanelSources['sessions']['list']['getSnapshot']>>({ byId: {} }) }
  const workspaces = { list: store<ReturnType<DshLocalPanelSources['workspaces']['list']['getSnapshot']>>({
    items: [{ workspaceId: 'alpha', sessionIds: ['A', 'never-used'] }, { workspaceId: 'beta', sessionIds: ['B'] }], archivedSessionIds: [],
  }) }
  const addSources = () => host.plugin(ctx => { ctx.provide('sessions', sessions); ctx.provide('workspaces', workspaces) })
  return { plugin, entries, main, view, sessions, workspaces, addSources }
}

it('global center opens before source stores and preserves filters, page and task detail as stores arrive and leave', async () => {
  const calls: URLSearchParams[] = []
  const first = deferred<Response>()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    expect(url.searchParams.get('scope')).toBe('task-center')
    expect(url.searchParams.has('sessionId')).toBe(false)
    expect(url.searchParams.has('workspaceId')).toBe(false)
    const target = new URL(url.searchParams.get('path')!, 'http://orchestra.invalid')
    if (target.pathname !== '/v1/local-task-center') return response(page([]))
    calls.push(target.searchParams)
    return calls.length === 1 ? first.promise : response(result(target.searchParams))
  }))
  const test = await fixture(), { view } = test
  let sources: ReturnType<typeof test.addSources> | undefined
  try {
    expect(view.text()).toContain('正在读取任务索引')
    expect(view.text()).not.toContain('轮询更新')
    await act(async () => first.resolve(response(result(new URLSearchParams()))))
    await view.flush()
    expect(view.text()).toContain('alpha 任务 A')
    expect(view.text()).toContain('beta 任务 B')
    expect(view.text()).toContain('轮询更新')
    const search = view.container.querySelector<HTMLInputElement>('input[aria-label="搜索全部任务"]')!
    const workspace = view.container.querySelector<HTMLSelectElement>('select[aria-label="工作区筛选"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '保留筛选')
      search.dispatchEvent(new Event('input', { bubbles: true }))
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(workspace, 'beta')
      workspace.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await view.click(view.findAll('button').find(button => button.textContent === '搜索')!)
    await view.flush()
    await view.click(view.findAll('button').find(button => button.textContent === '下一页')!)
    await view.flush()
    expect(calls.at(-1)?.get('workspace')).toBe('beta')
    expect(calls.at(-1)?.get('query')).toBe('保留筛选')
    expect(calls.at(-1)?.get('cursor')).toBe('page-2')
    await view.click(view.findAll('button').find(button=>button.textContent==='流程')!)
    await view.click(view.container.querySelector('button[aria-label="查看完整流程"]')!)
    await view.flush()
    await view.click(view.findAll('button').find(button => button.textContent === '技术信息')!)
    const detail = view.container.querySelector('[aria-label="单任务流程详情"]')!
    const count = calls.length
    const unchanged = () => {
      expect(test.entries.get('main')).toBe(test.main)
      expect(view.container.querySelector('input[aria-label="搜索全部任务"]')).toBe(search)
      expect(search.value).toBe('保留筛选')
      expect(workspace.value).toBe('beta')
      expect(view.container.querySelector('[aria-label="单任务流程详情"]')).toBe(detail)
      expect(detail.querySelector('button[aria-pressed="true"]')?.textContent).toBe('技术信息')
      expect(view.text()).toContain('beta 任务 B2')
      expect(calls).toHaveLength(count)
    }
    await act(async () => { sources = test.addSources(); await sources.await() })
    await view.flush(); unchanged()
    for (const sessionId of ['never-used', 'B', undefined]) {
      await act(async () => test.sessions.list.set({ byId: sessionId ? { [sessionId]: { id: sessionId, retainedBy: { mainView: 1 } } } : {} }))
      await view.flush(); unchanged()
    }
    await act(async () => { await sources!.dispose(); sources = undefined })
    await view.flush(); unchanged()
    expect(view.findAll('button').some(button => button.textContent === '补充交办 / 新建任务 / 来源工具')).toBe(false)
    await act(async () => { sources = test.addSources(); await sources.await() })
    await view.flush(); unchanged()
  } finally { view.unmount(); await sources?.dispose(); await test.plugin.dispose(); vi.unstubAllGlobals() }
})

it('removing source stores exits and cancels only the source surface while global history remains available', async () => {
  const sourceCalls: string[] = [], streams: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost'), target = new URL(url.searchParams.get('path')!, 'http://orchestra.invalid')
    if (url.searchParams.get('scope') === 'task-center') return response(result(target.searchParams))
    if (url.searchParams.get('scope') === 'plugin-update' && target.pathname === '/v1/settings/plugin-update'
      && url.searchParams.size === 2 && init?.method === 'GET') {
      return response({ current: '0.2.5', supported: true, automatic: false, phase: 'idle' })
    }
    sourceCalls.push(target.pathname)
    expect(url.searchParams.get('sessionId')).toBe('never-used')
    expect(url.searchParams.get('workspaceId')).toBe('alpha')
    if (target.pathname === '/v1/events/stream') {
      streams.push(init!.signal!)
      return new Response(new ReadableStream({ start(controller) { init?.signal?.addEventListener('abort', () => controller.close(), { once: true }) } }),
        { headers: { 'content-type': 'text/event-stream' } })
    }
    return response(target.pathname === '/health' ? { ok: true, phase: 'S6' } : page([]))
  }))
  const test = await fixture(), { view } = test
  let sources: ReturnType<typeof test.addSources> | undefined
  try {
    await view.flush()
    await view.click(view.findAll('nav[aria-label="主菜单"] button').find(button => button.textContent === '设置')!)
    expect(view.text()).toContain('插件更新')
    expect(view.text()).toContain('打开工作区会话后可配置')
    expect(sourceCalls).toEqual([])
    await act(async () => {
      test.sessions.list.set({ byId: { 'never-used': { id: 'never-used', retainedBy: { mainView: 1 } } } })
      sources = test.addSources(); await sources.await()
    })
    await view.flush()
    await view.click(view.findAll('button').find(button => button.textContent === '补充交办 / 新建任务 / 来源工具')!)
    await view.flush()
    expect(streams).toHaveLength(1)
    expect(streams[0]!.aborted).toBe(false)
    await act(async () => { await sources!.dispose(); sources = undefined })
    await view.flush()
    expect(streams[0]!.aborted).toBe(true)
    expect(view.text()).toContain('alpha 任务 A')
    expect(view.text()).toContain('beta 任务 B')
    expect(test.entries.get('main')).toBe(test.main)
    const before = sourceCalls.length
    await view.click(view.findAll('nav[aria-label="主菜单"] button').find(button => button.textContent === '设置')!)
    expect(view.text()).toContain('插件更新')
    expect(view.text()).toContain('打开工作区会话后可配置')
    expect(sourceCalls).toHaveLength(before)
  } finally { view.unmount(); await sources?.dispose(); await test.plugin.dispose(); vi.unstubAllGlobals() }
})

it('只有失败的当前任务可以确认重跑，继续和从头开始使用不同的操作并绑定原账本',async()=>{
  const item=row('failed-task','alpha')
  item.task={...item.task,trigger_kind:'manual',autonomy:'supervised',status:'failed',current_run_status:'failed',
    current_run_id:'old-run',trigger_enabled:null,step_done:1,step_total:3,unverified_count:0,open_decision_count:0,
    max_side_effect_level:'pure',controls:{revision:7,paused_at:null,deleted_at:null}}
  const requests:unknown[]=[]
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    const path=new URL(query.get('path')!,'http://orchestra.invalid').pathname
    if(path==='/v1/tasks/recovery-preview'){
      expect(query.get('ledgerId')).toBe(item.origin.ledger_id)
      const p=new URL(query.get('path')!,'http://orchestra.invalid').searchParams
      const action=p.get('action')
      return response({task_id:item.task_id,run_id:'old-run',revision:7,action,allowed:true,steps:[
        {name:'核对资料',status:action==='restart'?'rerun':'reuse',reason:'已核验',id:'a',depends_on:[]},
        {name:'整理记录',status:'rerun',reason:'未完成',id:'b',depends_on:['a']}]})
    }
    if(path==='/v1/local-roles' && JSON.parse(String(init?.body)).action==='team-list')return response({teams:[],roles:[]})
    if(init?.method==='POST'){
      requests.push({path,scope:query.get('scope'),ledger:query.get('ledgerId'),body:JSON.parse(String(init.body))})
      return response({})
    }
    if(path==='/v1/local-task-center')return response({...result(new URLSearchParams()),engine_state:'active',management_available:true,items:[item],next_cursor:null})
    if(path==='/health')return response({ok:true,scope:'task-center',management_available:true})
    return response(page([]))
  }))
  const test=await fixture(),view=test.view
  const button=(text:string)=>Array.from(view.container.querySelectorAll('button')).find(b=>b.textContent===text)!
  try{
    await view.flush()
    expect(view.text()).toContain('任务监管')
    await view.click(view.findAll('button').find(b=>b.textContent==='任务')!)
    await view.flush()
    expect(view.text()).toContain('我的任务')
    await view.click(button('列表'))
    await view.click(button('从头重跑'));await view.click(button('取消'))
    expect(requests).toHaveLength(0)
    await view.click(button('从失败步骤继续'));await view.flush();expect(view.container.querySelector('dialog')?.textContent).toContain('复用 1 步，重做 1 步');await view.click(button('确认继续'));await view.flush()
    await view.click(button('从头重跑'));await view.flush();await view.click(button('确认重跑'));await view.flush()
    expect(requests).toEqual(['retry_failed','restart'].map(action=>({path:'/v1/tasks/control',ledger:item.origin.ledger_id,scope:'task-manage',
      body:expect.objectContaining({task_id:item.task_id,action,expected_run_id:'old-run',expected_revision:7,operation_id:expect.any(String)})})))
  }finally{view.unmount();await test.plugin.dispose();vi.unstubAllGlobals()}
})

it('从流程中选择第二笔审批后仅打开该来源和运行的第二笔审批', async()=>{
  const live=row('A','alpha')
  live.task={...live.task,current_run_id:'r1',current_run_status:'running',run_count:1}
  const run=runSummary({task_id:'A',run_id:'r1'})
  const decisions=['d1','d2'].map(decision_id=>decisionView({decision_id}))
  const requested:string[]=[]
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    const endpoint=new URL(query.get('path')!, 'http://orchestra.invalid')
    switch(endpoint.pathname){
      case '/health':return response({ok:true,scope:'task-center',management_available:true})
      case '/v1/local-task-center':return response({...result(new URLSearchParams()),items:[live],management_available:true,engine_state:'active'})
      case '/v1/tasks/get':return response(live.task)
      case '/v1/runs/get':return response(run)
      case '/v1/runs':return response(page([run]))
      case '/v1/decisions':return response(page(decisions))
      case '/v1/decisions/get':{
        const id=endpoint.searchParams.get('decision_id')
        requested.push([query.get('scope'),query.get('ledgerId'),id].join('/'))
        return response(decisions.find(d=>d.decision_id===id))
      }
      default:return response(page([]))
    }
  }))
  const test=await fixture(),{view}=test
  try{
    await view.flush()
    expect(view.text()).toContain('任务监管')
    await view.click(view.findAll('button').find(b=>b.textContent==='任务')!)
    await view.flush()
    expect(view.text()).toContain('我的任务')
    await view.click(view.findAll('button').find(b=>b.textContent==='流程')!)
    await view.click(view.container.querySelector('button[aria-label="查看完整流程"]')!)
    await view.flush()
    await view.click(view.findAll('button').find(b=>b.textContent==='待办与返工')!)
    await view.flush()
    const actions=view.findAll('.flow-inline-check button')
    expect(actions).toHaveLength(2)
    await view.click(actions[1]!)
    await view.flush()
    expect([...new Set(requested)]).toEqual(['task-manage/'+live.origin.ledger_id+'/d2'])
  }finally{view.unmount();await test.plugin.dispose();vi.unstubAllGlobals()}
})
