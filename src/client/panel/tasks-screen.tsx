import { Component, createRef, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { ListTasksParams, ResourcesApi } from '../api/resources.ts'
import type { TaskNextAction, TaskSummary } from '../api/types.ts'
import { TASK_LANES, type TaskLane } from '../../core/task-workspace.ts'
import { TaskFlowView } from './task-flow-view.tsx'
import { TaskQuickActions } from './task-quick-actions.tsx'
import { TaskFolders } from './task-folders.tsx'
import { TaskFlowOverview } from './task-flow-overview.tsx'
import { TaskPlanForm, type WorkflowPlanRequest } from './task-plan-form.tsx'
import { TaskStartForm } from './task-start-form.tsx'
import type { TaskCommands } from '../api/task-commands.ts'
import { COPY } from './copy.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { UnknownState } from './shell.tsx'
import { operatorReason } from '../../core/operator-language.ts'
import { NARROW_TASK_CSS, TASK_META_CSS, TASK_WORKSPACE_CSS } from './task-workspace-styles.ts'
import { TaskStepOverview, useRunStepSnapshot } from './task-step-overview.tsx'
import { readDisplayPreferences, TASK_VIEWS } from './display-preferences.ts'

const ATTENTION_LABEL: Record<string, string> = {
  decision: '待审批', unverified: '待核验', failed: '执行失败', orphaned: '待接管', running: '执行中', none: '无待处理事项',
}
const STATUS_LABEL: Record<string, string> = {
  reserved: '已接收', queued: '排队中', running: '进行中', waiting: '等待中', succeeded: '已完成', failed: '未成功', cancelled: '已取消',
  paused: '已暂停', settling: '正在收尾', orphaned: '等待接手', blocked: '执行受阻',
}
const EFFECT_LABEL: Record<string, string> = { pure: '只读步骤', compensable: '可能需要补偿', irreversible: '涉及不可逆操作' }

/** 未验证终态是独立状态：自己的中文文案与色板，不折叠进「已完成」或「未成功」。 */
const UNVERIFIED_STATUS: Record<string, { label: string; tone: string }> = {
  succeeded_with_unverified: { label: COPY.succeededWithUnverified, tone: COLOR.warning },
  failed_with_unverified: { label: COPY.failedWithUnverified, tone: COLOR.danger },
}

/** 交付验收结论的独立文案与色板：验收没过就不算目标达成，不能显示成「已完成」。 */
const ACCEPTANCE_STATUS: Record<string, { label: string; tone: string }> = {
  failed: { label: COPY.deliveryAcceptanceFailed, tone: COLOR.danger },
  unverifiable: { label: COPY.deliveryAcceptanceUnverifiable, tone: COLOR.warning },
}

/** 未验证终态的独立文案与色板：面板各处共用一份，不各写各的。 */
export function unverifiedStatusView(status: string): { label: string; tone: string } | undefined {
  return UNVERIFIED_STATUS[status]
}

export type TaskListScreenProps = {
  api: ResourcesApi
  onSelectTask: (taskId: string, trigger: HTMLButtonElement, runId?: string, action?: TaskNextAction) => void
  selectedTaskId?: string | null
  reloadVersion?: number
  onSnapshot?: (asOfSeq: number) => void
  commands?: TaskCommands
  triggerManager?: ReactNode
  reworkEnabled?: boolean
  collaborationEnabled?: boolean
  workflowLaunchRequiresPlan?: boolean
  scopeLabel?: string
}

/** 任务状态文案与色板：display_status 优先，未验证终态走独立文案。 */
export function taskStatusView(status: string, displayStatus = status): { label: string | undefined; tone: string | undefined } {
  const unverified = UNVERIFIED_STATUS[status] ?? UNVERIFIED_STATUS[displayStatus]
  if (unverified) return { label: unverified.label, tone: unverified.tone }
  return { label: STATUS_LABEL[displayStatus] ?? STATUS_LABEL[status], tone: undefined }
}

export function taskCardStatus(task: TaskSummary) {
  if (task.controls?.deleted_at) return { label: '已删除', tone: COLOR.inkMuted }
  if (task.controls?.paused_at) return { label: '已暂停派发', tone: COLOR.warning }
  if (task.lane === 'upcoming' && task.trigger_enabled === true) {
    return { label: task.trigger_kind === 'scheduled' ? '已排期' : '等待事件', tone: COLOR.link }
  }
  if (task.status === 'cancelled' && task.cancelled_without_delivery) {
    return { label: '已取消 · 无交付回执', tone: COLOR.inkMuted }
  }
  // 执行完成不等于目标达成：验收没过时把验收结论接在执行状态后面，别折叠成「已完成」
  const acceptance = task.delivery_acceptance ? ACCEPTANCE_STATUS[task.delivery_acceptance] : undefined
  if (acceptance) {
    const execution = taskStatusView(task.status, task.display_status).label ?? COPY.oldPanel
    return { label: `${execution} · ${acceptance.label}`, tone: acceptance.tone }
  }
  return taskStatusView(task.status, task.display_status)
}

const ORIGINS = { manual: '人工', scheduled: '定时', event: '事件触发', continuous: '持续' } as const
const AUTONOMY = { autonomous: '自主执行', assisted: '协助执行', supervised: '人工监督' } as const
const ABSOLUTE_STATUSES = ['reserved', 'queued', 'running', 'waiting', 'paused', 'succeeded', 'succeeded_with_unverified', 'failed', 'failed_with_unverified', 'cancelled']

export const taskOriginLabel = ({ trigger_kind }: { trigger_kind?: TaskSummary['trigger_kind'] }) => trigger_kind ? ORIGINS[trigger_kind] : '来源未记录'
export const taskAutonomyLabel = (task: TaskSummary) => AUTONOMY[task.autonomy] ?? '自治档位未知'

function taskColumn(task: TaskSummary): TaskLane {
  if (task.lane) return task.lane
  if (task.open_decision_count > 0 || task.unverified_count > 0
    || ['decision', 'unverified', 'failed', 'orphaned'].includes(task.attention)
    || ['paused', 'orphaned', 'failed', 'failed_with_unverified'].includes(task.status)) return 'attention'
  if (['succeeded', 'succeeded_with_unverified', 'cancelled'].includes(task.status)) return 'finished'
  if (['reserved', 'queued'].includes(task.status)) return 'upcoming'
  if (task.attention === 'running' || ['running', 'settling', 'waiting'].includes(task.status)) return 'running'
  return 'upcoming'
}

type BoardFocus = { taskId: string; runId: string; action: string }

class TaskBoardScroll extends Component<{ children: ReactNode }> {
  private readonly board = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(): BoardFocus | null {
    // Moving a card between columns remounts its controls. Read focus before React removes the old card.
    const board = this.board.current
    const active = board?.ownerDocument.activeElement
    if (!active || !board?.contains(active)) return null
    const card = active.closest<HTMLElement>('[data-board-task-id]')
    const action = active.getAttribute('data-task-card-focus')
    return card?.dataset.boardTaskId && action
      ? { taskId: card.dataset.boardTaskId, runId: card.dataset.boardRunId ?? '', action } : null
  }

  componentDidUpdate(_previousProps: unknown, _previousState: unknown, previous: BoardFocus | null): void {
    const board = this.board.current
    if (!board || !previous) return
    const doc = board.ownerDocument
    if (doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement) return
    const card = Array.from(board.querySelectorAll<HTMLElement>('[data-board-task-id]')).find(({ dataset }) =>
      dataset.boardTaskId === previous.taskId && (dataset.boardRunId ?? '') === previous.runId)
    const matching = Array.from(card?.querySelectorAll<HTMLElement>('[data-task-card-focus]') ?? []).find((control) =>
      control.dataset.taskCardFocus === previous.action && !control.closest('[hidden]'))
    const fallback = card?.querySelector<HTMLElement>('[data-task-card-focus="steps"]')
      ?? card?.querySelector<HTMLElement>('[data-task-card-focus="inspect"]') ?? board
    const target = matching ?? fallback
    target.focus()
  }

  render() {
    return <div className="task-board-scroll" ref={this.board} role="region" aria-label="任务看板" tabIndex={-1}>{this.props.children}</div>
  }
}

export function TaskListScreen({ api, onSelectTask, selectedTaskId, reloadVersion = 0, onSnapshot, commands, triggerManager, reworkEnabled, collaborationEnabled, workflowLaunchRequiresPlan, scopeLabel = '当前连接' }: TaskListScreenProps) {
  const [search, setSearch] = useState('')
  const [view, setView] = useState(() => readDisplayPreferences().preferences.taskView)
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Omit<ListTasksParams, 'cursor' | 'limit'>>({})
  const [status, setStatus] = useState('')
  const [period, setPeriod] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [dateInvalid, setDateInvalid] = useState(false)
  const [startOpen, setStartOpen] = useState(false)
  const [workflowPlan, setWorkflowPlan] = useState<{ sequence: number; request: WorkflowPlanRequest }>()
  const [items, setItems] = useState<TaskSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [reload, setReload] = useState(0)
  const lastReloadVersion = useRef(reloadVersion)
  const expandedRunId = view === 'board' && !filter.archived
    ? items.find((task) => task.task_id === expandedTaskId)?.current_run_id ?? null : null
  const [laneCounts, setLaneCounts] = useState<Partial<Record<TaskLane, number>>>({})
  const boardSteps = useRunStepSnapshot(api, expandedRunId, reload, true)
  const openBranches = useMemo(() => new Set<string>(), [api, expandedTaskId, expandedRunId])

  useEffect(() => {
    if (lastReloadVersion.current === reloadVersion) return
    lastReloadVersion.current = reloadVersion
    // 常规刷新不把用户踢回第一页：从首页按最新游标重建已加载窗口（T07）。
    setReload((value) => value + 1)
  }, [reloadVersion])

  const [visiblePages, setVisiblePages] = useState(1)
  const flowMode = view === 'flow' && !filter.archived
  useEffect(() => {
    let current = true
    async function readWindow() {
      setLoading(true)
      setError(false)
      const all = new Map<string,TaskSummary>()
      const seen = new Set<string>()
      let cursor: string | undefined
      let counts: Partial<Record<TaskLane, number>> = {}
      let waterline = 0
      // Automatically load the active window (bounded to 100 tasks); history can be loaded explicitly.
      for (let page=0; current && (page<visiblePages || (flowMode && page<5 && [...all.values()].filter(t => t.lane && t.lane !== 'finished').length < (counts.running ?? 0)+(counts.attention ?? 0)+(counts.upcoming ?? 0))); page++) {
        const r = await api.listTasks({ ...filter, limit: flowMode ? 20 : 50, cursor, ...(flowMode ? { flow: '1' } : {}) })
        if (!current) return
        if (page===0) counts = (r.data as {lane_counts?: typeof counts}).lane_counts ?? {}
        waterline = page===0 ? r.as_of_seq : Math.min(waterline,r.as_of_seq)
        for (const item of r.data.items) all.set(item.task_id,item)
        cursor = r.data.next_cursor ?? undefined
        if (!cursor) break
        if (seen.has(cursor)) throw new Error('任务分页未前进')
        seen.add(cursor)
      }
      if (!current) return
      setItems([...all.values()])
      setLaneCounts(counts)
      setNextCursor(cursor ?? null)
      onSnapshot?.(waterline)
    }
    void readWindow().catch(() => { if (current) setError(true) })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [api,filter,visiblePages,reload,onSnapshot,flowMode])

  function updateFilter(next: Partial<ListTasksParams>) {
    setVisiblePages(1)
    setNextCursor(null)
    setItems([])
    setLoading(true)
    setFilter((current) => ({ ...current, ...next }))
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    updateFilter({ query: search.trim() || undefined })
  }

  function changePeriod(value: string, from = dateFrom, to = dateTo) {
    setPeriod(value)
    const invalid = value === 'custom' && Boolean(from && to && from > to)
    setDateInvalid(invalid)
    if (!invalid) updateFilter(dateBounds(value, from, to))
  }

  function refresh() {
    setReload((n) => n + 1)
  }

  const [actionNotice, setActionNotice] = useState('')
  const quick = commands ? (task: TaskSummary) => <TaskQuickActions key={task.task_id} task={task} commands={commands}
    onChanged={message=>{setActionNotice(message);refresh()}} /> : undefined
  const grouped: Record<TaskLane, TaskSummary[]> = { upcoming: [], running: [], attention: [], finished: [] }
  for (const task of items) grouped[taskColumn(task)].push(task)
  return <section className="task-list" aria-labelledby="tasks-title">
    <style>{TASK_WORKSPACE_CSS}{TASK_META_CSS}{NARROW_TASK_CSS}</style>
    <header className="task-page-header">
      <div>
      <p className="task-scope" role="status">{scopeLabel}中的任务</p>
        <h1 data-orchestra-motion="title" id="tasks-title" style={titleStyle}>{filter.archived === '2' ? '回收站' : filter.archived ? '归档箱' : '任务'}</h1>
      <p style={mutedStyle}>{filter.archived === '2' ? '删除的任务可以恢复到归档箱。' : filter.archived ? '归档任务仍可查看运行记录、结果与证据，也可以取回。'
        : '展开任务可查看进度，打开成果可核对本次交付。'}</p>
      </div>
      {!filter.archived && <div className="task-page-actions">
        {commands && <button type="button" aria-expanded={startOpen} onClick={() => setStartOpen(!startOpen)} style={buttonStyle}>
          {workflowLaunchRequiresPlan ? '从流程规划任务' : '从流程新建任务'}
        </button>}
        {triggerManager}
      </div>}
    </header>
    {!filter.archived && commands && startOpen && <TaskStartForm api={api} commands={commands} onCreated={refresh}
      onOpenRun={onSelectTask} collaborationEnabled={collaborationEnabled} onPlanWorkflow={workflowLaunchRequiresPlan ? (workflow, title) => {
        setWorkflowPlan((previous) => ({ sequence: (previous?.sequence ?? 0) + 1, request: {
          id: workflow.workflow_id,
          version: String(workflow.current_version),
          goal: `请使用已发布流程「${workflow.name}」v${workflow.current_version}（${workflow.workflow_id}）完成任务「${title}」。`,
        } }))
        setStartOpen(false)
      } : undefined} />}
    {!filter.archived && commands && <div className="task-plan-entry"><TaskPlanForm key={workflowPlan?.sequence}
      workflowRequest={workflowPlan?.request} onClearWorkflow={() => setWorkflowPlan(undefined)}
      api={api} commands={commands} onStarted={refresh} onOpenRun={onSelectTask} /></div>}
    <div className="task-toolbar">
      <label>状态 <select value={status} onChange={(event) => {
        const value = event.target.value
        setStatus(value)
        updateFilter({ lane: value.startsWith('lane:') ? value.slice(5) as TaskLane : undefined,
          status: value && !value.startsWith('lane:') ? value : undefined })
      }}>
        <option value="">全部状态</option>
        <optgroup label="看板分组">{TASK_LANES.map(({ id, label }) => <option key={id} value={`lane:${id}`}>{label}</option>)}</optgroup>
        <optgroup label="执行状态">{ABSOLUTE_STATUSES.map((id) => <option key={id} value={id}>{taskStatusView(id).label}</option>)}</optgroup>
      </select></label>
      <label>更新时间 <select value={period} onChange={(event) => changePeriod(event.target.value)}>
        <option value="">全部时间</option><option value="today">今天</option><option value="7">近 7 天</option>
        <option value="30">近 30 天</option><option value="custom">自选时间段</option>
      </select></label>
      {period === 'custom' && <div className="task-date-range">
        <label>从 <input type="date" aria-label="开始日期" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); changePeriod('custom', event.target.value, dateTo) }} /></label>
        <label>至 <input type="date" aria-label="结束日期" value={dateTo} onChange={(event) => { setDateTo(event.target.value); changePeriod('custom', dateFrom, event.target.value) }} /></label>
      </div>}
      <TaskFolders current={filter.archived==='2'?'trash':filter.archived?'archive':'active'}
        onChange={folder=>{setActionNotice('');updateFilter({archived:folder==='trash'?'2':folder==='archive'?'1':undefined})}} />
    </div>
    {actionNotice && <p role="status">{actionNotice}</p>}
    {dateInvalid && <p role="alert" data-orchestra-motion="notice" style={mutedStyle}>开始日期应早于或等于结束日期。</p>}
    <div className="task-toolbar task-viewbar">
      <label>类型 <select value={filter.trigger_kind ?? ''} onChange={(event) => updateFilter({ trigger_kind: (event.target.value || undefined) as ListTasksParams['trigger_kind'] })}>
        <option value="">全部类型</option>{Object.entries(ORIGINS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        <option value="unknown">来源未记录</option>
      </select></label>
      <span>{filter.query ? `“${filter.query}”` : '已加载'} · {items.length} 项任务</span>
      <form onSubmit={submitSearch} className="task-search" role="search">
        <label style={visuallyHidden} htmlFor="task-search">搜索任务</label>
        <input id="task-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索任务名称" style={searchInputStyle} />
        <button type="submit" style={buttonStyle}>搜索</button>
      </form>
      <button type="button" onClick={refresh} disabled={loading} style={quietButtonStyle}>{loading ? '正在更新…' : '刷新'}</button>
      {!filter.archived && <div className="task-view-group" role="group" aria-label="任务视图">
        {TASK_VIEWS.map(({ id, label }) => <button type="button" key={id} aria-pressed={view === id} onClick={() => { if (id !== view && (id === 'flow' || view === 'flow')) { setVisiblePages(1); setNextCursor(null) } setView(id) }}>{label}</button>)}
      </div>}
    </div>

    {error && <div role="alert" data-orchestra-motion="notice" style={errorStyle}>
      <span>{COPY.queryFailed}</span>
      <button type="button" onClick={refresh} style={quietButtonStyle}>{COPY.retry}</button>
    </div>}
    {loading && <p role="status" data-orchestra-loading="true" style={mutedStyle}>正在读取任务…</p>}
    {!loading && !error && items.length === 0 && <div style={emptyStyle}>{filter.archived === '2' ? '回收站没有符合条件的任务。' : filter.archived ? '归档箱没有符合条件的任务。'
      : Object.values(filter).some(Boolean) ? '没有符合筛选条件的任务。'
        : COPY.emptyTasks}</div>}
    {!filter.archived && view === 'board' && !error && <TaskBoardScroll>{(!loading || items.length > 0) && <div className="task-board">
      {[...TASK_LANES].sort((a, b) => Number(b.id === 'attention') - Number(a.id === 'attention')).map(({ id, label }) => <section key={id} className="task-column" data-task-column={id} aria-labelledby={`tasks-${id}`}>
        <h2 id={`tasks-${id}`} className="task-column-title">{label}<span>{laneCounts[id] ?? grouped[id].length}</span></h2>
        {grouped[id].length === 0 && <p className="task-column-empty">{(laneCounts[id] ?? 0) > 0 ? '此页暂无，继续加载可看到' : '暂无任务'}</p>}
        {grouped[id].map((task) => <TaskCard key={task.task_id} task={task} actions={quick?.(task)} selected={task.task_id === selectedTaskId} compact={Boolean(selectedTaskId)}
          expanded={expandedTaskId === task.task_id} onExpand={() => setExpandedTaskId((selected) => selected === task.task_id ? null : task.task_id)}
          steps={expandedTaskId === task.task_id && expandedRunId &&
            <CardSteps key={expandedRunId} snapshot={boardSteps} openBranches={openBranches} />}
          onSelect={(trigger, action) => action
            ? onSelectTask(task.task_id, trigger, action.run_id ?? undefined, action)
            : onSelectTask(task.task_id, trigger)} />)}
      </section>)}
    </div>}</TaskBoardScroll>}
    {items.length > 0 && (filter.archived || view === 'list') && <TaskTable trash={filter.archived==='2'} actions={quick} tasks={items} archived={Boolean(filter.archived)} selectedTaskId={selectedTaskId} onSelect={(task,...args)=>onSelectTask(task.task_id,...args)} />}
    {items.length > 0 && flowMode && <TaskFlowOverview api={api} tasks={items} actions={quick} onOpenTask={onSelectTask}
      reloadVersion={reload} reworkEnabled={reworkEnabled} refreshing={loading} failed={error} hasMore={Boolean(nextCursor)} laneCounts={laneCounts} scopeLabel={scopeLabel} />}
    {items.length > 0 && !filter.archived && view === 'queue' &&
      <TaskFlowView actions={quick} reworkEnabled={reworkEnabled} api={api} tasks={items} onOpenTask={onSelectTask} reloadVersion={reload} queue />}
    {nextCursor && !error && <div style={{ display: 'flex', justifyContent: 'center' }}>
      <button type="button" disabled={loading} onClick={() => setVisiblePages(n=>flowMode ? Math.max(n,Math.ceil(items.length/20))+1 : n+1)} style={buttonStyle}>加载更多</button>
    </div>}
  </section>
}

function dateBounds(period: string, from: string, to: string): Pick<ListTasksParams, 'updated_from' | 'updated_before'> {
  if (period === 'custom') {
    const end = to ? new Date(`${to}T00:00:00`) : null
    if (end) end.setDate(end.getDate() + 1)
    return { updated_from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined, updated_before: end?.toISOString() }
  }
  if (!period) return { updated_from: undefined, updated_before: undefined }
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  start.setDate(start.getDate() - (period === 'today' ? 0 : Number(period) - 1))
  return { updated_from: start.toISOString(), updated_before: end.toISOString() }
}

export function TaskTable({ tasks, archived, trash, filedAt, selectedTaskId, onSelect, keyForTask, originLabel, actions, readOnly }: {
  tasks: TaskSummary[]; archived: boolean; trash?:boolean; filedAt?:(task:TaskSummary)=>string|undefined; selectedTaskId?: string | null
  onSelect:(task:TaskSummary,trigger:HTMLButtonElement,runId?:string,action?:TaskNextAction)=>void
  keyForTask?:(task:TaskSummary)=>string; originLabel?:(task:TaskSummary)=>string; actions?:(task:TaskSummary)=>ReactNode; readOnly?:(task:TaskSummary)=>boolean
}) {
  return <div className="task-table-scroll"><table className="task-table" aria-label={trash ? '回收站任务' : archived ? '归档任务' : '任务列表'}>
    <thead><tr><th scope="col">任务</th><th scope="col">下一步</th><th scope="col">状态</th><th scope="col">关注事项</th><th scope="col">运行</th><th scope="col">{trash ? '删除时间' : archived ? '归档时间' : '更新时间'}</th></tr></thead>
    <tbody>{tasks.map((task) => <tr key={keyForTask?.(task)??task.task_id} data-orchestra-motion="row" data-selected={selectedTaskId === task.task_id || undefined}>
      <td data-label="任务"><button className="task-link" type="button" onClick={(event) => onSelect(task, event.currentTarget)}>{task.title || '未命名任务'}</button>
        {originLabel&&<small>{originLabel(task)}</small>}<small>{taskOriginLabel(task)} · {taskAutonomyLabel(task)}</small></td>
      <td data-label="下一步">{task.next_action&&!readOnly?.(task)
        ? <button type="button" className="task-link" data-task-primary-action={task.next_action.kind}
            onClick={(event) => onSelect(task, event.currentTarget, task.next_action?.run_id ?? undefined, task.next_action)}>{task.next_action.label}</button>
        : !actions && <span>—</span>}{actions?.(task)}</td>
      <td data-label="状态">{taskCardStatus(task).label ?? <UnknownState value={task.status} />}</td>
      <td data-label="当前情况">{task.attention_reason ? operatorReason(task.attention_reason) : '—'}
        {task.open_decision_count > 0 && <small>{task.open_decision_count} 项{COPY.awaitingDecision}</small>}
        <small><TaskWaitAndHeartbeat task={task} /></small>
        <small><TaskRisk level={task.max_side_effect_level} /></small>
      </td><td data-label="运行次数">{task.run_count} 次</td>
      <td data-label={trash ? '删除时间' : archived ? '归档时间' : '更新时间'}>{formatDate(archived ? filedAt?.(task) ?? task.controls?.deleted_at ?? task.archived_at ?? task.updated_at : task.updated_at)}</td>
    </tr>)}</tbody>
  </table></div>
}

/**
 * 分页途中插入新任务时按 task_id 去重：同 task_id 后页整条覆盖前页，
 * 首次出现的位置不动（不重复行，也不把旧行挪到末尾）。
 */
function mergeByTaskId(previous: TaskSummary[], incoming: TaskSummary[]): TaskSummary[] {
  const merged = [...previous]
  const position = new Map<string, number>()
  merged.forEach((task, index) => {
    if (!position.has(task.task_id)) position.set(task.task_id, index)
  })
  for (const task of incoming) {
    const at = position.get(task.task_id)
    if (at === undefined) {
      position.set(task.task_id, merged.length)
      merged.push(task)
    } else {
      merged[at] = task
    }
  }
  return merged
}

export function TaskCard({ task, selected, compact, onSelect, expanded, onExpand, steps, originLabel, actions, readOnly }: {
  task: TaskSummary; selected: boolean; compact: boolean
  onSelect: (trigger: HTMLButtonElement, action?: TaskNextAction) => void
  expanded?: boolean; onExpand?: () => void; steps?: ReactNode
  originLabel?:string; actions?:ReactNode; readOnly?:boolean
}) {
  const stepsId = useId()
  const attention = ATTENTION_LABEL[task.attention]
  const { label: status, tone } = taskCardStatus(task)
  const hasUnverified = task.unverified_count > 0
  const awaitingReview = task.delivery_review_count ?? 0
  const reworkItems = task.rework_count ?? 0
  const actionable = task.open_decision_count > 0 || awaitingReview > 0 || reworkItems > 0
    || hasUnverified || taskColumn(task) === 'attention'
  // 没有待办也没有异常时，来源/版本这类调试信息让位给标题、进度与结果（T10）。
  const quiet = !actionable
  return <article className="task-card" data-orchestra-motion="row" data-selected={selected || undefined} data-board-task-id={task.task_id} data-board-run-id={task.current_run_id ?? undefined}>
    <div className="task-card-status">
      <span style={tone ? { color: tone } : undefined}>{status ?? <UnknownState value={task.display_status || task.status} />}</span>
      {!quiet && task.workflow_version !== null && <span>v{task.workflow_version}</span>}
    </div>
    <h3 className="task-card-title"><button type="button" data-task-card-focus="inspect" onClick={(event) => onSelect(event.currentTarget)} title={task.title} style={compact ? compactTitleStyle : taskTitleStyle}
      aria-expanded={selected} aria-controls={selected ? 'task-inspector' : undefined}>{task.title || '未命名任务'}</button></h3>
    {originLabel && <p className="task-card-type">{originLabel}</p>}
    {!quiet && <p className="task-card-type">{taskOriginLabel(task)} · {taskAutonomyLabel(task)}</p>}
    {(task.step_total ?? 0) > 0 && <p className="task-card-progress">{(task.step_done ?? 0)} / {task.step_total} 步已完成</p>}
    {task.attention_reason && <p className="task-card-reason">{operatorReason(task.attention_reason)}</p>}
    {actionable && <div className="task-card-attention">
      {task.open_decision_count > 0 && <strong>{task.open_decision_count} 项{COPY.awaitingDecision}</strong>}
      {awaitingReview > 0 && <strong>{awaitingReview} 项成果待验收</strong>}
      {reworkItems > 0 && <strong>{reworkItems} 项返工待处理</strong>}
      {hasUnverified && <strong><span style={{ color: tone }}>{task.unverified_count} {tone ? COPY.unverifiedBadge : '项待核实'}</span></strong>}
      {!task.open_decision_count && !awaitingReview && !reworkItems && !hasUnverified && attention && <strong>{attention}</strong>}
      {/* 只有真有不可逆策略的步骤才说「不可逆」；其余只说发生过对外动作（T03）。 */}
      {hasUnverified && <span>{task.max_side_effect_level === 'irreversible' ? COPY.pendingIrreversible : COPY.pendingExternalEffect}</span>}
    </div>}
    {/* 首屏只给一个能办的动作：直接打开当前这个人该处理的那一份（T01/T02）。 */}
    {task.next_action && !readOnly && <div className="task-card-primary">
      <button type="button" className="ops-button task-primary-button" data-task-primary-action={task.next_action.kind}
        onClick={(event) => onSelect(event.currentTarget, task.next_action)}>{task.next_action.label}</button>
    </div>}
    <div className="task-card-meta">
      {/* 无待办、无异常时，运行次数、风险与心跳收进技术细节，首屏只留时间（T10）。 */}
      {quiet
        ? <details className="task-card-tech"><summary>技术细节</summary>
            <span>{task.run_count} 次运行</span>
            <TaskRisk level={task.max_side_effect_level} />
            <TaskWaitAndHeartbeat task={task} />
          </details>
        : <>
            <span>{task.run_count} 次运行</span>
            <TaskRisk level={task.max_side_effect_level} />
            <TaskWaitAndHeartbeat task={task} />
          </>}
      <time dateTime={task.updated_at} title={formatDate(task.updated_at)}>{formatDate(task.updated_at)}</time>
    </div>
    {actions}
    {task.current_run_id && onExpand && <div className="task-card-steps">
      <button type="button" className="task-quiet-button" data-task-card-focus="steps" aria-expanded={expanded} aria-controls={stepsId}
        aria-label={`${expanded ? '收起' : '展开'}步骤：${task.title || '未命名任务'}`}
        onClick={onExpand}>{expanded ? '收起步骤' : '展开步骤'}</button>
      <div id={stepsId} hidden={!expanded}>
        {steps}
      </div>
    </div>}
  </article>
}

function CardSteps({ snapshot: { nodes, partial, failed, refresh, loadMore }, openBranches }: {
  snapshot: ReturnType<typeof useRunStepSnapshot>; openBranches: Set<string>
}) {
  return <>
    {failed && <p role="alert" data-orchestra-motion="notice">{nodes ? '步骤刷新失败，仍显示上次读取结果。' : '步骤读取失败。'}
      <button className="task-quiet-button" type="button" data-task-card-focus="retry-steps" onClick={refresh}>重试</button></p>}
    {!nodes && !failed && <p role="status">正在读取步骤…</p>}
    {nodes && <TaskStepOverview nodes={nodes} partial={partial} onLoadMore={loadMore} openBranches={openBranches} />}
  </>
}

function TaskRisk({ level }: { level: TaskSummary['max_side_effect_level'] }) {
  if (!level) return null
  return <span style={{ color: level === 'irreversible' ? COLOR.danger : COLOR.inkMuted }}>
    {EFFECT_LABEL[level] ?? <UnknownState value={level} />}
  </span>
}

function TaskWaitAndHeartbeat({ task }: { task: TaskSummary }) {
  const { oldest_open_decision_age_seconds: wait, max_heartbeat_age_ms: heartbeat } = task
  return <>
    {wait != null && <span>最长等待 {formatAge(wait)}</span>}
    {heartbeat != null && <span>{wait != null && ' · '}最久未更新的心跳 {formatAge(heartbeat / 1000)}前</span>}
  </>
}

function formatAge(seconds: number): string {
  if (seconds > 0 && seconds < 1) return '不足 1 秒'
  if (seconds < 60) return `${Math.floor(seconds)} 秒`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${Math.floor(seconds % 60)} 秒`
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds / 60) % 60} 分`
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? '更新时间未知' : `更新于 ${date.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })} ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}

const titleStyle = { margin: 0, fontSize: FONT_PX.title, lineHeight: 1.3 } as const
const mutedStyle = { margin: '6px 0 0', color: COLOR.inkMuted, fontSize: FONT_PX.body } as const
const taskTitleStyle = { display: 'block', width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
  padding: 0, border: 0, background: 'transparent', color: COLOR.ink, fontSize: FONT_PX.body, fontWeight: 650,
  lineHeight: 1.5, textAlign: 'left' as const, cursor: 'pointer' }
const compactTitleStyle = { ...taskTitleStyle, display: '-webkit-box', whiteSpace: 'normal' as const,
  WebkitBoxOrient: 'vertical' as const, WebkitLineClamp: 2 }
const searchInputStyle = { minWidth: 0, width: 240, height: 44, padding: '0 12px', border: `1px solid ${COLOR.line}`, borderRadius: 8, color: COLOR.ink, fontSize: FONT_PX.body }
const buttonStyle = { minHeight: 44, padding: '0 16px', border: 0, borderRadius: 8, background: COLOR.link, color: '#ffffff', fontSize: FONT_PX.body, cursor: 'pointer' } as const
const quietButtonStyle = { minHeight: 44, padding: '0 14px', border: `1px solid ${COLOR.line}`, borderRadius: 8, background: COLOR.surface, color: COLOR.ink, fontSize: FONT_PX.body, cursor: 'pointer' } as const
const emptyStyle = { border: `1px dashed ${COLOR.line}`, borderRadius: 12, padding: 36, textAlign: 'center' as const, color: COLOR.inkMuted, fontSize: FONT_PX.body }
const errorStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: 14, borderRadius: 8, background: '#fff1f0', color: COLOR.danger, fontSize: FONT_PX.body } as const
const visuallyHidden = { position: 'absolute' as const, width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden' as const, clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap' as const, border: 0 }
