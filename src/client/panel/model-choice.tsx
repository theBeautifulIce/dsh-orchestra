import { useEffect, useRef, useState } from 'react'
import type { ChoiceView, ModelChoiceInput } from '../../core/model-choice.ts'
import { ApiError } from '../api/client.ts'
import type { ModelEscalationApi } from '../api/model-escalation.ts'
import type { NodeRunView } from '../api/types.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton, usePanelCommandsEnabled } from './shell.tsx'

type Props={focusOnce?:{current:boolean};api:ModelEscalationApi;node:NodeRunView;reloadVersion:number}

export function StepModelChoice(props:Props) {
  const [scope,setScope]=useState({api:props.api,epoch:0})
  if(scope.api!==props.api){setScope({api:props.api,epoch:scope.epoch+1});return null}
  return <Selection key={JSON.stringify([scope.epoch,props.node.run_id,props.node.node_run_id,props.node.attempt])} {...props}/>
}

function Selection({api,node,reloadVersion,focusOnce}:Props) {
  const { run_id:run,node_run_id:id,attempt }=node
  const enabled=usePanelCommandsEnabled()
  const [view,setView]=useState<ChoiceView>()
  const [confirm,setConfirm]=useState<string>()
  const [retry,setRetry]=useState<ModelChoiceInput>()
  const [error,setError]=useState('')
  const [readError,setReadError]=useState('')
  const area=useRef<HTMLElement>(null)
  useEffect(()=>{
    if(!focusOnce||focusOnce.current||(!view&&!readError))return
    const element=area.current
    if(!element)return
    focusOnce.current=true
    element.focus({preventScroll:true})
    element.scrollIntoView?.({block:'center'})
  },[focusOnce,view,readError])
  const [receipt,setReceipt]=useState('')
  const [version,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const live=useRef(false), writing=useRef(false)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  useEffect(()=>{
    if(busy||retry)return
    let current=true
    setView(undefined)
    void api.get(run,id).then(({data})=>{
      if(!current)return
      const choice=data.choice
      if(choice?.state==='available'){
        const b=choice.preview
        if(b.run_id!==run||b.node_run_id!==id||b.expected_attempt!==attempt||b.ref!==choice.next)throw Error()
      }
      setReadError('')
      setView(choice??{state:'locked',reason:'本步骤已派发或当前服务不支持调整。'})
      setConfirm(prev=>choice?.state==='available'&&enabled&&prev===choice.preview.preview_hash?prev:undefined)
    }).catch(err=>{
      if(current){setConfirm(undefined);setReadError(err instanceof ApiError?err.message:'未能核对模型，请重新读取。')}
    })
    return()=>{current=false}
  },[api,run,id,attempt,reloadVersion,version,busy,retry,enabled])
  async function submit(body:ModelChoiceInput){
    if(!enabled||writing.current)return
    writing.current=true
    setBusy(true);setError('');setReceipt('');setConfirm(undefined)
    try{
      const {data}=await api.choose(body)
      if(data.run_id!==run||data.node_run_id!==id||data.selected!==body.ref)throw Error()
      if(live.current){setRetry(undefined);setReceipt('已记录选择 · '+data.selected+'。实际使用以执行回执为准。')}
    }catch(err){
      if(!live.current)return
      const unknown=!(err instanceof ApiError)||['OPERATION_TIMEOUT','OPERATION_OUTCOME_UNKNOWN','SERVICE_UNAVAILABLE'].includes(err.code)
      setRetry(unknown?body:undefined)
      setError(unknown?'暂未收到确认。可用原请求核对结果。':err.message)
    }finally{
      writing.current=false
      if(live.current)setBusy(false)
    }
  }
  return <section ref={area} tabIndex={-1} aria-label="步骤模型" style={{display:'grid',gridTemplateColumns:'minmax(0,1fr)',justifyItems:'start',gap:8,minWidth:0,overflowWrap:'anywhere'}}>
    <strong>步骤模型</strong>
    {(readError||error)&&<div role="alert">{readError||error}</div>}
    {receipt&&<div role="status">{receipt}</div>}
    {busy?<span role="status">正在核对选择…</span>:retry?<div>
      <PanelCommandButton onClick={()=>void submit(retry)}>核对原请求 · {retry.ref}</PanelCommandButton>
      <button type="button" className="ops-button" onClick={()=>{setRetry(undefined);setView(undefined);setError('')}}>读取当前选择</button>
    </div>:!view?readError?<button type="button" className="ops-button" onClick={()=>{setReadError('');refresh(v=>v+1)}}>重新读取模型</button>:<span>正在核对备选范围…</span>
    :view.state==='locked'?<span>{view.reason}</span>:<>
      <div>当前选择　<strong>{view.current}</strong>　·　{view.provider}</div>
      {confirm===view.preview.preview_hash&&enabled?<div>
        <p>将 {view.current} 改为 <strong>{view.next}</strong>。仅对本步骤本次派发生效，费用按实际调用结算。已领取后无法更改。</p>
        <PanelCommandButton className="ops-button--primary" onClick={()=>void submit({...view.preview,operation_id:newOperationId(),action:'choose',confirmed:true})}>确认更改模型</PanelCommandButton>
        <button type="button" className="ops-button" onClick={()=>setConfirm(undefined)}>取消</button>
      </div>:<PanelCommandButton style={{maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere'}} onClick={()=>{setReceipt('');setError('');setConfirm(view.preview.preview_hash)}}>改用 {view.next}</PanelCommandButton>}
    </>}
  </section>
}
