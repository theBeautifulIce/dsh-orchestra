// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { RoleManager } from '../../src/client/panel/role-manager.tsx'
import { defaultRole } from '../../src/core/fixed-role.ts'
import type { RoleChatResult } from '../../src/service/fixed-role-chat.ts'
import { renderPanel, type PanelView } from './harness.ts'

const a = 'a'.repeat(64), b = 'b'.repeat(64)
const existing = '019af725-1721-71ad-8852-e1a41ea04001', created = '019af725-1721-71ad-8852-e1a41ea04002'
const token = '019af725-1721-71ad-8852-e1a41ea04003'
const change = (field: RoleChatResult['changes'][number]['field'], before: unknown, after: unknown) => ({field, before, after, reason: '按用户在本轮提出的要求'})
const results = change('template.max_results', 3, 2)
const rules = change('template.expression', '引用证据', '逐条附测试日志')
const ok = (data: unknown) => Response.json({ok: true, schema_version: 1, as_of_seq: 0, data})
function findButton(view: PanelView, label: string) {
  const button = view.findAll('button').find(el => el.textContent?.trim() === label)
  if (!button) throw Error('缺少按钮 ' + label)
  return button
}
async function say(view: PanelView, message: string) {
  const area = view.findAll('.role-assistant textarea')[0]!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, message)
    area.dispatchEvent(new Event('input', {bubbles:true}))
  })
  await view.click(findButton(view, '发送'))
  await view.flush()
}
async function select(view: PanelView, name: string, value: string) {
  const el = view.findAll('label').find(l => l.firstChild?.textContent?.trim() === name)?.querySelector('select')
  if (!el) throw Error('缺少选择器 ' + name)
  await act(async () => { el.value = value; el.dispatchEvent(new Event('change',{bubbles:true})) })
}
function fixture(responses: Partial<RoleChatResult>[]) {
  const requests: Record<string, unknown>[] = []
  const context: URLSearchParams[] = []
  let twoResults = false, secondRole = false
  const row = (id: string, name: string) => ({id, version: twoResults ? 2 : 1, grade: 'R',
    definition: {...defaultRole, name, brief: name, overrides: twoResults ? {[a]: {template:{max_results:2}}} : {}},
    tasks: [], completed: 0, active: 0, queued: 0})
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URL(String(input), 'http://localhost').searchParams
    const target=new URL(query.get('path')!,'http://orchestra.invalid')
    if(target.pathname==='/v1/local-role-options')return ok({models:[],projects:{},scope_project:target.searchParams.get('project'),local_tools:[],local_skills:[]})
    if (target.pathname !== '/v1/local-roles') throw Error('意外的调用')
    if (init?.method !== 'POST') return ok({evidenceTasks:[], proposals:[],
      projects:[{id:a, label:'项目甲', workspace_id:'alpha'}, {id:b,label:'项目乙', workspace_id:'beta'}],
      roles:[row(existing, '核验员'), ...(secondRole ? [row(created,'补丁审查员')] : [])]})
    const body = JSON.parse(String(init.body))
    context.push(query)
    requests.push(body)
    const next = responses.shift()
    if (!next) throw Error('意外的请求')
    if (body.action === 'role-chat-apply') {
      if (next.role_id === created) secondRole = true
      else twoResults = true
    }
    return ok({draft_id:token, revision:requests.length, role_id:null, project:null, changes:[], required:[], message:'完成', ...next})
  }))
  return {requests, context}
}
afterEach(() => vi.unstubAllGlobals())

it('creates from the directory without a task, shows required fields and applies only the single requested change with required identity fields', async () => {
  const choices = [change('name','','补丁审查员'),change('brief','','查找回归'),change('projects',[],[a]),rules,results]
  const f = fixture([
    {kind:'draft', project:a, changes:choices, required:['name','brief','projects'], message:'已准备角色草稿'},
    {kind:'draft', project:a, role_id:created, changes:[results], message:'已创建补丁审查员，仍有一项待采纳'},
    {kind:'applied', project:a, role_id:created, message:'已采纳剩余变更'},
  ])
  const view = await renderPanel(<RoleManager openTask={vi.fn()}/>)
  try {
    await view.flush()
    await select(view,'项目',a)
    await view.click(findButton(view,'让主脑配置'))
    expect(f.requests).toEqual([])
    await say(view,'给项目甲创建补丁审查员')
    expect(f.requests[0]).toEqual({action:'role-chat',role_id:null,project:a,message:'给项目甲创建补丁审查员'})
    expect(view.text()).toContain('首次创建角色一并采用名称、简介、适用项目')
    expect(view.findAll('.role-diff ins').map(e => e.textContent)).toContain('项目甲')
    const item = view.findAll('.role-diff').find(el => el.textContent?.includes('逐条附测试日志'))!
    await view.click(item.querySelector('button')!)
    await view.flush()
    expect(f.requests[1]).toEqual({action:'role-chat-apply',draft_id:token,revision:1,fields:['name','brief','projects','template.expression']})
    expect(view.findAll('.role-diff')).toHaveLength(1)
    await view.click(findButton(view,'采纳全部 1 项'))
    await view.flush()
    expect(f.requests[2]).toEqual({action:'role-chat-apply',draft_id:token,revision:2,fields:['template.max_results']})
    await view.click(findButton(view,'返回角色管理'))
    expect(view.text()).toContain('补丁审查员')
    expect(f.context.every(q => q.get('scope')==='role-manager' && !q.has('sessionId') && !q.has('ledgerId'))).toBe(true)
  } finally {view.unmount()}
})

it('answers a workload query, iterates on one project draft, and refreshes the existing editor without changing its project', async () => {
  const edit = {role_id:existing, project:a}
  const f = fixture([
    {...edit,kind:'answer',message:'执行中 0 项，排队 0 项。'},
    {...edit,kind:'draft',changes:[results],message:'该项目的结果上限改为 2。'},
    {...edit,kind:'draft',changes:[results,rules],message:'每条结果也要附测试日志。'},
    {...edit,kind:'applied',message:'已应用项目甲的两项变更。'},
  ])
  const view = await renderPanel(<RoleManager openTask={vi.fn()}/>)
  try {
    await view.flush(); await view.click(findButton(view,'核验员'))
    await select(view,'当前配置',a)
    await view.click(findButton(view,'让主脑配置'))
    await say(view,'现在忙吗？')
    expect(view.text()).toContain('执行中 0 项')
    expect(view.findAll('.role-diff')).toHaveLength(0)
    await say(view,'结果最多两条')
    await say(view,'再要求附上测试日志')
    expect(f.requests[2]).toEqual({action:'role-chat',...edit,message:'再要求附上测试日志',draft_id:token,revision:2})
    expect(view.findAll('.role-diff del').map(e => e.textContent)).toEqual(['3','引用证据'])
    expect(view.findAll('.role-diff ins').map(e => e.textContent)).toEqual(['2','逐条附测试日志'])
    expect(f.requests.map(q => q.action)).toEqual(['role-chat','role-chat','role-chat'])
    await view.click(findButton(view,'采纳全部 2 项')); await view.flush()
    await view.click(findButton(view,'返回角色管理'))
    expect(view.findAll('.role-detail-caption')[0]?.textContent).toContain('第 2 版')
    expect(view.findAll('label').find(l => l.firstChild?.textContent==='当前配置')?.querySelector('select')?.value).toBe(a)
    expect(view.findAll('label').find(l => l.firstChild?.textContent==='最多结果数')?.querySelector('select')?.value).toBe('2')
  } finally {view.unmount()}
})

it('lets an operator resolve an ambiguous target in place without replaying the old conversation token', async () => {
  const f = fixture([
    {kind:'clarify', message:'要修改哪个角色？'},
    {kind:'draft',role_id:existing,project:b,changes:[rules],message:'角色已明确。'},
  ])
  const view = await renderPanel(<RoleManager openTask={vi.fn()}/>)
  try {
    await view.flush()
    await view.click(findButton(view,'让主脑配置'))
    await say(view,'这个角色需要附上测试日志')
    await select(view,'目标角色',existing)
    await select(view,'配置范围',b)
    expect((view.findAll('.role-assistant textarea')[0] as HTMLTextAreaElement).value).toBe('这个角色需要附上测试日志')
    expect(f.requests).toHaveLength(1)
    await view.click(findButton(view,'发送')); await view.flush()
    expect(f.requests[1]).toEqual({action:'role-chat',role_id:existing,project:b,message:'这个角色需要附上测试日志'})
    expect(view.findAll('.role-assistant select').every(el => (el as HTMLSelectElement).disabled)).toBe(true)
  } finally {view.unmount()}
})
