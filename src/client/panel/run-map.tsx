import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { RunMap } from '../../core/run-trace.ts'
import { operatorStatus } from '../../core/operator-language.ts'
import { arrangeRun, stepName, mapMatches, wasReworked, type DiagramNode, type RunLayout } from './run-map-layout.ts'
import { mapStyles } from './run-map-styles.ts'

type Props = {
  api: ResourcesApi
  taskId:string
  runId:string
  label?:string
  selected?:string
  onOpenDecision?:(id:string)=>void
  inspect:(id:string, button:HTMLButtonElement)=>void
}

type Position={id:string;query:string;only:boolean}
type Resume={position?:Position;remember:(next:Position)=>void}

export function RunMapButton(props:Props) {
  const [saved,save]=useState<{api:ResourcesApi;task:string;run:string;position:Position}>()
  const position=saved?.api===props.api&&saved.task===props.taskId&&saved.run===props.runId?saved.position:undefined
  const trigger = useRef<HTMLButtonElement>(null)
  const [open,setOpen] = useState(false)
  function close(id?:string) {
    if(!id)save(undefined)
    setOpen(false)
    trigger.current?.focus({preventScroll:true})
    if (id && trigger.current) props.inspect(id,trigger.current)
  }
  return <>
    <button type="button" className="task-quiet-button" ref={trigger} aria-haspopup="dialog"
      onClick={()=>setOpen(true)}>{props.label??'依赖全图'}</button>
    {open && <MapDialog {...props} position={position}
      remember={position=>save({api:props.api,task:props.taskId,run:props.runId,position})} key={JSON.stringify([props.taskId,props.runId])} close={close}/>}
  </>
}

function MapDialog({api,taskId,runId,selected,close,onOpenDecision,position,remember}:Props & Resume & {close:(id?:string)=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [request,refresh] = useState(0)
  const initial = useRef(position?.id??selected)
  const [result,setResult] = useState<{api:ResourcesApi; notice?:string; graph?:RunLayout; map?:RunMap; first?:number; original?:string}>()
  const current = result?.api===api ? result : undefined
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    setResult(undefined)
    void (async()=>{
      const {data}=await api.runTrace({run_id:runId,map:'full',...(initial.current&&{node_run_id:initial.current})},controller.signal)
      if (controller.signal.aborted) return
      if (data.run_id!==runId || data.task_id!==taskId || !data.map || data.map.steps.length!==data.total)
        throw Error('wrong source')
      if(data.total===0 && !data.map.partial && !data.map.edges.length){
        setResult({api,notice:'此运行尚无步骤记录。步骤生成后可刷新快照。'})
        return
      }
      const graph=arrangeRun(data.map)
      const id=initial.current
      const exact=id&&graph.nodes.find(n=>n.data.id===id)
      const first=exact?exact.number:data.step
      if(!graph.nodes[first-1]||id&&!exact&&(data.selected!==id||data.current!==graph.nodes[first-1]!.data.id))
        throw Error('unknown step')
      setResult({api,graph,map:data.map,first,original:exact?undefined:id})
    })().catch(error=>{
      if(controller.signal.aborted)return
      const code=error instanceof ApiError?error.code:undefined
      const notice=code==='RANGE_TOO_LARGE'?'记录数量超出全图读取范围。请关闭全图，按步骤查阅执行记录。'
        : code==='NOT_FOUND'?'未找到可查看的运行或步骤。请返回任务核对所选运行。'
        : '无法确认此运行的完整步骤。请刷新快照或关闭后查看步骤记录。'
      setResult({api,notice})
    })
    return ()=>controller.abort()
  },[api,taskId,runId,request])
  return <dialog ref={dialog} className="orc-map" data-notice={current?.notice?true:undefined} aria-label="执行流程 · 全图"
    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close()}}}
    onCancel={e=>{e.preventDefault();close()}}>
    <style>{mapStyles}</style>
    <div className="om-title"><strong>执行流程 · 全图</strong>
      <button type="button" onClick={()=>refresh(x=>x+1)}>刷新快照</button>
      <button type="button" aria-label="关闭全图" onClick={()=>close()}>×</button>
    </div>
    {!current?<p role="status">正在读取运行依赖…</p>:current.graph && current.map && current.first
      ? <Diagram original={current.original} position={position?.id===current.graph.nodes[current.first-1]?.data.id?position:undefined} remember={remember} api={api} taskId={taskId} runId={runId} onOpenDecision={onOpenDecision && (id=>{close();onOpenDecision(id)})} graph={current.graph} map={current.map} first={current.first} detail={close}/>
      : <p role="alert">{current.notice}</p>}
  </dialog>
}

type DecisionProps = Pick<Props,'api'|'runId'|'taskId'|'onOpenDecision'>
function DecisionRecord({api,taskId,runId,onOpenDecision,id}:{id:string}&DecisionProps) {
  const [record,setRecord]=useState<{ids:string[];summary:string}>()
  useEffect(()=>{
    const ac=new AbortController()
    void api.runTrace({run_id:runId,node_run_id:id},ac.signal).then(({data})=>{
      const row=data.items.find(n=>n.node_run_id===id && n.run_id===runId)
      if(data.run_id!==runId||data.task_id!==taskId||data.selected!==id||!row||!data.transfer?.via)throw Error()
      const t=data.transfer
      if(!ac.signal.aborted)setRecord({ids:row.active_decision_ids,summary:
        (t.resolution==='approved'?'用户已批准':t.resolution==='rejected'?'用户已拒绝':'曾转交用户，当前待办以审批中心为准')+'　'+(t.summary??'')})
    }).catch(()=>{if(!ac.signal.aborted)setRecord({ids:[],summary:'无法核对最新审批，请刷新快照。'})})
    return ()=>ac.abort()
  },[api,taskId,runId,id])
  return <div role="status" className="om-route">{record?.summary??'正在核对决定…'}
    {record?.ids.map((key,i)=>onOpenDecision && <button key={key} type="button" onClick={()=>onOpenDecision(key)}>查看待处理审批 {i+1}</button>)}
  </div>
}

function Neighbors({title,ids,graph,select,compact}:{title:string;ids:number[];graph:RunLayout;select:(id:number)=>void;compact:boolean}){
  const [start,move]=useState(0)
  const size=compact?2:4
  const first=Math.floor(start/size)*size
  return <section className="om-links" aria-label={title}>
    <b>{title} · {ids.length}</b>
    <div>{ids.slice(first,first+size).map(id=>{
      const n=graph.nodes[id-1]!, number=String(id).padStart(2,'0')
      const name=stepName(n.data)
      return <button type="button" key={id} title={number+' '+name+' · '+n.data.actor} onClick={()=>select(id)}>
        <span>{number}</span><span>{name}</span><strong>{n.data.actor}</strong> ›
      </button>
    })}</div>
    {ids.length>size&&<footer>
      <button type="button" aria-label={title+'上一组'} disabled={!first} onClick={()=>move(first-size)}>‹</button>
      <span>{1+first/size} / {Math.ceil(ids.length/size)}</span>
      <button type="button" aria-label={title+'下一组'} disabled={first+size>=ids.length} onClick={()=>move(first+size)}>›</button>
    </footer>}
  </section>
}

function Diagram({graph,map,first,original,detail,position,remember,...source}:DecisionProps & Resume & {graph:RunLayout;map:RunMap;first:number;original?:string;detail:(id:string)=>void}) {
  const [history,setHistory]=useState([first])
  const number=history[history.length-1]!
  const [q,search]=useState(position?.query??'')
  const [only,filter]=useState(!!position?.only)
  const [scale,zoom]=useState<number>()
  const [evidence,showEvidence]=useState<'basis'|'decision'>()
  const {nodes,width,height,layers}=graph
  const active=nodes[number-1]!, item=active.data
  const area=useRef<HTMLDivElement>(null)
  const [size,resize]=useState({w:900,h:360})
  const [offset,scroll]=useState({x:0,y:0})
  const drag=useRef<{x:number;y:number}|null>(null)
  const revisions=useMemo(()=>nodes.filter(wasReworked),[nodes])
  const restricted=only&&revisions.length>0
  const pool=restricted?revisions:nodes
  const hits=useMemo(()=>mapMatches(pool,q),[pool,q])
  const matched=useMemo(()=>new Set(hits),[hits])
  function inspectVersion(id:string) {
    remember({id:item.id,query:q,only:restricted})
    detail(id)
  }
  const decisions=useMemo(()=>nodes.filter(n=>n.data.transfer?.via || n.data.actor==='用户'),[nodes])
  const transfers=decisions.filter(n=>n.data.transfer?.via)
  const via=item.transfer?.via
  const laneHeight=via?56:0
  const fit=Math.min(1.3,(size.w-2)/width,(size.h-laneHeight-2)/height)
  const ratio=scale===0 ? Math.max(.1,fit) : scale??(fit<.68||size.w<600?Math.max(1,fit):fit)
  const left=Math.max(0,(size.w-width*ratio)/2), top=laneHeight+Math.max(0,(size.h-laneHeight-height*ratio)/2)
  useLayoutEffect(()=>{
    const el=area.current!
    const update=()=>resize({w:el.clientWidth,h:el.clientHeight})
    update()
    if(typeof ResizeObserver==='undefined')return
    const obs=new ResizeObserver(update)
    obs.observe(el)
    return ()=>obs.disconnect()
  },[])
  useLayoutEffect(()=>{
    const el=area.current!
    el.scrollLeft=active.x*ratio-size.w/2
    el.scrollTop=active.y*ratio-size.h/2
    scroll({x:el.scrollLeft,y:el.scrollTop})
  },[active,ratio,size])
  function select(id:number) {
    showEvidence(undefined)
    setHistory(h=>h.includes(id)?h.slice(0,h.indexOf(id)+1):[...h.slice(-99),id])
    if(id===number) area.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function cycle(list:DiagramNode[],step:number) {
    if(!list.length)return
    const index=list.indexOf(active)
    select(list[((index<0 && step<0?0:index)+list.length+step)%list.length]!.number)
  }
  const startX=(offset.x-left)/ratio-100,endX=startX+size.w/ratio+200
  const startY=(offset.y-top)/ratio-70,endY=startY+size.h/ratio+140
  const nearby=new Set([...active.before,...active.after])
  const transfer=item.transfer
  const unconfirmed=!!via && !transfer?.resolution
  const anchor=active.x*ratio+left-offset.x
  const dock=Math.max(4,Math.min(size.w-198,anchor-48))
  const label=(n:DiagramNode)=>String(n.number).padStart(2,'0')
  const selectedStep=useRef<HTMLButtonElement>(null)
  function follow(id:number) {
    select(id)
    selectedStep.current?.focus({preventScroll:true})
  }
  function adjacent(title:string,ids:number[]) {
    return ids.length?<Neighbors key={title+number} graph={graph} title={title} ids={ids} select={follow} compact={size.w<700}/>:
      <section><b>{title} · 0</b><div><small>{map.partial?'未记录':title==='直接前置'?'起始步骤':'终点步骤'}</small></div></section>
  }
  return <>
    <div className="om-tools">
      <strong>{nodes.length} 步　/　{map.edges.length} 条依赖{!map.partial && '　/　最长 '+layers.length+' 步'}</strong>
      <input type="search" aria-label="全图搜索" placeholder="编号、区间 1–50、步骤或角色" value={q} maxLength={100}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();cycle(hits,e.shiftKey?-1:1)}}}/>
      <button type="button" disabled={!hits.length} onClick={()=>cycle(hits,-1)} aria-label="上一匹配">←</button>
      <span role="status">{hits.length?(hits.includes(active)?(hits.indexOf(active)+1)+' / ':'共 ')+hits.length:'无匹配'}</span>
      <button type="button" disabled={!hits.length} onClick={()=>cycle(hits,1)} aria-label="下一匹配">→</button>
    </div>
    {original&&<div className="om-controls">
      <span role="status">第 {first} 步已返工。全图显示该次运行的最新版本。</span>
      <button type="button" onClick={()=>detail(original)}>查看原执行</button>
    </div>}
    {map.partial && <b role="status">依赖记录不完整，仅画已确认的连线。</b>}
    <div className="om-controls">
      {!!revisions.length && <button className="om-rework" type="button" aria-pressed={restricted}
        onClick={()=>{
          if(!restricted){
            const found=mapMatches(revisions,q)
            if(found.length&&!found.includes(active))select(found[0]!.number)
          }
          filter(!restricted)
        }}>仅返工 · {revisions.length}</button>}
      {decisions.length>0 && <button type="button" onClick={()=>cycle(decisions,1)}>定位决策 · {decisions.length}</button>}
      {nodes.length>60 && <select aria-label="定位区间" value={Math.floor((number-1)/50)} onChange={e=>select(Number(e.target.value)*50+1)}>
        {Array.from({length:Math.ceil(nodes.length/50)},(_,i)=><option value={i} key={i}>{i*50+1}–{Math.min(i*50+50,nodes.length)} 步</option>)}
      </select>}
      <small>{restricted?'只匹配返工步骤，保留上下游连线':'黑色完成 · 黄色选中 · 红线直接依赖 · 虚线返工'}
          {unconfirmed && ' · 点线表示未查到用户决定'}</small>
      <div className="om-zoom"><button type="button" disabled={ratio<=.55} onClick={()=>zoom(Math.max(.55,ratio-.2))} aria-label="缩小">−</button>
      <button type="button" onClick={()=>{zoom(scale===0?undefined:0);select(number)}}>{scale===0?'恢复阅读':'适应画布'}</button>
      <button type="button" disabled={ratio>=2} onClick={()=>zoom(Math.min(2,ratio+.2))} aria-label="放大">＋</button></div>
    </div>
    {transfers.length>0 && <div className="om-transfers" aria-label="已记录的审批转交">
      {transfers.slice(0,6).map(n=><button key={n.number} type="button" aria-pressed={n===active}
        onClick={()=>select(n.number)}>第 {n.number} 步 → {n.data.transfer?.via==='brain'?'主脑':n.data.transfer?.via==='host'?'宿主':'审核策略'} → 用户</button>)}
      {transfers.length>6 && <button type="button" onClick={()=>cycle(transfers,1)}>逐项查看 · 共 {transfers.length} 项</button>}
    </div>}
    <div className="om-stage" ref={area} onScroll={e=>scroll({x:e.currentTarget.scrollLeft,y:e.currentTarget.scrollTop})}
      onPointerDown={e=>{
        if(e.pointerType!=='mouse'||e.button!==0||(e.target as Element).closest('button'))return
        const el=e.currentTarget
        drag.current={x:e.clientX+el.scrollLeft,y:e.clientY+el.scrollTop}
        el.setPointerCapture(e.pointerId)
      }} onLostPointerCapture={()=>{drag.current=null}} onPointerMove={e=>{
        if(drag.current && e.currentTarget.hasPointerCapture(e.pointerId)){
          e.currentTarget.scrollLeft=drag.current.x-e.clientX
          e.currentTarget.scrollTop=drag.current.y-e.clientY
        }
      }}>
      <div style={{position:'relative',width:width*ratio,height:height*ratio,marginLeft:left,marginTop:top}}>
        <svg aria-hidden="true" style={{position:'absolute',left:offset.x-left,top:offset.y-top,pointerEvents:'none'}} width={size.w} height={size.h}>
          {via && <path d={`M${anchor} ${(active.y-7)*ratio+top-offset.y} h${-31*ratio} V47 H${dock+43} v-10 m-4 5 l4 -5 4 5`} fill="none" stroke="#bd381b" strokeWidth="2"/>}
          {via && <path d={`M${dock+86} 21h24 m-5 -4l5 4 -5 4`} fill="none" stroke="#bd381b" strokeWidth="2"
            strokeDasharray={unconfirmed?'2 3':undefined}/>}
          <g transform={'translate('+(left-offset.x)+' '+(top-offset.y)+') scale('+ratio+')'}>
            {map.edges.map(([from,to])=>{
              const a=nodes[from-1]!,b=nodes[to-1]!
              const long=b.layer>a.layer+1
              if(a.x>endX||b.x<startX||(!long&&(Math.min(a.y,b.y)>endY||Math.max(a.y,b.y)<startY)))return null
              const x=a.x+23,y=a.y-7,z=b.x-23,t=b.y-7,hot=from===number||to===number
              // Route long spans through the outer gutter instead of through unrelated steps.
              const lane=10+((from+to)%5)*4
              const rail=y+t>height ? height-lane : lane
              const path=long
                ? `M${x} ${y} h19 V${rail} H${z-19} V${t} H${z}`
                : `M${x} ${y} C${x+22} ${y}, ${z-22} ${t}, ${z} ${t}`
              return <path key={from+'-'+to} d={path+' m-5 -4 l5 4 -5 4'}
                fill="none" stroke={hot?'#cb351c':'#b5b5b6'} strokeWidth={hot?2.5:1.3}
                strokeDasharray={b.data.revision?'5 3':undefined}/>
            })}
          </g>
        </svg>
        {via && <div className="om-gates" style={{top:offset.y-top+5,left:dock+offset.x-left}}>
          <button type="button" aria-expanded={evidence==='basis'} onClick={()=>showEvidence(evidence==='basis'?undefined:'basis')}>{via==='brain'?'主脑':via==='host'?'宿主':'审核策略'} · 依据</button>
          <button type="button" aria-expanded={evidence==='decision'} onClick={()=>showEvidence(evidence==='decision'?undefined:'decision')}>用户 · {transfer?.resolution==='approved'?'批准':transfer?.resolution==='rejected'?'拒绝':'核对'}</button>
        </div>}
        {nodes.map(n=>{
          if(n.x<startX||n.x>endX||n.y<startY||n.y>endY)return null
          const d=n.data, prefix=d.revision?'返工 · ':d.reworked?'曾返工 · ':''
          const name=label(n)+' '+stepName(d)+' · '+d.actor+' · '+operatorStatus(d.status)+(wasReworked(n)?' · 有返工记录':'')
          return <button type="button" key={n.number} className="om-node" aria-label={name} title={name}
            aria-pressed={n===active} data-match={restricted&&matched.has(n)} data-linked={nearby.has(n.number)} data-done={d.status==='done'}
            style={{left:n.x*ratio,top:n.y*ratio,transform:'translate(-50%,-50%) scale('+ratio+')'}}
            onClick={()=>select(n.number)}><b>{label(n)}</b><span>{!graph.spacious&&d.actor==='用户'?'用户':prefix+stepName(d)}</span>
            {graph.spacious&&<em>{d.actor}</em>}</button>
        })}
      </div>
    </div>
    {via && evidence==='basis' && <div className="om-route"><p>{transfer?.summary}　{transfer?.basis}　{transfer?.at}</p></div>}
    {via && evidence==='decision' && <DecisionRecord key={item.id} {...source} id={item.id}/>}
    {transfer?.kind==='unverified' && <small>审核记录无法核验，未绘制审批路径。</small>}
    <div className="om-detail">
      {adjacent('直接前置',active.before)}
      <section aria-live="polite">
        <button ref={selectedStep} className="om-inspect" type="button" onClick={()=>inspectVersion(item.id)}>查看步骤详情 ↗
          <strong>{label(active)} · {stepName(item)}</strong>
          {item.actor}　{operatorStatus(item.status)}{item.revision?' · 返工':item.reworked?' · 曾返工':''}{item.attempt>1?' · 第 '+item.attempt+' 次':''}</button>
        {item.priorId && <button type="button" onClick={()=>inspectVersion(item.priorId!)}>{item.revision?'查看上一版':'查看上次执行'}</button>}
        {history.length>1 && <button type="button" onClick={()=>{setHistory(h=>h.slice(0,-1));showEvidence(undefined)}}>← 上一步</button>}
      </section>
      {adjacent('交接去向',active.after)}
    </div>
  </>
}
