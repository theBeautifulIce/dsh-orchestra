import { useEffect, useRef, useState } from 'react'
import type { RunSummary } from '../api/types.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { taskDetailRead } from '../api/task-detail-read.ts'
import { TaskRunSteps } from './task-run-steps.tsx'
import { ActivityExplorer } from './activity-explorer.tsx'

type Step = { task:string; run:string; node:string; button:HTMLButtonElement; api:ResourcesApi }
export function ActivityStepSearch({api,taskId,runId,reloadVersion}:{
  api:ResourcesApi;taskId?:string;runId?:string;reloadVersion:number
}){
  const [selected,setSelected]=useState<Step>()
  const [read,setRead]=useState<{target:Step;run?:RunSummary}>()
  const back=useRef<HTMLButtonElement>(null)
  const target=selected&&selected.api===api&&(!taskId||selected.task===taskId)&&(!runId||selected.run===runId)?selected:undefined
  useEffect(()=>{
    if(!target){setSelected(undefined);return}
    back.current?.focus()
    const abort=new AbortController()
    void taskDetailRead('核对运行',s=>api.getRun(target.run,s),abort.signal).then(({data})=>{
      if(data.task_id!==target.task||data.run_id!==target.run)throw Error('运行归属不符')
      if(!abort.signal.aborted)setRead({target,run:data})
    }).catch(()=>{if(!abort.signal.aborted)setRead({target})})
    return ()=>abort.abort()
  },[target,api])
  return <>
    <div hidden={!!target}>
      <ActivityExplorer grouped api={api} taskId={taskId} runId={runId} reloadVersion={reloadVersion} stepsOnly
        onOpen={(task,button,run,action)=>{
          if(action?.node_run_id&&run)setSelected({task,run,node:action.node_run_id,button,api})
        }}/>
    </div>
    {target&&<>
      <button ref={back} className="ops-button" type="button" onClick={()=>{
        setSelected(undefined)
        requestAnimationFrame(()=>target.button.focus())
      }}>‹ 返回日志事项</button>
      {read?.target!==target?<p role="status">正在核对运行…</p>:!read.run?<p role="alert">无法确认步骤所属运行，请返回日志重试。</p>:
        <TaskRunSteps api={api} nodes={[]} runDetails run={read.run} initialNodeRunId={target.node} reloadVersion={reloadVersion}/>}
    </>}
  </>
}
