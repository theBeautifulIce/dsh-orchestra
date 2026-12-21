import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../api/client.ts'
import { CoordinationFiles } from './coordination-files.tsx'
import type { ResourcesApi } from '../api/resources.ts'
import type { HumanCoordination as CoordinationItem, Participant } from '../../service/run-coordination.ts'
import { PanelCommandButton, usePanelCommandsEnabled } from './shell.tsx'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
const kinds = {request:'求助',finding:'发现',handoff:'交接',blocker:'问题上报'}
const states = {pending:'待回应',recorded:'已记录',reported:'已上报主脑',answered:'已回应',expired:'等待超时',unavailable:'协作已中止',withdrawn:'已撤回',acknowledged:'操作人已知悉'}
export function RunCoordination(props:{api?:ResourcesApi;client:Pick<ApiClient,'get'>&Partial<Pick<ApiClient,'post'>>;runId:string;reloadVersion:number;readOnly?:boolean}) {
  const [scope,setScope]=useState({client:props.client,runId:props.runId,epoch:0})
  if(scope.client!==props.client||scope.runId!==props.runId){setScope({client:props.client,runId:props.runId,epoch:scope.epoch+1});return null}
  return <CoordinationBody key={scope.epoch} {...props}/>
}
function CoordinationBody({api,client,runId,reloadVersion,readOnly}:{api?:ResourcesApi;client:Pick<ApiClient,'get'>&Partial<Pick<ApiClient,'post'>>;runId:string;reloadVersion:number;readOnly?:boolean}) {
  const [data,setData]=useState<{items:CoordinationItem[];peer_allowed?:boolean;run_id?:string}>()
  const items=data?.items
  const [loading,setLoading]=useState(true)
  const [refresh,setRefresh]=useState(0)
  const [error,setError]=useState(false)
  const [uncertain,setUncertain]=useState<Pick<CoordinationItem,'id'|'revision'>>()
  const [busy,setBusy]=useState<string>()
  const current=useRef(true), inFlight=useRef(false)
  const writable=usePanelCommandsEnabled()&&!readOnly&&!!client.post
  useEffect(()=>{current.current=true;return()=>{current.current=false}},[])
  useEffect(()=>{
    let active=true
    setError(false);setLoading(true)
    void client.get<{items:CoordinationItem[];peer_allowed?:boolean;run_id?:string}>('/v1/run-coordination',{run_id:runId})
      .then(({data})=>{
        if(!active)return
        if(data.run_id!==undefined&&data.run_id!==runId)throw Error()
        setData(data)
        setUncertain(prior=>prior&&data.items.some(row=>row.id===prior.id&&row.state==='acknowledged'&&row.revision>prior.revision)?undefined:prior)
      })
      .catch(()=>{if(active)setError(true)}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[client,runId,reloadVersion,refresh])
  const pending=items?.filter(row=>['reported','expired','unavailable'].includes(row.state))??[]
  async function acknowledge(row:CoordinationItem) {
    if(!writable||inFlight.current||error||loading)return
    inFlight.current=true;setBusy(row.id)
    try {
      await client.post!('/v1/run-coordination?run_id='+encodeURIComponent(runId),{id:row.id,revision:row.revision})
      if(current.current){setUncertain(prior=>prior?.id===row.id?undefined:prior);setRefresh(value=>value+1);setLoading(true)}
    } catch {if(current.current){setUncertain({id:row.id,revision:row.revision});setLoading(true);setRefresh(value=>value+1)}}
    finally{inFlight.current=false;if(current.current)setBusy(undefined)}
  }
  const groups=['全部','待关注','待回应','已回应'] as const
  const [filter,setFilter]=useState<typeof groups[number]>('全部')
  const [index,setIndex]=useState(0)
  const [source,show]=useState<{row:string;id:string}>()
  const all=(items??[]).slice().sort((a,b)=>Number(pending.includes(b))-Number(pending.includes(a))||b.created_ms-a.created_ms)
  const matches=(f:typeof filter)=>f==='全部'?all:f==='待关注'?pending:all.filter(i=>i.state===(f==='待回应'?'pending':'answered'))
  const filtered=matches(filter)
  const pages=Math.max(1,Math.ceil(filtered.length/4)),page=Math.min(index,pages-1)
  const move=(next:number)=>{setIndex(next);show(undefined)}
  return <section className="task-drawer-card ops-run-coordination" data-orchestra-motion="block" aria-label="运行协作">
    <style>{css}</style>
    <header>
      <div className="coord-head">
        <h3>{items?pending.length?pending.length+' 项待关注':'暂无待关注事项':'正在读取协作记录…'}</h3>
        <button type="button" className="ops-button" disabled={!!busy} onClick={()=>setRefresh(value=>value+1)}>刷新</button>
      </div>
      <p>{data?.peer_allowed===false?'本次运行限制角色间转发。':'角色可在执行期间答疑。'}可直接核对原件，查看记录不会唤醒已结束的角色。答复仅供参考。</p>
    </header>
    {error&&<p role="alert">无法读取当前协作记录。请刷新。{items?'以下为上次读取内容。':''}</p>}
    {uncertain&&!loading&&<p role="alert">暂未确认知悉结果，请刷新后重试。</p>}
    {items?.length===0&&<p className="coord-empty">本次运行暂无协作记录。</p>}
    {!!items?.length&&<>
      <div className="coord-options coord-filters" role="group" aria-label="筛选协作记录">{groups.map(f=>
        <button type="button" key={f} aria-pressed={filter===f} onClick={()=>{setFilter(f);move(0)}}>{f} <span>{matches(f).length}</span></button>)}</div>
      {!filtered.length&&<p role="status">此筛选下暂无协作记录。</p>}
      <ul>{filtered.slice(page*4,page*4+4).map(row=>{
        const participants=[row.from,row.to].filter((p):p is Participant=>!!p)
        const selected=source?.row===row.id&&participants.find(p=>p.id===source.id)
        return <li key={row.id}>
          <div className="coord-head"><strong>{kinds[row.kind]} · {states[row.state]}</strong><span>{new Date(row.created_ms).toLocaleString('zh-CN',{hour12:false})}</span></div>
          <div className="coord-actors"><span><b>{row.from?.actor??row.source}</b>{row.from&&' · '+row.from.title}</span>
            <b>→</b><span><b>{row.to?.actor??row.target??'主脑'}</b>{row.to&&' · '+row.to.title}</span></div>
          <p className="coord-text">{row.body}</p>
          {row.reply&&<p className="coord-text"><strong>{row.to?.actor??'接收方'}答复　</strong>{row.reply}</p>}
          {row.reason&&<p className="coord-meta">{row.reason}</p>}
          {row.state==='pending'&&<p className="coord-meta">{new Date(row.expires_ms).toLocaleString('zh-CN',{hour12:false})} 前可回应，原任务继续执行。</p>}
          {api&&participants.length>0&&<div className="coord-options">{participants.map(p=>
            <button key={p.id} type="button" aria-expanded={!!selected&&selected.id===p.id} onClick={()=>show(selected&&selected.id===p.id?undefined:{row:row.id,id:p.id})}>
              {selected&&selected.id===p.id?'收起':'查看'}{p.title}原件</button>)}</div>}
          {api&&selected&&<CoordinationFiles key={selected.id} api={api} run={runId} participant={selected}/>}
          {pending.includes(row)&&<div className="coord-head"><span>{readOnly?'当前为只读视图。可核对原件和处理原因。':'需要补充信息时，可在来源任务提出要求。知悉仅记录已查看。'}</span>
            {!readOnly&&<PanelCommandButton disabled={!writable||!!busy||error||loading} onClick={()=>void acknowledge(row)}>{busy===row.id?'正在记录…':'标记已知悉'}</PanelCommandButton>}</div>}
        </li>
      })}</ul>
      {pages>1&&<div className="coord-head">
        <button className="ops-button" type="button" disabled={!page} onClick={()=>move(page-1)}>上一页</button>
        <span>第 {page+1} / {pages} 页</span>
        <button className="ops-button" type="button" disabled={page+1>=pages} onClick={()=>move(page+1)}>下一页</button>
      </div>}
    </>}
  </section>
}
const css=`
.ops-run-coordination{container-type:inline-size;display:grid;gap:16px;min-width:0;overflow-wrap:anywhere}
.ops-run-coordination h3,.ops-run-coordination p{margin:0}
.ops-run-coordination header{display:grid;gap:7px}
.ops-run-coordination h3{font-size:${FONT_PX.section}px}
.ops-run-coordination header p,.ops-run-coordination .coord-meta,.ops-run-coordination .coord-head span{color:${COLOR.inkMuted};font-size:${FONT_PX.helper}px;line-height:1.6}
.ops-run-coordination .coord-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}
[data-density=compact] .ops-run-coordination li{padding:8px;gap:5px}
[data-density=compact] .ops-run-coordination ul{gap:4px}
.ops-run-coordination ul{display:grid;gap:8px;list-style:none;padding:0;margin:0}
.ops-run-coordination li,.ops-run-coordination .coord-empty{background:${COLOR.surface};border:1px solid ${COLOR.line};border-radius:8px;padding:12px;min-width:0;display:grid;gap:7px}
.ops-run-coordination .coord-empty{background:${COLOR.sidebar};color:${COLOR.inkMuted}}
.ops-run-coordination .coord-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}

.ops-run-coordination .coord-options,.ops-run-coordination .coord-actors{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;min-width:0}
.ops-run-coordination .coord-options button{padding:7px 10px;border:1px solid ${COLOR.line};color:inherit;background:transparent;font:inherit;cursor:pointer;max-width:100%;white-space:normal}
.ops-run-coordination .coord-options button:is([aria-pressed=true],[aria-expanded=true]){font-weight:700;border-color:currentColor;box-shadow:inset 0 -2px currentColor}
.ops-run-coordination .coord-filters{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;max-width:500px}
.ops-run-coordination .coord-filters button[aria-pressed]{padding-inline:4px!important;clip-path:none!important}
.ops-run-coordination .coord-filters button[aria-pressed=true]{color:${COLOR.surface}!important;background:${COLOR.ink}!important}
.ops-run-coordination .coord-filters button:focus-visible{outline-offset:1px}
@container(max-width:380px){.ops-run-coordination .coord-filters span{display:block;font-variant-numeric:tabular-nums}}
@container(max-width:232px){.ops-run-coordination .coord-filters{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ops-run-coordination .coord-files{display:grid;gap:8px;background:${COLOR.sidebar};padding:10px;min-width:0}
.ops-run-coordination .coord-files summary{cursor:pointer}
`
