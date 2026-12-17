import {useEffect,useRef,useState,type ReactNode} from 'react'
import type { ReworkBrowse, ReworkPage } from '../../core/rework-register.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { ReworkItem } from '../api/rework.ts'

const labels:Record<string,string>={proposed:'待授权',needs_human_approval:'待用户授权',scheduled:'待执行',executing:'返工中',
  awaiting_review:'待复验',accepted:'验收通过',closed:'已完成',declined:'未批准',escalated:'待人工处理',cancelled:'已取消'}
const title=(item:ReworkItem)=>labels[item.status]??operatorStatus(item.status)
type Snapshot={items:ReworkItem[];page_info?:ReworkPage}
type Pick={filter:ReworkBrowse; id?:string}
type Props={api:ResourcesApi;runId?:string;reload:number;target?:string;compact?:boolean;hideEmpty?:boolean
  snapshot?(seq:number):void; render?:(row:ReworkItem,refresh:()=>void,lock:(busy:boolean)=>void)=>ReactNode}

export function RepairRegister({api,runId,reload,target,snapshot,render,compact,hideEmpty}:Props) {
  const [choice,setChoice]=useState<Pick>({filter:{page:1,locate:target,pending:!target},id:target})
  const [input,setInput]=useState('')
  const [results,setResults]=useState<(Snapshot & {api:ResourcesApi;prior?:Props["render"]})>()
  const switching=!!results && results.api!==api
  const [loading,setLoading]=useState(true)
  const [failed,setFailed]=useState(false)
  const [retry,setRetry]=useState(0)
  const [dirty,setDirty]=useState(false)
  const [locked,setLocked]=useState(false)
  const [discard,setDiscard]=useState<Pick>()
  const [stale,setStale]=useState(false)
  const dirtyRow=useRef<ReworkItem|undefined>(undefined)
  const root=useRef<HTMLElement>(null)
  const focus=useRef(false)
  const filter=choice.filter
  const page=results?.page_info
  const rows=results?.items??[]
  const selected=rows.find(r=>r.request_id===choice.id)??(!choice.id?rows[0]:undefined)
  useEffect(()=>{
    if(discard){root.current?.querySelector<HTMLButtonElement>('[data-confirm-switch]')?.focus();return}
    if(selected&&focus.current&&!loading){
      focus.current=false
      const detail=root.current?.querySelector<HTMLElement>('.repair-detail')
      detail?.focus({preventScroll:true});detail?.scrollIntoView?.({block:'nearest'})
    }
  },[discard,selected,loading,choice])
  function refresh(){
    dirtyRow.current=undefined
    setDirty(false);setStale(false);setDiscard(undefined);setRetry(n=>n+1)
  }
  function choose(next:Pick){
    if(locked||next.id&&next.id===selected?.request_id)return
    focus.current=!!next.id
    if(dirty){setDiscard(next);return}
    setChoice(next)
    if(next.filter!==filter){setResults(undefined);setLoading(true)}
  }
  useEffect(()=>{
    const ctl=new AbortController()
    setLoading(true);setFailed(false)
    if(switching){dirtyRow.current=undefined;setDirty(false);setDiscard(undefined);setStale(false);setLocked(false)}
    void api.listRework(runId,ctl.signal,filter).then(({data,as_of_seq})=>{
      if(ctl.signal.aborted)return
      if(!Array.isArray(data.items)||data.items.some(i=>runId&&i.run_id!==runId))throw Error('返工记录归属不符')
      const row=dirtyRow.current
      if(row&&!data.items.some(i=>i.request_id===row.request_id&&i.revision===row.revision&&i.run_id===row.run_id)){
        setStale(true)
        return
      }
      if(row)setChoice(c=>({...c,id:row.request_id}))
      setResults({...data,api,prior:render});snapshot?.(as_of_seq)
    }).catch(()=>{if(!ctl.signal.aborted){if(switching)setResults(undefined);setFailed(true)}})
      .finally(()=>{if(!ctl.signal.aborted)setLoading(false)})
    return ()=>ctl.abort()
  },[api,runId,filter,reload,retry,snapshot])
  if(hideEmpty&&results&&!rows.length&&!filter.query&&!filter.pending&&!target&&!failed)return null
  const controls=!!page&&(page.all>1||!!filter.query||(page.all>0&&filter.pending&&!rows.length))
  const disabled=locked||loading||stale
  const search=(pending?:boolean)=>choose({filter:{page:1,pending,query:input.trim()||undefined}})
  const display=switching?results?.prior:render
  return <section ref={root} hidden={switching} className="repair-register" aria-label="返工问题清单" aria-busy={loading}>
    <style>{styles}</style>
    {page&&<div className="repair-tools">
      <strong>{page.open?'返工问题':page.all?'返工已全部处理':'暂无返工'}</strong>
      {controls&&<>
        <button className="ops-button" type="button" disabled={disabled} aria-pressed={!filter.pending} onClick={()=>search(false)}>全部 {page.all}</button>
        <button className="ops-button" type="button" disabled={disabled} aria-pressed={!!filter.pending} onClick={()=>search(true)}>未结 {page.open}</button>
      </>}
    </div>}
    {controls&&<div className="repair-tools">
      <input className="ops-field" aria-label="查找返工" value={input} placeholder="任务、文件或修改意见" maxLength={120}
        onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!disabled){e.preventDefault();search(filter.pending)}}}/>
      <button type="button" className="ops-button" disabled={disabled} onClick={()=>search(filter.pending)}>查找</button>
      {(input||filter.query)&&<button type="button" className="ops-button" disabled={disabled} onClick={()=>{setInput('');choose({filter:{page:1,pending:filter.pending}})}}>清除</button>}
    </div>}
    {loading&&<p role="status">正在读取返工记录…</p>}
    {failed&&<p role="alert">返工记录读取失败，暂时无法操作。<button type="button" className="ops-button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
    {stale&&<p role="alert">这项返工已变化。当前输入保留供核对，请复制后重新读取。
      <button type="button" className="ops-button" onClick={()=>{setResults(undefined);refresh()}}>放弃输入并刷新</button></p>}
    {!loading&&!failed&&!rows.length&&(!page||filter.query||page.open>0)&&<p>{filter.pending||filter.query?'没有符合条件的返工。':'这次运行还没有返工记录。'}</p>}
    {choice.id&&!loading&&!failed&&!selected&&<p role="status">这条返工待办已变化，请刷新任务后重新打开。</p>}
    {(rows.length>1||compact||!selected)&&<div className="repair-index">
      {rows.map(item=>{
        const label=<><span><b>{item.file_name??item.task_title??'返工意见'}</b>{item.task_title&&item.file_name&&!runId&&' · '+item.task_title}
          <span>{item.reason}</span></span><strong>{title(item)} · 第 {item.round_no} 轮</strong></>
        return compact?<details key={item.request_id}><summary>{label}</summary><p>{item.reason}</p><RepairFacts item={item}/></details>:
          <button key={item.request_id} type="button" disabled={disabled} aria-pressed={item===selected}
            onClick={()=>choose({filter,id:item.request_id})}>{label}</button>
      })}
    </div>}
    {page&&page.pages>1&&<div className="repair-tools">
      <button className="ops-button" type="button" disabled={disabled||page.page<=1} onClick={()=>choose({filter:{...filter,page:page.page-1,locate:undefined}})}>上一页</button>
      <span>第 {page.page} / {page.pages} 页　共 {page.total} 项</span>
      <button className="ops-button" type="button" disabled={disabled||page.page>=page.pages} onClick={()=>choose({filter:{...filter,page:page.page+1,locate:undefined}})}>下一页</button>
    </div>}
    {discard&&<div role="alert" className="repair-tools">本项有未提交的修改。
      <button className="ops-button" data-confirm-switch type="button" onClick={()=>{focus.current=true;setDiscard(undefined)}}>继续编辑</button>
      <button className="ops-button" type="button" disabled={disabled} onClick={()=>{setChoice(discard);if(discard.filter!==filter)setResults(undefined);refresh()}}>放弃修改并切换</button>
    </div>}
    {selected&&render&&<fieldset className="repair-detail" tabIndex={-1} aria-label="选中问题" disabled={switching||failed||stale||!!discard||loading} onChangeCapture={()=>{dirtyRow.current=selected;setDirty(true)}}>
      {display?.(selected,refresh,setLocked)}
    </fieldset>}
  </section>
}

function list(raw:string|undefined):string[] {
  try{const data=JSON.parse(raw??'[]');return Array.isArray(data)?data.filter(x=>typeof x==='string'):[]}catch{return []}
}
export function RepairFacts({item}: {item:ReworkItem}){
  const a=item.allowance, preserve=list(item.preserve_requirements_json)
  const source=item.requester_node_run_id?'执行步骤':item.requester_actor?.startsWith('planner:')?'主脑':'用户'
  return <div className="repair-facts">
    <p><b>提出方</b>　{source}　·　原步骤第 {item.target_attempt} 次执行</p>
    <p><b>期望结果</b>　{item.expected_result}</p>
    {!!preserve.length&&<div><b>必须保留</b><ul>{preserve.map((text,i)=><li key={i}>{text}</li>)}</ul></div>}
    <p><b>核验依据</b>　{item.verification_request_id?'已关联独立核验记录':'未关联独立核验'}　·　{list(item.evidence_ids_json).length} 条证据</p>
    {a&&<p><b>返工额度</b>　已用 {a.used} / {a.limit}　·　可用 {a.left}<br/>
      {a.left?'同一任务的同一步骤共用额度。新增执行也会占用额度。':'额度已用完，不能继续派发。已生成的成果仍可复验。'}</p>}
  </div>
}
const styles=`
.repair-preview{margin:10px 0;overflow-wrap:anywhere;font-size:13px}.repair-preview h4{font-size:15px;margin:10px 0 5px}.repair-impact-row{padding:8px 0;border-block-start:1px solid var(--orchestra-line,#d9dade)}.repair-impact-row p{margin:2px 0}
.repair-register{container-type:inline-size}
.repair-tools .ops-button,.repair-tools input,.repair-preview button{min-height:34px;padding:6px 10px;font:inherit;color:inherit;background:var(--orchestra-surface,#fff);border:1px solid var(--orchestra-line,#d9dade);cursor:pointer}
.repair-tools input{cursor:text}
.repair-register button:disabled{cursor:default;opacity:.5}
.repair-detail:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.repair-register .repair-detail>article{margin:12px 0 0!important;padding:10px 0!important;border:0!important;border-top:2px solid currentColor!important;border-radius:0!important}
.repair-register .repair-detail>article>h3{margin:6px 0 10px}
.repair-register,.repair-index,.repair-detail{min-width:0;max-width:100%;box-sizing:border-box;overflow-wrap:anywhere}
.repair-detail{border:none;margin:0;padding:0}
.repair-tools{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:8px 0}
.repair-tools>strong{margin-right:auto}.repair-tools input{flex:1 1 180px;min-width:0;max-width:100%}
.repair-index{display:grid;gap:3px;margin:8px 0}
.repair-index>button,.repair-index summary{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 14px;text-align:left;align-items:center;width:100%;padding:9px 12px;box-sizing:border-box;border:1px solid var(--orchestra-line,#d9dade);background:var(--orchestra-surface,#fff);font:inherit;color:inherit;cursor:pointer}
.repair-index summary>strong:after{content:' ＋'}.repair-index details[open] summary>strong:after{content:' －'}
.repair-index span span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13px}
.repair-index strong{font-size:13px}
.repair-register .repair-index>button[aria-pressed=true],.repair-register .repair-tools button[aria-pressed=true]{outline:2px solid currentColor!important;outline-offset:-2px}
.repair-facts{font-size:13px;line-height:1.6;margin:10px 0;padding-inline-start:12px;border-inline-start:3px solid currentColor}
.repair-facts p{margin:4px 0}.repair-detail :is(select,textarea,input){min-width:0;max-width:100%;box-sizing:border-box}
[data-orchestra-style=endfield] .repair-register .repair-index button[aria-pressed=true]{box-shadow:inset 5px 0 #ffe900!important}
.repair-index button:focus-visible,.repair-register .repair-tools button:focus-visible{outline-offset:2px!important}
@container(max-width:520px){.repair-index>button,.repair-index summary{grid-template-columns:minmax(0,1fr)}}
`
