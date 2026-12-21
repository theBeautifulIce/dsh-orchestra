import { useState } from 'react'
import type { FollowList, ReviewSnapshot } from '../../core/handoff-supervision.ts'

type Preview=(value:{fields:object;text:string;summary?:string})=>void
const when=(time:number)=>new Date(time).toLocaleString('zh-CN',{hour12:false})
const stateName={
  scheduled:'待用户审批',waiting:'等待读取',complete:'已核对全部读取回执',
  expired:'已超时 · 待核实',invalid:'依据已变化 · 待核实',withdrawn:'已撤回',
}

export function FutureGate({data,preview}:{data:ReviewSnapshot;preview:Preview}){
  const [hours,setHours]=useState(24)
  const [selected,choose]=useState(0)
  const gate=data.gates?.[selected], proof=data.proof
  if(!gate||!proof)return null
  const text='第 '+gate.step+' 步「'+gate.title+'」通过后 '+hours+' 小时内，逐人核对第 '+proof.step+' 步交付文件的读取回执。'+(gate.expires&&gate.expires<data.time+7*86400000?'审批截止 '+when(gate.expires):'审批等待期为 7 天')+'，到期未批、变更版本或撤回即停止。无需调用模型，不会自动审批或重发。'
  return <section className="hs-proof" aria-label="提前委托">
    <strong>审批通过后跟进交接</strong>
    <p>{text}</p>
    <div className="hs-line">
      {data.gates!.length>1&&<select value={selected} aria-label="触发审批" onChange={e=>choose(Number(e.target.value))}>
        {data.gates!.map((g,i)=><option value={i} key={g.id}>第 {g.step} 步 · {g.title}</option>)}
      </select>}
      <select aria-label="交接核对时限" value={hours} onChange={e=>setHours(Number(e.target.value))}>
        <option value="1">1 小时</option><option value="24">24 小时</option>
      </select>
      <button type="button" onClick={()=>preview({fields:{action:'watch',node:proof.node,token:gate.token,hours},
        text,summary:'已登记交接委托'})}>预览交接委托</button>
    </div>
  </section>
}

export function FollowHistory({list,preview}:{list:FollowList;preview:Preview}){
  if(!list.items.length)return <p>暂无交接委托。打开已交付步骤的「申请交接核对」。存在共同的待审批步骤时，可提前委托主脑在审批通过后跟进。</p>
  return <section aria-label="交接委托记录">
    {list.items.map(c=>{
      const active=c.state==='scheduled'||c.state==='waiting'
      const stop='撤回「'+c.title+'」第 '+c.step+' 步的交接委托 · 来源 '+c.target.source.slice(0,8)+' · 运行 '+c.target.run+'。原流程和审批决定保持不变。'
      return <article key={c.id}>
        <div className="hs-line">
          <strong>{c.title} · 第 {c.step} 步</strong>
          <b>{stateName[c.state]}</b>
        </div>
        <p>第 {c.gate.step} 步 · {c.gate.title}　{c.started?when(c.started)+' 通过':'批准后核对 '+c.hours+' 小时'}</p>
        <div className="hs-rule">
          {c.consumers.map(person=><div className="hs-reader" key={person.id}>
            <span>
            第 {person.step} 步　<b>{person.actor}</b> · {person.title}</span>
            <b>
            {c.state==='invalid'||c.state==='withdrawn'?'停止核对':person.confirmed===c.files?'已完整读取':c.state==='scheduled'?'等待审批':'完整读取 '+person.confirmed+' / '+c.files}</b>
          </div>)}
        </div>
        <div className="hs-line">
          <small>来源 {c.target.source.slice(0,8)} · 运行 {c.target.run} · 登记于 {when(c.opened)}
            {active&&' · 截止 '+when(c.until)}</small>
          {active&&<button type="button" onClick={()=>preview({text:stop,summary:'已撤回交接委托',
            fields:{action:'revoke',target:c.target,gate:c.gate.id,id:c.id}})}>撤回委托</button>}
        </div>
      </article>
    })}
  </section>
}
