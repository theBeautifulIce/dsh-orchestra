import { FollowHistory, FutureGate } from './delivery-watch.tsx'
import type { FollowList } from '../../core/handoff-supervision.ts'
import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { supervisionModes as modes, type ReviewCase, type ReviewMode, type ReviewProof, type ReviewSnapshot, type ReviewTarget } from '../../core/handoff-supervision.ts'
import { createApiClient } from '../api/client.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'
import { supervisionStyles } from './handoff-supervision-styles.ts'

export const ReviewSource=createContext<string|undefined>(undefined)
type Scope={task:string;run:string;node?:string}
type Props={initialFollow?:boolean;target?:ReviewTarget;node?:string;label:string}
const when=(time:number)=>new Date(time).toLocaleString('zh-CN',{hour12:false})
const outcomes={pending:'待用户审批',approved:'核对通过',returned:'退回补证',withdrawn:'已撤回'}
const tabs={all:'全部记录',pending:'待审批',brain:'主脑决定',user:'用户决定'}
const rules={
  manual:'每份申请由用户决定。',
  escalate:'全部接收方均有完整读取回执时通过，其余上报用户。',
  delegate:'全部读完则通过。部分文件已有完整读取回执时退回补证。无完整回执则上报用户。',
}
export function TaskSupervision({task,run,node}:Scope){
  const source=useContext(ReviewSource)
  if(!source)return null
  return <Supervision key={JSON.stringify([source,task,run,node])} target={{source,task,run}} node={node}
    label={node?'申请交接核对':'主脑审批'}/>
}
export function Supervision(props:Props){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" className="ops-button" ref={trigger} aria-haspopup="dialog" onClick={()=>setOpen(true)}>{props.label}</button>
    {open&&<ReviewDialog {...props} close={()=>{setOpen(false);trigger.current?.focus({preventScroll:true})}}/>}
  </>
}
function Evidence({proof:p}:{proof:ReviewProof}){
  return <div className="hs-proof">
    <b>第 {p.step} 步交接 · {p.files} 份文件</b>
    {p.consumers.map(c=><div key={c.id}>第 {c.step} 步　{c.actor} · {c.title}　已完整读取 {c.confirmed} / {p.files}</div>)}
  </div>
}
function ReviewDialog({target,node,close,initialFollow}:Props&{close:()=>void}){
  const el=useRef<HTMLDialogElement>(null)
  const [follow,showFollow]=useState(!!initialFollow)
  const [records,setRecords]=useState<FollowList>()
  const [data,setData]=useState<ReviewSnapshot>()
  const [filter,filterBy]=useState<keyof typeof tabs>('all')
  const [page,move]=useState(1)
  const [reload,refresh]=useState(0)
  const [error,warn]=useState('')
  const [notice,note]=useState('')
  const [busy,saving]=useState(false)
  const [draft,edit]=useState<ReviewMode>()
  const [days,duration]=useState(1)
  const [pending,preview]=useState<{fields:object;text:string;proof?:ReviewProof;summary?:string}>()
  const sending=useRef(false)
  const mounted=useRef(false)
  const client=()=>createApiClient(localPanelBase,createCenterFetcher('brain-supervision'))
  const path='/v1/local-supervision'
  useLayoutEffect(()=>{
    const dialog=el.current!
    mounted.current=true
    dialog.showModal()
    return ()=>{mounted.current=false;dialog.close()}
  },[])
  useLayoutEffect(()=>{
    const abort=new AbortController()
    warn('');setData(undefined);setRecords(undefined);preview(undefined);edit(undefined)
    if(follow){
      void client().post<FollowList>(path,{action:'watches',target,page},abort.signal).then(({data})=>{
        if(!abort.signal.aborted)setRecords(data)
      }).catch(()=>{if(!abort.signal.aborted)warn('未取得委托记录。请核对来源和运行状态。')})
      return ()=>abort.abort()
    }
    void client().post<ReviewSnapshot>(path,{action:'read',target,node,page,filter},abort.signal).then(({data})=>{
      if(!abort.signal.aborted)setData(data)
    }).catch(()=>{if(!abort.signal.aborted)warn('未取得有效记录。请核对来源、当前运行和文件版本。')})
    return ()=>abort.abort()
  },[target,node,page,filter,reload,follow])
  async function confirm(){
    if(!pending||sending.current)return
    sending.current=true
    saving(true);warn('');note('')
    try{
      await client().post(path,{target,...pending.fields,operation_id:newOperationId(),confirm:true})
      if(!mounted.current)return
      if((pending.fields as {action:string}).action==='watch')showFollow(true)
      note('已记录 · '+(pending.summary??pending.text));move(1);filterBy('all');refresh(n=>n+1)
    }catch{
      if(mounted.current){warn('无法确认提交结果。请刷新记录，核对是否已办理、授权到期或交接版本变化。');setData(undefined)}
    }finally{
      if(mounted.current){sending.current=false;saving(false);preview(undefined)}
    }
  }
  const policy=data?.policy, effective=data?.effective
  const scope=target?'当前任务':'全局默认'
  const details=(m:ReviewMode)=>m==='inherit'?'按全局策略处理后续申请。':rules[m]
  function item(c:ReviewCase){
    const active=c.state==='pending'
    const expired=data!.time>=c.until
    const action=(result:Exclude<ReviewCase['state'],'pending'>,label:string)=>
      <button type="button" onClick={()=>preview({fields:{action:'resolve',target:c.target,case_id:c.id,result},
        proof:c.proof,text:label+' · '+c.title+(!target?' · 来源 '+c.target.source.slice(0,8)+' · 运行 '+c.target.run:'')+' · 第 '+c.proof.step+' 步 · '+c.id.slice(0,8)})}>{label}</button>
    return <article key={c.id}>
      <div className="hs-line"><strong>{c.title}</strong><b>{active&&expired?'申请已过期':outcomes[c.state]}</b></div>
      {!target&&<small>来源 {c.target.source.slice(0,8)} · 任务 {c.target.task} · 运行 {c.target.run}</small>}
      <p>{c.reported?'主脑上报 · ':''}{active?'用户待办':c.handler==='brain'?'主脑决定':'用户办理'} · {when(c.decided??c.opened)} · 编号 {c.id.slice(0,8)}{c.previous&&' · 前次 '+c.previous.slice(0,8)}</p>
      <Evidence proof={c.proof}/>
      <p>{c.inherited?'全局默认':'任务策略'} · {modes[c.grant.mode]} · V{c.grant.revision} · {details(c.grant.mode)}</p>
      {active&&<div className="hs-line">
        {!expired&&c.proof.status==='complete'&&action('approved','核对通过')}
        {!expired&&action('returned','退回补证')}
        {action('withdrawn','撤回申请')}
        <small>有效至 {when(c.until)} · 版本变更后请撤回原申请。</small>
      </div>}
    </article>
  }
  return <dialog className="hs-dialog" aria-label="主脑审批" ref={el} onCancel={e=>{e.preventDefault();close()}}
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close()}}}>
    <style>{supervisionStyles}</style>
    <div className="hs-top"><strong>{follow?'交接委托':'主脑审批'}　/　{follow&&!target?'全部任务':scope}</strong><button type="button" onClick={close}>关闭</button></div>
    {!pending&&<div className="hs-line">
      <button type="button" aria-pressed={!follow} onClick={()=>{move(1);showFollow(false)}}>交接审批</button>
      <button type="button" aria-pressed={follow} onClick={()=>{move(1);showFollow(true)}}>交接委托</button>
      {follow&&<button type="button" onClick={()=>refresh(n=>n+1)}>刷新委托</button>}
    </div>}
    {follow?<p>按审批时的版本核对。打开或刷新时读取最新回执，不调用模型，不影响原流程。</p>:<p>仅核对交接文件的读取回执。流程审批、用户签收和工具权限保持原规则。退回补证不触发返工。</p>}
    {notice&&<p role="status">{notice}</p>}
    {error?<p role="alert">{error} <button type="button" onClick={()=>refresh(n=>n+1)}>刷新记录</button></p>:
      pending?
      <article aria-label="确认操作">
        <strong>{pending.text}</strong>
        {(data?.proof||pending.proof)&&<Evidence proof={(data?.proof??pending.proof)!}/>}
        <p>只办理本次操作。提交后可从主脑或审批中心回看。</p>
        <div className="hs-line"><button autoFocus disabled={busy} type="button" onClick={()=>preview(undefined)}>取消</button>
          <button className="hs-primary" disabled={busy} type="button" onClick={confirm}>{busy?'提交中…':'确认提交'}</button></div>
      </article>:follow?records?<><FollowHistory list={records} preview={preview}/>
        {(page>1||records.more)&&<div className="hs-line">
          <button type="button" disabled={page===1} onClick={()=>move(page-1)}>上一页</button>第 {page} 页
          <button type="button" disabled={!records.more} onClick={()=>move(page+1)}>下一页</button>
        </div>}
      </>:<p role="status">读取委托记录…</p>:!data||!policy||!effective?<p role="status">读取审批记录…</p>:<>
      {node&&<FutureGate data={data} preview={preview}/>}
      <div className="hs-rule">
        <div className="hs-line"><strong>{policy.mode==='inherit'?'跟随全局 · ':''}{modes[effective.mode]}</strong>
          {!node&&<button type="button" onClick={()=>edit(draft?undefined:policy.mode)}>{draft?'取消调整':'调整策略'}</button>}
        </div>
        <p>{details(effective.mode)}</p>
        {target&&policy.mode!=='inherit'&&<p>当前任务单独设置 · 全局默认为{data.global.until&&data.global.until<=data.time?modes.manual:modes[data.global.mode]}</p>}
        <small>V{effective.revision} · {effective.at?when(effective.at)+' 起生效':'初始设置'}
          {!!effective.until&&(effective.until<=data.time?' · 授权已过期，恢复用户审批':' · 有效至 '+when(effective.until))}</small>
      </div>
      {draft&&<article>
        <div className="hs-line">
          <select aria-label="审批策略" value={draft} onChange={e=>edit(e.target.value as ReviewMode)}>
            {(Object.keys(modes) as ReviewMode[]).filter(k=>target||k!=='inherit').map(k=><option key={k} value={k}>{modes[k]}</option>)}
          </select>
          {['delegate','escalate'].includes(draft)&&<select aria-label="授权有效期" value={days} onChange={e=>duration(Number(e.target.value))}>
            <option value="1">24 小时</option><option value="7">7 天</option></select>}
          <button type="button" onClick={()=>preview({fields:{action:'policy',version:data.version,mode:draft,days},
            summary:scope+' · '+modes[draft],text:scope+' · '+modes[draft]+(['delegate','escalate'].includes(draft)?' · '+days+' 天':'')+' · '+details(draft)+' 仅影响新申请。'})}>核对授权</button>
        </div>
        <p>{details(draft)} 保存后仅影响新申请，已上报及已办结事项保持原决定。</p>
      </article>}
      {!!data.history.length&&!node&&<details><summary>策略变更记录 · 最近 {data.history.length} 次</summary>
        {data.history.map(g=><p key={g.revision}>V{g.revision}　{modes[g.mode]} · {when(g.at)}{g.until?' 至 '+when(g.until):''}</p>)}</details>}
      {node?(data.existing&&data.existing.state!=='withdrawn'?item(data.existing):data.proof&&<article>{data.existing&&<p>上次申请已撤回。重新申请会保留原记录，并使用当前策略。</p>}<Evidence proof={data.proof}/>
        <button type="button" className="hs-primary" onClick={()=>preview({fields:{action:'open',version:data.version,node,proof:data.proof!.fingerprint,previous:data.existing?.id},
          summary:'提交交接核对 · '+modes[effective.mode],text:'提交交接核对 · '+modes[effective.mode]+' · '+details(effective.mode)})}>提交核对申请</button></article>):<>
        <div className="hs-line" aria-label="交接审批记录">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map(k=><button type="button" key={k} aria-pressed={filter===k}
            onClick={()=>{move(1);filterBy(k)}}>{tabs[k]}</button>)}
          <button type="button" onClick={()=>refresh(n=>n+1)}>刷新记录</button>
        </div>
        {data.cases.length?data.cases.map(item):<p>{page===1?'暂无匹配申请。可在运行中的任务打开已交付步骤，选择「申请交接核对」。':'记录已更新，请返回上一页。'}</p>}
        {(data.more||page>1)&&<div className="hs-line">
          <button type="button" disabled={page===1} onClick={()=>move(page-1)}>上一页</button>第 {page} 页
          <button type="button" disabled={!data.more} onClick={()=>move(page+1)}>下一页</button>
        </div>}
      </>}
    </>}
  </dialog>
}
