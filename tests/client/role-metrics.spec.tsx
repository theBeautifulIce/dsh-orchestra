// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { RoleMetrics } from '../../src/client/panel/role-metrics.tsx'
import type { RoleMetricCounter, RoleMetricsResponse, RoleTaskMetrics, UsageTokens } from '../../src/core/role-metrics.ts'
import { createFakeService, deferred, renderPanel } from './harness.ts'

const role = '019af725-1721-71ad-8852-e1a41ea04001'
const tokens: UsageTokens = { input_tokens: 2500, uncached_input_tokens: 1700, cache_read_tokens: 800, cache_write_tokens: 0, output_tokens: 300, reasoning_output_tokens: 100, non_reasoning_output_tokens: 200, total_tokens: 2800 }
const counter = (total: number | null): RoleMetricCounter => ({ total, mean: total, measured: total === null ? 0 : 1, samples: 2, complete: false })
const task: RoleTaskMetrics = {
  task_id: 'task-a', title: '本次核验', status: 'completed', origin: { ledger_id: 'c'.repeat(64), workspace_id: 'alpha', session_id: 'original-session', source_state: 'available' },
  project: 'project-a', role_versions: [2], started_at: '2026-12-06T06:00:00Z', ended_at: '2026-12-06T06:02:00Z', wall_ms: 120000, active_ms: 30000,
  attempts_count: 2, attempts_with_usage: 1, calls_count: 2, tokens, token_complete: Object.fromEntries(Object.keys(tokens).map(key => [key, false])) as RoleTaskMetrics['token_complete'],
}
function fixture(detail = false): RoleMetricsResponse {
  return {
    role_id: role, as_of_seq: 25, project: null,
    summary: { tasks: 2, completed_tasks: 1, attempts: 2, calls: 2, attempts_with_usage: 1, attempts_with_call_detail: 1, active_ms: counter(30000), task_wall_ms: counter(120000), attempt_ms: counter(45000), tokens: Object.fromEntries(Object.entries(tokens).map(([key, value]) => [key, counter(value)])) as RoleMetricsResponse['summary']['tokens'] },
    tasks: [{ ...task, ...(detail ? { attempts: [{
      run_id: 'run-a', node_run_id: 'nr-a', node_id: 'audit', attempt: 1, action_generation: 1, role_version: 2, status: 'completed', started_at: task.started_at, ended_at: task.ended_at,
      elapsed_ms: 30000, tokens, usage_state: 'partial' as const, call_count: 2, omitted_calls: 0,
      calls: [{ call_id: 'call-1', turn: 0, step: 1, retry: 0, provider: 'provider', model: 'model-a', started_at: task.started_at, ended_at: task.ended_at, elapsed_ms: 1234, timing: 'session_step_to_settlement' as const, status: 'completed' as const, tokens: { ...tokens, reasoning_output_tokens: null, non_reasoning_output_tokens: null }, input_composition: { method: 'utf8_bytes_div_4' as const, complete: false, parts: [{ category: 'role' as const, utf8_bytes: 800, estimated_tokens: 200 }, { category: 'tool_results' as const, utf8_bytes: 2400, estimated_tokens: 600 }] } }],
    }] } : {}) }],
    page: { offset: 0, limit: 10, total: 1, has_more: false },
    coverage: { scope: 'authorized_sources', historical_gaps: 1, incomplete_attempts: 1, omitted_calls: 0, truncated: false, scanned_nodes: 2 },
  }
}
async function show(view: Awaited<ReturnType<typeof renderPanel>>) {
  await view.click(view.findAll('.role-metrics>summary')[0]!)
  await view.flush()
}

it('shows absent historical call counts as unknown instead of an empty or zero total', async () => {
  const data = fixture()
  data.summary.calls = null
  data.summary.calls_complete = false
  data.tasks[0]!.calls_count = null
  data.tasks[0]!.calls_complete = false
  const service = createFakeService(() => ({ ok: true, data }))
  const view = await renderPanel(<RoleMetrics client={createApiClient('http://localhost', service.fetcher)} roleId={role} projects={[]} openTask={() => {}} />)
  try {
    await show(view)
    expect(view.text()).toContain('调用次数未记录')
    expect(view.findAll('[data-label="执行 / 已记录调用"]')[0]?.textContent).toBe('2 / 未记录')
    expect(view.text()).not.toContain('0 次模型调用')
  } finally { view.unmount() }
})

it('loads metrics on demand, preserves unknown counters, and drills into exact call timing plus explicitly estimated input composition', async () => {
  const openTask = vi.fn()
  const service = createFakeService(query => {
    const data = fixture(query.params.has('task_id'))
    const call = data.tasks[0]?.attempts?.[0]?.calls[0]
    if (call) { call.kind = 'compaction'; call.purpose = 'context-compaction'; call.timing = 'dispatch_to_stream_settlement' }
    return { ok: true, data }
  })
  const client = createApiClient('http://localhost', service.fetcher)
  const view = await renderPanel(<RoleMetrics client={client} roleId={role} projects={[]} openTask={openTask} />)
  try {
    expect(service.calls).toHaveLength(0)
    await show(view)
    expect(service.calls).toHaveLength(1)
    expect(service.calls[0]?.params.get('role_id')).toBe(role)
    expect(view.text()).toContain('平均每项任务 30.00 秒')
    expect(view.text()).toContain('2,500')
    expect(view.text()).toContain('1 次执行暂无用量回执')
    await view.click(view.findAll('button[aria-label="查看 本次核验 执行明细"]')[0]!)
    await view.flush()
    expect(service.calls[1]?.params.get('task_id')).toBe('task-a')
    expect(view.text()).toContain('任务完整周期 2 分 0 秒')
    expect(view.text()).toContain('用量记录不完整')
    expect(view.text()).toContain('1.23 秒')
    const call = view.findAll('.role-model-call')[0]!
    await view.click(call.querySelector('summary')!)
    await view.flush()
    expect(call.querySelectorAll('dd')[5]?.textContent).toBe('未报告')
    expect(call.querySelectorAll('dd')[6]?.textContent).toBe('未报告')
    expect(call.textContent).toContain('上下文压缩')
    expect(call.textContent).toContain('用途标记 context-compaction')
    expect(call.textContent).toContain('耗时从模型请求发出到流式响应结束')
    expect(call.textContent).not.toContain('耗时从会话步骤开始')
    expect(call.textContent).toContain('输入来源 · 结构估算')
    expect(call.textContent).toContain('UTF-8 字节 ÷ 4')
    expect(call.textContent).toContain('部分输入未能归类')
    expect(call.textContent).toContain('≈ 600')
    await view.click(view.findAll('button').find(element => element.textContent === '打开任务与交付结果')!)
    expect(openTask).toHaveBeenCalledWith(task.origin, 'task-a', '')
  } finally { view.unmount() }
})

it('does not display a late old-project response after the operator changes scope', async () => {
  const first = deferred<{ ok: true; data: RoleMetricsResponse }>()
  const service = createFakeService(query => query.params.has('project') ? { ok: true, data: { ...fixture(), project: 'project-b', tasks: [{ ...task, title: '乙项目结果' }] } } : first.promise)
  const client = createApiClient('http://localhost', service.fetcher)
  const view = await renderPanel(<RoleMetrics client={client} roleId={role} projects={[{ id: 'project-b', label: '项目乙' }]} openTask={() => {}} />)
  try {
    await show(view)
    expect(view.text()).toContain('正在读取执行统计')
    const select = view.findAll('select')[0]! as HTMLSelectElement
    await act(async () => { select.value = 'project-b'; select.dispatchEvent(new Event('change', { bubbles: true })) })
    await view.flush()
    expect(view.text()).toContain('乙项目结果')
    await act(async () => { first.resolve({ ok: true, data: fixture() }) })
    await view.flush()
    expect(view.text()).toContain('乙项目结果')
    expect(view.text()).not.toContain('本次核验')
    expect(service.calls[1]?.params.get('project')).toBe('project-b')
  } finally { view.unmount() }
})

it('clears per-task detail when paging and requests the next server page without changing the summary scope', async () => {
  const service = createFakeService(query => {
    const offset = Number(query.params.get('offset') ?? 0)
    const data = fixture(query.params.has('task_id'))
    data.tasks = offset ? [{ ...task, task_id: 'task-b', title: '后一页任务' }] : data.tasks
    data.page = { offset, limit: 10, total: 11, has_more: offset === 0 }
    return { ok: true, data }
  })
  const view = await renderPanel(<RoleMetrics client={createApiClient('http://localhost', service.fetcher)} roleId={role} projects={[]} openTask={() => {}} />)
  try {
    await show(view)
    await view.click(view.findAll('button[aria-label="查看 本次核验 执行明细"]')[0]!)
    await view.flush()
    expect(view.byRole('region')).toHaveLength(1)
    await view.click(view.findAll('button').find(element => element.textContent === '下一页')!)
    await view.flush()
    expect(service.lastCall()?.params.get('offset')).toBe('10')
    expect(view.text()).toContain('后一页任务')
    expect(view.byRole('region')).toHaveLength(0)
  } finally { view.unmount() }
})
