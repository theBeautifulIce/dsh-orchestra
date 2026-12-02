import { useEffect,useState } from 'react'
import { centerClient } from '../dsh-task-center-api.ts'
import type { LegacyArchiveDetail,LegacyArchiveItem,LegacyArchiveItems,LegacyArchiveKind,LegacyArchiveSource,LegacyArchiveSources } from '../../core/local-task-center.ts'
const label:Record<string,string>={UNSTARTED_PLAN:'未启动计划',OPEN_WORKFLOW_DRAFT:'未发布流程草稿',SOURCE_UNAUTHORIZED:'来源授权待恢复',WORKFLOW_DUPLICATE:'等价发布版本已去重',WORKFLOW_ID_COLLISION:'流程身份冲突（未导入）',WORKFLOW_DEPENDENCY_ARCHIVED:'依赖冲突流程（未导入）',WORKFLOW_SETTINGS_ARCHIVED:'流程设置保留在原账本'}
/** Optional history, never an execution entry. No automatic reads on ordinary
 * task-center refresh, and no old approval or credential is transferable. */
export function LegacyArchive({onClose,backLabel='返回全部任务'}:{onClose:()=>void;backLabel?:string}){
 const [source,setSource]=useState<LegacyArchiveSource>(),[kind,setKind]=useState<LegacyArchiveKind>('plan'),[item,setItem]=useState<LegacyArchiveItem>(),[offset,setOffset]=useState(0),[list,setList]=useState<LegacyArchiveSources>(),[entries,setEntries]=useState<LegacyArchiveItems>(),[detail,setDetail]=useState<LegacyArchiveDetail>(),[error,setError]=useState(''),[pending,setPending]=useState(true),[retry,setRetry]=useState(0)
 useEffect(()=>{const abort=new AbortController();let live=true;setPending(true);setError('');setList(undefined);setEntries(undefined);setDetail(undefined)
  const path='/v1/local-task-center/legacy-archive',client=centerClient(source?.origin.ledger_id)
  const load=async()=>{
   if(!source){const r=await client.get<LegacyArchiveSources>(path,{offset:String(offset)},abort.signal);if(live)setList(r.data)}
   else if(item){const r=await client.get<LegacyArchiveDetail>(path,{kind,id:item.id,version:item.version},abort.signal);if(live)setDetail(r.data)}
   else{const r=await client.get<LegacyArchiveItems>(path,{kind,offset:String(offset)},abort.signal);if(live)setEntries(r.data)}
  }
  void load().catch(e=>{if(live)setError(e instanceof Error?e.message:'历史记录读取失败')}).finally(()=>{if(live)setPending(false)})
  return()=>{live=false;abort.abort()}
 },[source,kind,item,offset,retry])
 const clear=()=>{setList(undefined);setEntries(undefined);setDetail(undefined);setError('');setPending(true)}
 const next=list?.next_offset??entries?.next_offset
 return <section className="local-center"><div className="local-center-tools"><button className="center-action" type="button" onClick={onClose}>{backLabel}</button>{source&&<button className="center-action" type="button" onClick={()=>{clear();if(item)setItem(undefined);else{setSource(undefined);setOffset(0)}}}>{item?'返回记录列表':'返回迁移来源'}</button>}</div>
 <h2>历史迁移记录（只读）</h2><p>原账本和备份保留，不启动旧计划，不继承旧批准。需要续办时，将原始需求作为参考，在任意获授权会话重新交办并确认新计划。冲突流程请核对原定义后以新身份发布。</p>
 {source&&!item&&<label>记录类型 <select value={kind} onChange={e=>{clear();setKind(e.target.value as LegacyArchiveKind);setOffset(0)}}><option value="plan">未启动计划</option><option value="draft">未发布流程草稿</option><option value="publication">历史发布版本</option></select></label>}
 {pending?<p role="status">正在读取获授权的历史记录…</p>:error?<p role="alert" data-orchestra-motion="notice">{error} <button className="center-action" type="button" onClick={()=>{clear();setRetry(n=>n+1)}}>重试</button></p>:null}
 {list && offset === 0 && list.next_offset === null && list.items.length === 0 && list.unavailable === 0 &&
   <p role="status">没有可查看的历史迁移记录。</p>}
 {list&&<>{list.unavailable>0&&<p>{list.unavailable} 个历史账本当前无法确认访问权限；文件仍保留，恢复授权后可查看，不影响新任务。</p>}{list.items.map(s=><div className="local-center-approval" data-orchestra-motion="block" key={s.origin.ledger_id}><div><strong>{s.origin.workspace_id} · {s.origin.session_id}</strong><small>{s.notices.map(n=>`${label[n.code]??n.code} ${n.count}`).join('；')}</small></div><button className="center-action" type="button" onClick={()=>{clear();setSource(s);setKind(s.notices.some(n=>n.code==='UNSTARTED_PLAN')?'plan':s.notices.some(n=>n.code==='OPEN_WORKFLOW_DRAFT')?'draft':'publication');setItem(undefined);setOffset(0)}}>查看</button></div>)}</>}
 {entries&&<>{entries.items.length===0&&<p>此类记录为空。</p>}{entries.items.map(e=><div className="local-center-approval" data-orchestra-motion="block" key={JSON.stringify([e.id,e.version])}><div><strong>{e.title}</strong><small>{e.id}{e.version?` · ${e.version}`:''} · {e.created_at}</small></div><button className="center-action" type="button" onClick={()=>{clear();setItem(e)}}>查看原内容</button></div>)}</>}
 {detail&&<><h3>{detail.title}</h3><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxWidth:'100%',userSelect:'text'}}>{detail.content}</pre></>}
 {!item&&(offset>0||next!==undefined&&next!==null)&&<div className="local-center-paging">{offset>0&&<button className="center-action" type="button" disabled={pending} onClick={()=>{clear();setOffset(Math.max(0,offset-20))}}>上一页</button>}{next!==undefined&&next!==null&&<button className="center-action" type="button" disabled={pending} onClick={()=>{clear();setOffset(next)}}>下一页</button>}</div>}
 </section>
}
