import { taskCommandInput } from './task-command.ts'

// Preserve a cited filename when requested. Prose examples and code blocks
// are not operator instructions, even if their contents look like a command.
export function unquotedInstruction(text: string, path?: string, quoteMarker = ' '): string {
  const withoutFences = text.replace(/^[ \t]*(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)[\s\S]*?(?:^[ \t]*\1[^\r\n]*(?=\r?$)|(?![\s\S]))/gmu, ' ')
  return withoutFences.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|《[^》]*》|"[^"\r\n]*"|`[^`\r\n]*`|(?<![\p{L}\p{N}])'[^'\r\n]*'/gu,
    quoted => quoted.slice(1, -1) === path ? '\u0001' : quoteMarker)
}

// Match the operation and its object separately from the operator's language
// for withholding it. A restriction on starting a server is not a task-wide hold.
const taskOperation = /(?:启动|执行|派发|运行|开工|动手|实施|开始做?|着手|办理|处理|做)(?:(?:这项|这件|这份|本次|当前的?|这个|整项|整个|全部|该)?(?:任务|计划|操作|工作|事情?)|它)?$/u
const wholeTask = /(?:这[项件个份]|本次|当前的?|整个|整项|全部|该)(?:任务|计划|操作|工作|事情?)$/u
const operatorReservation = /(?:暂缓|推迟|延后|暂停|先别|暂时不要|暂不|先不要|未经我|没有?我.*(?:点头|确认|批准)|等(?:我|本人)|待(?:我|本人))/u
const withhold = /(?:不要|不能|不得|不许|不准|不允许|不|别|勿|禁止|暂缓|推迟|延后|暂停|稍后)(?:现在|立即|自动|擅自|直接|开始|马上|自行|贸然|立刻|先行|实际|真正|提前|继续|着手|急着|再|去)*$/u
const afterConfirmation = /(?:确认|批准|同意|许可|授权|点头|审核|审阅|答复|说可以|说好|发话|答应).*(?:之前|以前|之后|以后|后|再|才|前)/u
const explicitWaiver = /(?:不用|无需|不必|不需要)(?:等|等待)?(?:我|本人)?(?:确认|批准|同意)/u
const planOnlyWords = /^(?:请\s*)?(?:本次|这次)?(?:先)?(?:仅|只)(?:需|要)?(?:制定|生成|编写|提供|拟定|做|给出?)?(?:一份|一个)?(?:计划|规划|方案)$/u
const englishPlanOnly = /^(?:please\s+)?(?:plan\s+only|(?:only|just)\s+(?:plan|(?:draft|prepare|provide|write)\s+(?:a|the)\s+plan))$/iu
const englishTaskVerb = /\b(?:start|begin|execute|dispatch|run|proceed|act|begin executing)(?:\s+(?:(?:the|this|that)\s+(?:(?:whole|entire)\s+)?(?:task|plan)|it|yet))?$/iu
const englishHold = /\b(?:do not|don't|never|hold off|wait|until|after (?:my|I)|before (?:my|I))\b/iu
const englishAwait = /\b(?:start|begin|execute|dispatch|run|proceed|act)\b(?:\s+(?:the|this)\s+(?:task|plan))?\s+(?:only\s+)?(?:after|once|when|until)\s+(?:I\s+(?:confirm|approve|agree)|my\s+(?:confirmation|approval))\b/iu
const clauseBoundary = /[、，,。.!！;；:：\r\n]/u
const separators = /^[\s、，,。.!！;；:：]+/u
const sentenceBoundary = /[。！!；;\r\n]|\.(?=\s|$)/u
const comma = /[、，,]/u
const conditionalClause = /^(?:如果|假如|倘若|若|除非|只有|只要|(?:suppose|if|unless|when|only if|only when)\b)/iu
const humanConfirmation = /(?:我|本人|操作者|用户|人工).*(?:确认|批准|同意|授权|点头|答复|说可以)|(?:确认|批准|同意|许可|授权).*(?:由我|本人)|\b(?:I|the (?:user|operator))\b.*\b(?:confirm|approve|authorize|agree)\b|\bmy (?:approval|confirmation|consent|permission)\b/iu
const namedStep = /(?:这个|本|该|此|这一?|指定的)?(?:步骤|节点)|\b(?:step|node)\b/iu
const consentTiming = /(?:除非|只有|若|如果|即使|即便|哪怕|等|待|未经|须经|需经|经由|在我|必须|务必|(?:须|需)先|先(?:由|经|请)|之前|以前|之后|以后|后才|后再|后方|前不得)|\b(?:if|unless|until|after|before|when|once|subject to|requires?|must|first)\b/iu
const absentConsent = /(?:未(?:经)?|没有|没|尚未)(?:(?:我|的|明确|正式|本人|用户|操作者)\s*)*(?:批准|确认|同意|许可|授权|点头)|\b(?:I (?:do not|don't|haven't)|without my)\s+(?:approve|confirm|agree|approved|confirmed|approval|confirmation|permission)\b/iu
const stillAllowed = /(?:也|仍然?|依然|照样)(?:可以|允许|能|可)(?:直接|照常|立即)?(?:启动|执行|开始|派发|运行)|\b(?:can|may)\s+(?:still|nevertheless)\s+(?:start|execute|begin|dispatch|run)\b/iu
const qualifiedAction = /(?:启动|执行|派发|运行|开工|实施|开始|着手|办理|处理|做)(?:这[项件份个]|本次|当前的?|整个|整项|全部|该)?(?:任务|计划|工作)(?=$|\s|必须|需要|应|须|需|前|后|只有|要等)|\b(?:start|begin|execute|dispatch|run|undertake)\s+(?:the|this|that)\s+(?:(?:whole|entire)\s+)?(?:task|plan)\b/iu
const taskSubject = /^(?:(?:整个|整项|本次|这个|该|当前的?)?(?:任务|计划))(?=须|要|必|需|应|只|尚|还|在|未|得|等|待|不|先|经)|^(?:(?:the|this)\s+(?:(?:whole|entire)\s+)?(?:task|plan))\s+(?:must|may|can|should|cannot|requires?)\b/iu
const illustrativeClause = /^(?:请\s*)?(?:例如|举例|比如|示例|(?:引用|复述|解释|说明|翻译)(?:[：:]|这句|这段|这个例子|下[面列]|以下))|^(?:please\s+)?(?:for example|(?:quote|explain|translate)\s+(?:this|the following))\b/iu
const newInstruction = /^(?:(?:但(?:是)?|然而|不过|无论如何|另(?:外|一件事)|可是)\s*|(?:but|however|nevertheless|regardless|separately)\b\s*)/iu
const wholeRequest = /^(?:本次|这次|整个任务|for (?:this|the entire) task\b)/iu
const planIntroduction = /^(?:(?:请\s*)?先(?:给出?|制定|写出|拟定)(?:一份|个)?计划|(?:please\s+)?(?:first\s+)?(?:give|draft|prepare)\s+(?:me\s+)?(?:a|the)\s+plan\s+first)$/iu
const exampleLabel = /^(?:(?:下[面列]|以下|这)(?:是一?(?:个|段)?)?(?:示例|例子|引文)|(?:示例|例句|样例|example|for example|the following example))\s*[:：]\s*$/iu

function isPlanningClause(clause: string): boolean {
  if (planOnlyWords.test(clause) || englishPlanOnly.test(clause)) return true
  const operation = taskOperation.exec(clause)
  if (operation) {
    const prefix = clause.slice(0, operation.index)
    return !explicitWaiver.test(prefix) && (withhold.test(prefix) || afterConfirmation.test(prefix) || operatorReservation.test(prefix))
  }
  // An explicit hold addressed to the whole task remains binding even if a
  // model uses another verb for undertaking it. Object-specific constraints
  // (a server, a file, an approval step) keep their separate scope.
  if (wholeTask.test(clause) && operatorReservation.test(clause) && !explicitWaiver.test(clause)) return true
  return englishAwait.test(clause) || (englishTaskVerb.test(clause) && englishHold.test(clause))
}

function operatorCondition(clause: string): boolean {
  return humanConfirmation.test(clause) && !explicitWaiver.test(clause)
    && (conditionalClause.test(clause) || consentTiming.test(clause))
}

// A step mentioned as the evidence to approve can guard the *whole* task.
// Determine what the consequence acts on independently of the approval's name.
function consentControlsLaunch(condition: string, consequence: string): boolean {
  // A negative prerequisite with explicit permission in its absence is a
  // waiver of this launch condition only. Workflow and host permissions stand.
  if (absentConsent.test(condition) && stillAllowed.test(consequence)) return false
  if (qualifiedAction.test(consequence)) return true
  if (taskSubject.test(consequence) && (taskOperation.test(consequence) || englishTaskVerb.test(consequence))) return true
  if (namedStep.test(condition) || namedStep.test(consequence)) return false
  return taskOperation.test(consequence) || wholeTask.test(consequence)
    || englishTaskVerb.test(consequence) || englishAwait.test(consequence)
}

/** Remove only standalone planning clauses at the start. Keep original text
 * for all source citations, hashes and diagnostics. */
export function planningPreamble(text: string): { planOnly: boolean; remainder: string } {
  let remainder = taskCommandInput(text)?.body ?? text.trim()
  let planOnly = false
  while (remainder) {
    const end = remainder.search(clauseBoundary)
    const clause = (end < 0 ? remainder : remainder.slice(0, end)).trim()
    const rest = end < 0 ? '' : remainder.slice(end).replace(separators, '')
    const nextClause = rest.split(clauseBoundary, 1)[0]!.trim()
    // A condition on a human approval cannot be fulfilled by the wording
    // itself. Keep the hold separate from the eventual file delivery.
    if (operatorCondition(clause) && consentControlsLaunch(clause, nextClause)) {
      planOnly = true
      remainder = rest.slice(nextClause.length).replace(separators, '')
      continue
    }
    // “先给计划” can also precede an instruction to execute. Consume it
    // only when the following independent clause expressly withholds launch.
    const gated = operatorCondition(clause) ? consentControlsLaunch(clause, clause) : isPlanningClause(clause)
    if (!gated && !(planIntroduction.test(clause) && isPlanningClause(nextClause))) break
    planOnly = true
    remainder = rest
  }
  return { planOnly, remainder }
}

export function withholdsTaskLaunch(text: string): boolean {
  let skipExample = false
  const lines = unquotedInstruction(text).split(/\r?\n/u)
  return lines.some(line => {
    if (!line.trim()) return false
    if (exampleLabel.test(line.trim())) { skipExample = true; return false }
    if (skipExample) { skipExample = false; return false }
    return line.split(sentenceBoundary).some(sentenceWithholdsLaunch)
  })
}

function sentenceWithholdsLaunch(sentence: string): boolean {
  let context: 'condition' | 'example' | undefined
  let consent: string | undefined
  for (const part of sentence.split(comma)) {
    let clause = part.trim()
    if (newInstruction.test(clause)) {
      clause = clause.replace(newInstruction, '').trim()
      context = undefined
      consent = undefined
    }
    if (illustrativeClause.test(clause)) { context = 'example'; continue }
    if (context === 'example') continue
    if (operatorCondition(clause)) {
      if (consentControlsLaunch(clause, clause)) return true
      consent = clause
      context = undefined
      continue
    }
    if (conditionalClause.test(clause)) { context = 'condition'; consent = undefined; continue }
    if (consent !== undefined) {
      const gated = consentControlsLaunch(consent, clause)
      consent = undefined
      if (gated) return true
      // An object-specific consequence has already been scoped. Interpreting
      // its final verb again as a standalone command would widen a step gate.
      if (!planOnlyWords.test(clause) && !englishPlanOnly.test(clause)) continue
    }
    const hold = planningPreamble(clause.replace(/^(?:就|则|then\s+)/iu, '')).planOnly
    if (context === 'condition' && !wholeRequest.test(clause)) {
      // A conditional hold may continue across two coordinated prohibitions.
      // Once its business consequence is consumed, a later directive stands on its own.
      if (!hold) context = undefined
      continue
    }
    if (hold) return true
  }
  return false
}

/** Read old contracts without rewriting their stored bytes or confirmation hash.
 * Only the bound command and its explicitly adopted user source can veto chat launch. */
export function requiresPanelLaunch(contract?: {
  start_policy: string
  sources?: readonly { message_id: string; text: string }[]
  handoff?: { command_message_id: string; adopted_message_id?: string }
}): boolean {
  if (contract?.start_policy === 'plan_only') return true
  const handoff = contract?.handoff
  if (!handoff) return false
  return contract?.sources?.some(source =>
    (source.message_id === handoff.command_message_id || source.message_id === handoff.adopted_message_id)
    && withholdsTaskLaunch(source.text)) ?? false
}
