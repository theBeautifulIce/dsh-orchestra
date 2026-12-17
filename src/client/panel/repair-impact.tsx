import { useEffect, useState, type ReactNode } from 'react'
import { traceGroupSize,type RunTrace } from '../../core/run-trace.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { NodeRunView } from '../api/types.ts'

export function RepairRange<T>({rows,render}:{rows:T[];render:(row:T)=>ReactNode}) {
  const [position,setPosition]=useState(1)
  const pages=Math.ceil(rows.length/traceGroupSize),page=Math.min(pages,position)
  return !rows.length?null:<>
    <ol start={(page-1)*traceGroupSize+1}>{rows.slice((page-1)*traceGroupSize,page*traceGroupSize).map(render)}</ol>
    {pages>1&&<Pager page={page} pages={pages} choose={setPosition}/>}
  </>
}

function Pager({page,pages,choose}:{page:number;pages:number;choose:(n:number)=>void}){
  return <div className="repair-tools">
    <button className="ops-button" type="button" onClick={()=>choose(page-1)} disabled={page===1}>上一页</button>
    <span>第 {page} / {pages} 页</span>
    <button className="ops-button" type="button" onClick={()=>choose(page+1)} disabled={page===pages}>下一页</button>
  </div>
}

type Version={run:string;target:string;file:string;hash:string}
export function RepairImpact({api,version:v}:{api:ResourcesApi;version:Version}){
  const [page,setPage]=useState(0)
  const [retry,setRetry]=useState(0)
  const [data,setData]=useState<{api:ResourcesApi;key:string;view?:RunTrace<NodeRunView>}>()
  const key=JSON.stringify([v.run,v.target,v.file,v.hash,page,retry])
  const response=data?.api===api&&data.key===key?data:undefined
  useEffect(()=>{
    if(!page)return
    const abort=new AbortController()
    void api.runTrace({run_id:v.run,node_run_id:v.target,section:'impact',page},abort.signal).then(({data:d})=>{
      if(abort.signal.aborted)return
      if(d.run_id!==v.run || d.selected!==v.target || d.section!=='impact'||!d.items.some(n=>n.node_run_id===v.target&&n.run_id===v.run)
        || d.links.some(l=>l.file&&l.file.run_id!==v.run))throw Error('范围已变更')
      setData({api,key,view:d})
    }).catch(()=>{if(!abort.signal.aborted)setData({api,key})})
    return ()=>abort.abort()
  },[api,key,page,v.run,v.target])
  const d=response?.view
  const pages=d?Math.ceil(d.counts.impact/traceGroupSize):0
  return <div className="repair-preview" role="group" aria-label="返工影响预览">
    <button className="ops-button" type="button" aria-expanded={!!page} onClick={()=>{setPage(page?0:1);setRetry(n=>n+1)}}>
      {page?'收起影响范围':'查看影响范围'}
    </button>
    {!!page&&(!response?<p role="status">正在核对原件及下游步骤…</p>:!d?<p role="alert">无法核对影响范围。
      <button className="ops-button" type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>:<>
      <h4>第 {d.step} 步 · {d.handoff?.actor}　{d.counts.impact} 条下游关联</h4>
      {d.selected!==d.current&&<p>此版本已被后续执行替代。以下为历史关系。</p>}
      <p>按来源步骤列出全部可能关联。最终执行范围以授权时重新核对的结果为准。</p>
      {(!d.topology||d.incomplete)&&<p role="status">依赖或原件记录不完整，仍需人工核实。</p>}
      {d.links.map((l,i)=><div className="repair-impact-row" key={i}>
        <strong>第 {l.step} 步 · {l.title}</strong>　{l.actor}　{operatorStatus(l.status)}
        <p>{l.file?(l.file.artifact_id===v.file && l.file.sha256===v.hash?'已绑定所选版本':'同一步骤的其他原件')+' · '+l.file.file_name
          :l.evidence==='dependency'?'流程依赖，未确认读取':l.evidence==='indirect'?'间接影响':'缺少输入记录，需核实'}</p>
      </div>)}
      {pages>1&&<Pager page={d.page} pages={pages} choose={setPage}/>}
      {d.handoff?.repair&&<p>本步骤剩余返工额度 {d.handoff.repair.left} / {d.handoff.repair.limit}</p>}
    </>)}
  </div>
}
