import { roleDeliverySchema, type EffectiveRole } from './fixed-role.ts'
import { OrchError } from './errors.ts'

export function roleReportGuide(role: EffectiveRole) {
  return '\n本步骤的角色设定：' + role.instructions + '\n交付约定：' + role.template.expression
    + '\n在原完成报告的 output.delivery 写入 {status:"完成|部分完成|阻塞",summary:"单行，最多60字",results:[{text:"单项最多80字",evidence:"本次已登记的 artifact_id、成功的 execution_id 或原生工具 call_id"}],gap?,next?}。结果最多'
    + role.template.max_results + '项。部分完成或阻塞需写清缺口和下一步，各不超过80字。'
    + (role.template.require_attachment ? '至少引用一份本次正式登记的附件。' : '')
}

export function readRoleDelivery(role: EffectiveRole, report: unknown) {
  const envelope = report as {status?: unknown; output?: {delivery?: unknown}} | null
  const result = roleDeliverySchema(role.template.max_results).safeParse(envelope?.output?.delivery)
  if (!result.success) {
    const limits: Record<string,string> = {
      status: '可选「完成」「部分完成」「阻塞」',
      summary: '填写 1 至 60 字的单行摘要',
      results: '填写结果列表，最多 ' + role.template.max_results + ' 项',
      text: '每项填写 1 至 80 字的单行结果',
      evidence: '填写本次尝试已登记的成果或执行凭据编号',
      gap: '填写 1 至 80 字的单行缺口说明',
      next: '填写 1 至 80 字的单行后续动作',
    }
    const fields = result.error.issues.slice(0, 8).map(issue => {
      const path = issue.path.map(String).join('.')
      const field = issue.path.at(-1)
      const detail = issue.code === 'custom' ? issue.message
        : issue.code === 'unrecognized_keys' ? '删除模板以外的字段'
        : limits[String(field)] ?? '请按交付模板填写此项'
      return (path || 'output.delivery') + '（' + detail + '）'
    })
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '固定角色交付格式不符：' + fields.join('，'), {reason: 'execution_report_invalid'})
  }
  if ((envelope?.status === 'done') !== (result.data.status === '完成')) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '固定角色交付格式不符：只有 status 为 done 的完成报告可将 delivery.status 填为「完成」', {reason: 'execution_report_invalid'})
  }
  return result.data
}
