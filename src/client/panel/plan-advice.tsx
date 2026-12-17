import { useEffect, useRef, useState } from 'react'
import type { AssignmentIntent, AssignmentOptions } from '../../core/plan-assignment.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton } from './shell.tsx'

type Props={
  options:AssignmentOptions; commands:TaskCommands; intent():AssignmentIntent
  selection:Map<string,string>; onChange(next:Map<string,string>,ordinal:number):void
  busy:boolean; setBusy(value:boolean):void
}
type Last={before:Map<string,string>; after:Map<string,string>; first:number; message:string}
export function PlanAdvice({options,commands,intent,selection,onChange,busy,setBusy}:Props) {
  const [instruction,setInstruction]=useState('')
  const [error,setError]=useState('')
  const [last,setLast]=useState<Last>()
  const active=useRef<AbortController|null>(null)
  const input=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>()=>{active.current?.abort();active.current=null},[])
  const hash=options.advice_hash
  if(!hash)return null
  function cancel(){
    active.current?.abort()
    active.current=null
    setBusy(false)
    setError('已停止等待。原分工保留，已发生的调用可能计费。')
  }
  async function ask(){
    if(active.current||!instruction.trim()||!hash)return
    const controller=new AbortController()
    active.current=controller
    const {team,assignments,plan_id,content_hash}=intent()
    const request_id=newOperationId()
    setBusy(true);setError('')
    try{
      const answer=await commands.suggestAssignment({action:'suggest',plan_id,content_hash,request_id,
        team,assignments,instruction:instruction.trim(),advice_hash:hash},controller.signal)
      if(active.current!==controller)return
      const invalid=()=>new Error('主脑建议与当前草稿不匹配，已保留原选择。')
      if(answer.kind!=='suggestion'||answer.request_id!==request_id||answer.plan_id!==plan_id||
        answer.content_hash!==content_hash||answer.advice_hash!==hash||!answer.assignments.length)throw invalid()
      const members=team&&options.teams.find(t=>t.id===team.id&&t.revision===team.revision)?.definition.members
      const next=new Map(selection), changed=new Set<string>(), summaries:string[]=[]
      let first=0
      for(const a of answer.assignments){
        const step=options.steps.find(s=>s.id===a.node_id)
        const role=options.roles.find(r=>r.id===a.role_id&&r.version===a.version)
        if(!step||step.locked||!role||changed.has(step.id)||!step.eligible.includes(role.id)||
          team&&!members?.some(m=>m.kind==='existing'&&m.role_id===role.id&&m.version===role.version))throw invalid()
        if(!first)first=step.ordinal
        next.set(step.id,role.id);changed.add(step.id)
        if(summaries.length<2)summaries.push('第 '+step.ordinal+' 步 → '+role.name)
      }
      const meter=answer.meter
      const bill=(meter?.tokens==null?'Token 未回传':meter.tokens.toLocaleString('zh-CN')+' Token')+
        (meter?.elapsed==null?' · 耗时未回传':' · '+(meter.elapsed/1000).toFixed(1)+' 秒')+(meter?.partial?' · 部分回执':'')
      setLast({before:selection,after:next,first,message:summaries.join('，')+(changed.size>2?'等 '+changed.size+' 步':'')+'。本次 '+bill+'。'})
      setInstruction('');onChange(next,first)
    }catch(reason){
      if(active.current===controller)setError(reason instanceof Error?reason.message:'暂时无法生成建议，已保留选择。')
    }finally{
      if(active.current===controller){active.current=null;setBusy(false);input.current?.focus()}
    }
  }
  return <div className="pa-advice">
    <label><b>请主脑调整分工</b>
      <textarea ref={input} rows={2} maxLength={800} readOnly={busy} value={instruction}
        placeholder="说明要调整的步骤和执行角色，也可以继续修改上次选择" onChange={e=>setInstruction(e.target.value)}/>
    </label>
    <div className="pa-line">
      <small>调用主脑会消耗 Token。只调整下方选择，预览确认后才保存。</small>
      {busy?<button type="button" onClick={cancel}>取消生成</button>:
        <PanelCommandButton onClick={()=>void ask()} disabled={!instruction.trim()}>生成分工建议</PanelCommandButton>}
    </div>
    {busy&&<p role="status">主脑正在核对步骤和角色…</p>}
    {error&&<p role="alert">{error}</p>}
    {last&&<div className="pa-line" role="status"><span>上次建议　{last.message}</span>
      {selection===last.after&&<button type="button" disabled={busy} onClick={()=>{
        onChange(last.before,last.first);setLast(undefined);setError('')
      }}>撤销本次建议</button>}</div>}
  </div>
}
