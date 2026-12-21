import { FONT_PX } from './tokens.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { operatorStatus } from '../../core/operator-language.ts'
import type { ResourcesApi } from '../api/resources.ts'
import { ActivityExplorer } from './activity-explorer.tsx'
import { arrangeRun, mapMatches, type DiagramNode } from './run-map-layout.ts'

type Scope = { api:ResourcesApi; taskId:string; runId:string }
type Props = Scope & {
  current:boolean
  inspect:(id:string)=>void
  model?:(id:string,trigger:HTMLButtonElement)=>void
}
type Mode = '回看过程' | '调整模型'

export function RunReview(props:Props) {
  const [open, setOpen] = useState<(Scope & { mode:Mode; trigger:HTMLButtonElement })>()
  const dialog = useRef<HTMLDialogElement>(null)
  const active = open?.api===props.api && open.taskId===props.taskId && open.runId===props.runId ? open : undefined
  function close() {
    dialog.current?.close()
    setOpen(undefined)
    active?.trigger.focus({preventScroll:true})
  }
  useLayoutEffect(()=>{
    if (!active) {
      if (open) setOpen(undefined)
      return
    }
    const el = dialog.current!
    el.showModal()
    return ()=>el.close()
  },[active,open])
  return <>
    {(['回看过程','调整模型'] as const).map(mode=><button type="button" key={mode} aria-haspopup="dialog"
      onClick={e=>setOpen({api:props.api,taskId:props.taskId,runId:props.runId,mode,trigger:e.currentTarget})}>{mode}</button>)}
    {active && <dialog ref={dialog} className="orc-review" aria-label={active.mode}
      onCancel={e=>{e.preventDefault();close()}}
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close()}}}>
      <style>{styles}</style>
      <div className="orr-head">
        <strong>{active.mode}　·　{props.current?'当前运行':'历史运行'}</strong>
        <button type="button" onClick={close}>关闭</button>
      </div>
      {active.mode==='回看过程'?<>
        <p>只读回看 · 按时间查找已记录的事件。打开步骤将显示该次运行的步骤详情。</p>
        <ActivityExplorer api={props.api} taskId={props.taskId} runId={props.runId} reloadVersion={0} stepsOnly
          onOpen={(task,_,run,action)=>{
            if(task===props.taskId&&run===props.runId&&action?.node_run_id){
              close()
              props.inspect(action.node_run_id)
            }
          }}/>
      </>:<Models {...props} go={(id,change)=>{
        close()
        if (change && props.model && props.current) props.model(id,active.trigger)
        else props.inspect(id)
      }}/>}
    </dialog>}
  </>
}

function Models({ api, taskId, runId, current, model, go }:Props & { go:(id:string,edit:boolean)=>void }) {
  const [data, setData] = useState<DiagramNode[] | 'failed'>()
  const [query, search] = useState('')
  const [queued, onlyQueued] = useState(false)
  const [page, move] = useState(1)
  const [version, refresh] = useState(0)
  useEffect(()=>{
    const abort = new AbortController()
    void api.runTrace({run_id:runId,map:'models'},abort.signal).then(({data})=>{
      if(abort.signal.aborted)return
      if(data.task_id!==taskId || data.run_id!==runId || !data.map || data.total!==data.map.steps.length)
        throw Error()
      setData(arrangeRun(data.map).nodes)
    }).catch(()=>{if(!abort.signal.aborted)setData('failed')})
    return ()=>abort.abort()
  },[api,taskId,runId,version])
  if(!data)return <p role="status">正在核对步骤和派发状态…</p>
  const reload = <button className="ops-button" type="button" onClick={()=>{
    move(1);setData(undefined);refresh(n=>n+1)
  }}>刷新步骤</button>
  if(data==='failed')return <p role="alert">无法确认此运行的步骤。{reload}</p>
  const canCheck = ({data:s}:DiagramNode)=>s.agent===true && s.status==='queued'
  const waiting = data.filter(canCheck)
  const choices = mapMatches(queued?waiting:data,query)
  const pages = Math.ceil(choices.length/5)
  return <>
    <div className="orr-tools">
      <strong>{!current?'历史运行，仅可查看':!model?'当前入口仅可查看':waiting.length+' 个待派发步骤可核对'}</strong>
      {reload}
    </div>
    <p>{current&&model?'仅调整单个步骤的本次派发。核对备选模型并确认后生效，已领取的步骤无法更改。':'仅展示已记录的选择与调用。步骤详情可查看当时的模型回执。'}</p>
    <div className="orr-tools">
      <input type="search" className="ops-field" aria-label="查找模型步骤" placeholder="步骤号、名称或执行角色"
        value={query} onChange={e=>{move(1);search(e.target.value)}}/>
      <label><input type="checkbox" checked={queued} onChange={e=>{move(1);onlyQueued(e.target.checked)}}/>仅待派发（{waiting.length}）</label>
    </div>
    {!choices.length && <p role="status">未找到符合条件的步骤。</p>}
    {choices.slice((page-1)*5,page*5).map(node=>{
      const {data:s, number} = node
      const check = !!model && current && canCheck(node)
      const reason = s.agent===undefined?'缺少步骤类型':!s.agent?'流程控制步骤':s.status!=='queued'?
        operatorStatus(s.status)+' · 已锁定':check?'待核对备选模型':'只读'
      return <div className="orr-item" key={s.id}>
        <div><b>第 {number} 步　{s.title}</b><p>{s.actor}　·　{reason}</p>{s.model&&<small>{s.model}</small>}</div>
        <button type="button" className="ops-button" onClick={()=>go(s.id,check)}>{check?'核对模型':'查看步骤'}</button>
      </div>
    })}
    {pages>1 && <div className="orr-tools">
      <button type="button" className="ops-button" disabled={page===1} onClick={()=>move(page-1)}>上一页</button>
      第 {page} / {pages} 页
      <button type="button" className="ops-button" disabled={page===pages} onClick={()=>move(page+1)}>下一页</button>
    </div>}
  </>
}

const styles=`
dialog.orc-review{box-sizing:border-box;padding:0 20px 20px;margin:auto;border:0;overflow:auto;overscroll-behavior:contain;
 width:min(96vw,1080px);max-width:98vw;max-height:92dvh;background:var(--orchestra-surface,#fff);
 color:var(--orchestra-ink,#18181b);font:${FONT_PX.body}px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
.orc-review::backdrop{background:#10101470;backdrop-filter:blur(3px)}
.orc-review .orr-head,.orc-review .orr-tools,.orc-review .orr-item{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.orc-review .orr-head{position:sticky;top:0;z-index:3;background:#1d1d20;color:white;margin:0 -20px 14px;padding:10px 20px}
.orr-head strong{border-left:5px solid #ffed00;padding-left:9px;font-size:16px}
.orc-review .orr-head button{cursor:pointer;color:inherit;background:none;border:1px solid #aaa;padding:7px 12px;font:inherit}
.orr-tools input[type=search]{flex:1 1 220px;min-width:0;max-width:520px}
.orc-review p{margin:6px 0 12px;color:var(--orchestra-inkMuted,#555)}
.orr-item{border-top:1px solid var(--orchestra-line,#ddd);padding:10px 0}
.orr-item>div{min-width:0;flex:1 1 260px}
.orr-item p{margin:3px 0 0}
.orr-tools{margin:12px 0}
.orc-review :focus{scroll-margin-block:90px 12px}
@media(max-width:550px){dialog.orc-review{padding-inline:12px}.orc-review .orr-head{margin-inline:-12px;padding-inline:12px}}
`
