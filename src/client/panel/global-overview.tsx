import { FocusRun, type HistoryMark } from './overview-focus.tsx'
import type { ResourcesApi } from '../api/resources.ts'
import type { ReactNode } from 'react'
import { globalTaskKey, hasReadableTaskIndex, type GlobalTaskPage, type GlobalTaskRow, type TaskLedgerOrigin } from '../../core/local-task-center.ts'
import type { TaskLane } from '../../core/task-workspace.ts'
import type { TaskNextAction } from '../api/types.ts'
import { OVERVIEW_LAYOUT_CSS } from './overview-layout.ts'
import { AttentionSignal, OverviewTask, Shortcut } from './overview-screen.tsx'
import type { PanelRoute } from './shell.tsx'
import { formatTaskDate } from './task-run-steps.tsx'

export type OverviewMark = {owner:string;mark:HistoryMark}
function scope(row:GlobalTaskRow){
  const {workspace_id,session_id,source_state,read_only}=row.origin
  return JSON.stringify([globalTaskKey(row),workspace_id,session_id,row.task.current_run_id,source_state,!!read_only])
}
type Props = {
  resume?:OverviewMark
  remember:(saved:OverviewMark)=>void
  apiFor: (id:string)=>ResourcesApi
  page: GlobalTaskPage
  error: string
  pending: boolean
  hasSource: boolean
  onRetry: () => void
  onNavigate: (route: PanelRoute, lane?: 'attention') => void
  onOpen: (row: GlobalTaskRow, runId?: string, action?: TaskNextAction) => void
  originLabel: (origin: TaskLedgerOrigin) => string
  children?: ReactNode
}
const sections: readonly [TaskLane, string][] = [
  ['attention', '待处理任务'], ['running', '正在推进'], ['upcoming', '等待执行'], ['finished', '最近结束的任务'],
]

export function GlobalOverview({ resume,remember,apiFor, page, error, pending, hasSource, onRetry, onNavigate, onOpen, originLabel, children }: Props) {
  const confirmed = hasReadableTaskIndex(page) && !error
  const lead=confirmed ? (['attention','running'] as const).map(lane=>page.items.find(({task})=>
    task.lane===lane&&task.current_run_id&&task.flow?.run_id===task.current_run_id)).find(Boolean) : undefined
  return <section aria-labelledby="overview-title" className="ops-page ops-overview">
    <style>{OVERVIEW_LAYOUT_CSS}</style>
    <header className="ops-page-header">
      <div><h1 id="overview-title" data-orchestra-motion="title">总览</h1>
        <p className="ops-overview-intro">全部获授权工作区的任务、待办和交付结果。</p></div>
      <div className="ops-actions">
        <button type="button" className="ops-button" onClick={() => onNavigate('effects')}>操作核验</button>
        <button type="button" className="ops-button" onClick={() => onNavigate('tasks')}>打开任务工作台 <span aria-hidden="true">↗</span></button>
      </div>
    </header>
    {children}
    {error && <div role="alert" className="ops-overview-notice" data-orchestra-motion="notice">
      <span>总览读取失败。{error}</span><button type="button" className="ops-button" onClick={onRetry}>重试</button>
    </div>}
    {!error && pending && !page.captured_at && <p role="status" data-orchestra-loading="true">正在读取总览…</p>}
    {error && page.captured_at && hasReadableTaskIndex(page) &&
      <section className="ops-surface" aria-label="上次总览快照">
        <header className="ops-surface-head"><h2>上次总览快照 · 只读</h2>
          <time dateTime={page.captured_at}>{formatTaskDate(page.captured_at)}</time></header>
        <p className="ops-meta">数据可能已过期。快照中有 {page.total} 项任务，{page.pending_decisions} 项待审批。</p>
        {sections.map(([lane, label]) => {
          const rows = page.items.filter(row => row.task.lane === lane)
          return rows.length > 0 && <div className="ops-inset" key={lane}>
            <strong>{label} · {page.lane_counts[lane]} 项</strong>
            <ul>{rows.map(row => <li key={globalTaskKey(row)} style={{overflowWrap:'anywhere'}}>
              {row.task.title} · {originLabel(row.origin)}
            </li>)}</ul>
          </div>
        })}
      </section>}
    {confirmed && <>
      {!page.total&&!page.pending_decisions&&!page.unavailable_ledgers&&<section className="ops-overview-section" aria-label="首次使用">
        <h2>开始第一次交办</h2>
        <p className="ops-meta">{hasSource?'当前会话已选定。':'先在 DSH 中打开目标工作区的会话。'}检查模型后，在原会话输入 /orc 只读列出当前项目的一级目录，不修改文件。先核对计划，再确认执行。</p>
        <div className="ops-actions">
          <button type="button" className="ops-button" onClick={()=>onNavigate('activity')}>查看来源会话</button>
          <button type="button" className="ops-button" onClick={()=>onNavigate('settings')}>检查模型设置</button>
          <button type="button" className="ops-button" onClick={()=>onNavigate('tasks')}>查看执行进度</button>
        </div>
      </section>}
      {lead?.task.current_run_id&&<section className="overview-priority" aria-label="重点任务">
        <OverviewTask task={lead.task} originLabel={originLabel(lead.origin)}
          onSelect={(_taskId,_button,runId,action)=>onOpen(lead,runId,action)}/>
        <FocusRun key={scope(lead)} resume={resume?.owner===scope(lead)?resume.mark:undefined}
          remember={mark=>remember({owner:scope(lead),mark})}
          task={lead.task} api={apiFor(lead.origin.ledger_id)} runId={lead.task.current_run_id}
          select={(_taskId,_button,runId,action)=>onOpen(lead,runId,action)} reload={lead.task.flow!.as_of_seq}/>
      </section>}
      <section className="ops-overview-section" aria-labelledby="overview-summary">
        <header className="ops-overview-section-head"><h2 id="overview-summary">待处理事项</h2>
          <p className="ops-meta"><time dateTime={page.captured_at}>更新于 {formatTaskDate(page.captured_at)}</time></p></header>
        <div className="ops-overview-signals">
          <AttentionSignal count={page.pending_decisions} label="待审批" hint="查看需要确认的事项" tone="warning" onClick={() => onNavigate('decisions')} />
          <AttentionSignal count={page.lane_counts.attention} label="待处理任务" hint="查看验收、返工和异常" tone="warning" onClick={() => onNavigate('tasks', 'attention')} />
          <AttentionSignal count={page.total} label="全部任务" hint="查看未归档任务" tone="blue" onClick={() => onNavigate('tasks')} />
        </div>
      </section>
      <div className="ops-overview-columns">
        {sections.map(([lane, title]) => {
          const rows = page.items.filter(row => row.task.lane === lane)
          return <section className="ops-surface" key={lane} aria-label={title} data-overview-lane={lane}>
            <header className="ops-surface-head"><h2>{title}</h2><span className="ops-meta">{page.lane_counts[lane]} 项</span></header>
            {lead&&rows.includes(lead)&&<p className="ops-overview-empty">首项已在上方展开</p>}
            {rows.filter(row=>row!==lead).map(row => <OverviewTask key={globalTaskKey(row)} task={row.task} originLabel={originLabel(row.origin)}
              onSelect={(_taskId, _trigger, runId, action) => onOpen(row, runId, action)} />)}
            {!rows.length && <p className="ops-overview-empty">{page.unavailable_ledgers ? '已读取的账本中暂无此类任务。' : '暂无此类任务。'}</p>}
          </section>
        })}
      </div>
    </>}
    <section className="ops-overview-section" aria-labelledby="overview-source-tools">
      <header className="ops-overview-section-head"><h2 id="overview-source-tools">常用工具</h2></header>
      <div className="ops-overview-shortcuts">
        <Shortcut title="Workflow 管理" description="查看全部工作区的流程与版本" onClick={() => onNavigate('workflows')} />
        {hasSource && <Shortcut title="事件日志" description="查看来源事件和记录" onClick={() => onNavigate('activity')} />}
      </div>
    </section>
  </section>
}
