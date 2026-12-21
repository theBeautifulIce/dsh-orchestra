import { useState } from 'react'
import type { AssignmentOptions, OrderChange } from '../../core/plan-assignment.ts'

export function PlanOrder({options,value,change}:{options:AssignmentOptions;value:OrderChange[];change:(next:OrderChange[])=>void}){
  const [first,select]=useState('')
  const [last,follow]=useState('')
  const menu=options.order
  if(!menu)return null
  if(menu.reason)return <p>{menu.reason}</p>
  const ids=new Map(options.steps.map(s=>[s.ordinal,s.id]))
  const before=new Set(menu.choices.map(([n])=>ids.get(n)!))
  const used=new Set(value.flatMap(e=>[JSON.stringify([e.before,e.after]),JSON.stringify([e.after,e.before])]))
  const after=new Set(menu.choices.flatMap(([a,b])=>ids.get(a)===first&&!used.has(JSON.stringify([first,ids.get(b)]))?[ids.get(b)!]:[]))
  const name=(id:string)=>{
    const step=options.steps.find(s=>s.id===id)
    return step?'第 '+step.ordinal+' 步 · '+step.title:'步骤已变化'
  }
  const choices=(ids:Set<string>)=>options.steps.filter(s=>ids.has(s.id)).map(s=><option key={s.id} value={s.id}>{name(s.id)}</option>)
  return <div className="pa-order">
    <strong>调整执行顺序</strong>
    <p>指定哪一步完成后才能开始下一步。后一步可能读取前一步的产出。保留原依赖和审批，仅为本任务创建专属流程。</p>
    <div className="pa-tools pa-line">
      <label>先完成<select value={first} onChange={e=>{select(e.target.value);follow('')}}>
        <option value="">选择前置步骤</option>{choices(before)}</select></label>
      <label>再开始<select disabled={!after.size} value={last} onChange={e=>follow(e.target.value)}>
        <option value="">{first&&!after.size?'没有可追加的步骤':'选择后续步骤'}</option>{choices(after)}</select></label>
      <button type="button" disabled={!after.has(last)||value.length>=100} onClick={()=>{
        change([...value,{before:first,after:last}]);select('');follow('')
      }}>添加前置</button>
    </div>
    {value.length>0&&<ol className="pa-diff">
      {value.map((edge,index)=><li key={JSON.stringify(edge)}><div className="pa-line">
        <b>{name(edge.before)}　→　{name(edge.after)}</b>
        <button type="button" onClick={()=>change(value.filter((_,i)=>i!==index))}>撤销第 {index+1} 项</button>
      </div></li>)}
    </ol>}
  </div>
}
