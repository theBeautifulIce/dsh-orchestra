import { brainPageSize, type BrainAction } from '../../core/brain-usage.ts'
import { globalTaskKey, type GlobalTaskRow } from '../../core/local-task-center.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import type { DeskScope } from './desk-scope.ts'

export type DatedAction={row:GlobalTaskRow;run:string;action:BrainAction;key:string}
export type DeskHistory={actions:DatedAction[];skipped:number;limited:boolean;runs:number}

export async function readDeskHistory(scope:DeskScope,apiFor:(id:string)=>ResourcesApi,history:boolean,
  abort:AbortSignal,progress:(n:number)=>void):Promise<DeskHistory>{
  const result:DeskHistory={actions:[],skipped:0,limited:false,runs:0}
  // A fresh per-run snapshot, never add the first page from the earlier totals request.
  // No unbounded walks when a source keeps changing or returns a bad cursor.
  let budget=320
  function spend(){
    abort.throwIfAborted()
    if(--budget<0){result.limited=true;throw Error('请缩小查询范围')}
  }
  async function readRun(api:ResourcesApi,row:GlobalTaskRow,run:string){
    let seq:number|undefined,count:number|undefined
    const actions:DatedAction[]=[]
    for(let page=1;;page++){
      spend()
      const {data,as_of_seq}=await taskDetailRead('主脑记录',signal=>api.runUsage({
        run_id:run,group:'steps',order:'sequence',page:1,brain_page:page,
      },signal),abort)
      const j=data.brain
      if(data.task_id!==row.task_id||data.run_id!==run||data.group!=='steps'||data.order!=='sequence'||data.detail||data.role_name||
        !j||!Number.isSafeInteger(j.count)||j.count<0||j.page!==page||!Array.isArray(j.items)||
        j.items.length!==Math.min(brainPageSize,j.count-actions.length)||!Number.isSafeInteger(as_of_seq)||
        page>1&&(seq!==as_of_seq||count!==j.count))throw Error('处理记录有变')
      seq=as_of_seq
      count=j.count
      for(const action of j.items){
        if(!Number.isFinite(Date.parse(action.at)))throw Error('记录时间不完整')
        const key=JSON.stringify([globalTaskKey(row),run,action.at,action.kind,action.node_run_id,actions.length])
        actions.push({key,row,run,action})
      }
      if(actions.length===count)break
    }
    result.actions.push(...actions)
    result.runs++
    progress(result.runs)
  }
  async function readTask(row:GlobalTaskRow){
    const current=row.task.current_run_id
    if(!current&&!history)return
    if(row.origin.source_state==='unavailable'){result.skipped++;return}
    const api=apiFor(row.origin.ledger_id)
    const runs=new Set<string>(),seen=new Set<string>()
    if(current)runs.add(current)
    if(history){
      let cursor:string|undefined
      try{
        do{
          spend()
          const response:Awaited<ReturnType<ResourcesApi['listRuns']>>=await taskDetailRead('历史运行',
            signal=>api.listRuns({task_id:row.task_id,limit:20,cursor},signal),abort)
          const {items,next_cursor}=response.data
          if(items.length>20||next_cursor&&(!items.length||seen.has(next_cursor)))throw Error('历史运行列表有变')
          for(const run of items){
            if(run.task_id!==row.task_id||!run.run_id||runs.has(run.run_id)&&run.run_id!==current)throw Error('运行范围有变')
            runs.add(run.run_id)
          }
          cursor=next_cursor??undefined
          if(cursor)seen.add(cursor)
        }while(cursor)
      }catch{abort.throwIfAborted();result.skipped++;return}
    }
    for(const run of runs){
      if(result.limited)break
      try{await readRun(api,row,run)}catch{abort.throwIfAborted();result.skipped++}
    }
  }
  for(let i=0;i<scope.items.length&&!result.limited;i+=3){
    await Promise.all(scope.items.slice(i,i+3).map(({row})=>readTask(row)))
  }
  abort.throwIfAborted()
  result.actions.sort((a,b)=>Date.parse(b.action.at)-Date.parse(a.action.at)||a.key.localeCompare(b.key))
  return result
}
