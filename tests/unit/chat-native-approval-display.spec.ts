import { expect, it } from 'vitest'
import { describeChatRun } from '../../src/service/chat-display.ts'

type View = Parameters<typeof describeChatRun>[0]
const view = (approvals: View['nativeApprovals'], terminal = false): View => ({
  title: '核对材料', status: terminal ? 'succeeded' : 'running', terminal, settling: false,
  acceptance: terminal ? 'passed' : undefined, counts: [], decisions: [], blocking: [],
  delivery_checks: [], artifacts: [], nativeApprovals: approvals,
})
const approval = { requestId: 'request', executorSessionId: 'executor', tool: 'read', mode: 'brain' as const }

it.each([false, true])('主脑内部等待不出现在手动或主动会话正文（主动=%s）', proactive => {
  const result = describeChatRun(view([approval]), proactive)
  expect(result.heading).not.toContain('等待工具授权')
  expect(result.body).not.toContain('主脑')
  expect(result.body).not.toContain('宿主审批卡')
  expect(result.body).not.toContain('executor')
})

it.each(['brain', 'user'] as const)('实际人工ASK保留，不按配置%s模式猜测主脑正在等待', mode => {
  const result = describeChatRun(view([{ ...approval, mode, requiresHuman: true }]), true)
  expect(result.heading).toContain('等待工具授权')
  expect(result.body).toContain('工具「read」需要你的授权')
  expect(result.body).toContain('宿主审批卡')
  expect(result.body).not.toContain('主脑判断')
})

it('历史user模式人工待办保留只读兼容', () => {
  expect(describeChatRun(view([{ ...approval, mode: 'user' }])).body).toContain('需要你的授权')
})

it('终态不被陈旧工具待办覆盖，仍报告真实交付验收结果', () => {
  const result = describeChatRun(view([{ ...approval, requiresHuman: true }], true), true)
  expect(result.heading).toContain('本次执行已结束')
  expect(result.body).toContain('交付验收已通过')
  expect(result.body).not.toContain('宿主审批卡')
})
