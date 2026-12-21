import { useEffect, useId, useState } from 'react'
import type {ResourcesApi} from '../api/resources.ts'

// Never put free text into the shared run journal, browser storage or an agent prompt.
// The server-supplied trace scope binds the operator, source, task and run.
const notes=new Map<string,string>()

export function PersonalNote({api,runId,taskId}:{api:ResourcesApi;runId:string;taskId:string}) {
  const [source,setSource]=useState<{api:ResourcesApi;runId:string;taskId:string;scope?:string}>()
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const ac=new AbortController()
    void api.runTrace({run_id:runId},ac.signal).then(({data})=>{
      if(ac.signal.aborted)return
      if(data.run_id!==runId||data.task_id!==taskId||!data.digest||!/^[a-f0-9]{64}$/.test(data.digest.scope))throw Error()
      setSource({api,runId,taskId,scope:data.digest.scope})
    }).catch(()=>{if(!ac.signal.aborted)setSource({api,runId,taskId})})
    return ()=>ac.abort()
  },[api,runId,taskId,retry])
  if(source?.api!==api||source.taskId!==taskId||source.runId!==runId)return <p role="status">正在核对个人便条范围…</p>
  if(!source.scope)return <p>无法核对个人便条范围。<button type="button" onClick={()=>{setSource(undefined);setRetry(r=>r+1)}}>重新读取</button></p>
  return <Editor key={source.scope} scope={source.scope}/>
}

function Editor({scope}:{scope:string}) {
  const id=useId()
  const [text,change]=useState(()=>notes.get(scope)??'')
  const [removing,confirm]=useState(false)
  const [status,report]=useState('')
  return <section className="task-drawer-card" aria-label="个人便条">
    <label htmlFor={id}><b>个人便条</b> · 仅在本窗口保留，刷新或关闭后清除。不会发给主脑和执行角色。</label>
    <textarea className="ops-field" style={{display:'block',width:'100%',boxSizing:'border-box',marginBlock:8}}
      id={id} rows={3} value={text} maxLength={2000} onChange={e=>{
        const next=e.target.value
        if(next)notes.set(scope,next)
        else notes.delete(scope)
        change(next);confirm(false);report(next?'本窗口已暂存':'已清空')
      }}/>
    {text && (removing?<><button type="button" className="ops-button" onClick={()=>{
      notes.delete(scope);change('');confirm(false);report('已移除个人便条')
    }}>确认移除</button> <button type="button" className="ops-button" onClick={()=>confirm(false)}>取消</button></>
      :<button type="button" className="ops-button" onClick={()=>confirm(true)}>移除个人便条</button>)}
    <small role="status">{status}</small>
  </section>
}
