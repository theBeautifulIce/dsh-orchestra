import { Supervision } from '../../src/client/panel/handoff-supervision.tsx'
import { supervisionInput } from '../../src/service/handoff-supervision.ts'
// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DshTaskCenter } from '../../src/client/dsh-task-center.tsx'
import type { TeamCommand } from '../../src/core/role-team.ts'
import { applySteps, loadSteps } from '../../src/infra/db/migrate.ts'
import { openDb } from '../../src/infra/sqlite/driver.ts'
import { createTeamCommands } from '../../src/service/role-team-chat.ts'
import { deferred, renderPanel, type PanelView } from './harness.ts'

const clean: (() => void)[] = []
afterEach(() => { while (clean.length) clean.pop()!(); vi.unstubAllGlobals() })
const ok = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data })

async function type(el: Element, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function button(panel: PanelView, label: string) {
  const found = panel.findAll('button').find(b => b.textContent?.trim() === label)
  if (!found) throw Error('找不到按钮 ' + label + ' · ' + panel.container.innerText?.slice(0, 250))
  return found as HTMLButtonElement
}
async function setup() {
  const db = openDb(':memory:')
  clean.push(() => db.raw.close())
  applySteps(db, loadSteps('src/infra/sqlite/migrations'))
  const dispatch = createTeamCommands()
  const requests: TeamCommand[] = []
  let drop = false
  const ctx = { db, workspaces: () => [], verify: async () => {},
    complete: vi.fn(async (body: unknown) => ({
      kind: 'proposal', name: '开发交付团队', goal: '发布测试版本',
      members: [{ role_id: null, name: '产品经理', duty: '定义范围', independent: false },
        ...(JSON.stringify(body).includes('增加复核') ?
          [{ role_id: null, name: '独立复核员', duty: '验收', independent: true }] : [])],
    })) }
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URL(String(input), 'http://localhost').searchParams
    const path = new URL(query.get('path')!, 'http://orchestra.invalid').pathname
    if (path === '/v1/local-task-center') return ok({
      items: [], decisions: [], total: 0, pending_decisions: 0, next_cursor: null, decision_next_cursor: null,
      lane_counts: { running: 0, attention: 0, upcoming: 0, finished: 0 }, workspaces: [], ledger_count: 1,
      unavailable_ledgers: 0, captured_at: '2026-12-01T08:00:00Z',
    })
    if (path === '/v1/local-roles' && init?.method === 'POST') {
      expect(query.get('scope')).toBe('role-manager')
      expect(query.has('workspaceId') || query.has('sessionId') || query.has('ledgerId')).toBe(false)
      const raw: TeamCommand = JSON.parse(String(init.body))
      requests.push(raw)
      const data = await dispatch(raw, ctx)
      if (drop && raw.action === 'team-save') { drop = false; throw Error('lost response') }
      return ok(data)
    }
    if(path==='/v1/local-roles'&&new URL(query.get('path')!,'http://orchestra.invalid').searchParams.get('history')==='proposals'){
      return ok({projects:[],proposal_next:null,proposals:[{
        role_id:'role',role_name:'技术编辑',proposal_id:'revision',created_at:'2026-12-01T08:00:00Z',
        task_title:'发布复核',changes:[{field:'brief',before:'原职责',after:'修订文稿',reason:'需要明确交付物',state:'accepted'}]
      }]})
    }
    if (path === '/v1/local-roles') return ok({ projects: [], roles: [], evidenceTasks: [], proposals: [] })
    throw Error('unexpected ' + path)
  })
  const panel = await renderPanel(<DshTaskCenter/>)
  clean.push(panel.unmount)
  const click = async (label: string) => { await panel.click(button(panel, label)); await panel.flush() }
  const ask = async (message: string, label: string) => {
    await type(panel.findAll('.tm-compose textarea')[0]!, message)
    await click(label + '　→')
  }
  const inputs = () => panel.findAll('.tm-form input:not([type=checkbox])')
  return { panel, ask, click, inputs, requests, loseResponse: () => { drop = true } }
}

it('切换到独立目录不会把暂停读取的任务列表报为断线，实际失败仍有提示', async () => {
  const late = deferred<Response>()
  let offline = false
  vi.stubGlobal('fetch', async (input: RequestInfo|URL, init?: RequestInit) => {
    const query = new URL(String(input),'http://localhost').searchParams
    const path = new URL(query.get('path')!, 'http://orchestra.invalid').pathname
    if (path === '/v1/local-task-center') return late.promise
    if (path !== '/v1/local-roles' || offline) throw Error('offline')
    return ok(init?.method === 'POST'
      ? { roles: [], teams: [] }
      : { projects: [], roles: [], evidenceTasks: [], proposals: [] })
  })
  const view = await renderPanel(<DshTaskCenter/>)
  clean.push(view.unmount)
  const click = async (label:string) => { await view.click(button(view,label)); await view.flush() }
  await click('角色管理')
  await click('团队管理')
  expect(view.container.textContent).toContain('团队目录')
  expect(view.container.textContent).not.toContain('服务未连接')
  expect(view.findAll('.ops-connection-notice')).toHaveLength(0)
  offline = true
  await click('刷新目录')
  expect(view.findAll('.tm-alert[role="alert"]')).toHaveLength(1)
  await click('任务')
  await act(async () => late.reject(Error('offline')))
  await view.flush()
  expect(view.container.textContent).toContain('服务未连接')
  expect(view.findAll('.ops-connection-notice')).toHaveLength(1)
})

it('从任务选团队或创建，放弃编辑后可回到原任务搜索',async()=>{
  const {panel,click,requests}=await setup()
  const search='[aria-label="搜索全部任务"]'
  await type(panel.findAll(search)[0]!, '保留筛选')
  await click('选择团队新建任务')
  expect(panel.container.textContent).toContain('选择执行团队')
  await click('＋ 新建团队')
  await click('开发交付 · 5 岗')
  await click('取消编辑')
  await click('放弃并离开')
  await click('返回任务列表')
  expect((panel.findAll(search)[0] as HTMLInputElement).value).toBe('保留筛选')
  expect(requests.every(request=>request.action==='team-list')).toBe(true)
})

it('continues one proposal, edits duties, recovers a lost reply and opens the same version through both entries', async () => {
  const { panel, ask, click, inputs, requests, loseResponse } = await setup()
  await click('主脑')
  await ask('创建开发交付团队', '生成方案')
  await ask('增加复核', '更新方案')
  expect(requests.at(-1)).toMatchObject({ action: 'team-propose', target: null, draft: { name: '开发交付团队' } })
  await type(inputs()[5]!, '验收并反馈')
  await click('核对团队　→')
  await click('返回编辑')
  await click('核对团队　→')
  expect(requests.some(r => r.action === 'team-save')).toBe(false)
  expect(panel.text()).toContain('验收并反馈')
  loseResponse()
  await click('确认创建')
  expect(panel.byRole('alert').length).toBeGreaterThan(0)
  await click('确认创建')
  const writes = requests.filter(r => r.action === 'team-save')
  expect(writes).toHaveLength(2)
  expect(writes[0]).toEqual(writes[1])
  expect(panel.text()).toContain('主脑拟定 · 用户修订')
  await click('团队管理')
  expect(panel.text()).toContain('开发交付团队')
  await click('编辑')
  expect(button(panel, '核对团队　→').disabled).toBe(true)
  await type(inputs()[2]!, '提交验收清单')
  await click('核对团队　→')
  await click('确认修改')
  await click('主脑')
  await click('团队变更记录')
  expect(panel.text()).toContain('v1 → v2')
  expect(panel.text()).toContain('职责调整 产品经理')
  expect(panel.text()).toContain('提交验收清单')
  expect(panel.text()).toContain('定义范围')
})

it('supports creation from zero, protects drafts, toggles availability and confirms removal separately', async () => {
  const { panel, click, inputs, requests } = await setup()
  await click('角色管理')
  await click('团队管理')
  await click('＋ 新建团队')
  await type(inputs()[0]!, '验收团队')
  await click('＋ 新建角色')
  await type(inputs()[2]!, '质检员')
  await type(inputs()[3]!, '验收清单')
  await click('主脑')
  await click('继续编辑')
  await click('核对团队　→')
  await click('确认创建')
  expect(panel.text()).toContain('验收团队')
  await click('停用')
  await click('确认修改')
  expect(panel.text()).toContain('已停用')
  expect(panel.text()).not.toContain('复制分工')
  await click('启用')
  await click('确认修改')
  await click('复制分工')
  expect(panel.findAll('textarea[readonly]')).toHaveLength(1)
  await click('删除')
  await click('取消')
  expect(requests.some(r => r.action === 'team-remove')).toBe(false)
  await click('删除')
  await click('确认删除')
  expect(panel.text()).toContain('暂无团队')
  expect(requests.some(r => r.action === 'team-propose')).toBe(false)
})

it('opens attention in its originating ledger and returns to the same selection without issuing any management action',async()=>{
  const requests:string[]=[]
  const task={task_id:'t1',title:'北岸双语发布包',status:'running',lane:'attention',current_run_id:'r1',run_count:1,
    step_total:36,step_done:17,open_decision_count:1,attention_reason:'核对三步返工',
    next_action:{kind:'decision',label:'核对返工决定',decision_id:'d1',run_id:'r1'},
    flow:{run_id:'r1',steps:[{node_run_id:'n1',node_type:'agent',title:'迁移说明',actor:'技术编辑',status:'started'}]}}
  const origin={ledger_id:'report-only',workspace_id:'w',session_id:'s',source_state:'archived',read_only:true}
  vi.stubGlobal('fetch', async(input:RequestInfo|URL,init?:RequestInit)=>{
    const request=new URL(String(input),'http://localhost').searchParams
    const u=new URL(request.get('path')!,'http://localhost')
    requests.push([init?.method,request.get('scope'),request.get('ledgerId'),u.pathname].join('/'))
    if(u.pathname==='/v1/local-task-center'){
      const lane=u.searchParams.get('lane')
      return ok({items:lane?[{task_id:task.task_id,task,origin}]:[],decisions:[],total:1,pending_decisions:1,next_cursor:null,
        lane_counts:{attention:1,running:0,upcoming:0,finished:0},workspaces:[{id:'w',label:'北岸'}],
        ledger_count:1,unavailable_ledgers:0,captured_at:'2026-12-16T01:00:00Z'})
    }
    if(u.pathname==='/v1/local-roles')return ok({teams:[],roles:[]})
    if(u.pathname==='/v1/tasks/get')return ok(task)
    return ok({items:[]})
  })
  const panel=await renderPanel(<DshTaskCenter/>)
  clean.push(panel.unmount)
  const click=async(label:string)=>{await panel.click(button(panel,label));await panel.flush()}
  await click('主脑')
  await click('待处理1')
  expect(panel.text()).toContain('技术编辑 · 迁移说明')
  expect(panel.text()).toContain('来源已归档')
  expect(panel.findAll('button').some(b=>b.textContent==='核对返工决定')).toBe(false)
  await click('查看任务　→')
  expect(requests).toContain('GET/task-center/report-only//v1/tasks/get')
  await click('返回主脑')
  expect(button(panel,'待处理1').getAttribute('aria-pressed')).toBe('true')
  expect(requests.some(r=>r.includes('task-manage'))).toBe(false)
})

it('主脑直达本机审批设置，按来源及记录恢复审核列表的筛选与键盘位置',async()=>{
  const origin={ledger_id:'test',workspace_id:'w',session_id:'s',source_state:'archived',read_only:true}
  const requests:string[]=[]
  vi.stubGlobal('fetch', async(input:RequestInfo|URL,init?:RequestInit)=>{
    const request=new URL(String(input),'http://localhost').searchParams
    const u=new URL(request.get('path')!,'http://localhost')
    requests.push([init?.method,request.get('ledgerId'),u.pathname].join('/'))
    if(u.pathname==='/v1/local-task-center'){
      const records=u.searchParams.get('records')==='brain'?[1,2].map(i=>({
        origin:{...origin,ledger_id:'ledger'+i},id:'a',at:'2026-12-16T01:00:00Z',task_id:'t',run_id:'r',
        title:'工具'+i,status:'转人工审核',task_title:'任务',details:[]})):undefined
      return ok({items:[],records,decisions:[],total:0,pending_decisions:0,next_cursor:null,
        lane_counts:{attention:0,running:0,upcoming:0,finished:0},workspaces:[],
        ledger_count:2,unavailable_ledgers:0,captured_at:'2026-12-16T01:00:00Z'})
    }
    if(u.pathname==='/v1/local-roles')return ok({teams:[],roles:[]})
    if(u.pathname==='/v1/tasks/get')return ok({task_id:'t',title:'任务',status:'running',current_run_id:'r',run_count:1})
    return ok({items:[]})
  })
  const panel=await renderPanel(<DshTaskCenter sourceFetcher={async input=>{
    const path=new URL(String(input)).pathname
    if(path==='/health')return ok({native_execution_permissions_enabled:true})
    if(path==='/v1/settings/execution-permissions')return ok({mode:'brain',revision:1})
    return new Response('',{headers:{'content-type':'text/event-stream'}})
  }}/>)
  clean.push(panel.unmount)
  const click=async(label:string)=>{await panel.click(button(panel,label));await panel.flush()}
  await click('主脑')
  await click('待处理0')
  await click('审批设置')
  expect(panel.container.querySelector<HTMLSelectElement>('#execution-permission-mode')?.value).toBe('brain')
  expect(panel.text()).toContain('本机各会话共用')
  expect(panel.container.querySelector('#memory-capability-title')).toBeNull()
  await click('返回主脑')
  expect(button(panel,'待处理0').getAttribute('aria-pressed')).toBe('true')
  expect(document.activeElement).toBe(button(panel,'审批设置'))
  await click('工具审核记录')
  const filter=()=>panel.container.querySelector<HTMLInputElement>('[aria-label="本页关键词"]')!
  await type(filter(),'工具2')
  await panel.click(panel.findAll('.approval-row-open')[0] as HTMLButtonElement)
  await click('查看所属运行')
  expect(requests).toContain('GET/ledger2//v1/tasks/get')
  await click('返回主脑')
  expect(filter().value).toBe('工具2')
  expect(panel.findAll('.approval-row-open')).toHaveLength(1)
  expect(document.activeElement).toBe(panel.findAll('.approval-row-open')[0])
})

it('prepares editable teams from both entries without model calls, implicit reuse or early writes', async () => {
  const { panel, click, inputs, requests } = await setup()
  await click('角色管理')
  await click('团队管理')
  await type(panel.container.querySelector<HTMLInputElement>('[aria-label="筛选团队"]')!, '另一组')
  await click('＋ 新建团队')
  await type(inputs()[0]!, '交付一队')
  await type(inputs()[1]!, '保留测试目标')
  await click('开发交付 · 5 岗')
  expect(document.activeElement).toBe(inputs()[0])
  expect((inputs()[0] as HTMLInputElement).value).toBe('交付一队')
  expect((inputs()[1] as HTMLInputElement).value).toBe('保留测试目标')
  expect(panel.findAll('.tm-members li')).toHaveLength(5)
  expect(panel.text()).not.toContain('安全合规审查 · 4 岗')
  await click('核对团队　→')
  expect(requests.filter(c => c.action !== 'team-list')).toEqual([])
  await click('确认创建')
  expect(panel.container.querySelector<HTMLInputElement>('[aria-label="筛选团队"]')!.value).toBe('')
  expect(panel.findAll('.tm-entry')[0]?.textContent).toContain('交付一队')
  const first = requests.find(c => c.action === 'team-save')
  expect(first?.definition.members.map(m => [m.name,m.independent])).toEqual([
    ['产品经理',false],['架构师',false],['开发工程师',false],['测试工程师',true],['交付经理',false],
  ])
  await click('编辑')
  expect(panel.text()).not.toContain('开发交付 · 5 岗')
  await click('取消编辑')
  await click('放弃并离开')
  await click('主脑')
  await click('＋ 新建团队')
  await click('开发交付 · 5 岗')
  expect(button(panel,'核对团队　→').disabled).toBe(true)
  for (const [i, member] of first!.definition.members.entries()) {
    await click('复用「' + member.name + '」')
    expect(document.activeElement).toBe(panel.findAll('.tm-members select')[i])
  }
  await click('核对团队　→')
  await click('确认创建')
  const second = requests.filter(c => c.action === 'team-save')[1]!
  expect(second.definition.members.map(m => [m.kind,m.duty,m.independent])).toEqual(
    first!.definition.members.map(m => ['existing',m.duty,m.independent]))
  await click('＋ 新建团队')
  await click('安全合规审查 · 4 岗')
  await click('核对团队　→')
  expect(panel.text()).toContain('合规复核员')
  await click('返回编辑')
  await click('取消编辑')
  await click('放弃并离开')
  expect(requests.filter(c => c.action === 'team-save')).toHaveLength(2)
  expect(requests.some(c => c.action === 'team-propose')).toBe(false)
})

it('keeps same-ID runs separate, excludes unavailable receipts and discards a late page', async () => {
  const pending = deferred<Response>()
  const reads: string[] = []
  let paused = false
  const origin = (ledger: string) => ({
    ledger_id: ledger, workspace_id: 'w', session_id: 's', source_state: ledger === 'lost' ? 'unavailable' : 'available',
  })
  const item = (id: string) => ({ origin: origin(id), task_id:'task', task:{
    task_id:'task', title:id, status:'running', lane:'attention', current_run_id:'run', run_count:1,
    step_total:1, step_done:0, open_decision_count:1, attention_reason:'待复核',
  }})
  const data = (ledger: string) => ok({
    task_id: ledger === 'wrong' ? 'unrelated' : 'task', run_id:'run', group:'steps', order:'sequence', items:[],
    total:{tokens:ledger === 'one' ? 100 : 300, token_partial:false},
    brain:{tokens:ledger === 'one' ? 20 : 30, count:1, partial:false, planned:true},
  })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const params = new URL(String(input),'http://localhost').searchParams
    const u = new URL(params.get('path')!, 'http://localhost')
    if (u.pathname === '/v1/local-roles') return ok({teams:[],roles:[]})
    if (u.pathname === '/v1/local-task-center') return ok({
      items: u.searchParams.get('lane') ? ['one','two','wrong','lost'].map(item) : [],
      total:4, decisions:[], pending_decisions:0, next_cursor:null,
      lane_counts:{attention:4,running:0,upcoming:0,finished:0},workspaces:[{id:'w',label:'审阅'}],
      ledger_count:4, unavailable_ledgers:0, captured_at:'2026-12-16T01:00:00Z',
    })
    if (u.pathname !== '/v1/run-usage') return ok({items:[]})
    const ledger = params.get('ledgerId')!
    reads.push([init?.method,params.get('scope'),ledger,u.searchParams.get('run_id')].join('/'))
    return paused ? pending.promise : data(ledger)
  })
  const view = await renderPanel(<DshTaskCenter/>)
  clean.push(view.unmount)
  const click = async (name: string) => { await view.click(button(view,name)); await view.flush() }
  await click('主脑')
  expect(reads).toEqual([])
  await click('查看本页用量')
  expect(reads).toEqual(['one','two','wrong'].map(k => 'GET/task-center/'+k+'/run'))
  expect(view.text()).toContain('本页已记录 450 Token')
  expect(view.text()).toContain('主脑用量 50 Token')
  expect(view.text()).toContain('2 项暂不可读')
  expect(view.findAll('.mdesk-row').map(el=>el.querySelector('.md-usage b')?.textContent))
    .toEqual(['120 Token','330 Token',undefined,undefined])
  await click('收起本页用量')
  paused = true
  await click('查看本页用量')
  expect(view.text()).not.toContain('450 Token')
  await click('待处理4')
  pending.resolve(data('one'))
  await view.flush()
  expect(view.text()).not.toContain('Token')
  expect(button(view,'查看本页用量').getAttribute('aria-expanded')).toBe('false')
})

it.each([
  [false, false], [true, false], [false, true],
])('replaces only preset-supplied fields after preview (name edited %s, goal edited %s)', async (nameEdited, goalEdited) => {
  const { panel, click, inputs, requests } = await setup()
  await click('主脑')
  await click('＋ 新建团队')
  if (nameEdited) await type(inputs()[0]!, '开发交付团队')
  await click('开发交付 · 5 岗')
  if (goalEdited) await type(inputs()[1]!, '只核对交付记录')
  await click('核对团队　→')
  await click('返回编辑')
  for (let i = 0; i < 5; i++) await click('移除')
  await click('安全合规审查 · 4 岗')
  expect((inputs()[0] as HTMLInputElement).value).toBe(nameEdited ? '开发交付团队' : '安全合规审查团队')
  expect((inputs()[1] as HTMLInputElement).value).toBe(goalEdited ? '只核对交付记录' : '依据既有制度、配置记录和整改材料出具审查意见。')
  await click('核对团队　→')
  expect(panel.text()).toContain('合规复核员')
  expect(requests.every(r => r.action === 'team-list')).toBe(true)
})

it('咨询只发本次问题，切换同名任务或撤销权限后丢弃旧答复',async()=>{
  const late=deferred<Response>(), sent:Record<string,unknown>[]=[]
  let allowed=true
  const item=(id:string)=>({
    origin:{ledger_id:id.repeat(64),workspace_id:'w',session_id:id,source_state:'available',read_only:!allowed},
    task_id:'task',task:{task_id:'task',title:'同名任务',current_run_id:'run',status:'running',lane:'running',run_count:1},
  })
  vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
    const params=new URL(String(input),'http://localhost').searchParams
    const u=new URL(params.get('path')!,'http://localhost')
    if(u.pathname==='/v1/local-roles')return ok({teams:[],roles:[]})
    if(u.pathname==='/v1/local-task-center')return ok({
      engine_state:'active',items:['a','b'].map(item),workspaces:[{id:'w',label:'项目'}],decisions:[],
      total:2,pending_decisions:0,next_cursor:null,ledger_count:2,unavailable_ledgers:0,
      lane_counts:{running:2,attention:0,upcoming:0,finished:0},captured_at:'2026-12-16T01:00:00Z',
    })
    if(init?.method==='POST'){
      const body=JSON.parse(String(init.body))
      sent.push({...body,path:u.pathname,scope:params.get('scope')})
      if(sent.length===1)return late.promise
      return ok({...body,answer:'本次答复',meter:{tokens:780,elapsed:4300,partial:false},
        ...(sent.length===3?{run:'other'}:{})})
    }
    return ok({items:[]})
  })
  const view=await renderPanel(<DshTaskCenter/>)
  clean.push(view.unmount)
  const click=async(label:string)=>{await view.click(button(view,label));await view.flush()}
  await click('主脑')
  const choose=async(i:number)=>{await act(async()=>{
    const select=view.findAll('#md-topic')[0] as HTMLSelectElement
    select.selectedIndex=i;select.dispatchEvent(new Event('change',{bubbles:true}))
  })}
  const ask=async(text:string)=>{
    await type(view.findAll('.md-consult textarea')[0]!,text)
    await click('发送咨询 · 消耗 Token')
  }
  const local = view.findAll('[aria-label="本地进度查询"]')[0]!
  await type(local,'谁在执行？')
  await click('查询进度')
  expect(view.findAll('.md-answer')[0]?.textContent).toContain('执行中 2 项')
  await type(local,'不要调整甲和乙的分工')
  await click('查询进度')
  expect(view.findAll('.md-answer')[0]?.textContent).toContain('未执行任何变更')
  expect(view.findAll('.md-answer button')).toHaveLength(0)
  await choose(1)
  expect(view.findAll('.md-answer')).toHaveLength(0)
  expect(sent).toEqual([])
  await ask('旧问题')
  await choose(2)
  late.resolve(ok({source:'a'.repeat(64),task:'task',run:'run',answer:'旧回答'}))
  await view.flush()
  expect(view.text()).not.toContain('旧回答')
  await ask('新问题')
  expect(view.text()).toContain('780 Token')
  expect(sent[1]).toEqual({question:'新问题',task:'task',source:'b'.repeat(64),run:'run',confirmed:true,
    scope:'brain-consult',path:'/v1/local-consult'})
  await ask('问题三')
  expect(view.text()).toContain('未能核对答复')
  expect(view.text()).not.toContain('本次答复')
  allowed=false
  await click('刷新监管记录')
  expect(view.findAll('#md-topic')).toHaveLength(0)
  expect(sent).toHaveLength(3)
})

it.each([['核对通过','approved'],['退回补证','returned'],['撤回申请','withdrawn']])('全局入口办理 %s 必须携带所选来源、任务、运行与申请编号',async(label,result)=>{
  const target={source:'e'.repeat(64),task:'selected-task',run:'selected-run'}
  const time=Date.now(),policy={mode:'manual',at:time,until:0,revision:1}
  const sent:unknown[]=[]
  const id='f'.repeat(64)
  vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
    const body=supervisionInput.parse(JSON.parse(String(init?.body)))
    if(body.action==='read')return ok({policy,global:policy,effective:policy,history:[],time,cases:sent.length?[]:[{
      target,id,title:'同名任务',proof:{step:8,node:'producer',files:1,consumers:[],status:'complete'},grant:policy,
      opened:time,until:time+10000,state:'pending',handler:'user',reported:false,
    }]})
    sent.push(body)
    return ok({result:{id},replayed:false})
  })
  const dialog=window.HTMLDialogElement.prototype
  const show=dialog.showModal,close=dialog.close
  dialog.showModal=function(){this.open=true}
  dialog.close=function(){this.open=false}
  clean.push(()=>{dialog.showModal=show;dialog.close=close})
  const view=await renderPanel(<Supervision label="交接审批与上报"/>)
  clean.push(view.unmount)
  const click=async(text:string)=>{await view.click(button(view,text));await view.flush()}
  await click('交接审批与上报')
  expect(view.text()).toContain('selected-run')
  await click(label)
  expect(sent).toEqual([])
  await click('确认提交')
  expect(sent).toEqual([expect.objectContaining({target,action:'resolve',result,case_id:id,confirm:true})])
})

it('reads prior role decisions from the brain without carrying approval controls or making model calls',async()=>{
  const {panel,click,requests}=await setup()
  await click('主脑')
  const before=requests.length
  await click('角色建议记录')
  expect(panel.text()).toContain('技术编辑 · 角色优化')
  expect(panel.text()).toContain('已采纳 1')
  expect(panel.text()).toContain('修订文稿')
  expect(panel.text()).not.toContain('撤销采纳')
  expect(requests).toHaveLength(before)
  await click('返回主脑')
  expect(panel.text()).toContain('任务监管')
})
