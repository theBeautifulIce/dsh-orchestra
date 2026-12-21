import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { catalogKey, type CatalogWorkflow, type WorkflowCatalogPage, type WorkflowKind } from '../../core/local-workflow-catalog.ts'
import { ApiError } from '../api/client.ts'
import { createResourcesApi } from '../api/resources.ts'
import type { ClientCommandReservations } from '../dsh-command-reservations.ts'
import { centerClient, localPanelBase } from '../dsh-task-center-api.ts'
import { PanelHost } from '../panel-host.tsx'
import { ResourcePicker, resourceKey, type ResourceSource } from './resource-picker.tsx'
import { formatTaskDate } from './task-run-steps.tsx'
import { PanelShell, type PanelRoute } from './shell.tsx'
import { WorkflowCanvas, type RunBookmark } from './workflow-canvas.tsx'
import { WorkflowStatusBadge } from './workflow-list.tsx'

export type CatalogBookmark = {
  scope:WorkflowKind; workspace:string; status:string; query:string; search:string; cursor?:string
  key:string; history:RunBookmark
}
function bindingKey(row:CatalogWorkflow) {
  const {workspace_id,session_id,read_only,source_state}=row.origin
  return JSON.stringify([catalogKey(row),row.scope,workspace_id,session_id,!!read_only,source_state,row.readonly_publication])
}

type Props = {
  resume?: CatalogBookmark
  onNavigate: (route: PanelRoute) => void
  sources: ResourceSource[]
  clientCommands?: ClientCommandReservations
  onOpenRun: (origin: CatalogWorkflow['origin'], taskId: string, runId: string, bookmark:CatalogBookmark) => void
}
type Editor = { sourceId: string; workflowId?: string }
const labels = { reusable: '可复用', task_local: '任务专属' }
function sourceLabel(row: CatalogWorkflow, workspaces: WorkflowCatalogPage['workspaces']) {
  const { workspace_id, source_state, read_only } = row.origin
  return [workspaces.find(w => w.id === workspace_id)?.label ?? workspace_id,
    read_only ? '历史只读' : row.readonly_publication ? '等价发布 · 只读' : '',
    source_state === 'archived' ? '来源已归档' : source_state === 'unavailable' ? '来源已断开' : ''].filter(Boolean).join(' · ')
}

export function GlobalWorkflows({ resume, onNavigate, sources, clientCommands, onOpenRun }: Props) {
  const client = useMemo(() => centerClient(), [])
  const [scope, setScope] = useState<WorkflowKind>(resume?.scope??'reusable')
  const [search, setSearch] = useState(resume?.search??''), [query, setQuery] = useState(resume?.query??'')
  const [workspace, setWorkspace] = useState(resume?.workspace??''), [status, setStatus] = useState(resume?.status??'')
  const [cursor, setCursor] = useState(resume?.cursor), [version, setVersion] = useState(0)
  const [page, setPage] = useState<WorkflowCatalogPage>()
  const [error, setError] = useState('')
  const restore=useRef(resume)
  const [notice,notify]=useState('')
  const [history,showHistory]=useState<RunBookmark|true>()
  const opener=useRef<string>()
  const [selected, setSelected] = useState<CatalogWorkflow>()
  const [editor, setEditor] = useState<Editor>()
  const source = sources.find(s => s.id === editor?.sourceId)
  const ledgerId = selected?.origin.ledger_id
  const api = useMemo(() => ledgerId ? createResourcesApi(centerClient(ledgerId)) : undefined, [ledgerId])
  const reset = () => { setCursor(undefined); setVersion(n => n + 1) }
  useEffect(() => {
    const abort = new AbortController()
    setPage(undefined)
    setError('')
    void client.get<WorkflowCatalogPage>('/v1/local-workflows', {
      scope, query: query || undefined, workspace: workspace || undefined, status: status || undefined, cursor,
    }, abort.signal).then(({ data }) => {
      if (abort.signal.aborted) return
      if (!data?.counts || !Array.isArray(data.items) || !Array.isArray(data.workspaces)) throw Error('流程目录暂不可用，请检查插件版本。')
      setPage(data)
      const saved=restore.current
      if(saved){
        restore.current=undefined
        const match=data.items.find(item=>bindingKey(item)===saved.key)
        if(match){setSelected(match);showHistory(saved.history)}
        else notify('流程或来源权限已变化，已返回流程目录。')
      }
    }).catch(cause => {
      if (abort.signal.aborted) return
      restore.current=undefined
      if (cursor && cause instanceof ApiError && ['CURSOR_EXPIRED', 'CURSOR_FILTER_MISMATCH'].includes(cause.code)) {
        notify('目录已更新，已返回第一页。')
        setCursor(undefined)
      } else setError(cause instanceof Error ? cause.message : '读取流程失败，请重试。')
    })
    return () => abort.abort()
  }, [client, scope, query, workspace, status, cursor, version])

  // The task index stops polling on this route. Only the catalog response
  // describes this read connection. The editor has its own PanelHost.
  const render = (content: ReactNode) => <PanelShell rolesEnabled collaborationEnabled activeRoute="workflows" onNavigate={onNavigate}
    serviceConnected={!!page} connectionPending={!page && !error}>{content}</PanelShell>

  // Write tools use only an explicitly opened, independently guarded host
  // connection. A catalog request never opens an editor or resolves a session.
  if (editor) {
    const close = () => { setEditor(undefined); setSelected(undefined); reset() }
    return render(<section className="ops-page ops-resource-page">
      <header className="ops-page-header">
        <div><h1>{editor.workflowId ? '编辑流程' : '新建或编辑流程'}</h1>
          <p className="ops-meta">更改会保存到所选工作区。发布和执行仍需原有授权。</p></div>
        <button type="button" className="ops-button" onClick={close}>返回全部流程</button>
      </header>
      {!editor.workflowId && <ResourcePicker sources={sources} selected={source} onChange={sourceId => setEditor({ sourceId })} />}
      {source ? <>
        <p className="ops-meta">{source.label}</p>
        <PanelHost key={source.id} baseUrl={localPanelBase} fetcher={source.fetcher} initialRoute="workflows"
          initialWorkflowId={editor.workflowId} focusOnly onExitFocus={close} scopeLabel={source.label}
          workflowLaunchRequiresPlan clientCommands={clientCommands} />
      </> : (!sources.length || editor.workflowId) && <p role="status">没有可用的编辑来源。请先在 DSH 恢复对应工作区的授权。</p>}
    </section>)
  }
  const workspaces = page?.workspaces ?? []
  if (selected && api) {
    const { origin, workflow_id } = selected
    const binding = !origin.read_only && !selected.readonly_publication && origin.source_state === 'available'
      && sources.find(s => s.id === resourceKey(origin.workspace_id, origin.session_id))
    return render(<section className="ops-page">
      <div className="ops-actions">
        <span className="ops-meta">{labels[selected.scope]} · {sourceLabel(selected, workspaces)} · 运行记录仅含此来源</span>
      </div>
      <WorkflowCanvas key={catalogKey(selected)} workflowId={workflow_id} api={api} history={history}
        onBack={() => {opener.current=bindingKey(selected);setSelected(undefined);showHistory(undefined)}}
        onEdit={binding ? () => setEditor({ sourceId: binding.id, workflowId: workflow_id }) : undefined}
        onOpenRun={(task, run, at) => onOpenRun(origin, task, run, {
          scope,workspace,status,query,search,cursor,key:bindingKey(selected),history:{taskId:task,runId:run,cursor:at}
        })} />
    </section>)
  }
  const empty = page?.unavailable_ledgers ? '已读取的来源中没有匹配流程。'
    : workspace || status || query ? '没有符合条件的流程。'
    : scope === 'reusable' ? '还没有可复用流程。任务自动生成的流程保存在“任务专属”中。' : '还没有任务专属流程。'
  return render(<section className="ops-page ops-resource-page" aria-labelledby="catalog-title">
    <header className="ops-page-header">
      <div><h1 id="catalog-title" data-orchestra-motion="title">Workflow 管理</h1>
        <p className="ops-meta">查看流程定义与版本。要查实际分工、依赖和返工，请从运行记录进入任务全图。</p></div>
      <button type="button" className="ops-button ops-button--primary"
        onClick={() => setEditor({ sourceId: sources.find(s => s.active)?.id ?? '' })}>新建或编辑</button>
    </header>
    {notice&&<p role="status">{notice}</p>}
    <div className="ops-tabs" role="group" aria-label="流程类型">
      {(['reusable', 'task_local'] as const).map(kind => <button key={kind} type="button" aria-pressed={scope === kind}
        onClick={() => { setScope(kind); reset() }}>{labels[kind]}{page && ' (' + page.counts[kind] + ')'}</button>)}
    </div>
    <p className="ops-meta">{scope === 'reusable' ? '已发布并启用的流程可在所属工作区复用。' : '这些流程只属于原任务，试用记录也会保留在这里。'}</p>
    <div className="ops-surface">
      <div className="ops-surface-head ops-toolbar">
        <form role="search" className="ops-actions" onSubmit={e => { e.preventDefault(); setQuery(search.trim()); reset() }}>
          <input className="ops-field" aria-label="搜索 Workflow" maxLength={200} placeholder="搜索名称或 ID" value={search} onChange={e => setSearch(e.target.value)} />
          <button type="submit" className="ops-button">搜索</button>
          <select className="ops-field" aria-label="工作区筛选" value={workspace} onChange={e => { setWorkspace(e.target.value); reset() }}>
            <option value="">全部工作区</option>
            {workspace && !workspaces.some(w => w.id === workspace) && <option value={workspace}>{workspace}</option>}
            {workspaces.map(w => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
          <select className="ops-field" aria-label="启用状态" value={status} onChange={e => { setStatus(e.target.value); reset() }}>
            <option value="">全部状态</option><option value="active">已启用</option><option value="disabled">已停用</option>
          </select>
        </form>
        <button type="button" className="ops-button" onClick={reset}>{error ? '重试' : '刷新'}</button>
      </div>
      {error ? <p role="alert" className="ops-empty">{error}</p> : !page ? <p role="status" className="ops-empty">正在读取流程…</p> : <>
        {page.unavailable_ledgers > 0 && <p role="alert" className="ops-inset">{page.unavailable_ledgers} 个来源暂时无法确认，列表可能不完整。</p>}
        {!page.items.length ? <p className="ops-empty">{empty}</p> : <div className="ops-table-scroll">
          <table className="ops-table" aria-label="Workflow 列表">
            <thead><tr><th>名称与工作区</th><th>状态</th><th>版本</th><th>更新于</th><th>操作</th></tr></thead>
            <tbody>{page.items.map(row => <tr key={catalogKey(row)} data-orchestra-motion="row">
              <td><strong>{row.name}</strong><p className="ops-meta">{sourceLabel(row, workspaces)}</p>
                <details><summary>查看登记明细</summary><p>流程编号 {row.workflow_id} · 工作区 {row.origin.workspace_id} · 来源 {row.origin.session_id}</p></details></td>
              <td><WorkflowStatusBadge status={row.status} /></td>
              <td>{row.current_version === null ? '未发布' : 'v' + row.current_version}
                {row.draft_revision !== null && <p className="ops-meta">草稿 · 修订 {row.draft_revision}</p>}</td>
              <td><time dateTime={row.updated_at}>{formatTaskDate(row.updated_at)}</time></td>
              <td><div className="ops-actions">
                <button className="ops-button ops-button--link" type="button" ref={button=>{
                  if(button&&opener.current===bindingKey(row)){opener.current=undefined;button.focus()}
                }} onClick={() => {showHistory(undefined);setSelected(row)}}>查看流程</button>
                <button type="button" className="ops-button" onClick={()=>{showHistory(true);setSelected(row)}}>关联运行</button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}
        {(cursor || page.next_cursor) && <div className="ops-actions ops-inset">
          {cursor && <button type="button" className="ops-button" onClick={reset}>返回第一页</button>}
          {page.next_cursor && <button type="button" className="ops-button" onClick={() => setCursor(page.next_cursor ?? undefined)}>下一页</button>}
        </div>}
      </>}
    </div>
  </section>)
}
