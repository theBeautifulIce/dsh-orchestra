// Historical fixture only: retired commandless task admission, never packaged or called by production.
/** Exact conversational acknowledgments avoid a model call without granting execution. */
const ordinary = new Set(['你好', '您好', '早上好', '下午好', '晚上好', '谢谢', '多谢', '收到', '好的', '嗯', 'hello', 'hi', 'thanks', 'thank you', 'ok', 'okay'])
export function isOrdinaryChat(text: string): boolean {
  const input=text.trim().normalize('NFKC').toLowerCase().replace(/[.!。！]+$/u, '')
  // A closed direct-answer form only. Never strip additional work clauses or
  // route explicit /orchestra requests here; semantic admission handles those.
  return ordinary.has(input)||/^[-+]?\d{1,12}(?:\.\d{1,8})?\s*[+−\-×*÷/]\s*[-+]?\d{1,12}(?:\.\d{1,8})?\s*(?:等于多少|是多少)\s*\?(?:\s*请?只(?:给出|回复|返回)(?:计算)?结果)?$/u.test(input)
}

/** Parse only the configured lexical prefix. Its body still receives typed admission. */
export function orchestraCommand(text: string, name = 'orchestra'): string | undefined {
  const line = text.trim()
  const token = '/' + name
  if (line === token) return ''
  if (line.startsWith(token) && /^\s/u.test(line.slice(token.length))) return line.slice(token.length).trim()
  return undefined
}

/** Existing narrow operator phrases authorize the two read-only note capabilities. */
export function explicitNotesRequest(text: string): 'notes' | 'brain_notes' | undefined {
  if (/^(?:请\s*)?(?:审阅|分类)主脑专属便条(?:$|[：:，,\s])|^(?:please\s+)?(?:review|classify)\s+(?:the\s+)?private run notes\b/iu.test(text.trim())) return 'brain_notes'
  if (/^(?:(?:请|能否|可否|帮我|麻烦你?)(?:帮我)?\s*)?(?:读(?:取|一下)?|查看|查询|列出).{0,120}(?:便条|运行注记)|^(?:please\s+)?(?:read|list|show|check)\s+.{0,120}\brun notes?\b/iu.test(text.trim())) return 'notes'
}
