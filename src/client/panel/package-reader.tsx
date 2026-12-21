import { FileReviewBridge, type FileReview } from './file-review.ts'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { RunArtifact } from '../api/types.ts'
import { ArtifactContent, artifactContentKey, useArtifactRetention } from './artifact-content.tsx'
import { edition, readPackage, type Book } from './package-index.ts'
import { packageStyles } from './package-reader-styles.ts'

type Props={ api:ResourcesApi; task:string; run:string; review?:FileReview; file?:Pick<RunArtifact,'artifact_id'|'sha256'> }
type Bookmark={position:string;read:Set<string>}
// In-memory only. No file content, no approval or acceptance state.
const shelves=new WeakMap<ResourcesApi,Map<string,Bookmark>>()
function remember(api:ResourcesApi,key:string,value:Bookmark){
  const shelf=shelves.get(api)??new Map<string,Bookmark>()
  shelf.delete(key)
  shelf.set(key,value)
  if(shelf.size>24)shelf.delete(shelf.keys().next().value!)
  shelves.set(api,shelf)
}
export function PackageButton(props:Props){
  const [active,setActive]=useState<ResourcesApi>()
  const trigger=useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" className="ops-button" ref={trigger} aria-haspopup="dialog" onClick={()=>setActive(props.api)}>整包阅读</button>
    {active===props.api&&<Reader {...props} key={JSON.stringify([props.task,props.run,props.file?.artifact_id,props.file?.sha256])}
      close={()=>{setActive(undefined);requestAnimationFrame(()=>trigger.current?.focus())}}/>}
  </>
}

function Reader({api,task,run,file,close,review}:Props&{close:()=>void}){
  const bridge=useContext(FileReviewBridge)
  const [message,report]=useState('')
  const key=JSON.stringify([task,run])
  const dialog=useRef<HTMLDialogElement>(null)
  const afterPick=useRef(false)
  const [revision,retry]=useState(0)
  const [state,setState]=useState<{book:Book;mark:Bookmark;changed:boolean}|'error'>()
  const [acquired,setAcquired]=useState<string>()
  const [query,search]=useState('')
  const [showList,setShowList]=useState(false)
  const [pending,onlyPending]=useState(false)
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    setState(undefined);setAcquired(undefined)
    void readPackage(api,task,run,controller.signal).then(book=>{
      if(controller.signal.aborted)return
      const old=shelves.get(api)?.get(key)
      const read=new Set(book.files.filter(a=>!a.expired&&(a.retain_until==null||Date.parse(a.retain_until)>Date.now())&&old?.read.has(edition(a))).map(edition))
      const start=file?book.files.find(a=>a.artifact_id===file.artifact_id&&a.sha256===file.sha256):
        book.files.find(a=>old?.position===edition(a))
      const changed=!start&&!!(file||old?.position)
      const position=start??(changed?undefined:book.files[0])
      setState({book,mark:{read,position:position?edition(position):''},changed})
    }).catch(()=>{if(!controller.signal.aborted)setState('error')})
    return ()=>controller.abort()
  },[api,key,task,run,file?.artifact_id,file?.sha256,revision])
  const live=state&&state!=='error'?state:undefined
  const {book,mark}=live??{}
  const files=book?.files??[]
  const match=files.filter(a=>(!pending||!mark?.read.has(edition(a)))&&
    [a.title,a.file_name,a.sha256].some(s=>s?.toLowerCase().includes(query.trim().toLowerCase())||!query.trim()))
  const index=match.findIndex(a=>edition(a)===mark?.position)
  const current=match[index]
  useLayoutEffect(()=>{setAcquired(undefined);report('')},[current])
  const available=useArtifactRetention(current)==='available'
  const start=Math.floor(Math.max(index,0)/6)*6
  useLayoutEffect(()=>{
    if(!afterPick.current)return
    afterPick.current=false
    const el=dialog.current
    el?.querySelector('.pk-main')?.scrollTo?.(0,0)
    const heading=el?.querySelector<HTMLElement>('.pk-main h3')??el?.querySelector<HTMLElement>('.pk-bar button')
    heading?.focus({preventScroll:true})
    el?.querySelector<HTMLElement>('nav button[aria-pressed=true]')?.scrollIntoView?.({block:'nearest'})
  },[mark])
  function pick(item:RunArtifact|undefined,checked=false){
    if(!live||!item)return
    const read=new Set(live.mark.read)
    if(checked)read.add(edition(item))
    const next=checked&&pending?match[index+1]??match[index-1]:item
    const nextMark={read,position:next?edition(next):edition(item)}
    setState({...live,changed:false,mark:nextMark})
    remember(api,key,nextMark)
    setShowList(false)
    afterPick.current=true
  }
  const checks=book?.run.delivery_checks?.items.filter(c=>current&&c.artifact_id===current.artifact_id&&c.sha256===current.sha256)??[]
  return <dialog ref={dialog} className="pk-reader" aria-label="整包阅读" onCancel={e=>{e.stopPropagation();e.preventDefault();close()}}
    onKeyDown={e=>{
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close();return}
      if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
      if(index>=0&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();pick(match[index+(e.key==='ArrowRight'?1:-1)])}
    }}>
    <style>{packageStyles}</style>
    <div className="pk-bar"><strong>整包阅读</strong>
      {mark&&<span>本窗口已核对 {mark.read.size} / {files.length} 份</span>}
      <button type="button" onClick={close}>关闭</button>
    </div>
    {!state?<p role="status">正在核对运行和文件版本…</p>:state==='error'?<p role="alert">无法核对本次运行的完整清单，可能已换版。
      <button type="button" onClick={()=>retry(n=>n+1)}>重新读取</button></p>:<>
      <div className="pk-nav">
        <input type="search" value={query} placeholder="文件名、标题或校验值" aria-label="筛选交付原件"
          onChange={e=>{search(e.target.value);setShowList(true)}}/>
        <button type="button" className="pk-show" aria-expanded={showList} onClick={()=>setShowList(!showList)}>{showList?'收起清单':'选择文件'}</button>
        <label><input type="checkbox" checked={pending} onChange={e=>{onlyPending(e.target.checked);setShowList(true)}}/> 尚未核对</label>
        <button type="button" disabled={index<1} onClick={()=>pick(match[index-1])}>← 上一份</button>
        <span>{index<0?'—':index+1} / {match.length}</span>
        <button type="button" disabled={!match.length||index===match.length-1} onClick={()=>pick(match[index+1])}>下一份 →</button>
      </div>
      {state.changed&&<p role="status">原先的文件版本不在此清单，请重新选择。</p>}
      {!match.length?<p role="status">{!files.length?'这次运行尚未登记文件。':'没有符合筛选条件的文件。'}
        {(query||pending)&&<button onClick={()=>{search('');onlyPending(false)}}>清除筛选</button>}</p>:
        <div className="pk-layout">
          <nav data-visible={showList||!current} aria-label="本次运行登记的文件">
            {match.slice(start,start+6).map((a,i)=><button type="button" key={a.artifact_id} aria-pressed={a===current} onClick={()=>pick(a)}>
              <strong>{start+i+1}　{a.title||a.file_name||'未命名文件'}</strong>
              <small>{a.expired?'已过期':mark?.read.has(edition(a))?'已核对':'待核对'} · {a.sha256.slice(0,10)}</small>
            </button>)}
            {match.length>6&&<div className="pk-nav">
              <button type="button" disabled={!start} onClick={()=>pick(match[start-6])}>上组</button>
              <button type="button" disabled={start+6>=match.length} onClick={()=>pick(match[start+6])}>下组</button>
            </div>}
          </nav>
          <section className="pk-main">
            {!current?<p>请从清单中选择文件。</p>:<>
              <h3 tabIndex={-1}>{current.title||current.file_name||'未命名文件'}</h3>
              <p>{current.title&&current.file_name&&current.file_name+' · '}{new Date(current.created_at).toLocaleString('zh-CN',{hour12:false})}</p>
              <p>{checks.length===1&&checks[0]!.outcome==='passed'?'此版满足对应验收规则':'未确认此版通过验收'} · 阅读和核对均不提交签收。</p>
              <details><summary>核对版本</summary>SHA-256 · {current.sha256}</details>
              <ArtifactContent key={edition(current)} artifact={current} api={api} autoPreview
                onAcquired={v=>{if(v.key===artifactContentKey(current))setAcquired(edition(current))}}/>
              <button type="button" disabled={!available||acquired!==edition(current)||mark?.read.has(edition(current))}
                onClick={()=>pick(current,true)}>{mark?.read.has(edition(current))?'本窗口已核对':'标记本版已核对'}</button>
              {(review||bridge)&&current.source_node_run_id&&book?.run.status==='running'&&<button type="button" disabled={!available}
                onClick={()=>{
                  const take=review??bridge?.current
                  if(!take){report('办理入口尚未就绪，请刷新任务。');return}
                  const error=take(current)
                  if(error)report(error)
                  else close()
                }}>办理本版验收或返工</button>}
              {message&&<p role="alert">{message}</p>}
            </>}
          </section>
        </div>}
    </>}
  </dialog>
}
