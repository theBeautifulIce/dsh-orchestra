import type { TaskPlanView } from '../task-plan-schema.ts'
import { PLAN_SELECT, type PlanRow } from '../task-plan-snapshot.ts'
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts'
import type { ReadTx } from './read-tx.ts'

export type DraftPage = { cursor?:string; limit?:number; query?:string; team?:string; role?:string }
const live = `NOT EXISTS (SELECT 1 FROM task_plan_draft_end e WHERE e.plan_id=p.plan_id)
  AND NOT EXISTS (SELECT 1 FROM start_run_operations o WHERE o.operation_id=p.launch_operation_id)`
const pin = "json_extract(p.input_json,'$.assignment_stamp.team.id')=?"

/** Directory mutations see only a boolean, never titles or owners from another source. */
export function hasDraftForTeam(tx:ReadTx, id:string) {
  return !!tx.get('SELECT 1 FROM task_plans p WHERE '+live+' AND '+pin+' LIMIT 1',[id])
}

export function readDraftPage(tx:ReadTx, as_of_seq:number, view:(row:PlanRow,tx:ReadTx)=>TaskPlanView,
  sourceScope:string|undefined, actor:string, taskId:string|undefined, page:DraftPage) {
  const limit = Math.min(Math.max(page.limit ?? 20, 1), 100)
  const query = page.query?.trim()
  const filter = { actor, taskId:taskId ?? null, limit, ...(sourceScope && {sourceScope}),
    ...(query && {query}), ...(page.team && {team:page.team}), ...(page.role && {role:page.role}) }
  const cursor = page.cursor ? decodeCursor(page.cursor,'plan-drafts',filter) : undefined
  const where = ['p.created_by=?',live]
  const params:unknown[] = [actor]
  if (sourceScope) {
    where.push('EXISTS (SELECT 1 FROM local_plan_sources s WHERE s.plan_id=p.plan_id AND s.source_scope=?)')
    params.push(sourceScope)
  }
  if (taskId) { where.push('p.owner_task_id=?'); params.push(taskId) }
  if (page.team) { where.push(pin); params.push(page.team) }
  // Only steps actually assigned in this draft count, including older pinned versions.
  if (page.role) {
    where.push(`EXISTS (SELECT 1 FROM json_each(p.proposal_json,'$.steps') step
      WHERE json_extract(step.value,'$.role_binding.role_id')=?)`)
    params.push(page.role)
  }
  if (query) {
    where.push(`(instr(lower(json_extract(p.proposal_json,'$.title')),lower(?))>0
      OR instr(lower(json_extract(p.input_json,'$.assignment_stamp.team.name')),lower(?))>0)`)
    params.push(query,query)
  }
  const total = tx.get<{n:number}>('SELECT count(*) n FROM task_plans p WHERE '+where.join(' AND '),params)!.n
  if (cursor) {
    where.push('(p.created_at < ? OR (p.created_at = ? AND p.plan_id < ?))')
    params.push(cursor.last_key,cursor.last_key,cursor.last_id)
  }
  const rows = tx.all<PlanRow>(PLAN_SELECT+' WHERE '+where.join(' AND ')+
    ' ORDER BY p.created_at DESC,p.plan_id DESC LIMIT ?', [...params,limit+1])
  const items = rows.slice(0,limit), last = items.at(-1)
  return { items:items.map(row=>view(row,tx)), total, as_of_seq,
    next_cursor:rows.length>limit && last ? encodeCursor(makeCursor('plan-drafts',filter,
      last.created_at,last.plan_id,as_of_seq)) : null }
}
