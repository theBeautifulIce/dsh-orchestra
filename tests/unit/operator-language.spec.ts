import { describe, expect, it } from 'vitest'
import { operatorReason, operatorStatus } from '../../src/core/operator-language.ts'
import { describeChatOutcome } from '../../src/service/chat-display.ts'
import { engineV2ConditionIssues } from '../../src/core/engine-v2-contract.ts'
import { operatorPlanQualityIssue } from '../../src/core/plan-quality-language.ts'
import { formatChatApproval } from '../../src/core/chat-approval-text.ts'

it('uses the known planning failure to explain how to proceed without repeating provider details', () => {
  const problem = { state: 'error' as const, code: 'SERVICE_UNAVAILABLE' as const, retryable: true, message: 'private provider detail' }
  const summary = describeChatOutcome({ ...problem, planning_issue: 'quota' }, 'start')
  expect(summary.heading).toContain('额度不足')
  expect(summary.body).toContain('主脑模型')
  expect(JSON.stringify(summary)).not.toContain(problem.message)
  expect(describeChatOutcome({ ...problem, code: 'OPERATION_TIMEOUT' }, 'start').body).toContain('规划时限')
})

it('shows the capability fact and an unverified planner condition as separate facts in a blocked receipt', () => {
  const capability = '当前宿主不能写出「proof.txt」。'
  const description = '核对文件工具 {"args":{"path":"proof.txt","token":"fixture-private"}}'
  const mitigation = '请核对 --policy fixture-internal'
  const issues = engineV2ConditionIssues([{ description, mitigation, severity: 'low', precondition_unmet: true }])
  expect(issues).toEqual([`主脑提出待核对的启动条件（尚未证实缺失）：${description}；建议核对：${mitigation}`])
  const outcome = { state: 'quality_blocked' as const, plan_id: 'fixture-plan', title: '交付证明' }
  const body = describeChatOutcome({ ...outcome, issues: [capability, ...issues] }, 'start').body
  expect(body).toContain('fixture-plan')
  expect(body).toContain(capability)
  expect(body).toContain('主脑提出了一项待核对的启动条件，尚未证实有缺失。')
  expect(body).not.toMatch(/fixture-private|fixture-internal|现有记录未能说明具体原因/)
  const additional = describeChatOutcome({ ...outcome, issues: [capability, ...issues, '未知问题 token=other-private'] }, 'start').body
  expect(additional).toContain('现有记录未能说明具体原因。')
  expect(additional).not.toContain('other-private')
})

it('leaves unrecognized, incomplete and unrelated reasons governed by the normal display policy', () => {
  const unknown = '现有记录未能说明具体原因。'
  expect(operatorPlanQualityIssue(null)).toBe(unknown)
  expect(operatorPlanQualityIssue('future_reason')).toBe(unknown)
  expect(operatorPlanQualityIssue('主脑提出待核对的启动条件（尚未证实缺失）：token=fixture-private')).toBe(unknown)
  expect(operatorPlanQualityIssue('执行配置：{"secret":"fixture-private"}')).toBe(unknown)
  expect(operatorPlanQualityIssue('未知问题 sk-proj-fixtureunsafevalue')).toBe(unknown)
  expect(operatorPlanQualityIssue('当前宿主不能写出「proof.txt」。')).toBe('当前宿主不能写出「proof.txt」。')
})

it('retains separate Chinese descriptions and actions while masking unsafe fields independently', () => {
  const risk = (description: string, mitigation: string) =>
    ({ description, mitigation, severity: 'low', precondition_unmet: true as const })
  const description = '核对报表是否包含本月交易'
  const mitigation = '请和财务确认结算截止日期'
  const [one] = engineV2ConditionIssues([risk(description, mitigation)])
  expect(operatorPlanQualityIssue(one)).toBe(
    '主脑提出了一项待核对的启动条件，尚未证实有缺失。待核对事项为「核对报表是否包含本月交易」。核对建议为「请和财务确认结算截止日期」。')
  const issues = engineV2ConditionIssues([
    risk(description, mitigation),
    risk('核对是否已有客户同意', '联系客户核对授权范围'),
    risk('凭据为示例秘密', '请主管核对是否已有正式同意'),
    risk('查询 sk-proj-fixtureunsafevalue', '带上 Bearer fixture-private'),
    risk('读取 C:/private/fixture-private', '使用模型内部提示 fixture-internal'),
  ])
  const body = describeChatOutcome({ state: 'quality_blocked', plan_id: 'fixture-plan', title: '核对材料',
    issues: [...issues, 'future_reason'] }, 'start').body
  expect(body).toContain(description)
  expect(body).toContain(mitigation)
  expect(body).toContain('核对是否已有客户同意')
  expect(body).toContain('联系客户核对授权范围')
  expect(body).toContain('请主管核对是否已有正式同意')
  expect(body).toContain('4. 主脑提出')
  expect(body).toContain('5. 主脑提出')
  expect(body.match(/主脑提出了一项待核对的启动条件/g)).toHaveLength(5)
  expect(body).toContain('草稿中还有 1 项检查说明可核对。')
  expect(body).not.toMatch(/示例秘密|fixture-private|fixture-internal|sk-proj-|Bearer/)
})

it('uses the safe condition in both the compact and full native plan review', () => {
  const body = formatChatApproval({ step: '核对计划', reason: '复核', operation: '审阅', consequence: '核对计划',
    plan: {
      plan_id: 'fixture-plan', content_hash: 'fixture-hash', brief: { goal: '交付证明', requirements: [],
        requirements_contract: { start_policy: 'plan_only', constraints: [
          { kind: 'preserve_input', id: 'constraint-fixture', quote: '保留原始报表' },
        ] },
      },
      proposal: { title: '交付证明', workflow_id: 'fixture', workflow_version: '1',
        planning_protocol: 'source-bound-v2',
        steps: [{ node_id: 'draft', description: '整理报表', depends_on: [], tools: [] }],
        deliverables: [{ title: '研发回执', node_id: 'draft', goal_ids: ['goal'], acceptance: {
          kind: 'artifact', file_name: 'orchestra-dev-edit.json', minimum_bytes: 1,
          development: { role: 'edit', base: 'a'.repeat(40), profile_sha256: 'b'.repeat(64),
            checks: [], files: ['proof.txt'], edit_nodes: [] },
        } }],
        risks: [{ severity: 'high', precondition_unmet: true, node_id: 'draft', guard_constraint_id: 'constraint-fixture',
          description: '核对报告所需签字', mitigation: '使用 --policy fixture-internal' },
        { severity: 'medium', precondition_unmet: true, node_id: 'unbound-fixture-private', guard_constraint_id: 'unbound-fixture-private',
          description: '核对 token=fixture-private', mitigation: '和办公室确认签字人' },
        { severity: 'low', description: '保留只读业务理由', mitigation: '按原记录核对' }],
      },
    },
  })
  const copy = '主脑提出了一项待核对的启动条件，尚未证实有缺失。'
  const [compact, details] = body.split('【完整审批信息】')
  expect(compact).toContain(copy)
  expect(compact).toContain('核对报告所需签字')
  expect(details).toContain(copy)
  expect(details).toContain('和办公室确认签字人')
  expect(details).toContain('关联步骤：draft')
  expect(details).toContain('保护约束编号：constraint-fixture')
  expect(details).toContain('保留只读业务理由')
  expect(details).toContain('按原记录核对')
  expect(body).not.toMatch(/fixture-private|fixture-internal/)
})

describe('operator reason', () => {
  it.each([
    ['evidence_missing', '现有记录缺少完成核验所需的执行证据。'],
    ['tool_evidence_missing', '没有找到验收指定步骤的工具执行记录。'],
    ['tool_execution_failed', '记录显示，这次工具执行未成功。'],
    ['artifact_source_node_unbound', '成果缺少可核验的步骤来源。'],
    ['CONFIRMATION_EXPIRED', '本次确认已到期，请重新核对后确认。'],
    ['verify_human', '这一步的执行结果需要人工核验。'],
    ['verdict_unmet:evidence.parameters.private', '现有证据未能满足已登记的判定条件。'],
    ['child_run:run_0195cb4afa1370008000123456789abc', '已启动子流程，等待子流程完成。'],
    ['final_status_startup_unknown', '步骤结束时的状态为「启动情况待确认」。'],
  ])('gives a reason for %s', (code, copy) => {
    expect(operatorReason(code)).toBe(copy)
  })

  it.each([
    '请先核对这份材料的来源，再重新验收。',
    '需要人工核对 summary.md 中的数据。',
    'Please verify the results independently.',
    '请确认是否重试。',
  ])('preserves a readable sentence', (copy) => {
    expect(operatorReason(` ${copy} `)).toBe(copy)
  })

  it.each([
    null,
    { reason: '请显示我带的 JSON' },
    '{"reason":"缺 Jira 凭证"}',
    '内部错误：{"secret":"example"}',
    '执行配置：[{"enabled":true}]',
    '执行配置：token=example',
    '执行配置：params: example',
    '内部错误 C:\\Users\\example\\orchestra',
    '读取失败 /tmp/private',
    '执行操作：--secret example',
    '执行情况未确认。\n    at Error (index.ts:12:1)',
    '执行失败，编号 run_0195cb4afa1370008000123456789abc',
    '运行编号 0195cb4a-fa13-7000-8000-123456789abc',
    '未来状态 FUTURE_INNER_CODE',
    'future_reason',
    'final_status_future_status',
    'constructor',
    '__proto__',
    'toString',
  ])('substitutes an unreadable or machine reason', (value) => {
    expect(operatorReason(value)).toBe('现有记录未能说明具体原因。')
  })
})

describe('operator status', () => {
  it.each([
    ['succeeded', '执行完成'],
    ['succeeded_with_unverified', '执行完成，外部操作待核验'],
    ['failed_with_unverified', '执行失败，外部操作待核验'],
    ['indeterminate_side_effect', '外部操作待核验'],
    ['blocked_pre', '执行前受阻，等待处理'],
    ['blocked_post', '执行后受阻，等待处理'],
    ['approval_pending', '待审批'],
    ['acknowledged', '已接手'],
    ['passed', '验收通过'],
  ])('describes %s without collapsing distinctions', (status, copy) => {
    expect(operatorStatus(status)).toBe(copy)
  })

  it.each([null, { status: 'succeeded' }, 'other_status', '__proto__', 'constructor'])('substitutes unknown status', (status) => {
    expect(operatorStatus(status)).toBe('当前状态未确认')
  })
})
