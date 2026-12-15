import { roleDeliverySchema, type EffectiveRole } from './fixed-role.ts'
import { OrchError } from './errors.ts'

export function roleReportGuide(role: EffectiveRole) {
  return '\n本步骤的角色设定：' + role.instructions + '\n交付约定：' + role.template.expression
    + '\n在原完成报告的 output.delivery 写入 {status:"完成|部分完成|阻塞",summary:"单行，最多60字",results:[{text:"单项最多80字",evidence:"本次已登记的 artifact_id、成功的 execution_id 或原生工具 call_id"}],gap?,next?}。结果最多'
    + role.template.max_results + '项。完成时省略 gap 和 next；部分完成或阻塞用 status:"failed"，写清 gap 和 next，各不超过80字。'
    + '\n必需工具不可用时，在 output.delivery 标记阻塞，在 gap、next 与 output.completion 中同步填写阻塞原因和下一步。没有可核实的成果时 results 用空数组。'
    + '\n只做本节点分工。角色设定中的其他来源和交付项由对应节点办理。完成后只返回一个 JSON 对象，不附加解说。'
    + '\n每项 evidence 只填一个本次回执原样给出的编号。优先复制本步骤成果的完整 artifact_id（含前缀），同一成果支持多项时可以复用。不要填工具名、视频号、网址、哈希或描述。不能核实的结论不得声称完成。'
    + (role.template.require_attachment ? '声称完成时至少引用一份本次正式登记的附件。' : '')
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
