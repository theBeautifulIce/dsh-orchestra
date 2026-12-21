// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { DshLocalPanel } from '../../src/client/dsh-local-panel.tsx'
import { defaultRole, type FixedRole } from '../../src/core/fixed-role.ts'
import { renderPanel, page, taskSummary, type PanelView } from './harness.ts'

const role = '019af725-1721-71ad-8852-e1a41ea04001'
const project = 'a'.repeat(64)
const origin = { ledger_id: 'c'.repeat(64), workspace_id: 'alpha', session_id: 'original-session', source_state: 'available' }
const otherOrigin = { ledger_id: 'd'.repeat(64), workspace_id: 'beta', session_id: 'second-session', source_state: 'available' }
const ok = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data })

function button(view: PanelView, text: string) {
  const result = view.findAll('button').find(e => e.textContent?.trim() === text)
  if (!result) throw new Error('找不到按钮 ' + text)
  return result
}
function control<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(view: PanelView, label: string): T {
  const match = view.findAll('label').find(el => el.firstChild?.textContent?.trim() === label)
  const element = match?.querySelector<T>('input,select,textarea')
  if (!element) throw new Error('找不到设置 ' + label)
  return element
}
function host(offPage=false,linked=false) {
  let definition: FixedRole = { ...defaultRole, name: '核验员', brief: '核验项目材料', tools: ['read'] }
  let version = 1, adopted = false, autoSuggest = false, removed = false
  const calls: { scope: string | null; ledger: string | null; path: string; method: string; source: boolean }[] = []
  const writes: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URL(String(input), 'http://localhost').searchParams
    const target = new URL(query.get('path')!, 'http://orchestra.invalid')
    const path = target.pathname
    const method = init?.method ?? 'GET'
    calls.push({ scope: query.get('scope'), ledger: query.get('ledgerId'), path, method, source: query.has('sessionId') || query.has('workspaceId') })
    if (path === '/v1/local-task-center') return ok({
      items: [], decisions: [], total: 0, pending_decisions: 0, next_cursor: null, decision_next_cursor: null,
      lane_counts: { running: 0, attention: 0, upcoming: 0, finished: 0 }, workspaces: [], ledger_count: 1, unavailable_ledgers: 0, captured_at: '2026-12-01T08:00:00Z'
    })
    if (path === '/v1/local-roles' && method === 'POST') {
      const body = JSON.parse(String(init?.body))
      writes.push(body)
      if (body.action === 'auto-suggest') { autoSuggest=body.enabled; return ok(version) }
      if (['save','delete','set-enabled'].includes(body.action) && body.base !== version) return Response.json({
        ok: false, schema_version: 1, as_of_seq: 0,
        error: { code: 'WORKFLOW_REVISION_CONFLICT', message: '角色已被修改，请刷新后核对', retryable: false }
      }, { status: 409 })
      if (body.action === 'save') definition = body.definition
      if (body.action === 'set-enabled') definition={...definition,enabled:body.enabled}
      if (body.action === 'delete') removed=true
      if (body.action === 'accept') { adopted = true; definition = { ...definition, instructions: '采纳后核验原始版本' } }
      return ok(++version)
    }
    if (path === '/v1/local-roles' && offPage) return ok({
      compact:true,projects:[],roles:[],evidenceTasks:[],page:{start:0,total:0,limit:12},
      targets:[{id:role,definition:{name:definition.name,brief:definition.brief,projects:[]}}],
      proposals:target.searchParams.get('role')!=='new'?[]:[{
        role_id:null,proposal_id:role,task_title:'归档复核',created_at:'2026-12-01T08:10:00Z',project:null,
        changes:[
          {field:'name',before:'',after:definition.name,reason:'已建档',state:'accepted'},
          {field:'instructions',before:'',after:'采纳后核验原始版本',reason:'原文核对',state:adopted?'accepted':'pending'},
        ],
      }],
    })
    if (path === '/v1/local-roles') return ok({
      projects: [{ id: project, workspace_id: 'alpha', label: '项目甲' }, { id: 'b'.repeat(64), workspace_id: 'beta', label: '项目乙' }], evidenceTasks: [],
      roles: removed ? [] : [{
        id: role, version, definition, team_refs:linked?[{id:'a',name:'一队',duty:'独立复核',enabled:true},{id:'b',name:'二队',duty:'检查清单',enabled:false}]:[], first_review_30d:{passed:2,reviewed:3,unknown:1}, auto_suggest:autoSuggest, image: null, position: 50, art_revision: 0, completed: 5, grade: 'SR', active: 0, queued: 0,
        tasks: [{ role_id: role, origin, title: '第一次核验', task_id: 'task-a', run_id: 'run-a', accepted: 1 },
        ...Array.from({ length: 4 }, (_, i) => ({ role_id: role, origin: otherOrigin, title: '乙项目核验' + i, task_id: 'task-b' + i, run_id: 'run-b' + i, accepted: 1 }))]
      }],
      proposals: removed ? [] : [{
        role_id: role, proposal_id: '019af725-1721-71ad-8852-e1a41ea04002', task_id: 'task-a',
        task_title: '第一次核验', project, created_at: '2026-12-01T08:10:00Z',
        changes: [{ field: 'instructions', before: '', after: '采纳后核验原始版本', reason: '已核对原始回执', state: adopted ? 'accepted' : 'pending' }]
      }, {
        role_id: role, proposal_id: '019af725-1721-71ad-8852-e1a41ea04003', task_id: 'task-previous',
        task_title: '早期材料核验', project: null, created_at: '2026-11-30T08:10:00Z',
        changes: [{ field: 'instructions', before: '', after: '按编号归类', reason: '旧任务回执', state: 'dismissed' }]
      }]
    })
    if (path === '/v1/local-role-options') return ok({
      models: [], scope_project: target.searchParams.get('project'),
      projects: { [project]: { paired: false, mcp: ['mcp__fixture__search'], plugins: ['fixture-provider'] }, ['b'.repeat(64)]: {} },
      local_tools:[{id:'bili_hot',label:'查看综合热门视频',source:'B 站插件'},{id:'orchestra_public_read',label:'查询资讯、热点和日报',source:'AI HOT 技能'}],
      local_skills:[{id:'aihot',label:'AI HOT',source:'本机技能'}],
    })
    if (path === '/v1/tasks/get') return ok(taskSummary({ task_id: 'task-a', title: '第一次核验', current_run_id: 'run-a' }))
    if (path === '/health') return ok({ ok: true, scope: 'task-center', management_available: false })
    return ok(page([]))
  }))
  return { calls, writes, editExternally() { definition = { ...definition, instructions: '另一位编辑者已确认的规范' }; version++ } }
}

it('enters roles without a selected session, keeps rarity on the frame without reading artwork and follows history through its original ledger', async () => {
  const backend = host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.flush()
    await view.click(button(view, '角色管理'))
    await view.flush()
    expect(backend.calls.filter(c => c.path === '/v1/local-roles')).toEqual([{ scope: 'task-center', ledger: null, path: '/v1/local-roles', method: 'GET', source: false }])
    await view.click(button(view, '核验员'))
    expect(view.text()).not.toContain('卡面')
    expect(view.findAll('.role-detail-header.role-frame.SR')).toHaveLength(1)
    expect(view.findAll('input[type=file],.role-detail-header img,canvas.dust')).toHaveLength(0)
    expect(backend.writes).toHaveLength(0)
    await view.click(button(view, '履历与任务'))
    await view.click(button(view, '第一次核验'))
    await view.flush()
    expect(backend.calls).toContainEqual({ scope: 'task-center', ledger: origin.ledger_id, path: '/v1/tasks/get', method: 'GET', source: false })
    await view.click(button(view, '返回角色管理'))
    expect(view.findAll('[data-orchestra-role-workbench]')).toHaveLength(1)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('keeps inherited project values when a field only receives focus', async () => {
  const backend = host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.flush()
    await view.click(button(view, '角色管理'))
    await view.flush()
    await view.click(button(view, '核验员'))
    const selector = control<HTMLSelectElement>(view, '当前配置')
    await act(async () => { selector.value = project; selector.dispatchEvent(new Event('change', { bubbles: true })) })
    await view.click(button(view,'可用能力'))
    expect(view.text()).toContain('DSH 内置工具')
    const toolSearch = view.findAll('input[aria-label="搜索工具"]')[0] as HTMLInputElement
    await act(async () => { toolSearch.focus(); toolSearch.blur() })
    await view.click(button(view, '保存角色设定'))
    await view.flush()
    expect(backend.writes[0]).toMatchObject({ action: 'save', role_id: role, base: 1 })
    const saved = backend.writes[0]!.definition as FixedRole
    expect(saved.overrides[project]?.tools).toBeUndefined()
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('opens each suggestion separately and refreshes its status and role settings after accepting all changes', async () => {
  const backend = host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.flush()
    await view.click(button(view, '角色管理'))
    await view.flush()
    await view.click(button(view, '核验员'))
    await view.click(button(view, '主脑建议'))
    const [current, previous] = view.findAll('.role-proposals details') as HTMLDetailsElement[]
    expect([current!.open, previous!.open]).toEqual([false, false])
    expect(current!.querySelector('time')?.dateTime).toBe('2026-12-01T08:10:00Z')
    expect(current!.querySelector('summary')?.textContent).toContain('项目甲 · 第一次核验')
    expect(previous!.querySelector('summary')?.textContent).toContain('已忽略 1')
    await view.click(current!.querySelector('summary')!)
    expect([current!.open, previous!.open]).toEqual([true, false])
    expect(current!.querySelector('.role-proposal-comparison')?.textContent).toContain('建议改为采纳后核验原始版本')
    await view.click(button(view, '采纳全部 1 项'))
    await view.flush()
    expect(backend.writes[0]).toMatchObject({
      action: 'accept', proposal_id: '019af725-1721-71ad-8852-e1a41ea04002', fields: ['instructions'],
    })
    expect(current!.open).toBe(true)
    expect(current!.querySelector('summary')?.textContent).toContain('已采纳 1')
    await view.click(current!.querySelector('summary')!)
    await view.click(previous!.querySelector('summary')!)
    expect([current!.open, previous!.open]).toEqual([false, true])
    await view.click(button(view, '角色设定'))
    expect(control<HTMLTextAreaElement>(view, '工作说明').value).toBe('采纳后核验原始版本')
    await view.click(button(view, '保存角色设定'))
    expect(backend.writes.at(-1)).toMatchObject({ action: 'save', base: 2 })
    expect(backend.calls.filter(c => c.method === 'POST').every(c => c.scope === 'role-manager' && !c.source && !c.ledger)).toBe(true)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('continues a partially adopted suggestion even when the new role is outside the directory page',async()=>{
  const backend=host(true),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'))
    await view.flush()
    await view.click(button(view,'查看主脑建议'))
    await view.flush()
    await view.click(view.findAll('.role-proposals details summary')[0]!)
    expect(view.findAll('.role-proposals')[0]?.textContent).not.toContain('创建角色所需字段已被忽略')
    await view.click(button(view,'采纳全部 1 项'))
    await view.flush()
    expect(backend.writes).toEqual([{action:'accept',proposal_id:role,fields:['instructions']}])
    expect(view.findAll('.role-proposals summary')[0]?.textContent).toContain('已采纳 2')
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('keeps the all-project grade and filters the visible task history when the operator chooses one project', async () => {
  host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理'))
    await view.flush()
    const selected = control<HTMLSelectElement>(view, '项目')
    await act(async () => { selected.value = project; selected.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(view.findAll('.role-grid .role-frame.SR')).toHaveLength(1)
    expect(view.text()).toContain('本项目完成 1')
    await view.click(button(view, '核验员'))
    await view.click(button(view, '履历与任务'))
    expect(view.text()).toContain('第一次核验')
    expect(view.text()).not.toContain('乙项目核验')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('reloads the current role fields and revision after a conflicting save', async () => {
  const backend = host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理'))
    await view.flush()
    await view.click(button(view, '核验员'))
    backend.editExternally()
    await view.click(button(view, '保存角色设定'))
    await view.flush()
    expect(view.byRole('alert')).toHaveLength(1)
    await view.click(button(view, '刷新'))
    await view.flush()
    expect(control<HTMLTextAreaElement>(view, '工作说明').value).toBe('另一位编辑者已确认的规范')
    await view.click(button(view, '保存角色设定'))
    expect(backend.writes.at(-1)).toMatchObject({ action: 'save', base: 2 })
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('enables automatic suggestions only on an explicit role action and can turn them off without changing the role draft',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  const toggle=()=>view.findAll('input').find(e=>e.parentElement?.textContent?.trim()==='任务验收后自动生成优化建议') as HTMLInputElement
  try {
    await view.flush();await view.click(button(view,'角色管理'));await view.flush();await view.click(button(view,'核验员'));await view.click(button(view,'主脑建议'))
    expect(toggle().checked).toBe(false)
    expect(backend.writes).toEqual([])
    await act(async()=>{toggle().click()});await view.flush()
    expect(toggle().checked).toBe(true)
    await act(async()=>{toggle().click()});await view.flush()
    expect(toggle().checked).toBe(false)
    expect(backend.writes).toEqual([{action:'auto-suggest',role_id:role,base:1,enabled:true},{action:'auto-suggest',role_id:role,base:1,enabled:false}])
    expect(backend.calls.filter(c=>c.method==='POST').every(c=>c.scope==='role-manager'&&!c.source)).toBe(true)
  } finally {view.unmount();vi.unstubAllGlobals()}
})

it('exposes a compact frame with no illustration, filterable by earned grade, and moves evidence to history', async () => {
  host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理')); await view.flush()
    expect(view.findAll('.role-directory-count')[0]?.textContent).toContain('已启用 1 位角色 · 2 个项目')
    expect(view.findAll('.role-summary-stats dd').map(x => x.textContent)).toEqual(['5','0','0 / 0'])
    expect(view.findAll('.role-summary img,.role-summary canvas,.role-banner')).toHaveLength(0)
    expect(view.text()).not.toContain('30 天首验通过')
    expect(view.findAll('h2').some(h=>h.textContent==='主脑建议')).toBe(false)
    const rank = control<HTMLSelectElement>(view, '履历筛选')
    await act(async () => { rank.value='UR'; rank.dispatchEvent(new Event('change', {bubbles:true})) })
    expect(view.findAll('.role-summary')).toHaveLength(0)
    expect(view.text()).toContain('没有符合筛选条件的角色。')
    await act(async () => { rank.value='SR'; rank.dispatchEvent(new Event('change', {bubbles:true})) })
    await view.click(button(view, '核验员'))
    expect(view.findAll('[data-section]')).toHaveLength(6)
    expect(view.findAll('input[type=file]')).toHaveLength(0)
    await view.click(button(view, '履历与任务'))
    expect(view.text()).toContain('30 天首验通过 2 / 3')
    expect(view.text()).toContain('执行分析')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('allows explicit project selection, groups tools by source, and saves the selected skill and tool separately',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'));await view.flush();await view.click(button(view,'核验员'));await view.flush()
    await view.click(button(view,'适用范围'))
    const scope=control<HTMLSelectElement>(view,'适用项目')
    expect(scope.selectedOptions[0]?.textContent).toBe('不限项目')
    await act(async()=>{scope.value='selected';scope.dispatchEvent(new Event('change',{bubbles:true}))})
    expect((button(view,'保存角色设定') as HTMLButtonElement).disabled).toBe(true)
    await view.click(button(view,'工作说明'))
    await view.click(button(view,'请选项目或改为不限项目'))
    await vi.waitFor(()=>expect(document.activeElement).toBe(scope))
    const choose=async(label:string,text:string)=>{
      const group=view.findAll('.role-picker').find(el=>el.querySelector('.role-picker-title strong')?.textContent===label)!
      const details=group.querySelector('details')
      if(details)await act(async()=>{details.open=true})
      const choice=[...group.querySelectorAll('label')].find(option=>option.textContent?.includes(text))!.querySelector('input')!
      await act(async()=>choice.click())
    }
    await choose('项目','项目甲')
    await view.click(button(view,'可用能力'))
    await choose('工具','查看综合热门视频')
    const optional = view.findAll('input[aria-label="bili_hot 设为可选"]')[0] as HTMLInputElement
    expect(optional.checked).toBe(false)
    await act(async()=>optional.click())
    expect(view.text()).toContain('必需 → 可选')
    expect(view.findAll('input[aria-label="read 设为可选"]')).toHaveLength(0)
    const chooseKind=async (name:string)=>view.click(view.findAll('.role-kind-switch button').find(b=>b.textContent?.startsWith(name))!)
    await chooseKind('技能')
    await choose('技能','AI HOT')
    await chooseKind('工具')
    expect(view.findAll('.role-choice-group').map(el=>el.textContent)).toContainEqual(expect.stringContaining('B 站插件'))
    expect(view.findAll('.role-choice-group').map(el=>el.textContent)).toContainEqual(expect.stringContaining('DSH 内置工具'))
    await view.click(button(view,'保存角色设定'))
    expect(backend.writes.at(-1)).toMatchObject({definition:{projects:[project],tools:['read','bili_hot'],optional_tools:['bili_hot'],skills:['aihot'],plugins:[]}})
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('keeps the chosen project in scope, protects drafts and saves once with the keyboard',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'));await view.flush();await view.click(button(view,'核验员'));await view.flush()
    const select=async (name:string,value:string)=>{
      const input=control<HTMLSelectElement>(view,name)
      await act(async()=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}))})
    }
    await select('当前配置',project)
    await view.click(button(view,'适用范围'))
    await select('适用项目','selected')
    await view.click(button(view,'工作说明'))
    expect(control<HTMLSelectElement>(view,'当前配置').value).toBe(project)
    await view.click(button(view,'返回角色列表'))
    expect(view.text()).toContain('离开会丢失这次修改')
    expect(backend.writes).toHaveLength(0)
    await view.click(button(view,'继续编辑'))
    await view.click(button(view,'工作说明'))
    expect(document.activeElement?.getAttribute('data-section')).toBe('edit')
    const editor=control<HTMLTextAreaElement>(view,'工作说明')
    const save=new KeyboardEvent('keydown',{key:'s',ctrlKey:true,bubbles:true,cancelable:true})
    await act(async()=>{editor.dispatchEvent(save)})
    await view.flush()
    expect(save.defaultPrevented).toBe(true)
    expect(backend.writes).toHaveLength(1)
    expect(backend.writes[0]).toMatchObject({action:'save',base:1,definition:{projects:[project]}})
    expect(view.text()).toContain('已保存 · 第 2 版')
    await view.click(button(view,'返回角色列表'))
    expect(document.activeElement).toBe(button(view,'核验员'))
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('已有角色直接编辑职责，放大与跨区切换保留草稿和项目覆盖，搜索回车不提交',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel/>)
  try{
    await view.click(button(view,'角色管理'));await view.flush()
    await view.click(button(view,'核验员'));await view.flush()
    const active=()=>view.findAll('[data-section]:not([hidden])').map(el=>el.getAttribute('data-section'))
    expect(active()).toEqual(['edit'])
    const editor=control<HTMLTextAreaElement>(view,'工作说明')
    await view.click(button(view,'放大编辑'))
    expect(view.findAll('.role-editor[data-expanded]')).toHaveLength(1)
    const enter=async (input:HTMLTextAreaElement|HTMLInputElement,value:string)=>{
      await act(async()=>{
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value')!.set!.call(input,value)
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })
    }
    const instructions='逐条核实原始材料。\n'.repeat(180)
    await enter(editor,instructions)
    await act(async()=>{editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})
    expect(view.findAll('.role-editor[data-expanded]')).toHaveLength(0)
    const scope=control<HTMLSelectElement>(view,'当前配置')
    await act(async()=>{scope.value=project;scope.dispatchEvent(new Event('change',{bubbles:true}))})
    await enter(editor,'项目专用说明')
    await view.click(button(view,'可用能力'));await view.flush()
    expect(active()).toEqual(['tools'])
    const search=view.findAll('input[aria-label="搜索工具"]')[0] as HTMLInputElement
    await enter(search,'热门')
    const key=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})
    await act(async()=>{search.dispatchEvent(key)})
    expect(key.defaultPrevented).toBe(true)
    expect(backend.writes).toHaveLength(0)
    expect(view.findAll('.role-picker-options')[0]?.textContent).toContain('综合热门视频')
    await view.click(button(view,'交付要求'))
    expect(active()).toEqual(['result'])
    await view.click(button(view,'工作说明'))
    expect(editor.value).toBe('项目专用说明')
    await view.click(button(view,'恢复全局设置'))
    expect(editor.value).toBe(instructions)
    await view.click(button(view,'保存角色设定'));await view.flush()
    expect(backend.writes).toHaveLength(1)
    expect(backend.writes[0]).toMatchObject({definition:{instructions,overrides:{}}})
  } finally {view.unmount();vi.unstubAllGlobals()}
})

it('新增角色先填资料，在其他分区保存缺失信息时回到资料并保留工作说明',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel/>)
  try{
    await view.click(button(view,'角色管理'));await view.flush()
    await view.click(button(view,'新增角色'));await view.flush()
    expect(view.findAll('[data-section=user]:not([hidden])')).toHaveLength(1)
    await view.click(button(view,'工作说明'))
    const editor=control<HTMLTextAreaElement>(view,'工作说明')
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(editor,'保留我的草稿')
      editor.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await view.click(button(view,'保存角色设定'));await view.flush()
    expect(view.findAll('[data-section=user]:not([hidden]) [aria-invalid=true]')).toHaveLength(2)
    expect(backend.writes).toHaveLength(0)
    await view.click(button(view,'工作说明'))
    expect(editor.value).toBe('保留我的草稿')
  } finally {view.unmount();vi.unstubAllGlobals()}
})

it('toggles reception from the directory and requires a second click before deleting the role',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'));await view.flush()
    const toggle=view.container.querySelector<HTMLButtonElement>('[role=switch]')!
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await view.click(toggle);await view.flush()
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(backend.writes).toHaveLength(0)
    expect(view.text()).toContain('核对草稿分工')
    await view.click(button(view,'确认停用'));await view.flush()
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(view.text()).toContain('已停用')
    expect(backend.writes).toEqual([{action:'set-enabled',role_id:role,base:1,enabled:false}])
    await view.click(button(view,'核验员'));await view.click(button(view,'启用角色'));await view.flush()
    await view.click(button(view,'删除角色'))
    expect(backend.writes).toHaveLength(2)
    await view.click(button(view,'取消'))
    await view.click(button(view,'删除角色'));await view.click(button(view,'确认删除'));await view.flush()
    expect(backend.writes.at(-1)).toEqual({action:'delete',role_id:role,base:3})
    expect(view.findAll('.role-summary')).toHaveLength(0)
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('keeps role drafts when navigating until explicitly discarded',async()=>{
 const backend=host(),v=await renderPanel(<DshLocalPanel/>)
 const go=async(name:string)=>{await v.click(button(v,name));await v.flush()}
 try{
 await go('角色管理');await go('核验员')
 const edit=()=>control<HTMLTextAreaElement>(v,'工作说明')
 const input=edit()
 const newValue='未保存的工作说明-在切换前输入'
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,newValue);input.dispatchEvent(new Event('input',{bubbles:true}))})
 await go('返回角色列表')
 const guarded=v.text().includes('离开会丢失这次修改')
 await go('继续编辑')
 const draft=edit().value===newValue
 await go('设置')
 const warned=v.text().includes('离开会丢失这次修改')
 expect([guarded,draft,warned]).toEqual([true,true,true])
 await go('继续编辑')
 expect(edit().value).toBe(newValue)
 await go('设置');await go('放弃修改并返回')
 expect(v.text()).toContain('插件更新')
 expect(backend.writes).toHaveLength(0)
 }finally{v.unmount();vi.unstubAllGlobals()}
})

it('shows distinct responsibilities and protects shared roles before pausing or deleting',async()=>{
  const backend=host(false,true),view=await renderPanel(<DshLocalPanel/>)
  try{
    const click=async(name:string)=>{await view.click(button(view,name));await view.flush()}
    await click('角色管理')
    await click('停用')
    const panel=view.container.querySelector('[aria-label="停用影响"]')!
    expect(panel.textContent).toContain('一队 · 独立复核')
    expect(panel.textContent).toContain('二队 · 检查清单')
    await click('取消停用')
    await click('删除')
    expect((button(view,'确认删除') as HTMLButtonElement).disabled).toBe(true)
    expect(backend.writes).toHaveLength(0)
    await click('取消')
    await click('停用角色')
    await click('确认停用')
    expect(backend.writes).toEqual([{action:'set-enabled',role_id:role,base:1,enabled:false}])
  }finally{view.unmount();vi.unstubAllGlobals()}
})
