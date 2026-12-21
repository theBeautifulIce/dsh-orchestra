import { activityKinds, type ActivitySearch, type ActivityPage, type ActivityKind } from '../../core/activity-browse.ts'
import { groupPage, restrictToGroup } from './activity-groups.ts'
import { applyActivityFilters } from './activity-filters.ts'
import { OrchError } from '../../core/errors.ts'
import { intParam, stringParam } from '../http-query-params.ts'
import type { ReadCtx } from './read-tx.ts'

const invalid = () => new OrchError('PAYLOAD_SCHEMA_INVALID', '事件检索条件无效')
export function activityBrowseParams(url: URL): ActivitySearch {
  const p = url.searchParams
  if (!p.has('page')) {
    if (['query','through','locate','category','mode','related','since','until','step','actor'].some(k => p.has(k))) throw invalid()
    return {}
  }
  const category = stringParam(url, 'category', 24) ?? 'all'
  if (!Object.hasOwn(activityKinds, category)) throw invalid()
  if(p.has('mode')&&p.get('mode')!=='issues')throw invalid()
  return {
    ...(p.has('mode')&&{mode:'issues'}),
    ...(p.has('related')&&{related:intParam(url,'related',0)}),
    ...(p.has('step')&&{step:intParam(url,'step',0)}),
    actor:stringParam(url,'actor',100),since:stringParam(url,'since',30),until:stringParam(url,'until',30),
    page: intParam(url, 'page', 1), query: stringParam(url, 'query', 100), category: category as ActivityKind,
    ...(p.has('through') && { through: intParam(url, 'through', 0) }), ...(p.has('locate') && { locate: intParam(url, 'locate', 0) }) }
}

// Only a persisted run or an identified service task event can address a task.
// Search never examines arbitrary model text, tool arguments or hidden payloads.
export const taskRef = `CASE WHEN events.run_id IS NOT NULL THEN
  (SELECT r.task_id FROM runs r WHERE r.run_id=events.run_id)
  WHEN events.type IN ('task.reserved','task.archived','task.restored','task.paused','task.resumed','task.deleted','task.recovered')
    AND json_valid(events.payload_redacted) THEN json_extract(events.payload_redacted,'$.task_id') END`
const title = `(SELECT t.title FROM tasks t WHERE t.task_id=(${taskRef}))`
export const browseFields = `(${taskRef}) AS task_id, ${title} AS task_title`

/** Operates only on the caller's authorized WHERE, inside the same read snapshot as the rows. */
export function browseEvents(ctx: ReadCtx, search: ActivitySearch, limit: number, attention: string,
  source: { conditions: string[]; params: unknown[] }) {
  const { page = 1, category = 'all', through = ctx.as_of_seq, locate } = search
  const q = search.query?.trim()
  if (!Object.hasOwn(activityKinds, category) || !Number.isSafeInteger(page) || page < 1 ||
    !Number.isSafeInteger(through) || through < 0 || (q && q.length > 100) ||
    (locate !== undefined && (!Number.isSafeInteger(locate) || locate < 1))) throw invalid()
  const tests: Record<ActivityKind, string> = {
    all: '1', attention, rework: "type GLOB 'rework.*'",
    decision: "(type GLOB 'decision.*' OR type GLOB 'approval.*')",
    brain: `CASE WHEN type='approval.native_review' AND length(payload_redacted)<=512000 AND json_valid(payload_redacted)
      THEN json_extract(payload_redacted,'$.actor')='brain' ELSE 0 END`,
    collaboration: "(type GLOB 'collaboration.*' OR type GLOB 'run.note_*' OR type GLOB 'coordination.*')",
    delivery: "(type GLOB 'artifact.*' OR type GLOB 'delivery.*' OR type GLOB 'acceptance.*')",
    model: "(type GLOB 'executor.model_*' OR type GLOB 'model_routing.*')",
  }
  const { params, conditions } = source
  const ceiling = Math.min(ctx.as_of_seq, through)
  conditions.push('seq <= ?')
  params.push(ceiling)
  if(search.mode!==undefined&&(search.mode!=='issues'||locate!==undefined||search.related!==undefined))throw invalid()
  if(search.related!==undefined){
    if(!Number.isSafeInteger(search.related)||search.related<1)throw invalid()
    restrictToGroup(ctx,source,search.related)
  }
  const number=q&&/^\d+$/.test(q)?Number(q):undefined
  if(number!==undefined&&search.step!==undefined&&search.step!==number)conditions.push('0')
  applyActivityFilters(ctx,source,number===undefined?search:{...search,step:number})
  if (q && number===undefined) {
    if (/^E[1-9]\d*$/i.test(q)) {
      const id = Number(q.slice(1))
      if (!Number.isSafeInteger(id)) throw invalid()
      conditions.push('seq=?')
      params.push(id)
    } else {
      conditions.push(`(instr(lower(type),lower(?))>0 OR event_id=? OR run_id=? OR node_run_id=? OR decision_id=?
        OR (${taskRef})=? OR instr(lower(${title}),lower(?))>0)`)
      params.push(q,q,q,q,q,q,q)
    }
  }
  const select = (Object.keys(tests) as ActivityKind[]).map(k =>
    `COUNT(CASE WHEN ${tests[k]} THEN 1 END) AS "${k}"`).join(', ')
  const counts = ctx.tx.get<ActivityPage['counts']>(`SELECT ${select} FROM events WHERE ${conditions.join(' AND ')}`, params)!
  const count = counts[category]
  conditions.push('(' + tests[category] + ')')
  if(search.mode==='issues'){
    const result=groupPage(ctx,source,page,limit)
    const groups=Object.fromEntries(result.selected.map(({latest,...summary})=>[latest,summary]))
    return {mode:'issues',groups,count:result.count,page:result.page,pages:result.pages,through:ceiling,counts} satisfies ActivityPage
  }
  const pages = Math.max(1, Math.ceil(count / limit))
  let pageNumber = Math.min(page, pages), located: boolean | undefined
  if (locate !== undefined) {
    const pos = ctx.tx.get<{ n: number; found: number }>(`SELECT COUNT(*) AS n,COUNT(CASE WHEN seq=? THEN 1 END) AS found
      FROM events WHERE ${conditions.join(' AND ')} AND seq>=?`, [locate, ...params, locate])!
    located = pos.found === 1
    if (located) pageNumber = Math.ceil(pos.n / limit)
  }
  return { page: pageNumber, pages, count, through: ceiling, counts, located } satisfies ActivityPage
}
