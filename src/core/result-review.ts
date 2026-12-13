export type ReviewMode = 'off' | 'standard' | 'sources'

/** Review only explicit claims within this document. Source presence isn't fact checking.
 * Skip fenced examples and don't interpret ordinary numbered lists as rankings. */
export function reviewResult(text: string, mode: ReviewMode, requirement = ''): string[] {
  if (mode === 'off') return []
  const issues = new Set<string>()
  const lines: string[] = []
  let fence = ''
  for (const line of text.split(/\r?\n/u)) {
    const marker = /^\s{0,3}(\x60{3,}|~{3,})/u.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence)) fence = ''
    } else if (!fence) lines.push(line)
  }
  const body = lines.join('\n')
  const limits = new Set<number>()
  const citations = new Set<string>()
  const definitions = new Set<string>()
  let top: number | undefined
  let fields: string[] = []
  const ranks = new Map<number,boolean>()
  let hasSource = false
  const metrics = new Map<string,string>()
  for (const line of lines) {
    if (/^#{1,6}\s/u.test(line)) {
      const count = /(?:\btop\s*|前\s*)([1-9]\d{0,2})(?![\d.])/iu.exec(line)
      top = count && /榜|排名|排行|ranking/iu.test(line) ? Number(count[1]) : undefined
      if (top) limits.add(top)
    }
    if (line.trim().startsWith('|')) {
      const cells = line.trim().replace(/^\||\|$/gu, '').split('|').map(x => x.trim())
      if (!fields.length) fields = cells
      else if (!/^:?-{2,}/u.test(cells[0] ?? '')) {
        if (top && /^(名次|排名|排行|rank)$/iu.test(fields[0]!) && /^\d{1,4}$/u.test(cells[0]!)) {
          const rank = Number(cells[0])
          if (rank < 1 || rank > top) issues.add('榜单名次超出标题范围')
          const tie = /并列|同名次|\btie(?:d)?\b/iu.test(line)
          if (ranks.get(rank) === false && !tie) issues.add('榜单名次重复，请核实是否并列并注明')
          ranks.set(rank,tie)
        }
        const source = fields.findIndex(h => /^(来源|出处|信源|参考资料|参考文献|引用自)$/u.test(h))
        if (source >= 0 && /[\p{L}\p{N}]/u.test(cells[source] ?? '') && !/^(无|未知|暂无|待查|待补充)$/u.test(cells[source]!)) hasSource = true
        const id = fields.findIndex(h => /^(?:编号|ID|BV号|视频编号|BVID)$/iu.test(h))
        if (id >= 0 && /^[\w-]{2,96}$/u.test(cells[id] ?? '') &&
            !fields.some(h => /时间|日期|时段|来源|平台|口径|版本|周期|快照|阶段/u.test(h))) {
          for (const [i, field] of fields.entries()) {
            const value = cells[i]?.replaceAll(',', '')
            if (!/^(?:播放量|点赞数|评论数|收藏数|总数|数量|票数)$/u.test(field) || !value || !/^\d{1,14}$/u.test(value)) continue
            const key = JSON.stringify([cells[id],field])
            if (metrics.has(key) && metrics.get(key) !== value) issues.add('同一表格中同一编号的' + field + '不一致，请核对或增加统计时间、来源列')
            metrics.set(key,value)
          }
        }
      }
    } else { fields = []; ranks.clear(); metrics.clear() }
    const definition = /^\s{0,3}\[\^(\d{1,4})\]:\s*\S/u.exec(line)
    if (definition) definitions.add(definition[1]!)
    for (const m of line.matchAll(/(?<!\\)\[\^(\d{1,4})\]/gu)) citations.add(m[1]!)
  }
  if (limits.size === 1) {
    const max = [...limits][0]!
    for (const m of body.matchAll(/(?:热榜|热点榜|榜单|排行榜|排名|本榜|上榜)\s*第\s*(\d{1,4}(?:\s*[,，、和及]\s*\d{1,4})*)\s*(?:条|位|名|项)/gu)) {
      const bad = m[1]!.match(/\d+/gu)?.find(x=>Number(x)>max || Number(x)<1)
      if (bad) issues.add('正文引用榜单第 ' + bad + ' 项，超出 Top ' + max + '。请对照原件修正引用')
      if (issues.size >= 4) break
    }
  }
  if ([...citations].some(id=>!definitions.has(id))) issues.add('存在没有对应出处的数字脚注')
  // "不得编造来源" prohibits fabrication. Only waive the source check when
  // the request explicitly omits, or forbids displaying, a citation.
  const skipSource = /(?:无需|不必|不需要|不用|不要|免于|不得|禁止|请勿)\s*(?:再|单独|额外|逐[条项])?\s*(?:附上?|标明|标注|提供|列[出明]|写[明出]|注明|保留|展示|显示|包含|给出)?\s*(?:原始|信息|数据|每条)?(?:来源(?:链接)?|出处|引用链接)(?:\s*(?:和|与|及|或|、)\s*(?:来源(?:链接)?|出处|引用链接)){0,2}(?![\p{L}\d])/u.test(requirement)
  const required = /(?:必须|务必|每[条项]|请|(?<!不)需要|要求)[^。\n]{0,12}(?:附上|标明|标注|提供|列出)(?:原始|信息|数据|每条)?(?:来源|出处|引用链接)/u.test(requirement)
  const research = /(?:热点|新闻|资讯|调研|研究报告|行情|数据报告|行业报告|舆情|视频清单|检索结果)/u.test(requirement)
  if (!hasSource && !skipSource && (required || mode === 'sources' && research) && !/(?:https?:\/\/[^\s)>\]]+|BV[\da-zA-Z]{10}\b|(?:来源|出处|信源|参考资料|参考文献|引用自)\s*[:：]\s*(?!(?:无|未知|暂无|待查|待补充)(?:[。\s|]|$))[^|\s\-—])/iu.test(body)) {
    issues.add('缺少可追溯来源。请标注真实出处或原始链接，无法核实时如实说明，禁止编造')
  }
  return [...issues].slice(0,4)
}
