import { useEffect, useMemo, useRef, useState } from 'react'
import { diagnosticLabels, diagnosticsPath, outcomeLabels, reasonLabels,
  type DiagnosticQuery, type DiagnosticReport, type DiagnosticRow } from '../../core/run-diagnostics.ts'
import { createApiClient } from '../api/client.ts'
import { createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'
import { THEMED_COLOR as color, FONT_PX } from './tokens.ts'

const flex = { display:'flex', alignItems:'center', flexWrap:'wrap', gap:'8px 12px' } as const
const spread = {...flex,justifyContent:'space-between'} as const
const grid = {display:'grid',gap:12,minWidth:0} as const
const groups = {execution:'任务与执行',inbox:'信箱与便条',supervision:'监督与恢复',management:'面板与管理'} as const
const fresh:DiagnosticQuery={days:1,trouble:false}
const timeFormat=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const duration=(ms:number)=>ms<1000?ms+' 毫秒':ms<60000?+(ms/1000).toFixed(2)+' 秒':Math.floor(ms/60000)+' 分 '+Math.round(ms%60000/1000)+' 秒'
const tint={ok:color.success,failed:color.danger,wait:color.warning,cancelled:color.inkMuted,info:color.inkMuted}
function describe(r:DiagnosticRow){
  return [
    r.reason&&reasonLabels[r.reason],r.detail&&reasonLabels[r.detail],
    r.completed!==null&&(r.kind==='inbox_read'?'可见消息 '+r.completed:r.kind==='scope'?'可用工具 '+r.completed:r.kind==='memory_write'?'写入条数 '+r.completed:'完成工具 '+r.completed),
    r.failed!==null&&'失败工具 '+r.failed,
    r.ms!==null&&((r.kind==='progress'?'观察窗口 ':r.amount>1?'最慢 ':'')+duration(r.ms)),
    r.nextMs!==null&&r.nextMs>0&&duration(r.nextMs)+' 后复查',
    r.step&&'步骤 '+r.step.slice(0,8),r.subject&&'关联 '+r.subject.slice(0,8),
  ].filter(Boolean).join(' · ')
}

export function RunDiagnostics(){
  const client=useMemo(()=>createApiClient(localPanelBase,createCenterFetcher('plugin-diagnostics')),[])
  const [view,setView]=useState<DiagnosticReport>()
  const [query,setQuery]=useState(fresh)
  const [filter,setFilter]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const [open,setOpen]=useState(false)
  const [back,setBack]=useState<DiagnosticQuery[]>([])
  const seq=useRef(0)
  async function load(q:DiagnosticQuery,action:'query'|'clear'|'set'='query',pages:DiagnosticQuery[]=[]){
    const id=++seq.current
    setBusy(true);setError('');setConfirm(false)
    try{
      const body=action==='query'?{action,query:q}:action==='set'?{action,enabled:!view?.enabled,revision:view?.revision}:{action,revision:view?.revision}
      const result=await client.post<DiagnosticReport>(diagnosticsPath,body)
      if(id!==seq.current)return
      setView(result.data);setQuery(q);setBack(pages)
      if(action!=='query')setFilter('')
    } catch {
      if(id===seq.current)setError('未能读取或保存诊断。请刷新后再试，任务可继续执行。')
    } finally {if(id===seq.current)setBusy(false)}
  }
  useEffect(()=>{void load(fresh);return ()=>{seq.current++}},[client])
  function change(fields:Partial<DiagnosticQuery>){
    void load({...query,before:undefined,...fields})
  }
  const stats=view?.counts
  const last=view?.rows.at(-1)
  return <section className="ops-surface" aria-labelledby="run-diagnostics-title" data-orchestra-motion="block">
    <header className="ops-surface-head" style={spread}>
      <h2 id="run-diagnostics-title" className="ops-settings-anchor" tabIndex={-1}>运行诊断</h2>
      <div style={flex}>
        {view&&<button type="button" className="ops-button" role="switch" aria-checked={view.enabled}
          aria-label="记录运行诊断" disabled={busy} onClick={()=>void load(fresh,'set')}>
          <span aria-hidden style={{color:view.enabled?color.success:color.inkMuted}}>● </span>{view.enabled?'记录中 · 关闭':'已关闭 · 开启'}</button>}
        <button type="button" className="ops-button" disabled={busy} onClick={()=>change({})}>刷新诊断</button>
      </div>
    </header>
    <div className="ops-inset" style={grid} aria-busy={busy}>
      <span className="ops-meta">仅保存在本机，最多 14 天或 5 万条。不记录对话、任务正文、工具参数、记忆内容或成果原文。关闭后停止新增，旧记录仍会到期清理。</span>
      {error&&<div role="alert">{error}</div>}
      {view&&stats&&<>
        <div style={spread}>
          <b>{query.days===1?'近 24 小时':'近 '+query.days+' 天'}{query.group?' · '+groups[query.group]:''}{query.trace?' · 指定运行':''}</b>
          <span className="ops-meta">本机共保留 {view.retained.toLocaleString()} 条</span>
        </div>
        <div style={{display:'grid',gap:8,gridTemplateColumns:'repeat(auto-fit,minmax(min(124px,100%),1fr))'}}>
          {([['成功 / 已结束',stats.success+' / '+stats.runs],['异常与待处理',stats.problems],['慢请求 ≥ 1 秒',stats.slow],['记忆命中',stats.memory],['读取原件',stats.reused]] as const)
            .map(([name,value])=><div key={name} style={{...grid,gap:4,background:color.sidebar,padding:'10px 12px',borderRadius:5}}>
              <span className="ops-meta">{name}</span><strong style={{fontSize:FONT_PX.section,fontVariantNumeric:'tabular-nums',color:name==='异常与待处理'&&stats.problems?color.warning:color.ink}}>{value}</strong></div>)}
        </div>
        {view.dropped>0&&<div role="status">本次启动有 {view.dropped} 次记录缺失或写入异常，统计可能不完整。</div>}
        <div style={spread}>
          <button type="button" className="ops-button" aria-expanded={open} aria-controls="run-diagnostics-feed" onClick={()=>setOpen(!open)}>{open?'收起记录':'查看运行记录'}</button>
          <button type="button" className="ops-button" disabled={busy} onClick={()=>setConfirm(!confirm)}>{confirm?'取消清理':'清理记录'}</button>
        </div>
        {confirm&&<div role="alert" style={spread}>
          <span>清除本机全部诊断及接单失败日志。任务、会话、成果和审批记录均保留。清除后无法撤销。</span>
          <button type="button" className="ops-button" disabled={busy} onClick={()=>void load(fresh,'clear')}>确认清除诊断</button>
        </div>}
        <div id="run-diagnostics-feed" hidden={!open}>{open&&<div style={grid}>
          <div style={flex}>
            <select className="ops-input" aria-label="诊断时段" value={query.days} disabled={busy}
              onChange={e=>change({days:Number(e.target.value) as DiagnosticQuery['days']})}>
              <option value={1}>近 24 小时</option><option value={7}>近 7 天</option><option value={14}>近 14 天</option>
            </select>
            <select className="ops-input" aria-label="诊断分类" disabled={busy} value={query.group??''}
              onChange={e=>change({group:(e.target.value||undefined) as DiagnosticQuery['group']})}>
              <option value="">全部功能</option>{Object.entries(groups).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
            <label style={flex}><input type="checkbox" disabled={busy} checked={query.trouble} onChange={e=>change({trouble:e.target.checked})}/>列表只看异常与待处理</label>
          </div>
          <form style={flex} onSubmit={e=>{e.preventDefault();change({trace:filter.trim()||undefined})}}>
            <input className="ops-input" style={{flex:'1 1 210px',minWidth:0}} aria-label="运行编号或代号" maxLength={84}
              value={filter} onChange={e=>setFilter(e.target.value)} placeholder="粘贴运行编号或本机代号" pattern="(?:[0-9a-f]{16}|run_[a-zA-Z0-9_\-]{1,80})"/>
            <button className="ops-button" disabled={busy} type="submit">查运行</button>
            {(query.trace||query.group||query.trouble)&&<button className="ops-button" type="button" disabled={busy}
              onClick={()=>{setFilter('');void load({...fresh,days:query.days})}}>清除筛选</button>}
          </form>
          <details>
            <summary style={{cursor:'pointer'}}>按功能统计 · {view.groups.length} 项</summary>
            <div className="ops-meta">同类快速读取和正常巡检会合并计数。巡检耗时只统计本轮检查，后续执行另行记录。</div>
            {view.groups.map(g=><div style={{...spread,paddingBlock:6,borderBottom:'1px solid '+color.line}} key={g.kind}>
              <span>{diagnosticLabels[g.kind]}</span><span className="ops-meta">{g.total} 次 · 异常与待处理 {g.problems}{g.maxMs!==null?' · 最长 '+duration(g.maxMs):''}</span></div>)}
          </details>
          <div style={spread}><b>最近记录</b><span className="ops-meta">按时间倒序 · 点运行代号查看前后经过</span></div>
          {!view.rows.length&&<div role="status">当前范围还没有记录。</div>}
          <ol style={{listStyle:'none',margin:0,padding:0}}>
            {view.rows.map(r=><li key={r.id} style={{...grid,gap:5,paddingBlock:10,borderTop:'1px solid '+color.line}}>
              <div style={spread}>
                <div style={flex}>
                  <time className="ops-meta" style={{fontVariantNumeric:'tabular-nums'}}>{timeFormat.format(r.at)}</time>
                  <strong>{diagnosticLabels[r.kind]}</strong>
                  {r.amount>1&&<span className="ops-meta">× {r.amount}</span>}
                  {r.outcome!=='info'&&<span style={{color:tint[r.outcome]}}>{outcomeLabels[r.outcome]}</span>}
                </div>
                {r.trace&&<button className="ops-button" type="button" disabled={busy} title={r.trace} style={{fontSize:FONT_PX.helper,minHeight:28,padding:'2px 8px'}}
                  onClick={()=>{setFilter(r.trace!);void load({...fresh,days:query.days,trace:r.trace!})}}>运行 {r.trace.slice(0,8)}</button>}
              </div>
              {describe(r)&&<span className="ops-meta" style={{overflowWrap:'anywhere'}}>{describe(r)}</span>}
            </li>)}
          </ol>
          {(back.length>0||view.more)&&<div style={spread}>
            <button className="ops-button" type="button" disabled={busy||!back.length} onClick={()=>void load(back.at(-1)!,'query',back.slice(0,-1))}>上一页</button>
            <span>第 {back.length+1} 页</span>
            <button className="ops-button" type="button" disabled={busy||!view.more||!last}
              onClick={()=>void load({...query,before:last!.id},'query',[...back,query])}>下一页</button>
          </div>}
        </div>}</div>
      </>}
    </div>
  </section>
}
