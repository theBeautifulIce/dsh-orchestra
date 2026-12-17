import { useEffect, useState } from 'react'
import { traceGroupSize, type TraceFile } from '../../core/run-trace.ts'
import type { Participant } from '../../service/run-coordination.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { ArtifactContent } from './artifact-content.tsx'

type Page={files:TraceFile[];total:number;page:number}
export function CoordinationFiles({api,run,participant}:{api:ResourcesApi;run:string;participant:Participant}){
  const [page,setPage]=useState(1)
  const [result,setResult]=useState<Page>()
  const [error,setError]=useState(false)
  const [retry,setRetry]=useState(0)
  const {id,attempt}=participant
  useEffect(()=>{
    const ctrl=new AbortController()
    setResult(undefined);setError(false)
    void taskDetailRead('协作原件',signal=>api.runTrace({run_id:run,node_run_id:id,section:'outputs',page},signal),ctrl.signal)
      .then(({data:d})=>{
        if(ctrl.signal.aborted)return
        if(d.run_id!==run||d.selected!==id||d.section!=='outputs'||d.links.length>traceGroupSize||
          !d.items.some(n=>n.run_id===run&&n.node_run_id===id&&n.attempt===attempt))throw Error()
        const files=d.links.map(link=>{
          if(link.id!==id||link.attempt!==attempt||link.evidence!=='output'||link.file?.run_id!==run)throw Error()
          return link.file
        })
        setResult({files,page:d.page,total:d.counts.outputs})
      }).catch(()=>{if(!ctrl.signal.aborted)setError(true)})
    return ()=>ctrl.abort()
  },[api,run,id,attempt,page,retry])
  if(error)return <div role="alert">暂时无法核对原件归属。<button className="ops-button" type="button" onClick={()=>setRetry(v=>v+1)}>重试</button></div>
  if(!result)return <span role="status">正在核对原件…</span>
  const pages=Math.ceil(result.total/traceGroupSize)
  return <section aria-label={participant.title+'的原件'} className="coord-files">
    <strong>{participant.title} · 第 {attempt} 次执行</strong>
    {!result.total&&<p>本次执行暂无可查的产出。可在来源任务中补充要求。</p>}
    {result.files.map(file=><details key={file.artifact_id+file.sha256}>
      <summary>{file.file_name} · {file.sha256.slice(0,12)}{file.expired?' · 已过期':''}</summary>
      <p>SHA-256 <code>{file.sha256}</code></p>
      <ArtifactContent api={api} artifact={file}/>
    </details>)}
    {pages>1&&<div className="coord-head">
      <button type="button" className="ops-button" disabled={result.page<=1} onClick={()=>setPage(result.page-1)}>上一页原件</button>
      {result.page} / {pages}
      <button type="button" className="ops-button" disabled={result.page>=pages} onClick={()=>setPage(result.page+1)}>下一页原件</button>
    </div>}
  </section>
}
