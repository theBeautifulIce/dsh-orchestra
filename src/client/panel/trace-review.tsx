import { useEffect, useRef, useState } from 'react'
import type { DeliveryCheck, RunTrace } from '../../core/run-trace.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { NodeRunView } from '../api/types.ts'

type Trace = RunTrace<NodeRunView>
type Watch = { step:number; stamp:string }
const prefix='dsh-orchestra:follow-handoff:1:'
const opaque=(s:string)=>/^[a-f0-9]{64}$/.test(s)
/** The lookup hash avoids fetching full traces for unrelated dashboard rows.
 * The server-signed scope is still required before showing any local choice. */
async function bucket(task:string,run:string) {
  try{
    const bytes=new TextEncoder().encode(JSON.stringify([task,run]))
    const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes)
    return prefix+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')+':'
  }catch{return prefix+'local:'}
}

function read(key:string):Watch|undefined {
  try{
    const raw=window.localStorage.getItem(key)
    if(!raw)return
    const data=JSON.parse(raw)
    if(Number.isSafeInteger(data.step)&&data.step>0&&data.step<=8000&&opaque(data.stamp))return data
  }catch{return}
}

function status(check?:DeliveryCheck,compact=false) {
  if(compact){
    if(!check)return '版本已变化'
    if(check.state==='complete')return '记录齐全'
    if(check.state==='ended')return '跟进停止'
  }
  if(!check)return '版本或接收范围已变化，请重新核对'
  switch(check.state){
    case 'complete':return '各接收步骤均有完整返回记录'
    case 'ended':return '跟进已停止，交接记录不完整'
    case 'uncertain':return '交接待核实'
    case 'waiting':return check.consumers.filter(c=>c.confirmed===check.files).length+' / '+check.consumers.length+(compact?' 已齐':' 个接收步骤记录齐全')
  }
}

export function DecisionPath({trace:d}:{trace:Trace}) {
  const transfer=d.transfer
  if(!transfer)return null
  if(transfer.kind==='unverified')return <p role="status">此步审核记录无法核验，暂不显示审批路径。</p>
  const fixed=transfer.kind==='workflow'
  const result=transfer.resolution==='approved'?'用户已批准':transfer.resolution==='rejected'?'未获批准':'已请求用户审批'
  return <div className="rt-path" aria-label="审批路径">
    <div className="rt-line"><span>第 {d.step} 步 · 审批路径</span>{!fixed&&<span>{result}</span>}</div>
    <div className="rt-line rt-chain">
      <strong>{fixed?'流程审批':d.handoff?.actor||'执行角色'}</strong>
      {!fixed&&<><i aria-hidden="true">→</i><b>{transfer.via==='host'?'宿主':transfer.via==='policy'?'审核策略':'主脑'}</b></>}
      <i aria-hidden="true">→</i><strong>用户</strong>
    </div>
    {fixed?<small>此步骤由流程指定用户审批。</small>:
      <details><summary>{transfer.kind==='tool'?'工具审核':transfer.kind==='repair'?'返工方案':'成果复核'} · 最近一次转交依据</summary>
        <p>{transfer.at&&new Date(transfer.at).toLocaleString('zh-CN')}　{transfer.summary}</p>
        <p>{transfer.basis}　当前是否仍需处理，请以待办为准。</p>
      </details>}
  </div>
}

/** Local display preference only. Never save titles, filenames, source IDs, prompts or authority. */
export function DeliveryFollow({trace:d,go,busy,handoffRequest}:{trace:Trace;go(step:number):void;busy:boolean;handoffRequest?:{current:string|undefined}}){
  const scope=d.digest?.scope
  const [index,setIndex]=useState<string>()
  useEffect(()=>{
    let live=true
    if(scope)void bucket(d.task_id,d.run_id).then(key=>{if(live)setIndex(key)})
    return ()=>{live=false}
  },[scope,d.run_id,d.task_id])
  const [version,refresh]=useState(0)
  const [confirm,setConfirm]=useState<string>()
  const [notice,setNotice]=useState<{stamp?:string;message:string}>()
  const follow=useRef<HTMLDivElement>(null)
  const key=(index??'')+(scope??'')
  const saved=index&&scope&&opaque(scope)?read(key):undefined,check=d.delivery
  const same=saved?.step===d.step&&d.selected===d.current
  useEffect(()=>{
    if(!same || !handoffRequest || handoffRequest.current!==d.selected || !follow.current)return
    handoffRequest.current=undefined
    follow.current.focus({preventScroll:true})
    follow.current.scrollIntoView?.({block:'center'})
  },[same,handoffRequest,d.selected])
  useEffect(()=>{
    const update=(e:StorageEvent)=>{
      if(e.key!==null&&e.key!==key)return
      setConfirm(undefined);setNotice(undefined);refresh(v=>v+1)
    }
    window.addEventListener('storage',update)
    return ()=>window.removeEventListener('storage',update)
  },[key])
  if(!scope||!opaque(scope)||!index)return null
  const matching=same&&saved.stamp===check?.stamp
  const previous=JSON.stringify(saved)
  const question=JSON.stringify([version,previous,check?.stamp,d.selected])
  function save(value?:Watch){
    try{
      if(!scope||JSON.stringify(read(key))!==previous){
        setNotice({message:'其他窗口已调整跟进，请重新核对。'});return
      }
      if(value)window.localStorage.setItem(key,JSON.stringify(value))
      else window.localStorage.removeItem(key)
      setNotice({stamp:check?.stamp,message:value?'已开启本机跟进。':'已停止本机跟进。'})
    }catch{setNotice({message:'本机无法保存跟进设置，原任务不受影响。'})}
    finally{setConfirm(undefined);refresh(v=>v+1)}
  }
  if(!check&&!saved&&!notice)return null
  return <div className="rt-follow" tabIndex={-1} ref={follow} role="group" aria-label={'第 '+d.step+' 步交接跟进'}>
    {saved&&<div className="rt-line">
      <b>跟进第 {saved.step} 步</b>
      {same?<span>{status(matching?check:undefined)}</span>:
        <button type="button" disabled={busy} onClick={()=>go(saved.step)}>查看跟进步骤</button>}
      <button type="button" disabled={busy} onClick={()=>save()}>停止跟进</button>
    </div>}
    {check&&<details open={matching}>
      <summary>版本交接 · {check.files} 份原件 · {status(check)}</summary>
      {check.consumers.map(c=><p key={c.id}>第 {c.step} 步　{c.title} · {c.actor}{'　'}{c.invalid?'待核实':c.confirmed+' / '+check.files+' 份完整返回'}</p>)}
      <small>按本版原件与直接接收步骤核对。完整返回只说明宿主已提供全部内容，不证明接收方采纳。</small>
    </details>}
    {check?.can_follow&&!matching&&(confirm===question?<div className="rt-line">
      <p>本机查看或刷新主脑和任务时，核对第 {d.step} 步的 {check.files} 份原件与 {check.consumers.length} 个接收步骤。换版或运行结束后停止跟进。不会调用模型、派发任务或代为审批。{saved&&'确认后替换本次运行的原跟进。'}</p>
      <button type="button" onClick={()=>setConfirm(undefined)}>取消</button>
      <button type="button" disabled={busy} onClick={()=>save({step:d.step,stamp:check.stamp})}>确认跟进</button>
    </div>:<div className="rt-line"><button type="button" disabled={busy} onClick={()=>{setNotice(undefined);setConfirm(question)}}>{saved?'改为跟进此版':'跟进此版交接'}</button></div>)}
    {notice&&(!notice.stamp||notice.stamp===check?.stamp)&&<small role="status">{notice.message}</small>}
  </div>
}

/** The center checks only its visible authorized rows. Never carry state or results
 * across a change of source, run, actor or selection. */
export function DeskFollow({api,task,run,updated,open}:{api:ResourcesApi;task:string;run:string;updated:object;open(id:string):void}){
  type View={updated:object;id?:string;text:string}
  const [shown,setShown]=useState<View>()
  const [revision,refresh]=useState(0)
  useEffect(()=>{
    const ctl=new AbortController(),signal=ctl.signal
    let bucketKey:string|undefined
    const changed=(e:StorageEvent)=>{
      if(bucketKey&&e.key!==null&&!e.key.startsWith(bucketKey))return
      ctl.abort()
      setShown(undefined)
      refresh(v=>v+1)
    }
    window.addEventListener('storage',changed)
    async function check(){
      let visible=false
      try{
        const index=await bucket(task,run)
        bucketKey=index
        if(signal.aborted||!Object.keys(window.localStorage).some(k=>k.startsWith(index)))return
        let d=(await api.runTrace({run_id:run},signal)).data
        if(signal.aborted||d.task_id!==task||d.run_id!==run||!d.digest||!opaque(d.digest.scope))return
        const scope=d.digest.scope, watch=read(index+scope)
        if(!watch)return
        visible=true
        if(d.step!==watch.step)d=(await api.runTrace({run_id:run,step:watch.step},signal)).data
        if(signal.aborted||d.task_id!==task||d.run_id!==run||d.step!==watch.step||d.digest?.scope!==scope||
          JSON.stringify(read(index+scope))!==JSON.stringify(watch))return
        setShown({updated,id:d.current,text:'第 '+d.step+' 步交接 · '+status(d.delivery?.stamp===watch.stamp?d.delivery:undefined,true)})
      }catch{
        if(!signal.aborted&&visible)setShown({updated,text:'暂时无法读取跟进步骤，请刷新'})
      }
    }
    void check()
    return ()=>{ctl.abort();window.removeEventListener('storage',changed)}
  },[api,task,run,updated,revision])
  if(!shown||shown.updated!==updated)return null
  const id=shown.id
  return id?<button type="button" className="md-follow" onClick={()=>open(id)}>{shown.text}　→</button>:<small>{shown.text}</small>
}
