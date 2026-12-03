import { useEffect, useRef, useState } from 'react'
import type { ResourcesApi } from '../api/resources.ts'
import type { NodeRunView } from '../api/types.ts'
import { currentAttempts } from './runtime-topology.ts'
import { ACTIVE_NODE_STATES, executionState, nodeExecutionLabel, nodeExecutionPhase, waitingFor } from './task-node-status.ts'

const PAGE_LIMIT = 200
type StepRead = {
  api: ResourcesApi
  runId: string
  retry: number
  pages: number
  failed: boolean
  data?: { nodes: NodeRunView[]; partial: boolean; canLoadMore: boolean }
}

export function useRunStepSnapshot(api: ResourcesApi, runId: string | null, reloadVersion: number, retainPrevious = false) {
  const [snapshot, setSnapshot] = useState<StepRead>()
  const [retry, setRetry] = useState(0)
  const [pageRequest, setPageRequest] = useState<{ api: ResourcesApi; runId: string; pages: number }>()
  const pages = pageRequest?.api === api && pageRequest.runId === runId ? pageRequest.pages : 1
  const refreshRead = useRef<() => void>()
  useEffect(() => {
    if (!runId) return
    const controller = new AbortController()
    const current = () => !controller.signal.aborted
    const key = { api, runId, retry, pages }
    let reading = false
    let requested = false
    async function load() {
      requested = true
      if (reading) return
      reading = true
      while (requested && current()) {
        requested = false
        try {
          const data = await readStepWindow(api, key.runId, pages, current, controller.signal)
          if (data && current()) setSnapshot({ ...key, data, failed: false })
        } catch {
          if (current()) setSnapshot((previous) => ({
            ...key, failed: true, data: previous?.api === api && previous.runId === key.runId ? previous.data : undefined,
          }))
        }
      }
      reading = false
    }
    refreshRead.current = load
    return () => { controller.abort(); refreshRead.current = undefined }
  }, [api, runId, retry, pages])
  // A poll requests another read. Only a new source, run or page invalidates the one already in flight.
  useEffect(() => { refreshRead.current?.() }, [api, runId, retry, pages, reloadVersion])
  const sameRun = snapshot?.api === api && snapshot.runId === runId ? snapshot : undefined
  const current = sameRun?.retry === retry && sameRun.pages === pages ? sameRun : undefined
  const data = retainPrevious ? sameRun?.data : current?.failed ? undefined : current?.data
  const loadMore = current?.data?.canLoadMore && runId
    ? () => setPageRequest({ api, runId, pages: pages + 1 }) : undefined
  return { nodes: data?.nodes, partial: data?.partial, loadMore, failed: current?.failed, refresh: () => setRetry((value) => value + 1) }
}

const GROUPS = [
  { id: 'active', title: '进行中' },
  { id: 'capacity', title: '等待执行位' },
  { id: 'dependencies', title: '等待上游完成' },
  { id: 'ready', title: '就绪待派发' },
  { id: 'waiting', title: '等待条件' },
  { id: 'attention', title: '暂停、重试与异常' },
  { id: 'finished', title: '已结束' },
  { id: 'unknown', title: '状态待识别' },
] as const
type QueueGroup = (typeof GROUPS)[number]['id']

function queueGroup(node: NodeRunView): QueueGroup {
  const state = executionState(node)
  if (ACTIVE_NODE_STATES.has(state)) return 'active'
  if (state === 'waiting_capacity') return 'capacity'
  if (state === 'waiting_dependencies') return 'dependencies'
  if (state === 'ready') return 'ready'
  if (['done','cancelled','superseded'].includes(state)) return 'finished'
  if (['waiting','queued','queued_unknown'].includes(state)) return 'waiting'
  if (['blocked','failed'].includes(nodeExecutionPhase(node).tone)) return 'attention'
  return 'unknown'
}

type StepLabels = {
  titles: ReadonlyMap<string, string>
  namesakes: ReadonlyMap<string, string>
  references: ReadonlyMap<string, string>
}

function StepRows({ nodes, labels, groupTitle, joinParents }: {
  nodes: readonly NodeRunView[]; labels: StepLabels; groupTitle?: string; joinParents?: readonly string[]
}) {
  return <ul className="task-step-overview">
    {nodes.map((node) => {
      const waiting = waitingFor(node, labels.references)
      const label = groupTitle && executionState(node) === 'queued' ? '排队原因未记录' : nodeExecutionLabel(node)
      return <li key={node.node_id} data-tone={nodeExecutionPhase(node).tone}>
        <strong>{labels.titles.get(node.node_id)}</strong>
        {labels.namesakes.has(node.node_id) && <small>{labels.namesakes.get(node.node_id)}</small>}
        {label !== groupTitle && <span className="task-step-overview-status">{label}</span>}
        {node.attempt > 1 && <small>第 {node.attempt} 次尝试</small>}
        {joinParents && joinParents.length > 1 && <small className="task-step-waiting">汇合 · 依赖 {parentTitle(joinParents, labels)}</small>}
        {waiting && <small className="task-step-waiting">{waiting}</small>}
      </li>
    })}
  </ul>
}

type ParallelGroup = { key: string; parents: string[]; steps: NodeRunView[] }

function parentTitle(ids: readonly string[], labels: StepLabels) {
  return ids.map((id) => labels.references.get(id)).join('、')
}

/** A group has one exact set of direct predecessors. Traversal order expresses dependencies. */
function boardGroups(steps: readonly NodeRunView[]): ParallelGroup[] | undefined {
  const ids = new Set(steps.map(({ node_id }) => node_id))
  const pending = new Map<string, number>()
  const children = new Map<string, NodeRunView[]>()
  const groups = new Map<string, ParallelGroup>()
  const groupFor = new Map<string, ParallelGroup>()
  const ordered: NodeRunView[] = []
  for (const step of steps) {
    if (!step.node_id || !Array.isArray(step.depends_on) || step.depends_on.some((id) => !ids.has(id))) return undefined
    const parents = [...new Set(step.depends_on)].sort()
    const key = JSON.stringify(parents)
    let group = groups.get(key)
    if (!group) groups.set(key, group = { key, parents, steps: [] })
    group.steps.push(step)
    groupFor.set(step.node_id, group)
    pending.set(step.node_id, parents.length)
    if (parents.length === 0) ordered.push(step)
    for (const parent of parents) {
      const siblings = children.get(parent) ?? []
      siblings.push(step)
      children.set(parent, siblings)
    }
  }
  for (let index = 0; index < ordered.length; index++) {
    for (const child of children.get(ordered[index]!.node_id) ?? []) {
      const remaining = pending.get(child.node_id)! - 1
      pending.set(child.node_id, remaining)
      if (remaining === 0) ordered.push(child)
    }
  }
  if (ordered.length !== steps.length || groups.size === steps.length) return undefined
  return [...new Set(ordered.map(({ node_id }) => groupFor.get(node_id)!))]
}

function stepLabels(steps: readonly NodeRunView[]): StepLabels {
  const titles = new Map(steps.map((node, index) => [node.node_id, node.title || `未命名步骤 ${index + 1}`]))
  const byTitle = new Map<string, string[]>()
  for (const [id, title] of titles) {
    const matches = byTitle.get(title) ?? []
    matches.push(id)
    byTitle.set(title, matches)
  }
  const namesakes = new Map<string, string>()
  const references = new Map(titles)
  for (const matches of byTitle.values()) {
    if (matches.length < 2) continue
    matches.sort().forEach((id, index) => {
      const label = `同名步骤 ${index + 1}`
      namesakes.set(id, label)
      references.set(id, `${titles.get(id)}（${label}）`)
    })
  }
  return { titles, namesakes, references }
}

function BoardSteps({ steps, labels, partial, openBranches }: {
  steps: NodeRunView[]; labels: StepLabels; partial: boolean; openBranches?: Set<string>
}) {
  const groups = partial ? undefined : boardGroups(steps)
  if (!groups) return <StepRows nodes={steps} labels={labels} />
  return <div className="task-board-step-groups">
    {groups.map(({ key, parents, steps: group }) => {
      if (group.length === 1) return <StepRows key={key} nodes={group} labels={labels} joinParents={parents} />
      const active = group.filter((step) => ACTIVE_NODE_STATES.has(executionState(step))).length
      const done = group.filter((step) => executionState(step) === 'done').length
      const upstream = parentTitle(parents, labels)
      return <details key={key} open={openBranches?.has(key)} onToggle={(event) => {
        if (event.currentTarget.open) openBranches?.add(key)
        else openBranches?.delete(key)
      }}>
        <summary data-task-card-focus={`branch:${key}`}><strong>{upstream ? `${upstream}之后` : '运行起点'} · {group.length} 个并行步骤</strong>
          <small>{done} / {group.length} 步完成{active > 0 && ` · ${active} 步执行中`}</small>
        </summary>
        <StepRows nodes={group} labels={labels} />
      </details>
    })}
  </div>
}

export function TaskStepOverview({ nodes, queue = false, partial = nodes.length >= PAGE_LIMIT, openBranches, onLoadMore }: {
  nodes: readonly NodeRunView[]; onLoadMore?: () => void; queue?: boolean; partial?: boolean; openBranches?: Set<string>
}) {
  const steps = [...currentAttempts(nodes).values()]
  const labels = stepLabels(steps)
  const groups = new Map<QueueGroup, NodeRunView[]>()
  if (queue) {
    for (const node of steps) {
      const id = queueGroup(node)
      const group = groups.get(id) ?? []
      group.push(node)
      groups.set(id, group)
    }
  }
  return <>
    {!steps.length ? <p className="task-flow-empty">{nodes.length ? '读取到的记录中没有当前尝试。' : '这次运行暂无步骤记录。'}</p>
      : queue ? <div className="task-queue-groups">
      {GROUPS.map(({ id, title }) => {
        const group = groups.get(id)
        return group && <section key={id} aria-label={title} className="task-flow-steps">
          <header className="task-flow-section-head"><h3>{title}</h3><span>{group.length} 步</span></header>
          <StepRows nodes={group} labels={labels} groupTitle={title} />
        </section>
      })}
    </div> : <BoardSteps steps={steps} labels={labels} partial={partial} openBranches={openBranches} />}
    {partial && <p className="task-flow-empty">已读取 {nodes.length} 条尝试记录，仍有步骤未显示。
      {onLoadMore && <button type="button" className="task-quiet-button" onClick={onLoadMore}>继续读取步骤</button>}</p>}
  </>
}

export async function readStepWindow(api: ResourcesApi, runId: string,
  pages: number, current: () => boolean, signal?: AbortSignal) {
  const nodes = new Map<string, NodeRunView>()
  const seen = new Set<string>()
  let cursor: string | undefined
  let partial = false
  for (let i=0; i<pages; i++) {
    if (!current()) return undefined
    const { data } = await api.listNodes(runId, PAGE_LIMIT, cursor, undefined, signal)
    if (!current()) return undefined
    for (const item of data.items) {
      if (item.run_id !== runId) throw new Error('步骤归属变化')
      nodes.set(item.node_run_id, item)
    }
    cursor = data.next_cursor ?? undefined
    partial = Boolean(cursor || (data.has_more ?? data.items.length >= PAGE_LIMIT))
    if (!cursor) break
    if (seen.has(cursor)) throw new Error('步骤分页未前进，请重试')
    seen.add(cursor)
  }
  // 还有没读到的步骤时，再补一次「真正需要人处理」的：它们可能排在第 200 条之后（T05）。
  // 只有确实存在更多页才多发这一次请求。
  if (cursor) {
    const { data } = await api.listNodes(runId, 50, undefined, 'attention', signal)
    if (!current()) return undefined
    for (const item of data.items) {
      if (item.run_id !== runId) throw new Error('步骤归属变化')
      if (!nodes.has(item.node_run_id)) nodes.set(item.node_run_id, item)
    }
  }
  return { nodes:[...nodes.values()], partial, canLoadMore:Boolean(cursor) }
}
