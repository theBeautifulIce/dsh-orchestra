import { operatorReason, plainOperatorReason } from './operator-language.ts'

export const PROPOSED_STARTUP_CONDITION_PREFIX = '主脑提出待核对的启动条件（尚未证实缺失）：'
export const PROPOSED_STARTUP_CONDITION_CHECK = '；建议核对：'
export const PROPOSED_STARTUP_CONDITION_COPY = '主脑提出了一项待核对的启动条件，尚未证实有缺失。'

function containsPrivateMarker(text: string): boolean {
  return /\b(?:Bearer\s+\S+|(?:sk|rk|pk)-[a-z\d_-]{12,}|(?:gh[pousr]_|github_pat_)[a-z\d_]{12,})\b/i.test(text) ||
    /(?:\b(?:api[ _-]?key|access[ _-]?key|credential)\b|密钥|口令|密码|令牌|凭据)\s*(?:[：:=]|为|是)\s*\S/iu.test(text) ||
    /(?:\b(?:system|developer|internal)\s+(?:prompt|instructions?)\b|系统提示词|模型内部提示|\b[a-z]:\/)/iu.test(text)
}

function safePlannerText(value: string): string | undefined {
  const text = plainOperatorReason(value)
  if (!text || containsPrivateMarker(text) || /\b[a-z\d+/_=-]{24,}\b/i.test(text)) return undefined
  return text
}

/** Each planner-supplied field is checked independently. Its wording is a
 * proposal, and the registered scope is the fallback for unsafe details. */
export function operatorProposedStartupCondition(description: string, mitigation: string): string {
  const condition = safePlannerText(description)
  const check = safePlannerText(mitigation)
  return [
    PROPOSED_STARTUP_CONDITION_COPY,
    condition ? `待核对事项为「${condition}」。` : '请按草稿中已登记的执行范围核对这项条件。',
    check ? `核对建议为「${check}」。` : '核对时请依据草稿已登记的要求。',
  ].join('')
}

/** Reads the original persisted issue shape without changing its contents. */
export function operatorPlanQualityIssue(value: unknown): string {
  if (typeof value === 'string') {
    const issue = value.trim()
    if (issue.startsWith(PROPOSED_STARTUP_CONDITION_PREFIX)) {
      const check = issue.indexOf(PROPOSED_STARTUP_CONDITION_CHECK, PROPOSED_STARTUP_CONDITION_PREFIX.length)
      if (check > PROPOSED_STARTUP_CONDITION_PREFIX.length &&
          issue.length > check + PROPOSED_STARTUP_CONDITION_CHECK.length) {
        if (check !== issue.lastIndexOf(PROPOSED_STARTUP_CONDITION_CHECK)) return operatorProposedStartupCondition('', '')
        return operatorProposedStartupCondition(
          issue.slice(PROPOSED_STARTUP_CONDITION_PREFIX.length, check),
          issue.slice(check + PROPOSED_STARTUP_CONDITION_CHECK.length),
        )
      }
      return operatorReason(undefined)
    }
  }
  const reason = operatorReason(value)
  return containsPrivateMarker(reason) ? operatorReason(undefined) : reason
}
