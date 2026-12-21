import { globalTaskKey, hasReadableTaskIndex, type GlobalTaskPage, type GlobalTaskRow } from '../../core/local-task-center.ts'
import { matchesTaskLane, type TaskLaneFilter } from '../../core/task-workspace.ts'
import type { BrainJournal } from '../../core/brain-usage.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { ApiClient } from '../api/client.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { recordedUsage, pageUsage, type RecordedUsage } from './usage-totals.ts'

type Source = (ledger:string)=>ResourcesApi
export type DeskRecord={row:GlobalTaskRow; usage?:RecordedUsage; journal?:BrainJournal}
export type DeskScope={items:DeskRecord[]; unavailable:number; unreadable:number; total:RecordedUsage; idle:number}
export async function readDeskRecord(row:GlobalTaskRow, source:Source, abort:AbortSignal):Promise<DeskRecord> {
  const run=row.task.current_run_id
  if(!run||!row.origin.ledger_id||row.origin.source_state==='unavailable')return {row}
  try {
    const api=source(row.origin.ledger_id)
    const {data}=await taskDetailRead('运行用量',signal=>api.runUsage({
      run_id:run,group:'steps',order:'sequence',page:1,
    },signal),abort)
    if(data.task_id!==row.task_id||data.run_id!==run||data.group!=='steps'||data.order!=='sequence'||
      data.detail||data.role_name||!data.total)return {row}
    const journal=data.brain
    return {row,usage:recordedUsage(data),journal:journal&&journal.page===1&&Array.isArray(journal.items)?journal:undefined}
  } catch { return {row} }
}

// An explicit read from the first cursor, independent of the five visible rows.
// Reject an inconsistent enumeration instead of presenting an incomplete total as exact.
export async function deskScope(client:ApiClient,source:Source,lane:TaskLaneFilter,query:string,
  abort:AbortSignal, progress:(n:number)=>void):Promise<DeskScope>{
  const items:DeskRecord[]=[]
  const seen=new Set<string>(),cursors=new Set<string>()
  let cursor:string|undefined,unavailable=0,expected:number|undefined
  do{
    abort.throwIfAborted()
    const {data}: {data:GlobalTaskPage}=await taskDetailRead('监管范围',signal=>client.get<GlobalTaskPage>('/v1/local-task-center',{
      projection:'view',view:'tasks',lane,query:query||undefined,limit:20,cursor,
    },signal),abort)
    abort.throwIfAborted()
    if(!hasReadableTaskIndex(data)||data.items.length>20||(data.next_cursor&&!data.items.length))throw Error('任务索引不完整')
    unavailable=Math.max(unavailable,data.unavailable_ledgers)
    const n=data.lane_counts
    const count=lane==='active'?n.attention+n.running+n.upcoming:n[lane]
    if(expected!==undefined&&expected!==count)throw Error('范围有变')
    expected=count
    for(const row of data.items){
      const key=globalTaskKey(row)
      if(!row.task_id||!row.origin.ledger_id||row.task.task_id!==row.task_id||
          !row.task.lane||!matchesTaskLane(row.task.lane,lane)||seen.has(key))throw Error('任务列表有变')
      seen.add(key)
    }
    for(let start=0;start<data.items.length;start+=3){
      abort.throwIfAborted()
      items.push(...await Promise.all(data.items.slice(start,start+3).map(row=>readDeskRecord(row,source,abort))))
      abort.throwIfAborted()
      progress(items.length)
    }
    cursor=data.next_cursor??undefined
    if(cursor&&cursors.has(cursor))throw Error('游标无效')
    if(cursor)cursors.add(cursor)
  }while(cursor)
  if(items.length!==expected)throw Error('范围有变')
  const idle=items.filter(i=>!i.row.task.current_run_id).length
  const values=items.flatMap(i=>i.usage?[i.usage]:[])
  return {items,unavailable,idle,unreadable:items.length-idle-values.length,total:pageUsage(values)}
}
