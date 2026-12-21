import type { ResourcesApi } from '../api/resources.ts'
import type { RunArtifact, RunSummary } from '../api/types.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { artifactContentKey } from './artifact-content.tsx'

export type Book={files:RunArtifact[];run:RunSummary;at:number}
export const edition=(file:RunArtifact)=>JSON.stringify([artifactContentKey(file),file.created_at,file.source_node_run_id,file.size_bytes])
export async function readPackage(api:ResourcesApi,task:string,run:string,signal:AbortSignal):Promise<Book>{
  const invalid=()=>new Error('交付记录已变化，请重新读取。')
  const files:RunArtifact[]=[]
  const seen=new Set<string>(),cursors=new Set<string>()
  const checked=await taskDetailRead('所属运行',s=>api.getRun(run,s),signal)
  if(checked.data.run_id!==run||checked.data.task_id!==task)throw invalid()
  let cursor:string|undefined
  do{
    signal.throwIfAborted()
    const {data,as_of_seq}=await taskDetailRead('交付原件清单',s=>api.listRunArtifacts(run,{cursor},s),signal)
    if(checked.as_of_seq!==as_of_seq||!Array.isArray(data.items)||data.items.length>50||
      Boolean(data.has_more)!==Boolean(data.next_cursor)||data.next_cursor&&!data.items.length)throw invalid()
    for(const item of data.items){
      if(!item.artifact_id||item.run_id!==run||seen.has(item.artifact_id)||!/^[a-f0-9]{64}$/i.test(item.sha256))throw invalid()
      seen.add(item.artifact_id)
      files.push(item)
    }
    cursor=data.next_cursor??undefined
    if(cursor&&cursors.has(cursor))throw invalid()
    if(cursor)cursors.add(cursor)
  }while(cursor)
  return {files,run:checked.data,at:checked.as_of_seq}
}
