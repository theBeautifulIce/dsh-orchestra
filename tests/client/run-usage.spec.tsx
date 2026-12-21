// @vitest-environment jsdom
import { recordedUsage } from '../../src/client/panel/usage-totals.ts'
import { act } from 'react'
import { expect, it } from 'vitest'
import { RunUsageChart } from '../../src/client/panel/run-usage.tsx'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { createFakeService, deferred, renderPanel, type FakeReply } from './harness.ts'
import { emptyUsageTokens } from '../../src/core/role-metrics.ts'

const summary = { tokens: 23, elapsed: 2500, calls: 2, attempts: 2, calls_partial: false, token_partial: false, elapsed_partial: false }
function reply(p: URLSearchParams, run = 'r1'): FakeReply {
  const role = p.get('group') === 'roles', elapsed = p.get('order') === 'elapsed'
  const row = { ...summary, id: 'id1', actor: '技术编辑', sequence: 1, node_id: 's1', title: role ? '技术编辑' : elapsed ? '最长步骤' : '核对数据' }
  return { ok: true, data: { task_id: 't1', run_id: run, group: p.get('group'), order: p.get('order'), page: Number(p.get('page')),
    items: [row], count: 1120, total: summary, peak_tokens: 23, peak_elapsed: 2500,
    ...(p.get('role') && { role_name: '技术编辑' }),
    ...(p.get('detail') && { detail: { id: 'id1', previous: 1, available_calls: 0, call_page: 1,
      attempt: { run_id: 'r1', node_run_id: 'reworked', node_id: 's1', attempt: 2, status: 'done',
        tokens: { ...emptyUsageTokens(), total_tokens: 12 }, calls: [], elapsed_ms: 1500 } } }) } }
}

it('keeps Token and elapsed on the same button, jumps 224 pages, drills in place and returns to roles', async () => {
  let offline = false
  const service = createFakeService(({ params }) => {
    if (offline) throw Error('offline')
    return reply(params)
  })
  const api = createResourcesApi(createApiClient('http://panel.test',service.fetcher))
  const v = await renderPanel(<RunUsageChart api={api} taskId="t1" runId="r1" reload={0}/>)
  try {
    const button = (text: string) => v.findAll('button').find(el => el.textContent?.includes(text))!
    expect(service.lastCall()?.params.get('order')).toBe('sequence')
    expect(button('核对数据').textContent).toMatch(/Token23耗时2.50 秒/)
    await v.click(button('核对数据'))
    expect(v.text()).toContain('第 2 次执行')
    await act(async()=>{button('核对数据').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})
    expect(v.findAll('.ru-detail')).toHaveLength(0)
    expect(document.activeElement).toBe(button('核对数据'))
    await v.click(button('核对数据'))
    expect(v.findAll('dialog')).toHaveLength(0)
    await v.click(button('上次执行'))
    expect(service.lastCall()?.params.get('attempt')).toBe('1')
    const sort = v.findAll('select')[0] as HTMLSelectElement
    await act(async () => { sort.value = 'elapsed'; sort.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(v.text()).toContain('最长步骤')
    expect(v.findAll('.ru-detail')).toHaveLength(0)
    const input = v.findAll('input')[0] as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input,'224')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await v.click(button('跳转'))
    expect(service.lastCall()?.params.get('page')).toBe('224')
    await v.click(button('角色'))
    await v.click(v.findAll('[aria-label="用量下一页"]')[0]!)
    await v.click(button('技术编辑'))
    expect(service.lastCall()?.params.get('role')).toBe('id1')
    offline = true
    await v.click(button('最长步骤'))
    expect(v.text()).toContain('无法核对')
    offline = false
    await v.click(button('重试'))
    expect(service.lastCall()?.params.get('role')).toBe('id1')
    expect(service.lastCall()?.params.get('detail')).toBe('id1')
    expect(v.text()).toContain('第 2 次执行')
    await v.click(button('返回角色'))
    expect(service.lastCall()?.params.get('group')).toBe('roles')
    expect(service.lastCall()?.params.get('page')).toBe('2')
    expect(document.activeElement).toBe(button('技术编辑'))
    await act(async () => {
      const next = v.findAll('select')[0] as HTMLSelectElement
      next.value = 'calls'
      next.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(v.findAll('.ru-row .ru-track')).toHaveLength(3)
    expect(v.findAll('.ru-row')[0]?.textContent).toContain('调用2 次')
    await v.click(button('执行统计'))
    expect(button('执行统计').getAttribute('aria-expanded')).toBe('false')
  } finally { v.unmount() }
})

it('ignores a late previous run and allows retry after a mismatched response', async () => {
  const pending = deferred<FakeReply>()
  let retry = false
  const service = createFakeService(({ params }) => params.get('run_id') === 'r1' ? pending.promise : reply(params, retry ? 'r2' : 'r1'))
  const api = createResourcesApi(createApiClient('http://panel.test',service.fetcher))
  const v = await renderPanel(<RunUsageChart key="r1" api={api} taskId="t1" runId="r1" reload={0}/>)
  try {
    await v.rerender(<RunUsageChart key="r2" api={api} taskId="t1" runId="r2" reload={0}/>)
    pending.resolve(reply(service.calls[0]!.params))
    await v.flush()
    expect(v.text()).toContain('无法核对')
    expect(v.findAll('.ru-row')).toHaveLength(0)
    retry = true
    await v.click(v.findAll('button').find(el => el.textContent === '重试')!)
    expect(v.text()).toContain('核对数据')
  } finally { v.unmount() }
})

it('makes the previous page inert while changing dimensions, without reinterpreting a step as a role', async () => {
  const pending = deferred<FakeReply>()
  const service = createFakeService(({ params }) => params.get('group') === 'roles' ? pending.promise : reply(params))
  const api = createResourcesApi(createApiClient('http://panel.test',service.fetcher))
  const v = await renderPanel(<RunUsageChart api={api} taskId="t1" runId="r1" reload={0}/>)
  try {
    await v.click(v.findAll('button').find(el => el.textContent === '角色')!)
    const old = v.findAll('.ru-row')[0] as HTMLButtonElement
    expect(old.disabled).toBe(true)
    expect(old.textContent).toContain('核对数据')
    await v.click(old)
    expect(service.calls).toHaveLength(2)
    pending.resolve(reply(service.lastCall()!.params))
    await v.flush()
    expect(v.findAll('.ru-row')[0]?.textContent).toContain('技术编辑')
  } finally { v.unmount() }
})

it('keeps the supervisor visible with a collapsed chart and links an escalation back to its original execution',async()=>{
  const service=createFakeService(({params})=>{
    const result=reply(params)
    if(!result.ok)throw Error('unavailable')
    return {ok:true,data:{...(result.data as object),brain:{count:1,page:1,tokens:41,elapsed:700,partial:false,
      items:[{kind:'tool',actor:'技术编辑',model:'核对模型',usage_id:'id1',number:1,step:'核对数据',attempt:2,at:'2026-12-17T02:00:00Z',
        tool:'read',summary:'转人工审核',basis:'核对范围',escalation:true,tokens:41,elapsed:700}]}}}
  })
  const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
  const view=await renderPanel(<RunUsageChart api={api} taskId="t1" runId="r1" reload={0}/>)
  const click=async(s:string)=>view.click(view.findAll('button').find(b=>b.textContent?.includes(s))!)
  try {
    await view.flush()
    await click('执行统计')
    await click('主脑记录')
    expect(view.text()).toContain('主脑用量')
    expect(view.text()).toContain('本次已记录 64 Token')
    expect(view.findAll('.bj-path')[0]?.textContent).toContain('技术编辑→主脑审核→用户')
    await click('查看本次执行')
    await view.flush()
    expect(service.lastCall()?.params.get('attempt')).toBe('2')
    expect(view.text()).toContain('第 2 次执行')
    expect(service.calls.every(call=>call.path==='/v1/run-usage')).toBe(true)
  } finally {view.unmount()}
})

it('keeps missing receipts distinct from zero and never overflows the recorded sum', () => {
  const brain = { count:1, tokens:0, elapsed:100, page:1, planned:true, partial:false, items:[] }
  const step = { ...summary, tokens:0 }
  expect(recordedUsage({ total:step, brain })).toEqual({tokens:0,brain:0,partial:false})
  expect(recordedUsage({ total:summary })).toEqual({tokens:23,brain:null,partial:true})
  expect(recordedUsage({ total:{...step,tokens:null},brain:{...brain,tokens:5} }))
    .toEqual({tokens:5,brain:5,partial:true})
  expect(recordedUsage({ total:{...step,tokens:null} }).tokens).toBeNull()
  expect(recordedUsage({ total:summary, brain:{...brain,tokens:Number.MAX_SAFE_INTEGER} }).tokens).toBeNull()
  expect(recordedUsage({ total:summary, brain:{...brain,tokens:100,count:0} }).tokens).toBe(23)
})
