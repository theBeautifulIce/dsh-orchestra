import { taskCommandInput } from '../core/task-command.ts'
import { unquotedInstruction, withholdsTaskLaunch } from '../core/source-instructions.ts'
import { roleInstruction, contractAgentRoster, type TaskRequirement } from '../core/task-requirements.ts'
import { withoutWorkspaceExamples } from '../core/workspace-file-directive.ts'
import type { HandoffMessage } from '../core/command-handoff.ts'

// Veto inconsistent handoffs before choosing a planner. No check grants authority,
// selects an executor, starts a task, or substitutes for approval.
// An omitted binding is a reason to reject this proposal. The order of the
// name and the designator, quotation marks and whitespace are immaterial.
const contextual = /(?:上述|上文|前文|之前|前面|上面|上次|刚才|刚刚|上条|上一条|先前|此前|前述|前面提到|约定|照旧|老规矩|如前|如上|同上|延续|接着上|沿用|前一个|原有的?限制)|\b(?:as (?:above|before|agreed)|(?:earlier|previous|prior|above) (?:rules?|limits?|requirements?|constraints?|instructions?|conversation|plan))\b/iu
const namedRole = /(?:角色|代理|智能体)\s*(?:名为|叫作?|为|[：:])?\s*\u0002|\u0002\s*(?:这个|该|这一)?(?:固定)?(?:角色|代理|智能体)|(?:固定|指定|自定义|这个|那个|专用|原来?的?)角色|角色\s*(?:[：:]|名为)|(?:只允许|只准|只用|只能|仅限|仅用|仅由|仅允许|限定|限用|指定|交给|让|交由|使用|安排|指派|派给|选择|必须由|只能由|由|用)[^，。；\n]{0,64}(?:角色|代理|智能体)|\b(?:assign to|use|only|by|with) (?:the )?[^.!\n]{0,64}\b(?:agent|role)\b/iu
const pinnedWorkflow = /(?:工作流|流程)\s*(?:名为|叫作?|为|[：:])?\s*\u0002|\u0002\s*(?:这个|该|这一)?(?:工作流|流程)|工作流\s*(?:v\d|版本|[：:])|(?:按(?:照)?|运行|复用|使用|执行|沿用|启动|指定|选用|套用|调用|通过|用)[^，。；\n]{0,64}(?:工作流|流程)|流程\s*(?:v\d|版本|[：:])|\b(?:use|run|reuse|invoke|follow|select|launch) [^.\n]{0,64}\bworkflow\b/iu
const review = /审批|审核|批准|核准|准许|确认|同意|点头|签字|人审|放行|许可后|允许后|过目|\b(?:approv(?:e[ds]?|al|ing)|confirmation|confirm|consent|sign[ -]?off|permission)\b/iu
const otherReviewer = /(?:经|待|等|让|由|交给|请(?!等(?:待|到)?(?:我|本人|用户|操作人|人工)(?:的)?(?:审批|审核|批准|同意|确认|核准))|取得|获得|通过|等到)(?!(?:我|本人|用户|操作人|人工)(?:的)?(?:审批|审核|批准|同意|确认|核准))[^，。；\n]{1,64}(?:审批|审核|批准|同意|确认|核准)|\b(?:approv(?:ed|al) (?:by|from) (?!me\b)|requires? (?!my\b)\S+ approval)\b/iu
// A literal prohibition can only narrow the current user's access. A model
// sometimes returns just the write half of 不读写 or omits 不修改文件.
export function bindFileLimits(source: {message_id:string;text:string}, constraints: TaskRequirement[]) {
  const denials = /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)\s*(读写|读取|修改|写入|访问|写)\s*(?:任何)?(?:工作区(?:文件)?|项目文件|本地文件|文件)/gu
  const cited = constraints.filter(c => c.source_message_id === source.message_id)
  for (const [quote, action] of unquotedInstruction(source.text).matchAll(denials)) {
    if (!source.text.includes(quote)) continue
    const restrict = (kind:'no_workspace_read'|'no_workspace_files') => {
      if (cited.some(c => c.kind === kind && c.quote.includes(quote))) return
      const limit = {id:'workspace-limit',source_message_id:source.message_id,kind,quote}
      constraints.push(limit)
      cited.push(limit)
    }
    if (action === '读写' || action === '读取' || action === '访问') restrict('no_workspace_read')
    if (action !== '读取' && action !== '访问') restrict('no_workspace_files')
  }
}

const accessLimits: Array<[TaskRequirement['kind'],RegExp]> = [
  ['no_network', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:使用)?(?:联网|网络|访问网络|上网)|\b(?:offline only|no network|without (?:the )?internet)\b/iu],
  ['no_external_send', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:对外发送|外发|外传|上传)|\b(?:do not|never) (?:send|upload|share)\b/iu],
  ['no_workspace_read', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:读取|访问)(?:任何)?(?:本地|项目|工作区|文件)/u],
  ['no_workspace_files', /(?:不(?:得|要|可|许|允许)?|禁止|严禁|勿)(?:修改|写入|写|读写|新增|创建|生成)(?:任何)?(?:本地|项目|工作区|文件)/u],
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

const chatDelivery = /(?:只|仅|只需|只要|只用|仅需)(?:(?:在|用|通过)(?:当前)?(?:对话|会话|聊天)(?:中|里)?)?(?:回复|返回|输出)(?:纯)?(?:文字|文本|正文)|(?:只|仅)在(?:当前)?(?:对话|会话|聊天)(?:中|里)?回复|(?:不(?:要|得|允许)?|禁止)(?:生成|创建|交付|输出)(?:任何)?文件|\b(?:text only|reply only in chat|no files)\b/iu

export function deliveryMismatch(text: string, names: readonly string[]) {
  if (names.length && chatDelivery.test(unquotedInstruction(text))) return true
  const files = names.map(name => name.normalize('NFC').toLowerCase())
  if (files.length !== new Set(files).size) return true
  // Strip quoted prose before splitting sentences. A period inside a quoted
  // example must not turn the second half into a live file directive.
  const requested = withoutWorkspaceExamples(text.replace(quotedTerm,(match, value:string) =>
    literalFormat.test(value.trim()) || literalFile.test(value) ? match : ' '))
  const extensions = new Set(files.map(name => name.split('.').at(-1)))
  if (extensions.has('md')) extensions.add('markdown')
  if (extensions.has('markdown')) extensions.add('md')
  for (const clause of requested.split(/[。；;\n]/u)) {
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
  // A bare leading @ mention is a legacy hint. Keep it in the evidence.
  // A directive to use that person (or any further restriction) still binds.
  const labeled = unquotedInstruction(source.replace(/^\s*@角色「[^」\r\n]+」[ \t]+(?=\S)/u,''),undefined,'\u0002')
  const instruction = unquotedInstruction(source).replace(/[\t ]+/gu,' ').replace(/(?<=[\p{Script=Han}]) +(?=[\p{Script=Han}])/gu,'')
  const exclusiveMention = /^\s*@角色「[^」\r\n]+」/u.test(source)
    && /仅限|必须由|仅由|只能|只准|只允许|不得改派|不可替换|不能换人|专属/u.test(instruction)
  const participant = roleInstruction(text).normalize('NFKC')
  const named = unquotedInstruction(participant.replace(/^\s*@角色「[^」\r\n]+」[ \t]+(?=\S)/u,''),undefined,'\u0002')
  // A spelling such as “代理名为小林” still names a person without quotes.
  // Check the original instruction before removing a participant count.
  // “角色名称是什么” asks a question. “编号不可替换” limits the
  // document, even when another clause specifies an agent count.
  const explicitName = /(?:角色|代理|智能体)(?:名为|名(?:字|称)(?:为|是|叫)|叫(?:作|做)?)(?!(?:什么|谁|哪))|\b(?:agent|role) (?:named|called)\b/iu.test(instruction)
  const noSubstitution = /代理|智能体|角色/u.test(instruction)
    && /不得改派|不能换人|(?:角色|代理|智能体|人员|执行者|人选)不可替换|不可替换(?:该|这名)?(?:角色|代理|智能体|人员|执行者|人选)|(?:^|[,。;:\n])\s*不可替换\s*(?:[,。;:\n]|$)/u.test(instruction)
  const hasRole = exclusiveMention || explicitName || noSubstitution
    || namedRole.test(named) || namedRole.test(unquotedInstruction(participant))
  return {instruction, role:hasRole,
    workflow:[instruction,labeled].some(s => pinnedWorkflow.test(s.replace(/按(?:照)?正常流程(?=生成|创建|处理|操作|执行)/gu,'')))}
}

export function handoffConflict(text: string, constraints: TaskRequirement[], hasWorkflow: boolean, hasContext: boolean) {
  const {instruction,role,workflow} = bindingHints(text)
  // Local references to a list or data in this message do not need history.
  const contextText = withoutWorkspaceExamples(instruction)
    .replace(/上述(?=[一二三四五六七八九十数几多0-9]+(?:份|项|个|条)|数据)/gu,
      word => /(?:^|\n)\s*(?:1[.、]|[^\n]{1,20}[：:])[^\n]*\n.*\d/u.test(instruction) ? '' : word)
  if (!hasContext && contextual.test(contextText)) return '这次要沿用上文的哪些限制？'
  if (role) return '指定的执行角色尚未绑定，暂不派给默认代理。'
  if (!hasWorkflow && workflow) return '指定的工作流和版本尚未核实，暂不改用其他流程。'
  if (otherReviewer.test(reviewInstruction(text)) && !constraints.some(c => c.kind === 'approval_before' && c.reviewer.kind === 'named')) {
    return '指定审批人尚未绑定，暂不执行。'
  }
  for (const [kind, pattern] of accessLimits) {
    if (pattern.test(instruction) && !constraints.some(c => c.kind === kind && pattern.test(c.quote))) {
      return '执行范围与原文限制不一致，暂不执行。'
    }
  }
}

// Only an explicit, still prospective instruction from a human can
// invalidate the evidence that the current command is self-contained.
export function missingStandingLimit(context: readonly HandoffMessage[], references: readonly HandoffMessage[]) {
  const cited = new Set(references.filter(m => m.role === 'user').map(m => m.message_id))
  const isCommand = (m:{role:string;text:string}) => m.role === 'user' && taskCommandInput(m.text)?.body !== undefined
  const lastCommand = context.findLastIndex(isCommand)
  return context.some((m,index) => {
    if (m.role !== 'user' || isCommand(m) || cited.has(m.message_id)) return false
    const {instruction:text,role,workflow} = bindingHints(m.text)
    const ongoing = /(?:以后|今后|之后的|往后|后续|以下任务|接下来|所有任务|每次|一律|始终|从现在|全程|一直|从下一[^，。\n]{0,24}起|from now on|all future|every task)/iu.test(text)
    const oneOff = index > lastCommand && /(?:下一(?:次|条|项|个)|next task)/iu.test(text)
    return (ongoing || oneOff)
      && (withholdsTaskLaunch(text) || /(?:暂不执行|先不执行|不许启动|不得执行|只(?:生成|给出?|制定)?(?:计划|方案)|plan only)/iu.test(text)
        || review.test(text) || role || workflow || !!contractAgentRoster([{text:m.text}]) || accessLimits.some(([,pattern]) => pattern.test(text)))
  })
}

// Requests to produce review reports are not references to a reviewer.
// Validation by an executor is distinct from a human release decision.
function reviewInstruction(text: string) {
  return unquotedInstruction(text)
    .replace(/(?:交付|生成|撰写|编写|输出|制作)(?:一份)?审核报告/gu,' ')
    .replace(/(?:^|[，。；,\n])\s*(?:无需|不必|不用|不需要)(?:另行|再次|重复|额外)?(?:确认|审批|批准)(?:计划|方案)?(?=\s*(?:[，。；,\n]|$))/gu,' ')
    .replace(/(?:不能|不可|不得)仅凭[^，。；,\n]{1,36}确认验收/gu,' ')
}

export function handoffNeedsReview(text: string) {
  const action = reviewInstruction(text)
  return review.test(action) || review.test(action.replace(/\s+/gu,''))
}
