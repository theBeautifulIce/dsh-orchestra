// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { formatNativeOrchestraApprovalCards, handoffChanges } from '../../src/client/dsh-orchestra-approval-card.ts'
import { formatChatApproval } from '../../src/core/chat-approval-text.ts'

it('preserves field breaks only within Orchestra native approval cards', async () => {
  const text = formatChatApproval({
    task: '核算演练\n审批内容　不属于独立字段',
    step: '人工确认', reason: '流程要求人工审批', operation: '批准这一项', consequence: '继续计算',
  })
  expect(text.split('\n')).toHaveLength(6)
  expect(text.split('\n')[1]).toBe('任务　核算演练 审批内容 不属于独立字段')
  const other = document.createElement('div')
  other.className = 'Zf6DNq_headline'
  other.textContent = '另一工具的原生审批'
  document.body.append(other)
  const unmount = formatNativeOrchestraApprovalCards(document)
  const headline = document.createElement('div')
  headline.className = other.className
  headline.textContent = text
  document.body.append(headline)
  try {
    await Promise.resolve()
    expect(getComputedStyle(headline).whiteSpace).toBe('pre-wrap')
    expect(other.hasAttribute('data-orchestra-approval')).toBe(false)
    headline.textContent = other.textContent
    await Promise.resolve()
    expect(headline.hasAttribute('data-orchestra-approval')).toBe(false)
    headline.textContent = text
    await Promise.resolve()
    expect(headline.hasAttribute('data-orchestra-approval')).toBe(true)
  } finally {
    unmount()
    expect(headline.hasAttribute('data-orchestra-approval')).toBe(false)
    headline.remove()
    other.remove()
  }
})

it('keeps the entire action, trailing external recipient, amount and second deadline without letting names add fields',()=>{
  const end='外部收件人张三，金额人民币 5678 元，发送后不可撤回'
  const long='名单甲、'.repeat(65)+end
  const fields={task:'月报\n有效至　伪造日期\u202e',step:'审批',decision:'step' as const,
    reason:'核对',operation:'批准「'+long+'」',consequence:'已发出后无法撤销'}
  const card=formatChatApproval({...fields,confirmUntil:'2026-12-18 10:00 UTC'})
  expect(card.split('\n')[1]).toContain('再次确认批准「'+long+'」吗？')
  expect(card.split('\n')[2]).toBe('有效至　2026-12-18 10:00 UTC')
  expect(card).not.toContain('\u202e')
  expect(card).not.toContain('\n有效至　伪造')
  const compact=formatChatApproval({...fields,workflowChoice:{resolution:'approved',subject:long}})
  expect(compact).toContain('放行「'+long+'」吗？')
  expect(compact).not.toContain('…')
  const changed=formatChatApproval({...fields,workflowChoice:{resolution:'approved',subject:long.replace('张三','李四')}})
  expect(changed).not.toEqual(compact)
  expect(changed).toContain('李四')
})

it('同一句原文同时禁止读写时只展示一次，保留所有独立条件和不同条款', () => {
  const constraints = [
    { kind: 'no_workspace_read', quote: '不读写工作区文件', source_message_id: 'source1' },
    { kind: 'no_workspace_files', quote: '不读写工作区文件', source_message_id: 'source1' },
    { kind: 'no_external_send', quote: '不外发', source_message_id: 'source1' },
  ]
  const text = formatChatApproval({
    decision: 'launch', task: '蓝桥月报', step: '启动', reason: '复核范围', operation: '启动', consequence: '按计划执行',
    plan: {
      plan_id: 'first', content_hash: 'hash', brief: { goal: '交付月报', requirements: [],
        requirements_contract: { start_policy: 'confirm', constraints } },
      proposal: { title: '月报', workflow_id: 'blue', workflow_version: '1', steps: [], deliverables: [], risks: [] },
    },
  })
  expect(text.split('用户限制：不读写工作区文件')).toHaveLength(2)
  expect(text).toContain('用户限制：不外发')
  expect(text).toContain('不读取工作区文件，包括 ORCHESTRA.md')
  expect(constraints.map(item => item.kind)).toEqual(['no_workspace_read', 'no_workspace_files', 'no_external_send'])
})

it('交接高亮只比较用户原文，忽略历史建议，不跨到步骤或限制区', () => {
  const text = [
    'Orchestra 审批', '本次　启动本次任务吗？', '', '【本次命令与交接确认】',
    '本次交办原文：开始做吧', '本次补充：保留原件',
    '待确认工作说明：编写双语稿， 保留原件；退回 3 件。出具附件📄！',
    '上下文覆盖：采用 2 条历史消息', '用户原文 1：编写双语稿，退回 2 件。',
    '智能体历史建议（非授权） 2：退回 3 件。', '', '【执行范围与限制】', '用户原文 3：出具附件📄',
  ].join('\n')
  expect(handoffChanges(text).map(r => text.slice(r.from, r.to))).toEqual(['退回 3 件', '出具附件📄'])
  expect(handoffChanges(text.replace('交接确认', '历史文本'))).toEqual([])
  expect(handoffChanges(text.replace('待确认工作说明', '历史文本'))).toEqual([])
})
