import type { ReworkBrowse, ReworkPage, ReworkSummary } from '../core/rework-register.ts'
import { OrchError } from '../core/errors.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { ReworkRequest } from './rework-coordinator.ts'
import { repairAllowance } from './rework-budget.ts'
import { intParam, stringParam } from './http-query-params.ts'
import { resolved } from './rework-guards.ts'

export function reworkBrowse(url:URL):ReworkBrowse|undefined {
  if(!url.searchParams.has('page'))return
  const page=intParam(url,'page',1),pending=stringParam(url,'pending')
  if(!Number.isSafeInteger(page)||page<1||(pending!==undefined&&pending!=='1'))throw new OrchError('PAYLOAD_SCHEMA_INVALID','返工筛选无效')
  return {page,pending:pending==='1',query:stringParam(url,'query',120)?.trim(),locate:stringParam(url,'locate',128)}
}

// Called only after operator authentication and the original run access check.
// The selected row is located within the filtered, owned result, never globally.
export function browseRepairs(tx:ReadTx,owner:string,run:string|undefined,filter:ReworkBrowse) {
  const size=6
  const base=` FROM rework_requests r JOIN runs u ON u.run_id=r.run_id JOIN tasks t ON t.task_id=u.task_id
    LEFT JOIN artifact_contents c ON c.artifact_id=r.source_artifact_id AND c.node_run_id=r.target_node_run_id
    WHERE r.owner_actor=? AND (? IS NULL OR r.run_id=?)`
  const args:unknown[]=[owner,run??null,run??null]
  const totals=tx.get<{all:number;open:number}>(`SELECT count(*) AS "all",count(*) FILTER (WHERE r.status NOT IN ${resolved}) AS open`+base,args)!
  let from=base+(filter.pending?' AND r.status NOT IN '+resolved:'')
  if(filter.query){
    from+=" AND instr(lower(t.title||char(10)||r.reason||char(10)||r.expected_result||char(10)||coalesce(c.file_name,'')),lower(?))>0"
    args.push(filter.query)
  }
  const order=' ORDER BY r.created_at DESC,r.request_id DESC'
  const count=tx.get<{n:number}>('SELECT count(*) AS n'+from,args)!.n
  const at=filter.locate?tx.get<{pos:number}>('SELECT pos FROM (SELECT r.request_id,row_number() OVER ('+order+') AS pos'+from+') WHERE request_id=?',[...args,filter.locate]):undefined
  const pages=Math.max(1,Math.ceil(count/size))
  const page=at?Math.ceil(at.pos/size):Math.min(filter.page,pages)
  const page_info:ReworkPage={...totals,total:count,page,pages}
  const rows=tx.all<ReworkRequest & Omit<ReworkSummary,'allowance'>>(`SELECT r.*,t.title AS task_title,c.file_name,
    (SELECT count(DISTINCT a.file_name) FROM artifact_contents a WHERE a.node_run_id=r.target_node_run_id) AS source_artifact_count`+
    from+order+' LIMIT ? OFFSET ?',[...args,size,size*(page-1)])
  const items=rows.map(row=>({...row,allowance:repairAllowance(tx,row.run_id,row.target_node_run_id,row.budget_remaining)}))
  return {items,page_info}
}
