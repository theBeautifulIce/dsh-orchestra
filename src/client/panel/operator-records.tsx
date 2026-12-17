import { useEffect, useState } from 'react'
import { ApprovalRegister, type RegisterFilterControl } from './approval-register.tsx'
import type { ApiClient } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { OperatorRecord, RecordKind, RecordPage } from '../../core/operator-records.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'
import { ArtifactContent } from './artifact-content.tsx'
import { formatTaskDate } from './task-run-steps.tsx'

export type ApprovalTab = 'pending' | 'human' | 'brain' | 'host' | 'tools'
const labels = {results:'成果文件',deliveries:'交付验收',pending:'人工待办',human:'人工审批记录',brain:'主脑审批',host:'宿主与策略',tools:'工具分配'} as const
const empty: Record<RecordKind,string> = {
  results:'没有找到匹配的成果文件。',deliveries:'没有找到匹配的交付验收记录。',human:'没有找到人工审批记录。',
  brain:'没有记录到主脑对工具调用的裁决。',host:'没有记录到宿主或策略的工具审核。',
  tools:'没有保存工具分配快照。较早运行的实际工具调用可在步骤时间线查看。'
}

export function RecordTabs<K extends keyof typeof labels>({values,current,onChange}:{values:readonly K[];current:K;onChange:(v:K)=>void}){
  return <div role="group" aria-label={current==='results'||current==='deliveries'?'结果类别':'审批记录类别'} className="record-tabs">
    <style>{recordCss}</style>{values.map(value=><button key={value} type="button" className="ops-button" aria-pressed={value===current} onClick={()=>onChange(value)}>{labels[value]}</button>)}
  </div>
}
export const approvalTabs:readonly ApprovalTab[]=['pending','human','brain','host','tools']
export const resultTabs=['results','deliveries'] as const

export function RecordList<T extends OperatorRecord>({kind,items,identify,origin,apiFor,onOpen,filter}:{
  filter?: RegisterFilterControl
  kind:RecordKind;items:readonly T[];identify:(row:T)=>string;origin?:(row:T)=>string;apiFor:(row:T)=>ResourcesApi;
  onOpen:(row:T,button:HTMLButtonElement)=>void
}){
  const [chosen,setChosen]=useState('')
  const [acceptedOnly,setAcceptedOnly]=useState(false)
  if (kind !== 'results' && kind !== 'deliveries') {
    return <ApprovalRegister filter={filter} label={labels[kind]} rows={items} identify={identify}
      empty={<p className="ops-meta">{empty[kind]}</p>}
      summarize={row => {
        const entry = (label: string) => row.details.find(item => item.label === label)?.value
        const title = kind === 'human' ? entry('审批事项') : kind === 'tools' ? entry('所属步骤') : row.title
        return { title: title || row.title, context: [row.task_title, entry('承接角色'), origin?.(row)].filter(Boolean).join(' · '),
          note:entry('操作影响'), keywords:[entry('工具'),entry('可用工具'),entry('审核模型')].filter(Boolean).join(' '),
          status: kind === 'human' ? operatorStatus(row.status) : kind === 'tools' && entry('可用工具数')
            ? entry('可用工具数') + ' 项工具' : row.status, at: row.at }
      }}
      detail={(row, _close, opener) => {
        const technical = ['调用 ID', '执行会话', '参数 SHA-256', '派发代次', '修订']
        const fields = [{label:'所属任务',value:row.task_title}, ...(origin ? [{label:'来源',value:origin(row)}] : []),
          {label:'时间',value:formatTaskDate(row.at)}, {label:'状态',value:kind === 'human' ? operatorStatus(row.status) : row.status},
          ...row.details.filter(entry => !technical.includes(entry.label))]
        const ids = [{label:'记录编号',value:row.id},{label:'运行编号',value:row.run_id},
          ...(row.node_run_id ? [{label:'步骤执行编号',value:row.node_run_id}] : []), ...row.details.filter(entry => technical.includes(entry.label))]
        return <><dl className="approval-details">{fields.map((d,i) => <div key={i}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl>
          <details className="record-trace"><summary>核对原始记录</summary><dl className="approval-details">{ids.map(d => <div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}</dl></details>
          <div className="record-actions"><button type="button" className="ops-button" onClick={() => onOpen(row,opener)}>{kind==='human'&&row.decision_id?'查看审批事项':'查看所属运行'}</button></div>
        </>
      }}/>
  }
  const currentPass=(row:T)=>!!row.current_run && row.status==='passed' && !!row.deliverable_key && !row.artifact?.expired
  const groups=new Map<string,T[]>()
  for(const row of items){
    if(acceptedOnly&&!currentPass(row))continue
    const source=(row as OperatorRecord & {origin?:{ledger_id:string}}).origin?.ledger_id
    const key=row.deliverable_key?JSON.stringify([source,row.task_id,row.deliverable_key]):identify(row)
    const group=groups.get(key)??[]
    if(currentPass(row)&&(!group.length||!currentPass(group[0]!)))group.unshift(row);else group.push(row)
    groups.set(key,group)
  }
  function renderRecord(row:T){
      const key=identify(row), active=chosen===key
      const diagnostic=row.details.filter(entry=>['调用 ID','执行会话','参数 SHA-256','派发代次','修订'].includes(entry.label))
      const details=row.details.filter(entry=>!diagnostic.includes(entry))
      return <article key={key} className="record-item">
        <div><strong>{row.title}</strong>
          <p>{row.task_title}{origin&&' · '+origin(row)} · <time dateTime={row.at}>{formatTaskDate(row.at)}</time></p></div>
        <span className="record-status">{row.current_run===undefined?'':row.current_run?'当前运行 · ':'历史运行 · '}{row.artifact?.expired?'原件已过期':row.status==='registered'?'已登记':operatorStatus(row.status)}</span>
        {details.length>0&&<dl>{details.map((entry,i)=><div key={String(i)+entry.label}><dt>{entry.label}</dt><dd>{entry.label==='验收依据'?operatorReason(entry.value):entry.value}</dd></div>)}</dl>}
        <details className="record-trace"><summary>核对原始记录</summary><dl>
          {[{label:'记录编号',value:row.id},{label:'运行编号',value:row.run_id},...(row.node_run_id?[{label:'步骤执行编号',value:row.node_run_id}]:[]),...diagnostic].map(d=><div key={d.label}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}
        </dl></details>
        <div className="record-actions">{row.artifact&&<button type="button" className="ops-button" aria-expanded={active} onClick={()=>setChosen(active?'':key)}>{active?'收起成果':'查看成果'}</button>}
          <button type="button" className="ops-button" onClick={e=>onOpen(row,e.currentTarget)}>查看所属运行</button></div>
        {active&&row.artifact&&<div className="record-preview"><ArtifactContent api={apiFor(row)} artifact={row.artifact} autoPreview/></div>}
      </article>
  }
  return <section className="record-list" aria-label={labels[kind]}><style>{recordCss}</style>
    {items.length>0&&<div className="record-actions"><label><input type="checkbox" checked={acceptedOnly}
      onChange={e=>{setAcceptedOnly(e.target.checked);setChosen('')}}/> 仅看本页当前运行已通过的交付</label>
      <small>本页 {groups.size} 组 · 同一任务的同一交付物合并显示</small></div>}
    {!groups.size&&<p className="ops-meta">{acceptedOnly?'本页没有符合条件的交付，可更改筛选或翻页。':empty[kind]}</p>}
    {[...groups].map(([key,group])=><div className="record-versions" key={key}>
      {renderRecord(group[0]!)}
      {group.length>1&&<details>
        <summary>对比本页 {group.length} 条记录</summary>
        {group.map(row=><p key={identify(row)}>{formatTaskDate(row.at)} · {operatorStatus(row.status)}
          {row.artifact&&<> · {row.artifact.size_bytes??'未知'} 字节 · SHA-256 <code>{row.artifact.sha256}</code></>}</p>)}
        {group.slice(1).map(renderRecord)}
      </details>}
    </div>)}
  </section>
}
const recordCss=`.record-versions{min-width:0;overflow-wrap:anywhere}.record-versions>details{padding:8px 12px}.record-versions>details summary{cursor:pointer;font-weight:600}.record-versions>details p{font-size:.88em}.record-tabs,.record-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.record-tabs{padding:8px 0 12px}.record-tabs [aria-pressed=true]{color:var(--orchestra-link,#245bd8);box-shadow:inset 0 -2px currentColor;font-weight:650}.record-list{display:grid;gap:10px}.record-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;padding:14px;border:1px solid var(--orchestra-line,#d5dce7);border-radius:7px;overflow-wrap:anywhere}.record-item p{margin:4px 0;font-size:.9em}.record-status{align-self:start;font-size:.9em}.record-actions,.record-preview,.record-trace,.record-item dl{grid-column:1/-1}.record-trace summary{cursor:pointer;font-size:.85em}.record-item dl{margin:0;display:grid;gap:4px}.record-item dl>div{display:grid;grid-template-columns:minmax(6em,auto) 1fr;gap:10px}.record-item dt{opacity:.8}.record-item dd{margin:0}@media(max-width:640px){.record-item{grid-template-columns:1fr}.record-actions{justify-content:start}}`

export function SourceRecordList({client,api,kind,onOpen}:{client:ApiClient;api:ResourcesApi;kind:RecordKind;onOpen:(row:OperatorRecord,button:HTMLButtonElement)=>void}){
  const [query,setQuery]=useState(''),[search,setSearch]=useState(''),[cursor,setCursor]=useState<string>(),[retry,setRetry]=useState(0)
  const [read,setRead]=useState<{key:string;owner:ApiClient;page?:RecordPage;error?:boolean}>()
  const key=JSON.stringify([kind,search,cursor,retry])
  useEffect(()=>{const ctl=new AbortController()
    void client.get<RecordPage>('/v1/management-records',{kind,query:search||undefined,cursor},ctl.signal).then(r=>{
      if(!ctl.signal.aborted)setRead({key,owner:client,page:r.data})
    }).catch(()=>{if(!ctl.signal.aborted)setRead({key,owner:client,error:true})})
    return ()=>ctl.abort()
  },[client,kind,search,cursor,retry,key])
  const current=read?.owner===client&&read.key===key?read:undefined
  return <><form className="record-actions" onSubmit={e=>{e.preventDefault();setSearch(query.trim());setCursor(undefined)}}>
    <input className="ops-field" aria-label="搜索记录" value={query} onChange={e=>setQuery(e.target.value)} maxLength={256} placeholder={kind==='results'||kind==='deliveries'?'名称、任务或编号':'事项、工具、模型或编号'}/><button className="ops-button">搜索</button></form>
    {current?.error?<p role="alert">记录读取失败。<button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>:current?.page?
      <RecordList key={key} kind={kind} items={current.page.items} identify={r=>r.id} apiFor={()=>api} onOpen={onOpen}/>:<p role="status">正在读取记录…</p>}
    {current?.page?.next_cursor&&<button type="button" className="ops-button" onClick={()=>setCursor(current.page!.next_cursor!)}>下一页</button>}
    {cursor&&<button type="button" className="ops-button" onClick={()=>setCursor(undefined)}>返回第一页</button>}
  </>
}
