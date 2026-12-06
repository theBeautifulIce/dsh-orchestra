// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { TaskRunSteps } from '../../src/client/panel/task-run-steps.tsx'
import { nodeRunView, renderPanel } from './harness.ts'

it('does not claim the selected execution model ran when only auxiliary usage exists', async () => {
  const node = nodeRunView({ node_type: 'agent', model_assignment: {
    model_ref: 'fixture/meter', complexity: 'routine', reason: 'fixture', state: 'confirmed',
    usage: { provider: 'fixture', model: 'meter', observed_request_headers: 0,
      auxiliary_request_count: 1, execution_started: false, reasoning_effort: 'high' },
  } })
  const view = await renderPanel(<TaskRunSteps nodes={[node]} />)
  try {
    expect(view.text()).toContain('选定执行模型（尚未调用）')
    expect(view.text()).toContain('仅记录上下文压缩等辅助模型用量')
    expect(view.text()).not.toContain('实际执行模型')
    expect(view.text()).not.toContain('实际请求思考深度')
  } finally { view.unmount() }
})

it('displays reported zeros, partial counters, and missing legacy metering separately', async () => {
  const assignment = {
    model_ref: 'fixture/meter', complexity: 'routine', reason: 'fixture', state: 'confirmed',
    usage: { provider: 'fixture', model: 'meter', observed_request_headers: 1 },
  } as const
  const node = nodeRunView({ node_type: 'agent', attempt: 2, model_assignment: assignment })
  const view = await renderPanel(<TaskRunSteps nodes={[node]} />)
  try {
    expect(view.text()).toContain('第 2 次尝试')
    expect(view.text()).toContain('本次尝试模型用量（Token） · 不可用')
    expect(view.text()).toContain('上下文压缩 · 不可用')
    await view.rerender(<TaskRunSteps nodes={[{ ...node, model_assignment: { ...assignment, usage: { ...assignment.usage,
      metering: {
        settlement_incomplete: true,
        tokens: { uncached_input_tokens: 57, output_tokens: 0, cache_read_tokens: 15, cache_write_tokens: null },
        context_compactions: { summaries: 0, tool_result_prunes: 1 },
      },
    } } }]} />)
    expect(view.text()).toContain('执行提前结束，仅显示模型已报告的用量。')
    const counters = view.container.querySelector('.task-step-metering')!
    expect(Array.from(counters.children, row => row.textContent)).toEqual(['输入（未缓存）57', '输出0', '缓存读取15', '缓存写入不可用'])
    expect(counters.closest('details')?.open).toBe(false)
    expect(view.text()).toContain('摘要 0 次 · 工具结果裁剪 1 次')
    await view.rerender(<TaskRunSteps nodes={[{ ...node, model_assignment: undefined }]} />)
    expect(view.text()).toContain('本次尝试模型用量（Token） · 不可用')
  } finally { view.unmount() }
})

it('shows the pending decision without a stale executor heartbeat once execution is waiting for verification', async () => {
  const node = nodeRunView({ status: 'indeterminate_side_effect', status_label:'操作已停止，外部影响待核验',
    heartbeat_at:'2026-01-01T00:00:00Z',active_decision_ids:['decision-one'] })
  const view=await renderPanel(<TaskRunSteps nodes={[node]} onOpenDecision={()=>{}} />)
  try {
    expect(view.text()).toContain('查看待处理审批')
    expect(view.text()).not.toContain('心跳已停')
  } finally {view.unmount()}
})
