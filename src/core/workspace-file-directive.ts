import { planningPreamble, unquotedInstruction, withholdsTaskLaunch } from './source-instructions.ts'

// This recognizes direct delivery instructions. It produces display evidence only.
const location = /^(?:在\s*(?:当前|本次|来源|这个|该)(?:隔离测试|测试|隔离|本地)?工作区(?:根目录|内|中|里)?|(?:in|inside|within)\s+(?:(?:the|this)\s+)?(?:(?:current|source|isolated test|test|local)\s+)?workspace(?:\s+root)?\b)\s*/iu
const write = /^(?:创建|新建|写入|写出|保存|(?:create|write|save)\b)\s*/iu
const fileNameLead = /^(?:(?:一个|一份)?(?:名为|叫作)\s*|文件(?:\s+|(?=["'`“‘「《]))|(?:an?\s+|the\s+)?file(?:\s+(?:named|called))?\s+)/iu
const prelude = /^(?:按(?:正常|固定|既定)流程\s*)?(?:生成|产出)(?:一个|一份)(?:单|纯)?文本(?:成果|文件)[：:]\s*/u
const punctuation = /^[\s,，;；。.!！]+/u
const sequence = /^(?:完成后|写入后|创建后|接着|然后|随后|最后|并且|并|再|and then\b|once (?:created|written)\b|after (?:creating|writing) it\b|then\b|and\b)\s*/iu
const read = /^(?:再\s*)?(?:(读回|回读)|读取|read\b)\s*/iu
const fileReference = /^(?:该文件|这个文件|其内容|它|(?:it|the file|the same file)\b)\s*/iu
const back = /^back\b\s*/iu
const verify = /^(?:(?:并|以)\s*)?(?:核对|验证|确认)(?:内容)?|^(?:(?:to|and)\s+)?(?:check|verify|confirm)\b(?:\s+(?:(?:its|the)\s+)?contents?)?/iu
const literalLead = /^(?:内容(?:仅|只)?(?:为|是)|写入(?:内容|文字|文本)?(?:为|是)?|with (?:the )?(?:contents?|text)(?:\s+set to)?|containing|(?:write|insert)\s+(?:the\s+)?(?:text|contents?)\b)\s*[：:]?\s*/iu
const fileTail = /^(?:\s*的文件|\s+file\b)\s*/iu
const closingQuote = new Map([['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['‘', '’'], ['「', '」'], ['《', '》']])
const example = /^(?:(?:请\s*)?(?:举例|比如|例如|示例|演示|演练|引用|仅(?:供|作)?(?:演示|演练|示范|说明|复述)|只(?:作)?(?:演示|演练|复述)|(?:解释|说明)(?:如何|怎样|这(?:个例子|段命令)))|(?:(?:only|just|for)\s+)?(?:an?\s+)?(?:dry[- ]run\b|example\b|illustration\b)|(?:please\s+)?(?:(?:only\s+)(?:describe|explain|quote|show)\b|(?:describe|explain|show)\s+(?:how to|this example)\b))/iu
const precedingExample = /^(?:(?:上面|上述|以上|前面|这)(?:的?内容|个命令)?\s*(?:只是|仅是|仅为|只为|只是用于|仅供|仅作|只作|是(?:一个|个)?)\s*(?:例子|示例|演示|演练|示范)|(?:the above|this|the preceding (?:command|text))\s+(?:is|should be|was)\s+(?:only\s+|just\s+|for\s+)?(?:an?\s+)?(?:dry[- ]run\b|example\b|illustration\b)|(?:仅|只)(?:供|作)?(?:演示|演练|示范)|dry[- ]run\s+only\b)/iu
const noOperation = /^(?:(?:请|实际(?:上)?|但[是]?)?\s*(?:不要|不得|禁止|不必|无需|不需要|勿)\s*(?:再|实际|真的|在[^，。；\n]{1,24}工作区)*\s*(?:创建|新建|写入|写出|保存|读写|读取|读回|改动)|(?:please\s+|actually\s+|but\s+)?(?:do not|don't|never)\s+(?:actually\s+)?(?:create|write|save|read|modify)\b)/iu
const textOnly = /^(?:仅|只)\s*(?:在(?:本|当前|来源)?会话(?:中|里)?|用(?:会话)?正文)|^(?:respond|reply)\s+(?:only\s+)?(?:in|with)\s+(?:chat|text)\s+only\b/iu
const abandonsEarlier = /^(?:请\s*)?(?:(?:取消|放弃|忽略|不用再执行|不再执行|不要再执行)\s*(?:上一条|上条|之前|前面|原先)(?:的)?(?:消息|要求|命令|任务|文件要求)|(?:ignore|discard|cancel|do not follow)\s+(?:the\s+)?(?:previous|earlier)\s+(?:request|instructions?|task))(?=$|[\s。.!！；;，,])/iu
const unresolvedReadback = /(?:是否|要不要|还没决定|尚未确定|待核对|\bwhether\b|\bshould (?:i|we)\b|\bto be decided\b)[^。！？；!?;\r\n]{0,60}(?:读回|回读|读取|\bread\b)/iu
const readbackSignal = /(?:读回|回读|读取[^。！？；\r\n]{0,100}(?:核对|验证|确认)|\bread\b[^.!?;\r\n]{0,100}\b(?:back|verify|check)\b)/iu

function instructionClauses(text: string): string[] {
  return text.split(/[。！？；!?;\r\n]|\.(?=\s|$)/u).map(clause => {
    const trimmed = clause.trim()
    return consume(trimmed, sequence) ?? trimmed
  }).filter(Boolean)
}

export function abandonsEarlierWorkspaceInstruction(text: string): boolean {
  return abandonsEarlier.test(unquotedInstruction(text).trimStart())
}

function exampleClauses(clauses: string[]): boolean {
  return !!clauses[0] && (example.test(clauses[0]) || clauses.some(clause => precedingExample.test(clause)))
}

// Only the demonstrated operation is descriptive. Subsequent clauses may
// specify a real output, even if the input is labelled as example data.
export function withoutWorkspaceExamples(text: string): string {
  if (!workspaceCitationSignals(unquotedInstruction(text))) return text
  const clauses = instructionClauses(text)
  const exampleEnd = clauses.findLastIndex(clause => precedingExample.test(clause))
  if (exampleEnd >= 0) return clauses.slice(exampleEnd + 1).join('。')
  if (clauses[0] && example.test(clauses[0])) return clauses.slice(1).join('。')
  return text
}

export function workspaceInstructionDisposition(text: string): 'operative' | 'inactive' | 'conflict' {
  const clauses = instructionClauses(unquotedInstruction(planningPreamble(text).remainder))
  const first = clauses[0]
  if (!first || exampleClauses(clauses) || textOnly.test(first)) return 'inactive'
  const negation = clauses.findIndex(clause => noOperation.test(clause))
  if (negation === 0) return workspaceCitationSignals(clauses.slice(1).join('。')) ? 'conflict' : 'inactive'
  return negation > 0 ? 'conflict' : 'operative'
}

function workspaceCitationSignals(text: string): boolean {
  return /(?:工作区|\bworkspace\b)/iu.test(text)
    && /(?:创建|新建|写入|写出|保存|\b(?:create|write|save)\b)/iu.test(text)
    && readbackSignal.test(text)
}

/** An unbound planning-only request with real workspace effects must ask for
 * the scope, never silently turn into a text-only deliverable. */
export function needsWorkspaceDeliveryScope(text: string): boolean {
  return withholdsTaskLaunch(text) && workspaceInstructionDisposition(text) !== 'inactive'
    && workspaceCitationSignals(unquotedInstruction(text))
}

export function assessWorkspaceFileCitation(source: string, quote: string, path: string): 'required' | 'inactive' | 'uncertain' {
  const disposition = workspaceInstructionDisposition(source)
  if (disposition !== 'operative') return disposition === 'inactive' ? 'inactive' : 'uncertain'
  let text = unquotedInstruction(quote, path)
  const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_./\\\\-])${escapedPath}(?![\\p{L}\\p{N}_/\\\\-]|\\.[\\p{L}\\p{N}])`, 'gu'), '\u0001')
  if (!text.includes('\u0001')) return 'inactive' // The exact name is present only inside an example, prose quote or code.
  if (!workspaceCitationSignals(text) || unresolvedReadback.test(text)) return 'uncertain'
  const namedWrite = /(?:创建|新建|写入|写出|保存|\b(?:create|write|save)\b)[^。！？；!?;\r\n]{0,160}\u0001/iu
  return namedWrite.test(text) ? 'required' : 'uncertain'
}

function consume(text: string, prefix: RegExp): string | undefined {
  const match = prefix.exec(text)
  return match && match[0].trim() ? text.slice(match[0].length).trimStart() : undefined
}

function literal(text: string): { value: string; rest: string } | undefined {
  const first = text[0]
  const closing = first && closingQuote.get(first)
  if (!closing) return
  const end = text.indexOf(closing, 1)
  if (end > 0) return { value: text.slice(1, end), rest: text.slice(end + 1).trimStart() }
}

function target(text: string) {
  const afterName = consume(text, fileNameLead)
  const named = afterName ?? text
  const quoted = literal(named)
  if (quoted) return quoted
  const raw = /^[^\s,，;；。!！?？:："'`“”‘’「」《》]+/u.exec(named)?.[0]
  if (!raw) return
  const value = raw.replace(/\.$/u, '')
  // Quoting or an explicit file label is enough. Bare tokens must look like a
  // path, so that ordinary objects of a verb are not accepted as file names.
  if (!afterName && !/[\\/]|[^.]\.[^.]/u.test(value)) return
  return { value, rest: named.slice(value.length).trimStart() }
}

function byReading(text: string, expected: string): 'same_file' | 'different_file' | undefined {
  const first = read.exec(text)
  if (!first) return
  let remaining = text.slice(first[0].length)
  const beforeName = consume(remaining, back)
  if (beforeName !== undefined) remaining = beforeName
  const reference = consume(remaining, fileReference)
  const path = reference === undefined ? target(remaining) : undefined
  const identity = path && path.value !== expected ? 'different_file' : 'same_file'
  remaining = reference ?? path?.rest ?? remaining
  const afterName = consume(remaining, back)
  remaining = afterName ?? remaining
  const checked = consume(remaining, verify)
  if (checked !== undefined) return identity
  if (!(first[1] || beforeName !== undefined || afterName !== undefined)) return
  if (reference !== undefined || path || !remaining || punctuation.test(remaining)) return identity
}

export function readWorkspaceFileDirective(text: string): { path: string; readback: 'same_file' | 'different_file' | 'unresolved' } | undefined {
  let remaining = planningPreamble(text).remainder.replace(/^(?:请\s*(?:先\s*)?|please\s+)/iu, '')
  const workspaceFirst = consume(remaining, location)
  remaining = workspaceFirst === undefined ? remaining : workspaceFirst.replace(/^[,，]\s*/u, '')
  remaining = consume(remaining, prelude) ?? remaining
  const writing = consume(remaining, write)
  if (writing === undefined) return
  const named = target(writing)
  if (!named?.value.trim() || named.value.length > 240 || /[\x00-\x1f]/u.test(named.value)) return
  remaining = consume(named.rest, fileTail) ?? named.rest
  const workspaceLast = consume(remaining, location)
  if (workspaceFirst === undefined && workspaceLast === undefined) return
  remaining = workspaceLast ?? remaining

  // Creating the file and filling it may be separate clauses of the same instruction.
  const tail = remaining.replace(/^[,，]\s*/u, '')
  const content = consume(consume(tail, sequence) ?? tail, literalLead)
  if (content !== undefined) {
    const value = literal(content)
    if (value) remaining = value.rest
  }
  const punctuationGap = consume(remaining, punctuation)
  const next = punctuationGap ?? remaining
  const connector = consume(next, sequence)
  const readback = byReading(connector ?? next, named.value)
  if (readback !== undefined) return { path: named.value, readback }
  // A named write in an explicit source workspace is already established.
  // If a later readback is visible but its subject or intervening steps cannot
  // be bound, ask for the scope. Words inside quoted file contents do not count.
  if (readbackSignal.test(unquotedInstruction(remaining))) return { path: named.value, readback: 'unresolved' }
}
