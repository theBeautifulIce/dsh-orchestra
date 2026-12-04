import { useEffect, useId, useRef, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { ExecutionEntry } from '../../service/queries/execution-history.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'

type Details = ExecutionEntry['details']
const statusFields = new Set(['原状态', '新状态', '状态', '报告状态', '记录状态', '业务结果'])
const reasonFields = new Set(['原因', '错误代码', '处理结论'])
const plainFields = new Set(['工具','退出码','摘要','报告摘要','模型配置','提供方','实际模型','选定模型','宿主确认模型','请求模型','思考设置',
  '工具结果','实际启动','成果名称','文件名称','文件大小（字节）','节点数量','计划时间','计划触发时间','开始时间','完成时间','尝试次数',
  'Workflow 版本','审核主体','审核结论','审核依据','审核模型','模型状态','权限模式','可用工具数','可用工具','固定命令','流程禁用工具',
  '处理主体','处理人','便条接收方','名单范围','复核批次','用量范围','输入（未缓存）Token','输出 Token','缓存读取 Token','缓存写入 Token','上下文摘要次数','工具结果裁剪次数'])

function Fields({ entries }: { entries: Details }) {
  return <dl className="execution-facts" style={{display:'grid',gridTemplateColumns:'fit-content(40%) minmax(0,1fr)',gap:'2px 10px',
    margin:'5px 0',fontSize:FONT_PX.menu,overflowWrap:'anywhere'}}>
    {entries.map(({label,value},index)=><div key={label+index} style={{display:'contents'}}>
      <dt style={{color:COLOR.inkMuted}}>{label}</dt><dd style={{margin:0,whiteSpace:'pre-wrap'}}>{value}</dd>
    </div>)}
  </dl>
}

export function EventDetails({ entries = [], technical = false, disclosure=false }: {entries?:Details; technical?:boolean; disclosure?:boolean}) {
  const facts:Details=[], diagnostic:Details=[]
  for (const entry of entries) {
    const {label,value}=entry
    if(statusFields.has(label)){
      const translated=operatorStatus(value)
      if(!facts.some(f=>f.value===translated&&statusFields.has(f.label)))facts.push({label,value:translated})
    }else if(reasonFields.has(label)) facts.push({label:label==='错误代码'?'错误说明':label,value:operatorReason(value)})
    else if(plainFields.has(label)&&value!=='不可用') facts.push(entry)
    else diagnostic.push(entry)
  }
  return <>{facts.length>0&&<Fields entries={facts}/>}
    {diagnostic.length>0&&(technical?<Fields entries={diagnostic}/>:disclosure?<details><summary>核对账本编号</summary><Fields entries={diagnostic}/></details>:null)}</>
}

const timeOfDay=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const dayOfEvent=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric'})
const marks={
  model:'M4 4h10v10H4z M7 1v3m4-3v3M7 14v3m4-3v3M1 7h3m-3 4h3m10-4h3m-3 4h3',
  tool:'m6 4-4 5 4 5m6-10 4 5-4 5',
  report:'M4 2h7l3 3v11H4z M7 8h4M7 11h4',
  state:'M4 9h10m-4-4 4 4-4 4',
  review:'m9 2 6 2v4c0 4-3 7-6 8-3-1-6-4-6-8V4z m-3 6 2 2 4-4',
  alert:'m9 2 7 13H2z M9 6v4m0 2v1',
}
function eventMark(item:ExecutionEntry):keyof typeof marks {
  if(item.attention)return 'alert'
  if(item.type.startsWith('executor.model_'))return 'model'
  if(item.type==='approval.native_review')return 'review'
  if(item.type.includes('tool'))return 'tool'
  if(item.type.includes('report')||item.type==='bridge.turn'||item.type.startsWith('artifact.'))return 'report'
  return 'state'
}

type HistoryProps={api:ResourcesApi;taskId?:string;runId?:string;nodeId?:string;reloadVersion:number}
export function ExecutionHistory(props:HistoryProps){
  return <History key={JSON.stringify([props.nodeId,props.runId,props.taskId])} {...props}/>
}
function History({api,taskId,runId,nodeId,reloadVersion}:HistoryProps){
  const [items,setItems]=useState<ExecutionEntry[]>([])
  const [next,setNext]=useState<number|null>(null)
  const [request,setRequest]=useState<{before?:number;all?:boolean;pinned?:number;retry?:number}>({})
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false)
  const [technical,setTechnical]=useState(false)
  const [filter,setFilter]=useState<'all'|'model'|'tool'|'report'>('all')
  const heading=useId(), version=request.pinned??reloadVersion
  const owner=useRef(api)
  if(owner.current!==api){owner.current=api;setItems([]);setRequest({});setNext(null);setLoading(true)}
  useEffect(()=>{
    const ctl=new AbortController()
    const load=async()=>{
      setLoading(true);setFailed(false)
      let before=request.before
      do{
        const {data}=await api.listExecutionHistory({task_id:taskId,run_id:runId,node_run_id:nodeId,before,limit:100,filter},ctl.signal)
        if(ctl.signal.aborted)return
        if(data.items.some(item=>(nodeId&&item.node_run_id!==nodeId)||(runId&&item.run_id!==runId)))throw Error('记录归属不匹配')
        const cursor=data.next_before
        if(cursor!=null&&(!Number.isSafeInteger(cursor)||cursor<1||(before!==undefined&&cursor>=before)))throw Error('记录位置异常')
        const append=before!==undefined
        setItems(old=>append?[...new Map([...old,...data.items].map(i=>[i.id,i])).values()]:data.items)
        setNext(cursor);before=cursor??undefined
      }while(request.all&&before!==undefined&&!ctl.signal.aborted)
    }
    void load().catch(()=>{if(!ctl.signal.aborted)setFailed(true)}).finally(()=>{if(!ctl.signal.aborted)setLoading(false)})
    return ()=>ctl.abort()
  },[api,taskId,runId,nodeId,filter,request,version])
  const report=items.find(item=>item.type==='bridge.turn')?.details.find(d=>d.label==='报告摘要')?.value
  const sorted=[...items].sort((a,b)=>a.id-b.id)
  return <section className="execution-history" aria-label="执行日志" aria-labelledby={heading} style={{display:'grid',gap:8,minWidth:0}}>
    <h4 id={heading}>执行时间线</h4>
    {report&&<div className="execution-report"><strong>智能体报告摘要</strong><p>{report}</p></div>}
    <div className="execution-filters"><label>筛选记录 <select className="ops-field" value={filter} onChange={e=>{
      setFilter(e.target.value as typeof filter);setRequest({});setItems([]);setNext(null)
    }}><option value="all">全部</option><option value="tool">工具调用</option><option value="report">执行报告</option><option value="model">模型派发</option></select></label>
    <label><input type="checkbox" checked={technical} onChange={e=>setTechnical(e.target.checked)}/> 显示技术编号</label></div>
    {items.length>0&&<p className="ops-meta">{next===null?'已加载全部':'已加载最近'} {items.length} 条 · 按发生顺序</p>}
    {loading&&<p role="status">正在读取执行日志…</p>}
    {failed&&<p role="alert">执行日志读取失败。 <button type="button" className="ops-button" onClick={()=>setRequest({...request,before:items.length?next??undefined:undefined,retry:(request.retry??0)+1})}>重试</button></p>}
    {!failed&&!loading&&!items.length&&<p>此范围内没有已保存的节点日志。</p>}
    {next!==null&&!failed&&<div className="execution-filters"><button type="button" className="ops-button" disabled={loading}
      onClick={()=>setRequest({before:next,pinned:version})}>加载更早的日志</button><button type="button" className="ops-button" disabled={loading}
      onClick={()=>setRequest({before:next,pinned:version,all:true})}>读取完整时间线</button></div>}
    {request.pinned!==undefined&&<button className="ops-button" style={{justifySelf:'start'}} type="button" onClick={()=>setRequest({})}>刷新到最新</button>}
    {sorted.length>0&&<ol className="execution-chain">{sorted.map((item,index)=>{
      const instant=Date.parse(item.created_at), prior=index?Date.parse(sorted[index-1]!.created_at):NaN
      const day=Number.isFinite(instant)?dayOfEvent.format(instant):''
      const mark=eventMark(item)
      const result=item.details.find(entry=>entry.label==='工具结果')?.value
      return <li key={item.id} data-mark={mark}>
        {day&&(!Number.isFinite(prior)||day!==dayOfEvent.format(prior))&&<div className="execution-day">{day}</div>}
        <div className="execution-event">
          <time dateTime={item.created_at}>{Number.isFinite(instant)?timeOfDay.format(instant):'时间未知'}</time>
          <span className="execution-mark" aria-hidden="true"><svg viewBox="0 0 18 18"><path d={marks[mark]}/></svg></span>
          <div className="execution-entry"><header><strong>{item.title===item.type?'执行记录 · '+item.type:item.title}</strong>
            {result&&<span className="execution-result" data-failed={result==='失败'}>{result}</span>}</header>
            <EventDetails technical={technical} entries={[...item.details.filter(e=>e.label!=='工具结果'),{label:'事件类型',value:item.type},
              {label:'步骤 ID',value:item.node_id},{label:'运行 ID',value:item.run_id},{label:'账本位置',value:String(item.id)}]}/>
          </div>
        </div>
      </li>
    })}</ol>}
    <style>{historyStyles}</style>
  </section>
}

const historyStyles=`
.execution-history { container:execution-log / inline-size; padding-top:8px; }
.execution-filters,.execution-entry header{display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center}
.execution-filters label{display:inline-flex;gap:6px;align-items:center;font-size:${FONT_PX.menu}px;color:${COLOR.inkMuted}}
.execution-chain{list-style:none;margin:0;padding:0}
.execution-chain li{position:relative;overflow-wrap:anywhere}
.execution-day{font-size:${FONT_PX.menu}px;font-weight:650;color:${COLOR.inkMuted};padding:9px 0 7px;border-top:1px solid ${COLOR.line}}
.execution-event{display:grid;grid-template-columns:57px 24px minmax(0,1fr);align-items:start;column-gap:8px;position:relative;min-width:0}
.execution-event:before{content:"";position:absolute;left:76px;top:0;bottom:0;border-inline-start:1px solid ${COLOR.line}}
.execution-chain li:last-child .execution-event:before{bottom:auto;height:19px}
.execution-event time{font:500 ${FONT_PX.helper}px/26px ui-monospace,Consolas,monospace;font-variant-numeric:tabular-nums;color:${COLOR.inkMuted};text-align:end;padding-top:5px}
.execution-mark{display:grid;place-items:center;position:relative;width:22px;height:22px;margin:7px 0 0;box-sizing:border-box;border-radius:50%;border:1px solid ${COLOR.line};background:${COLOR.surface};color:${COLOR.inkMuted}}
.execution-mark svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.execution-chain [data-mark=model] .execution-mark,.execution-chain [data-mark=review] .execution-mark{color:${COLOR.link};background:${COLOR.selected}}
.execution-chain [data-mark=report] .execution-mark{color:${COLOR.success};border-color:currentColor}
.execution-chain [data-mark=alert] .execution-mark{color:${COLOR.warning};border-color:currentColor}
.execution-entry{min-width:0;padding:8px 10px 9px;margin:1px 0 5px;border:1px solid ${COLOR.line};border-radius:7px;background:${COLOR.surface};line-height:1.45}
.execution-entry header strong{font-size:${FONT_PX.body}px;line-height:1.4}
.execution-entry .execution-facts{font-variant-numeric:tabular-nums}
.execution-result{font-size:${FONT_PX.helper}px;font-weight:650;color:${COLOR.success}}
.execution-result[data-failed=true]{color:${COLOR.danger}}
.execution-report{padding:9px 12px;background:${COLOR.sidebar};border-inline-start:3px solid ${COLOR.link};white-space:pre-wrap}
@container execution-log (max-width:360px){
 .execution-event{grid-template-columns:21px minmax(0,1fr);gap:0 8px}
 .execution-event:before{left:10px}
 .execution-event time{grid-column:2;text-align:start;line-height:1.4}
 .execution-mark{grid-column:1;grid-row:1/3;width:20px;height:20px}
 .execution-entry{grid-column:2}
}`
