import { expect, it } from 'vitest'
import { bindPlanningQuotes, withQuotedSourceRanges } from '../../src/core/planning-source-quotes.ts'

it('binds a visible sentence quote to one immutable leaf and preserves the approval projection', () => {
  const catalog = [
    { id:'s1.1', text:'比较北岸项目和南岸项目，汇总发现' },
    { id:'s1.1.p1', text:'比较北岸项目和南岸项目' }, { id:'s1.1.p2', text:'汇总发现' },
  ]
  const visible = [catalog[0]!, { id:'s1.1.p1', text:'〔任务输入已保留，批准后提供〕' }]
  const bind = (id:string, quote:string) => bindPlanningQuotes([{source_fragment_ids:[], source_quotes:[{fragment_id:id, quote}]}], catalog, visible)[0]!.source_fragment_ids
  const [north] = bind('s1.1','北岸项目')
  const [south] = bind('s1.1','南岸项目')
  expect([north,south]).toEqual(['s1.1.p1.q2-6','s1.1.p1.q7-11'])
  expect(withQuotedSourceRanges(catalog,[north!,south!]).filter(f=>f.range).map(f=>f.text)).toEqual(['北岸项目','南岸项目'])
  expect(bind('s1.1','汇总发现')).toEqual(['s1.1.p2'])
  expect(()=>bind('s1.1.p1','北岸项目')).toThrow()
  expect(()=>bind('s1.1','南岸项目，汇总')).toThrow()
})
