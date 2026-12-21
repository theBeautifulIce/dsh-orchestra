import type { ActivitySearch } from '../../core/activity-browse.ts'
import type { ReadCtx } from './read-tx.ts'
import type { Conditions } from './activity-groups.ts'
import { readNodeAssignees } from './nodes.ts'
import { OrchError } from '../../core/errors.ts'

type Node=Record<string,unknown>&{run_id:string;node_id:string;node_type:string;status:string;node_run_id:string}

// Run numbers follow the first appearance of each logical node, exactly as
// readRunTrace. Resolve roles only after restricting to authorized event runs.
export function applyActivityFilters(ctx:ReadCtx, source:Conditions, search:ActivitySearch){
  const {conditions,params}=source
  const {since,until,step,actor}=search
  const invalid=()=>new OrchError('PAYLOAD_SCHEMA_INVALID','日志筛选条件无效')
  if(since && until && since>until)throw invalid()
  for(const [time,op] of [[since,'>='],[until,'<=']] as const)if(time!==undefined){
    if(!Number.isFinite(Date.parse(time))||new Date(time).toISOString()!==time)throw invalid()
    conditions.push('julianday(occurred_at)'+op+'julianday(?)')
    params.push(time)
  }
  if(step===undefined&&actor===undefined)return
  if(step!==undefined&&(!Number.isSafeInteger(step)||step<1)||actor!==undefined&&(!actor.trim()||actor.length>100))throw invalid()
  const rows=ctx.tx.all<Node>(`SELECT n.run_id,n.node_id,n.node_type,n.status,n.node_run_id,n.executor_session_id
    FROM node_runs n JOIN (SELECT DISTINCT run_id FROM events WHERE ${conditions.join(' AND ')} AND run_id IS NOT NULL) r
    ON n.run_id=r.run_id ORDER BY n.run_id,n.seq,n.attempt,n.node_run_id LIMIT 8001`,params)
  if(rows.length>8000)throw new OrchError('RANGE_TOO_LARGE','步骤数量超过 8000，请缩小时间或任务范围')
  const ranks=new Map<string,number>()
  let run:string|undefined,assign:ReturnType<typeof readNodeAssignees>|undefined
  const matches:[string,string][]=[]
  for(const node of rows){
    if(node.run_id!==run){
      run=node.run_id
      ranks.clear()
      assign=actor?readNodeAssignees(ctx.tx,run):undefined
    }
    if(!ranks.has(node.node_id))ranks.set(node.node_id,ranks.size+1)
    if(step!==undefined&&ranks.get(node.node_id)!==step)continue
    if(actor){
      const who=assign?.(node)
      const label=node.node_type==='approval'?'用户':who?.kind==='role'?who.name:undefined
      if(!label?.toLowerCase().includes(actor.trim().toLowerCase()))continue
    }
    matches.push([run,node.node_run_id])
  }
  conditions.push("(run_id,node_run_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))")
  params.push(JSON.stringify(matches))
}
