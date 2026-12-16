// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { formatNativeOrchestraApprovalCards } from '../../src/client/dsh-orchestra-approval-card.ts'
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
