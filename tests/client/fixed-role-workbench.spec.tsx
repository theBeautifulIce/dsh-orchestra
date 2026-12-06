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
function host() {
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
    if (path === '/v1/local-roles') return ok({
      projects: [{ id: project, workspace_id: 'alpha', label: '项目甲' }, { id: 'b'.repeat(64), workspace_id: 'beta', label: '项目乙' }], evidenceTasks: [],
      roles: removed ? [] : [{
        id: role, version, definition, first_review_30d:{passed:2,reviewed:3,unknown:1}, auto_suggest:autoSuggest, image: null, position: 50, art_revision: 0, completed: 5, grade: 'SR', active: 0, queued: 0,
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

it('enters roles without a selected session, previews ranks without a write and follows history through its original ledger', async () => {
  const backend = host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.flush()
    await view.click(button(view, '角色管理'))
    await view.flush()
    expect(backend.calls.filter(c => c.path === '/v1/local-roles')).toEqual([{ scope: 'task-center', ledger: null, path: '/v1/local-roles', method: 'GET', source: false }])
    await view.click(button(view, '核验员'))
    await view.click(button(view, '卡面'))
    await view.click(button(view, 'UR'))
    expect(view.findAll('.role-hero.UR canvas.dust')).toHaveLength(1)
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

it('keeps the all-project grade and filters the visible task history when the operator chooses one project', async () => {
  host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理'))
    await view.flush()
    const selected = control<HTMLSelectElement>(view, '项目')
    await act(async () => { selected.value = project; selected.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(view.findAll('.role-grid .card.SR')).toHaveLength(1)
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

it('saves independent card framing and the optional animation preset only on an explicit art save', async () => {
  const backend = host(), view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理')); await view.flush(); await view.click(button(view, '核验员'))
    await view.click(button(view, '卡面'))
    expect(control<HTMLSelectElement>(view, '适配').value).toBe('contain')
    const aspect = control<HTMLSelectElement>(view, '画幅')
    await act(async () => { aspect.value = 'landscape'; aspect.dispatchEvent(new Event('change', { bubbles: true })) })
    const frame = control<HTMLSelectElement>(view, '取景位置')
    await act(async () => { frame.value = 'card'; frame.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(view.findAll('.role-hero .role-banner')).toHaveLength(1)
    expect(view.findAll('label').some(label=>label.firstChild?.textContent?.trim()==='画幅')).toBe(false)
    const motion = control<HTMLSelectElement>(view, '卡面动画')
    await act(async () => { motion.value = 'zhuang-fangyi'; motion.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(backend.writes).toHaveLength(0)
    expect(view.findAll('.role-hero .role-portrait')).toHaveLength(1)
    expect(view.findAll('.role-animated-art')).toHaveLength(0)
    await view.click(button(view, '保存卡面'))
    await view.flush()
    expect(backend.writes).toEqual([{ action: 'art', role_id: role, base: 0, image: null, position: 50, framing: {
      card: { x: 50, y: 50, zoom: 1, fit: 'cover', aspect: 'portrait' },
      detail: { x: 50, y: 50, zoom: 1, fit: 'contain', aspect: 'landscape' }, motion: 'zhuang-fangyi',
    } }])
    expect(backend.calls.filter(c => c.method === 'POST').every(c => c.scope === 'role-manager' && !c.source)).toBe(true)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('opens a horizontal role banner, filters by earned rank and shows the measured 30-day first review', async () => {
  host()
  const view = await renderPanel(<DshLocalPanel />)
  try {
    await view.click(button(view, '角色管理')); await view.flush()
    expect(view.findAll('.role-directory-count')[0]?.textContent).toContain('已启用 1 位角色 · 2 个项目')
    expect(view.findAll('.role-summary-stats dd').map(x => x.textContent)).toEqual(['0', '5', '2/3'])
    expect(view.findAll('.role-summary-stats dt').at(-1)?.textContent).toBe('30 天首验通过')
    expect(view.findAll('.role-banner :is(.corner,.rank,.levelmarks)')).toHaveLength(0)
    expect(view.findAll('.role-banner .opencard')[0]?.textContent).toBe('')
    expect(view.findAll('h2').some(h=>h.textContent==='主脑建议')).toBe(false)
    const rank = control<HTMLSelectElement>(view, '履历筛选')
    await act(async () => { rank.value='UR'; rank.dispatchEvent(new Event('change', {bubbles:true})) })
    expect(view.findAll('.role-summary')).toHaveLength(0)
    expect(view.text()).toContain('没有符合筛选条件的角色。')
    await act(async () => { rank.value='SR'; rank.dispatchEvent(new Event('change', {bubbles:true})) })
    await view.click(view.findAll('button.role-banner')[0]!)
    await view.click(button(view, '卡面'))
    expect(view.findAll('.role-hero:not(.role-banner) .cover')).toHaveLength(1)
    expect(view.findAll('.role-hero .cover :is(.corner,.rank,.levelmarks)')).toHaveLength(0)
    await view.click(button(view, '履历与任务'))
    expect(view.text()).toContain('执行分析')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})

it('allows explicit project selection, groups tools by source, and saves the selected skill and tool separately',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'));await view.flush();await view.click(button(view,'核验员'));await view.flush()
    const scope=control<HTMLSelectElement>(view,'适用项目')
    expect(scope.selectedOptions[0]?.textContent).toBe('不限项目')
    await act(async()=>{scope.value='selected';scope.dispatchEvent(new Event('change',{bubbles:true}))})
    expect((button(view,'保存角色设定') as HTMLButtonElement).disabled).toBe(true)
    const choose=async(label:string,text:string)=>{
      const group=view.findAll('.role-picker').find(el=>el.querySelector('.role-picker-title strong')?.textContent===label)!
      const details=group.querySelector('details')!
      await act(async()=>{details.open=true})
      const choice=[...details.querySelectorAll('label')].find(option=>option.textContent?.includes(text))!.querySelector('input')!
      await act(async()=>choice.click())
    }
    await choose('项目','项目甲')
    await choose('工具','查看综合热门视频')
    await choose('技能','AI HOT')
    expect(view.findAll('.role-choice-group').map(el=>el.textContent)).toContainEqual(expect.stringContaining('B 站插件'))
    expect(view.findAll('.role-choice-group').map(el=>el.textContent)).toContainEqual(expect.stringContaining('DSH 内置工具'))
    await view.click(button(view,'保存角色设定'))
    expect(backend.writes.at(-1)).toMatchObject({definition:{projects:[project],tools:['read','bili_hot'],skills:['aihot'],plugins:[]}})
  }finally{view.unmount();vi.unstubAllGlobals()}
})

it('toggles reception from the directory and requires a second click before deleting the role',async()=>{
  const backend=host(),view=await renderPanel(<DshLocalPanel />)
  try{
    await view.click(button(view,'角色管理'));await view.flush()
    await view.click(button(view,'停用'));await view.flush()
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
