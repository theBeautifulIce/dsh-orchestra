import { OrchError } from './errors.ts'

export type SourceFragment = { id: string; text: string }
export type SourceQuote = { fragment_id: string; quote: string }
type Range = { parent: string; start: number; end: number }
export type BoundSourceFragment = SourceFragment & { range?: Range }

function invalidQuote(): never {
  throw new OrchError('WORKFLOW_DEFINITION_INVALID', '原文引文须在所选可见工作片段中唯一、完整地出现', {
    fields: ['steps.source_quotes'], reason: 'plan_source_quote_invalid',
  })
}
const rangeId = /^((?:s[1-9]\d*\.[1-9]\d*)(?:\.p[1-9]\d*)?)\.q(0|[1-9]\d{0,5})-([1-9]\d{0,5})$/u
const isWord = (ch: string) => /[\p{L}\p{N}\p{M}_]/u.test(ch) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(ch)

function uniqueIndex(text: string, quote: string) {
  const start = text.indexOf(quote)
  if (start < 0 || text.indexOf(quote, start + 1) >= 0) invalidQuote()
  return start
}

function checkRange(text: string, start: number, end: number) {
  const quote = text.slice(start, end)
  if (end > text.length || end <= start || quote !== quote.trim() || quote.length > 500 || !/\p{L}/u.test(quote)
    || !quote.isWellFormed() || uniqueIndex(text, quote) !== start) invalidQuote()
  const [first] = Array.from(quote), last = Array.from(quote).at(-1)
  const left = Array.from(text.slice(0, start)).at(-1), [right] = Array.from(text.slice(end))
  if ((left && first && isWord(left) && isWord(first)) || (last && right && isWord(last) && isWord(right))) invalidQuote()
}

/** Only the service produces range IDs. The planner cites visible text;
 * persisted plans reconstruct the same UTF-16 range from immutable source. */
export function bindPlanningQuotes<T extends { source_fragment_ids: string[]; source_quotes?: SourceQuote[] }>(
  steps: readonly T[], catalog: readonly SourceFragment[], visible: readonly SourceFragment[],
): Omit<T, 'source_quotes'>[] {
  const offered = new Map(catalog.map(f => [f.id, f.text]))
  const projected = new Map(visible.map(f => [f.id, f.text]))
  return steps.map(({ source_quotes, ...step }) => {
    if (step.source_fragment_ids.some(id => !offered.has(id))) {
      throw new OrchError('WORKFLOW_DEFINITION_INVALID', '步骤引用了未提供的原文编号', { fields: ['steps.source_fragment_ids'] })
    }
    if (!source_quotes?.length) return step
    const ids = source_quotes.map(({ fragment_id, quote }) => {
      const text = offered.get(fragment_id), shown = projected.get(fragment_id)
      if (!text || !shown || !quote || quote.includes('\0')) invalidQuote()
      uniqueIndex(shown.replace(/〔输入值〕|〔任务输入已保留，批准后提供〕/gu, '\0'), quote)
      const start = uniqueIndex(text, quote), end = start + quote.length
      if (quote === text) return fragment_id
      checkRange(text, start, end)
      const children = catalog.filter(f => f.id.startsWith(fragment_id + '.p'))
      if (!children.length) return `${fragment_id}.q${start}-${end}`
      // The visible sentence authorizes only the quoted text. Persist its existing leaf coordinates.
      const containing = children.filter(f => f.text.includes(quote))
      if (containing.length !== 1) invalidQuote()
      const leaf = containing[0]!
      if (quote === leaf.text) return leaf.id
      const offset = uniqueIndex(leaf.text, quote)
      checkRange(leaf.text, offset, offset + quote.length)
      return `${leaf.id}.q${offset}-${offset + quote.length}`
    })
    if (ids.length + step.source_fragment_ids.length > 100) invalidQuote()
    return { ...step, source_fragment_ids: [...step.source_fragment_ids, ...ids] }
  })
}

export function withQuotedSourceRanges(fragments: readonly SourceFragment[], ids: readonly string[]): BoundSourceFragment[] {
  const byId = new Map(fragments.map(f => [f.id, f.text]))
  const quoted = new Map<string, BoundSourceFragment[]>()
  for (const id of new Set(ids)) {
    const match = rangeId.exec(id)
    if (!match) continue
    const parent = match[1]!, text = byId.get(parent)
    const start = Number(match[2]), end = Number(match[3])
    if (!text || (start === 0 && end === text.length) || fragments.some(f => f.id.startsWith(parent + '.p'))) invalidQuote()
    checkRange(text, start, end)
    const entry = { id, text: text.slice(start, end), range: { parent, start, end } }
    const list = quoted.get(parent) ?? []
    list.push(entry)
    quoted.set(parent, list)
  }
  return fragments.flatMap(f => [f, ...(quoted.get(f.id) ?? []).sort((a,b) => a.range!.start - b.range!.start)])
}

/** Split the coverage comparison at every selected boundary. Thus a whole
 * fragment, two adjacent quotes, or a longer containing quote compare by the
 * same source positions irrespective of the model's spelling or ordering. */
export function sourceCoverage(fragments: readonly BoundSourceFragment[]) {
  const cuts = new Map<string, Set<number>>()
  for (const {range} of fragments) if (range) {
    const points = cuts.get(range.parent) ?? new Set([0])
    points.add(range.start); points.add(range.end)
    cuts.set(range.parent, points)
  }
  const units = new Map<string, string[]>()
  for (const f of fragments) {
    const parent = f.range?.parent ?? f.id
    const start = f.range?.start ?? 0, end = f.range?.end ?? f.text.length
    const points = cuts.get(parent)
    units.set(f.id, points ? [...points].filter(p => p >= start && p < end).map(p => parent + ':' + p) : [f.id])
  }
  const children = new Map<string, string[]>()
  for (const f of fragments) if (!f.range && f.id.includes('.p')) {
    const parent = f.id.slice(0, f.id.lastIndexOf('.p'))
    const list = children.get(parent) ?? []
    list.push(...units.get(f.id)!)
    children.set(parent, list)
  }
  for (const [parent, leaves] of children) units.set(parent, leaves)
  return units
}
