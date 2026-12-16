import { unquotedInstruction } from '../core/source-instructions.ts'
import type { TaskRequirement } from '../core/task-requirements.ts'
import type { WorkerAssignment } from './worker-assignment.ts'

// Veto inconsistent shortcuts. None of these observations grants authority,
// selects an executor, starts a task, or substitutes for approval.
const contextual = /(?:按(?:照)?|遵循|根据|沿用|继续|依照|参考|结合|遵守)(?:我们|我|你)?(?:上述|上文|前文|之前|前面|上面|上次|刚才|上条|上一条)|(?:上文|上述|前文|之前|前面|上面|刚才|上一条)(?:的|所说的)?(?:限制|约束|要求|规则|方案|说明)|\b(?:as (?:above|before|agreed)|(?:earlier|previous|prior|above) (?:rules?|limits?|requirements?|constraints?|instructions?|conversation|plan))\b/iu
const namedRole = /(?:(?:只允许|只用|限用|指定|交给|让|交由|使用|安排|指派|派给|选择|必须由|只能由)\s*(?:名为|这个|该)?\s*(?:固定|指定|自定义)?(?:角色|代理|智能体)|固定角色[「“《:"： ])|\b(?:assign to|use|only|by|with) (?:the )?(?:fixed |named )?(?:agent|role)\b/iu
const pinnedWorkflow = /(?:按(?:照)?|运行|复用|使用|执行|沿用|启动|指定|选用|套用|调用|通过)(?:这个|那个|已发布的?|原来?的?|已有的?|现有的?|指定的?)?(?:工作流|流程)|\b(?:use|run|reuse|invoke|follow) (?:the |an? )?(?:published |existing |named )?workflow\b/iu
const review = /(?:须经|需经|要经|等到?|待|经过|先让|先由|必须由|只有|未经|获得|取得|经由|需由|要由|由)[^，。；\n]{0,32}?(?:审批|审核|批准|同意|确认|核准)|(?:审批|批准|确认|审核)(?:完成|通过)?(?:后|之前|以后|才可)|\b(?:approval (?:by|from|required)|requires? [^.\n]{0,32}approval|approved by)\b/iu
const otherReviewer = /(?:须经|需经|要经|先由|先让|必须由|需由|要由|未经|经过|交由|由)(?!(?:我|本人|用户|操作人|人工)(?:的)?(?:审批|审核|批准|同意|确认|核准))[^，。；\n]{1,32}(?:审批|审核|批准|同意|确认|核准)|\b(?:approv(?:ed|al) (?:by|from) (?!me\b)|requires? (?!my\b)\S+ approval)\b/iu
const accessLimits: Array<[TaskRequirement['kind'],RegExp]> = [
  ['no_network', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:使用)?(?:联网|网络|访问网络|上网)|\b(?:offline only|no network|without (?:the )?internet)\b/iu],
  ['no_external_send', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:对外发送|外发|外传|上传)|\b(?:do not|never) (?:send|upload|share)\b/iu],
  ['no_workspace_read', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:读取|访问)(?:本地|项目|工作区|文件)/u],
  ['no_workspace_files', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:修改|写入|写|新增|创建|生成)(?:本地|项目|工作区|文件)/u],
  ['no_external_tools', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:使用|调用)(?:外部)?工具/u],
]
const resultVerb = /(?:交付|写入|输出|导出|存为|保存|返回文件|生成|转换|转成|整理成|另存|创建|制作|转为|写成|\b(?:save|generate|convert|deliver|export|produce|create|write)\b)/iu
const outputTypes = /(?:^|[.\s]|为|成|份|个|出|到)(pdf|docx?|xlsx?|pptx?|md|markdown|csv|txt|jsonl?|tsv|html?|zip|png|jpe?g)(?=$|[^a-z0-9])/giu

function deliveryMismatch(text: string, assignment: WorkerAssignment) {
  const files = assignment.results.flatMap(r => r.kind === 'artifact' ? [r.file_name.normalize('NFC').toLowerCase()] : [])
  if (files.length !== new Set(files).size) return true
  for (const clause of text.split(/[。；;\n]/u)) {
    const verb = resultVerb.exec(unquotedInstruction(clause))
    if (!verb) continue
    const result = clause.slice(clause.indexOf(verb[0]) + verb[0].length)
    for (const match of result.matchAll(outputTypes)) {
      const ext = '.' + match[1]!.toLowerCase()
      if (!files.some(name => name.endsWith(ext))) return true
    }
    const names = result.matchAll(/(?:^|[、，,「“《"\s]|分别|名为|以及|和|与|及|为)([\p{L}\p{N}_-]{1,150}\.(?:md|markdown|txt|csv|tsv|jsonl?|pdf|docx?|xlsx?|pptx?))(?=$|[^a-z0-9])/giu)
    for (const [,file] of names) if (!files.includes(file!.normalize('NFC').toLowerCase())) return true
  }
  return false
}

export function assignmentConflict(text: string, order: WorkerAssignment, constraints: TaskRequirement[], hasWorkflow: boolean, hasContext: boolean) {
  const instruction = unquotedInstruction(text)
  if (!hasContext && contextual.test(instruction)) return '这次要沿用上文的哪些限制？'
  if (namedRole.test(instruction)) return '指定的执行角色尚未绑定，暂不派给默认代理。'
  if (!hasWorkflow && pinnedWorkflow.test(instruction)) return '指定的工作流和版本尚未核实，暂不改用其他流程。'
  if (otherReviewer.test(instruction) && !constraints.some(c => c.kind === 'approval_before' && c.reviewer.kind === 'named')) {
    return '指定审批人尚未绑定，暂不执行。'
  }
  for (const [kind, pattern] of accessLimits) {
    if (pattern.test(instruction) && !constraints.some(c => c.kind === kind && pattern.test(c.quote))) {
      return '执行范围与原文限制不一致，暂不执行。'
    }
  }
  if (deliveryMismatch(text,order)) return '交付文件与原要求不一致，暂不执行。'
}

export function assignmentNeedsReview(text: string) {
  return review.test(unquotedInstruction(text))
}
