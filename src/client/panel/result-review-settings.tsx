import { useSettingsEdit, useEditRevision } from './settings-drafts.tsx'
import { useEffect, useState } from 'react'
import type { ResultReviewState } from '../../service/result-review-settings.ts'
import { ApiError, type ApiClient } from '../api/client.ts'
import { postWithOperationReceipt } from '../api/commands.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton } from './shell.tsx'

const path = '/v1/settings/result-review'
const modes = [
  ['standard','标准复核','检查榜单编号、脚注、同一编号的统计冲突，以及明确要求的出处。'],
  ['sources','加查来源','在标准复核基础上，要求新闻、调研等报告标明来源或链接。不会自动核实外部事实。'],
  ['off','关闭内容复核','保留任务原有的交付验收、审批和证据核验。'],
] as const
type Mode = ResultReviewState['mode']
type Command = {operation_id:string;expected_revision:number;mode:Mode}

export function ResultReviewSettings({ client,reloadVersion=0,onSnapshot }:{
  client:ApiClient;reloadVersion?:number;onSnapshot?:(seq:number)=>void
}) {
  const [state,setState] = useState<ResultReviewState>()
  const [draft,setDraft] = useState<Mode>('standard')
  const [busy,setBusy] = useState(false)
  const [pending,setPending] = useState<Command>()
  const [notice,setNotice] = useState('')
  const [reload,setReload] = useState(0)
  const dirty = Boolean(state && draft !== state.mode)
  useSettingsEdit('成果复核', dirty, busy, pending)
  const refresh = useEditRevision(client, reload, dirty || !!pending, state?.revision)
  const [conflict, setConflict] = useState(false)
  const [reading, setReading] = useState(true)
  useEffect(()=>{
    let active = true
    setReading(true)
    void client.get<ResultReviewState>(path).then(({data,as_of_seq})=>{
      if (!active) return
      const action = refresh(data.revision)
      setReading(false)
      setConflict(action === 'conflict')
      if (action === 'conflict') setNotice('成果复核设置已在其他位置修改。已保留当前选择，请重新读取后核对。')
      if (action === 'replace') {
        setState(data)
        setDraft(data.mode)
      }
      onSnapshot?.(as_of_seq)
    }).catch(()=>{ if(active) setNotice('暂时无法读取成果复核设置。') })
    return ()=>{ active=false }
  },[client,reload,reloadVersion,onSnapshot])
  async function save() {
    if (!state || busy || (!pending && (reading || conflict))) return
    const command = pending ?? {operation_id:newOperationId(),expected_revision:state.revision,mode:draft}
    setBusy(true)
    try {
      await postWithOperationReceipt(client,path,'result_review.save',command)
      setNotice('已保存，后续新提交的正文按此设置检查。')
      setPending(undefined)
      setReload(n=>n+1)
    } catch (err) {
      setPending(err instanceof ApiError && err.code==='OPERATION_OUTCOME_UNKNOWN' ? command : undefined)
      setNotice(err instanceof Error ? err.message : '暂时无法确认保存结果。')
    } finally { setBusy(false) }
  }
  return <section className="ops-surface planning-timeouts" aria-labelledby="result-review-title">
    <header className="ops-surface-head"><h2 id="result-review-title" className="ops-settings-anchor" tabIndex={-1}>成果复核</h2></header>
    <form className="planning-timeouts-form" onSubmit={event=>{event.preventDefault();void save()}}>
      <p className="planning-timeouts-intro">登记正文和文本报告前检查内容。发现问题时请执行角色修正本项，已登记的原件保持不变。</p>
      {state && <fieldset disabled={reading || conflict || busy || Boolean(pending)} style={{border:0,padding:0,margin:0,minWidth:0,display:'grid',gap:8}}>
        <legend style={{paddingBottom:8,fontWeight:600}}>检查范围</legend>
        {modes.map(([id,label,detail])=><label key={id} style={{display:'flex',alignItems:'flex-start',gap:10,padding:'12px 14px',border:'1px solid',borderColor:draft===id?'currentColor':'transparent',borderRadius:6,cursor:'pointer'}}>
          <input type="radio" name="result-review" value={id} checked={id===draft} onChange={()=>{setDraft(id);setNotice('')}} />
          <span><strong>{label}</strong><span style={{display:'block',marginTop:4,lineHeight:1.6,fontSize:'0.92em'}}>{detail}</span></span>
        </label>)}
      </fieldset>}
      <div className="ops-actions">
        <PanelCommandButton className="ops-button ops-button--primary" type="submit" disabled={busy || !state || (!pending && (reading || conflict || state.mode===draft))}>
          {pending?'查询或重试':'保存复核设置'}
        </PanelCommandButton>
        <button className="ops-button ops-button--link" type="button" disabled={busy || Boolean(pending)} onClick={()=>{setNotice('');setReload(n=>n+1)}}>重新读取</button>
      </div>
      {notice && <p role="status" className="planning-timeouts-status">{notice}</p>}
    </form>
  </section>
}
