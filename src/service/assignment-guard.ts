import { unquotedInstruction, withholdsTaskLaunch } from '../core/source-instructions.ts'
import { contractAgentRoster, type TaskRequirement } from '../core/task-requirements.ts'
import type { WorkerAssignment } from './worker-assignment.ts'

// Veto inconsistent shortcuts. None of these observations grants authority,
// selects an executor, starts a task, or substitutes for approval.
// An omitted binding is a reason to reject this proposal. The order of the
// name and the designator, quotation marks and whitespace are immaterial.
const contextual = /(?:上述|上文|前文|之前|前面|上面|上次|刚才|刚刚|上条|上一条|先前|此前|前述|前面提到|约定|照旧|老规矩|如前|如上|同上|延续|接着上|沿用|前一个|原有的?限制)|\b(?:as (?:above|before|agreed)|(?:earlier|previous|prior|above) (?:rules?|limits?|requirements?|constraints?|instructions?|conversation|plan))\b/iu
const namedRole = /(?:角色|代理|智能体)\s*(?:名为|叫作?|为|[：:])?\s*\u0002|\u0002\s*(?:这个|该|这一)?(?:固定)?(?:角色|代理|智能体)|(?:固定|指定|自定义|这个|那个|专用|原来?的?)角色|角色\s*(?:[：:]|名为)|(?:只允许|只用|仅由|限用|指定|交给|让|交由|使用|安排|指派|派给|选择|必须由|只能由|由|用)[^，。；\n]{0,64}(?:角色|代理|智能体)|\b(?:assign to|use|only|by|with) (?:the )?[^.!\n]{0,64}\b(?:agent|role)\b/iu
const pinnedWorkflow = /(?:工作流|流程)\s*(?:名为|叫作?|为|[：:])?\s*\u0002|\u0002\s*(?:这个|该|这一)?(?:工作流|流程)|工作流\s*(?:v\d|版本|[：:])|(?:按(?:照)?|运行|复用|使用|执行|沿用|启动|指定|选用|套用|调用|通过|用)[^，。；\n]{0,64}(?:工作流|流程)|流程\s*(?:v\d|版本|[：:])|\b(?:use|run|reuse|invoke|follow|select|launch) [^.\n]{0,64}\bworkflow\b/iu
const review = /审批|审核|批准|核准|准许|确认|同意|点头|签字|人审|放行|许可后|允许后|过目|\b(?:approv(?:e[ds]?|al|ing)|confirmation|confirm|consent|sign[ -]?off|permission)\b/iu
const otherReviewer = /(?:经|待|等|让|由|交给|请|取得|获得|通过|等到)(?!(?:我|本人|用户|操作人|人工)(?:的)?(?:审批|审核|批准|同意|确认|核准))[^，。；\n]{1,64}(?:审批|审核|批准|同意|确认|核准)|\b(?:approv(?:ed|al) (?:by|from) (?!me\b)|requires? (?!my\b)\S+ approval)\b/iu
const accessLimits: Array<[TaskRequirement['kind'],RegExp]> = [
  ['no_network', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:使用)?(?:联网|网络|访问网络|上网)|\b(?:offline only|no network|without (?:the )?internet)\b/iu],
  ['no_external_send', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:对外发送|外发|外传|上传)|\b(?:do not|never) (?:send|upload|share)\b/iu],
  ['no_workspace_read', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:读取|访问)(?:本地|项目|工作区|文件)/u],
  ['no_workspace_files', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:修改|写入|写|新增|创建|生成)(?:本地|项目|工作区|文件)/u],
  ['no_external_tools', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:使用|调用)(?:外部)?工具/u],
]
const resultVerb = /(?:保存|另存|导出|输出|转换成|转换|转存|交付|写入|存为|返回文件|生成|转成|整理成|创建|制作|转为|写成|做成|产出|提供|给我|发我|文件名为?|\b(?:save|generate|convert|deliver|export|produce|create|write)\b)/iu
const formats = 'pdf|docx?|xlsx?|pptx?|md|markdown|csv|txt|jsonl?|tsv|html?|zip|png|jpe?g'
const outputTypes = new RegExp('(?<![a-z0-9])('+formats+')(?![a-z0-9])','giu')
const explicitFile = new RegExp('(?:^|[、，,「“《"\\s：:]|分别|名为|以及|和|与|及|为)([\\p{L}\\p{N}_.-]{1,220}\\.('+formats+'))(?![a-z0-9.])','giu')
// Preserve only literal format tokens and filenames in output positions.
// A quoted example containing a verb cannot introduce an operation.
const quotedTerm = /[“‘「《"'\x60]([^”’」》"'\x60\r\n]+)[”’」》"'\x60]/gu
const literalFormat = new RegExp('^\\.?('+formats+')$','iu')
const literalFile = new RegExp('^([^\\r\\n]{1,220})\\.('+formats+')$','iu')
function outputTerms(text:string) {
  const names:string[] = []
  const plain = text.replace(quotedTerm,(_,value:string) => {
    if (literalFormat.test(value.trim())) return ' '+value.trim()+' '
    if (literalFile.test(value)) names.push(value)
    return ' '
  })
  return {text:unquotedInstruction(plain), names}
}
const inline = new Set(['md','markdown','csv','txt','json','jsonl','tsv','html','htm'])
// Grammatical particles are part of a verb only at word boundaries. In
// “输出成本.csv”, “成本” is a whole word. In “写入到报告.md”, “到” stands
// alone. A quoted filename never goes through this segmentation.
const words = new Intl.Segmenter('zh-CN', {granularity:'word'})
function outputSuffix(verb:string, suffix:string) {
  const match = /^(?:保存|另存|导出|输出|转换|转存)$/u.test(verb)
    ? /^[为到成]/u.exec(suffix) : verb === '写入' ? /^到/u.exec(suffix) : null
  if (!match || !suffix.includes('.')) return suffix
  const initial = words.segment(suffix.slice(0,240)).containing(0)
  return initial?.segment === match[0] ? suffix.slice(match[0].length) : suffix
}

function deliveryMismatch(text: string, assignment: WorkerAssignment) {
  const files = assignment.results.flatMap(r => r.kind === 'artifact' ? [r.file_name.normalize('NFC').toLowerCase()] : [])
  if (files.length !== new Set(files).size) return true
  const extensions = new Set(files.map(name => name.split('.').at(-1)))
  if (extensions.has('md')) extensions.add('markdown')
  if (extensions.has('markdown')) extensions.add('md')
  for (const clause of text.split(/[。；;\n]/u)) {
    const instruction = unquotedInstruction(clause)
    const verb = resultVerb.exec(instruction)
    if (!verb && !/(?:交付物|文件名|输出格式|格式[：:]|格式交付|格式的?文件)/u.test(instruction)) continue
    // Only output positions count. Do not require a PDF merely because an
    // input document was a PDF. Text formats can also be rendered inline.
    const offset = verb ? clause.indexOf(verb[0]) : -1
    const result = outputTerms((offset >= 0 ? outputSuffix(verb![0],clause.slice(offset + verb![0].length)) : clause)
      .replace(/^\s*(?:文件名为|命名为|名称为|名为)\s*/u,''))
    if (result.names.some(name => !files.includes(name.normalize('NFC').toLowerCase()))) return true
    const prefix = offset >= 0 ? outputTerms(clause.slice(0,offset)).text : ''
    const before = /(?:以|用|按|为|作为|\bin\s+)\s*([a-z0-9]+)(?:\s*(?:文件)?格式)?\s*(?:来|进行|的形式)?\s*$/iu.exec(prefix)
    const formatsToCheck = (before?.[1] ?? '')+' '+result.text
    for (const match of formatsToCheck.matchAll(outputTypes)) {
      const ext = match[1]!.toLowerCase()
      if (extensions.has(ext)) continue
      if (!files.length && inline.has(ext) && !/(?:文件|附件|存为|保存|另存|导出|下载|\bfile\b)/iu.test(instruction)) continue
      return true
    }
    for (const [,file] of result.text.matchAll(explicitFile)) {
      if (!files.includes(file!.normalize('NFC').toLowerCase())) return true
    }
  }
  return false
}

function bindingHints(text: string) {
  const source = text.normalize('NFKC')
  const labeled = unquotedInstruction(source,undefined,'\u0002')
  const instruction = unquotedInstruction(source).replace(/[\t ]+/gu,' ').replace(/(?<=[\p{Script=Han}]) +(?=[\p{Script=Han}])/gu,'')
  return {instruction, role:namedRole.test(instruction) || namedRole.test(labeled),
    workflow:pinnedWorkflow.test(instruction) || pinnedWorkflow.test(labeled)}
}

export function assignmentConflict(text: string, order: WorkerAssignment, constraints: TaskRequirement[], hasWorkflow: boolean, hasContext: boolean) {
  const {instruction,role,workflow} = bindingHints(text)
  if (!hasContext && contextual.test(instruction)) return '这次要沿用上文的哪些限制？'
  if (role && !contractAgentRoster([{text}])) return '指定的执行角色尚未绑定，暂不派给默认代理。'
  if (!hasWorkflow && workflow) return '指定的工作流和版本尚未核实，暂不改用其他流程。'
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

// Only an explicit, still prospective instruction from a human can
// invalidate the evidence that the current command is self-contained.
export function hasStandingLimit(context: readonly {role:string;text:string}[]) {
  const isCommand = (m:{role:string;text:string}) => m.role === 'user' && /^\s*\/orc(?:\s|$)/iu.test(m.text)
  const lastCommand = context.findLastIndex(isCommand)
  return context.some((m,index) => {
    if (m.role !== 'user' || isCommand(m)) return false
    const {instruction:text,role,workflow} = bindingHints(m.text)
    const ongoing = /(?:以后|今后|之后的|往后|后续|以下任务|接下来|所有任务|每次|一律|始终|从现在|全程|一直|从下一[^，。\n]{0,24}起|from now on|all future|every task)/iu.test(text)
    const oneOff = index > lastCommand && /(?:下一(?:次|条|项|个)|next task)/iu.test(text)
    return (ongoing || oneOff)
      && (withholdsTaskLaunch(text) || /(?:暂不执行|先不执行|不许启动|不得执行|只(?:生成|给出?|制定)?(?:计划|方案)|plan only)/iu.test(text)
        || review.test(text) || role || workflow || accessLimits.some(([,pattern]) => pattern.test(text)))
  })
}

export function assignmentNeedsReview(text: string) {
  const instruction = unquotedInstruction(text).replace(/(?:^|[，。；,\n])\s*(?:无需|不必|不用|不需要)(?:再次|重复|额外)?(?:确认|审批|批准)(?=\s*(?:[，。；,\n]|$))/gu,' ')
  return review.test(instruction) || review.test(instruction.replace(/\s+/gu,''))
}
