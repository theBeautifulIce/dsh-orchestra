import { useEffect, useRef, useState } from 'react'
import type { TeamEntry, TeamRun, TeamRunPage } from '../../core/role-team.ts'
import type { ApiClient } from '../api/client.ts'
import { taskStatusView } from './task-status.ts'

export type TeamPosition = { id:string; page:number; focus?:string }
type Props = {
  writer:ApiClient; team:TeamEntry; position:TeamPosition
  change(position:TeamPosition):void; open(item:TeamRun):void
}
export function TeamRuns({ writer, team, position, change, open }:Props) {
  const { page, focus } = position
  const { id, revision:base } = team
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<TeamRunPage | 'error'>()
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    const request = new AbortController()
    const query = { action:'team-runs', team_id:id, base, page }
    void writer.post<TeamRunPage>('/v1/local-roles',query,request.signal).then(({data}) => {
      if (data.id !== id || data.base !== base || data.page !== page || !Array.isArray(data.items)) throw Error()
      if (!request.signal.aborted) setResult(data)
    }).catch(() => { if (!request.signal.aborted) setResult('error') })
    return () => request.abort()
  },[writer,id,base,page,attempt])
  useEffect(() => {
    if (!result) return
    const target = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[data-team-run]') ?? [])
      .find(b => b.dataset.teamRun === focus)
    const anchor = target ?? root.current
    anchor?.focus()
  },[result,focus])
  return <section className="tm-runs" aria-label={team.definition.name+'执行记录'} tabIndex={-1} ref={root}>
    {!result ? <p role="status">正在核对启动记录…</p> : result === 'error' ?
      <p role="alert">无法核对执行记录。请重试，团队已变更时请刷新目录。
        <button type="button" onClick={()=>{setResult(undefined);retry(n=>n+1)}}>重试</button></p> : <>
      <div className="tm-row">
        <strong>{result.tasks} 项任务 · {result.runs} 次运行</strong>
        <small>仅含有权查看的已启动计划，按启动时的团队和角色版本显示。</small>
      </div>
      {focus && !result.items.some(item=>item.runId===focus) && <p role="status">原运行已移位或不可见，请重新查找。</p>}
      {result.items.map(item=><div className="tm-row" key={item.runId}>
        <div>
          <b>{item.title}</b>　<span className="tm-run-state">运行{taskStatusView(item.status).label ?? '状态待核对'}</span>
          <p>{item.team} v{item.revision}　·　{item.actors.join('、')}</p>
          <small>{new Date(item.at).toLocaleString('zh-CN',{hour12:false})}　·　工作区 {item.origin.workspace_id}</small>
        </div>
        <button type="button" data-team-run={item.runId} onClick={()=>open(item)}>查看运行</button>
      </div>)}
      {!result.items.length && <p>{page>1?'本页记录已变化，请返回上一页。':'暂无可查看的执行记录。未启动的计划请查看「关联草稿」。'}</p>}
      {(page>1 || result.more) && <div className="tm-actions">
        <button disabled={page===1} onClick={()=>change({id,page:page-1})}>上一页</button>
        第 {page} 页
        <button disabled={!result.more} onClick={()=>change({id,page:page+1})}>下一页</button>
      </div>}
    </>}
  </section>
}
