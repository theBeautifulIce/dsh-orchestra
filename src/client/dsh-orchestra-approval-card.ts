import { ORCHESTRA_APPROVAL_HEADING } from '../core/chat-approval-text.ts'

// DSH renders the approval reason as text in its native card's headline.
// Identify only Orchestra's structured headlines and leave the native card controls in place.
const headlineSelector = 'div[class$="_headline"]'
const structuredAttribute = 'data-orchestra-approval'

// 顶部确认区的底色只提示提案中未逐字出现在用户原文里的短句。
// 不能把历史建议当成用户原文，也不能改写宿主用于确认的文字或按钮。
const changeHighlight = 'orchestra-handoff-changes'
export function handoffChanges(text: string) {
  const marker = '\n【本次命令与交接确认】\n'
  const index = text.indexOf(marker)
  if (index < 0) return []
  const start = index + marker.length
  const end = text.indexOf('\n\n', start)
  const section = text.slice(start, end === -1 ? undefined : end)
  const proposal = /^待确认工作说明：(.+)$/m.exec(section)
  if (!proposal) return []
  const originals = [...section.matchAll(/^(?:用户原文 \d+|本次补充|本次交办原文)：(.+)$/gm)].map(line => line[1]!)
  if (!originals.length) return []
  const offset = start + proposal.index + '待确认工作说明：'.length
  const changes = []
  for (const part of proposal[1]!.matchAll(/[^，。；！？\n]+/gu)) {
    const value = part[0].trim()
    if (!value || originals.some(original => original.includes(value))) continue
    const from = offset + part.index + part[0].indexOf(value)
    changes.push({ from, to: from + value.length })
  }
  return changes
}

function nativeHighlights(document: Document) {
  const view = document.defaultView
  if (!view?.CSS?.highlights || !view.Highlight) return
  const registry = view.CSS.highlights
  const highlight = new view.Highlight()
  const byTitle = new Map<Element, Range[]>()
  const clear = (title: Element) => {
    for (const range of byTitle.get(title) ?? []) highlight.delete(range)
    byTitle.delete(title)
  }
  registry.set(changeHighlight, highlight)
  return {
    update(title: Element, approvedFormat: boolean) {
      clear(title)
      const node = title.firstChild
      if (!approvedFormat || !title.isConnected || title.childNodes.length !== 1 || node?.nodeType !== 3) return
      const ranges = handoffChanges(node.textContent ?? '').map(({ from, to }) => {
        const range = document.createRange()
        range.setStart(node, from)
        range.setEnd(node, to)
        highlight.add(range)
        return range
      })
      if (ranges.length) byTitle.set(title, ranges)
    },
    prune() {
      for (const title of byTitle.keys()) if (!title.isConnected) clear(title)
    },
    dispose() {
      if (registry.get(changeHighlight) === highlight) registry.delete(changeHighlight)
      byTitle.clear()
      highlight.clear()
    },
  }
}

export function formatNativeOrchestraApprovalCards(document: Document) {
  const style = document.createElement('style')
  style.textContent = `[${structuredAttribute}] { white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; font-size: 14px; line-height: 1.65; font-weight: 400; }`
  style.textContent+='\n['+structuredAttribute+']::first-line{font-weight:650;}'
  style.textContent += '\n[' + structuredAttribute + ']::highlight(' + changeHighlight + ') { color: #201b10; background: #ffeb9d; }'
  document.head.append(style)
  const highlights = nativeHighlights(document)

  function mark(headline: Element) {
    const title = headline.textContent ?? ''
    const structured = headline.toggleAttribute(structuredAttribute, ['', ' · 二次确认'].some(suffix=>
      ['任务　','本次　'].some(label=>title.startsWith(ORCHESTRA_APPROVAL_HEADING+suffix+'\n'+label))))
    highlights?.update(headline, structured)
  }

  for (const headline of document.querySelectorAll(headlineSelector)) mark(headline)
  const observer = new MutationObserver((records) => {
    highlights?.prune()
    for (const record of records) {
      const owner = record.target instanceof Element ? record.target : record.target.parentElement
      const title = owner?.closest(headlineSelector)
      if (title) mark(title)
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue
        if (node.matches(headlineSelector)) mark(node)
        for (const headline of node.querySelectorAll(headlineSelector)) mark(headline)
      }
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  return () => {
    observer.disconnect()
    highlights?.dispose()
    style.remove()
    for (const headline of document.querySelectorAll(`[${structuredAttribute}]`)) headline.removeAttribute(structuredAttribute)
  }
}
