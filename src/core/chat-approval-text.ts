import { buildPlanApprovalReview, buildDevelopmentApprovalSummary, reviewText, type ReviewPlan } from './plan-approval-review.ts'

export const ORCHESTRA_APPROVAL_HEADING = 'Orchestra 审批'

type ApprovalFields = {
  decision?: 'launch'|'step'|'stop'
  workflowChoice?: {resolution:'approved'|'rejected';subject:string}
  external?: boolean
  moreApprovals?: boolean
  task?: string | null
  step: string
  reason: string
  operation: string
  consequence: string
  plan?: ReviewPlan
  planSteps?: string[]
  deliverables?: string[]
  risks?: string[]
  planVersion?: string
  confirmUntil?: string
}

function singleLine(text: string) {
  return text.replace(/[\s\p{Cc}\p{Cf}]+/gu,' ').trim()
}

function decisionLines(fields:ApprovalFields, task:string) {
  if(!fields.decision)return []
  const action=singleLine(fields.operation)
  if(fields.decision==='stop')return [
    '本次　停止「'+task+'」吗？在途操作可能已经发生。',
    '未确认　继续原来的运行。',
  ]
  if(fields.plan) {
    const {brief,proposal}=fields.plan
    const contract=brief.requirements_contract
    const command=contract?.sources?.find(s=>s.message_id===contract.handoff?.command_message_id)
    const impact=(fields.external?'可能影响外部环境。':'')+(fields.moreApprovals?'后续审批另问。':'')
    return [
      '本次　启动「'+task+'」的 '+proposal.steps.length+' 步计划吗？'+impact,
      '未确认　保留计划，不启动。',
      '原交办　'+singleLine(command?.text??brief.goal),
    ]
  }
  if(fields.confirmUntil)return [
    '本次　再次确认'+action+'吗？',
    '有效至　'+singleLine(fields.confirmUntil),
  ]
  return ['本次　'+action+'吗？']
}

export function formatChatApproval(fields: ApprovalFields) {
  const task=singleLine(fields.task??'')||'任务名称未记录'
  if(fields.decision==='step'&&fields.workflowChoice&&!fields.confirmUntil){
    const verb=fields.workflowChoice.resolution==='approved'?'放行':'拒绝'
    const step=singleLine(fields.step)
    const subject='「'+singleLine(fields.workflowChoice.subject)+'」'
    const consequence=fields.workflowChoice.resolution==='approved'?'后续步骤可继续。':'依赖它的步骤会停止。'
    return [ORCHESTRA_APPROVAL_HEADING,'本次　'+verb+subject+'吗？'+consequence,
      '任务　'+task,...(subject==='「'+step+'」'?[]:['步骤　'+step]),'未确认　保留已有成果，等待决定。'].join('\n')
  }
  const lines = [
    fields.confirmUntil ? ORCHESTRA_APPROVAL_HEADING + ' · 二次确认' : ORCHESTRA_APPROVAL_HEADING,
    '任务　' + task,
    '步骤　' + singleLine(fields.step),
    '审批原因　' + singleLine(fields.reason),
    '审批内容　' + singleLine(fields.operation),
    '确认后　' + singleLine(fields.consequence),
  ]
  if (fields.plan) {
    const summary=buildDevelopmentApprovalSummary(fields.plan)
    if(fields.decision==='launch'&&!summary){
      // The first three lines already identify the plan, exact command,
      // scope and outcome. Keep every review section, including all risks.
      lines.splice(1)
    } else if(summary){
      // Keep the stable heading and task marker for the native-card formatter.
      // The essential decision facts precede the verbose reasons/technical text.
      const fullHeader=lines.splice(2)
      lines.push(fullHeader[2]!,fullHeader[3]!)
      for(const item of summary)lines.push(`${reviewText(item.label)}：${reviewText(item.value)}`)
      lines.push('', '【完整审批信息】',fullHeader[0]!,fullHeader[1]!)
    }
    for (const section of buildPlanApprovalReview(fields.plan)) {
      lines.push('', `【${section.title}】`)
      for (const item of section.fields) lines.push(`${reviewText(item.label)}：${reviewText(item.value)}`)
    }
  } else if (fields.planSteps?.length) {
    // 步骤描述的长度已由计划 schema 限制。保留每一步的完整正文和受影响对象。
    const plain = singleLine
    lines.push('计划步骤　共 ' + fields.planSteps.length + ' 步')
    for (const [i, text] of fields.planSteps.entries()) lines.push((i + 1) + '. ' + plain(text))
    for (const item of fields.deliverables ?? []) lines.push('将交付　' + plain(item))
    for (const item of fields.risks ?? []) lines.push('运行期风险　' + plain(item))
    if (fields.planVersion) lines.push('计划版本　' + plain(fields.planVersion))
  }
  const lead=decisionLines(fields,task)
  if(lead.length){
    if(fields.decision==='step')lines.splice(4,1) // action is verbatim in the question
    if(fields.decision==='stop')lines.splice(1)
    lines.splice(1,0,...lead)
    if(fields.decision==='step')lines.push('未确认　保持待处理，已完成的成果保留。')
  }
  if (fields.confirmUntil&&!lead.length) lines.push('有效至　' + singleLine(fields.confirmUntil))
  return lines.join('\n')
}
