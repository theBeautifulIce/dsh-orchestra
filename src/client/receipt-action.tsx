import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { createApiClient } from './api/client.ts'
import { createResourcesApi } from './api/resources.ts'
import { createLocalSessionFetcher, localPanelBase, selectedSession, workspaceForSession,
  type DshLocalPanelSources } from './dsh-local-panel.tsx'
import { ArtifactContent } from './panel/artifact-content.tsx'
import { taskStatusView } from './panel/tasks-screen.tsx'
import type { ArtifactView } from './api/types.ts'
import type { PanelReceiptLocation, ReceiptLocation } from '../core/receipt-location.ts'
import { isCurrentAttention, type AttentionHistory } from './receipt-attention-history.ts'
import type { OpenPanelReceipt } from './dsh-panel-navigation.ts'
import { THEMED_COLOR as COLOR, FONT_PX } from './panel/tokens.ts'

type Resources = ReturnType<typeof createResourcesApi>
type ReceiptPanel = { title: string; body?: string; artifact?: ArtifactView }

/**
 * 打开回执指向的对象（T16）。元数据只用于导航：这里按当前会话重新读一遍，
 * 归属、版本或权限变了就明确拒绝，绝不打开另一个任务的文件。
 */
async function readReceiptTarget(api: Resources, ref: ReceiptLocation): Promise<ReceiptPanel> {
  const { data: run } = await api.getRun(ref.runId)
  if (run.task_id !== ref.taskId || run.run_id !== ref.runId) throw new Error('此回执与当前任务不匹配')
  if (ref.kind === 'decision') {
    const { data } = await api.getDecision(ref.decisionId)
    if (data.run_id !== run.run_id || data.decision_id !== ref.decisionId) throw new Error('待办归属已变化')
    return { title: '本次待办', body: data.target_summary ?? '请打开待办详情核对。' }
  }
  if (ref.kind === 'artifact') {
    const { data: file } = await api.getArtifact(ref.artifactId)
    if (file.artifact_id !== ref.artifactId || file.run_id !== run.run_id || file.sha256 !== ref.sha256 || file.expired) {
      throw new Error('本版本成果不可用')
    }
    return { title: file.file_name ?? '本次成果', artifact: file }
  }
  return { title: run.task_title || '本次任务', body: '状态　' + (taskStatusView(run.status).label ?? '状态待识别') }
}

type ReceiptProps = { location: ReceiptLocation; sources: DshLocalPanelSources; openLocation?: OpenPanelReceipt }
type Attention = { title?: string; seq?: number; history?: AttentionHistory }

export function ReceiptAction({ location, sources, openLocation, attention }: ReceiptProps & { attention?: Attention }) {
  const sessions = useSyncExternalStore((cb) => sources.sessions.list.subscribe(cb), () => sources.sessions.list.getSnapshot())
  const workspaces = useSyncExternalStore((cb) => sources.workspaces.list.subscribe(cb), () => sources.workspaces.list.getSnapshot())
  // 切换会话/工作区后旧回执不再展示，晚到的结果也不会落到新会话（T16）。
  if (selectedSession(sessions) !== location.sessionId
    || workspaceForSession(location.sessionId, workspaces) !== location.workspaceId) return null
  if (attention && location.kind !== 'artifact') return <CurrentAttention key={JSON.stringify(location)} location={location}
    sources={sources} openLocation={openLocation} attention={attention} />
  return <ScopedReceipt key={JSON.stringify(location)} location={location} sources={sources} openLocation={openLocation} />
}

function CurrentAttention({ attention, location, ...props }: ReceiptProps & { location: PanelReceiptLocation; attention: Attention }) {
  const projection = attention.history?.(location.sessionId)
  const subscribe = useCallback((listener: () => void) => projection?.subscribe?.(listener) ?? (() => {}), [projection])
  const visible = useSyncExternalStore(subscribe, () => isCurrentAttention(projection, location, attention.seq))
  if (!visible) return null
  return <div>{attention.title && <span>{attention.title}</span>}
    <ScopedReceipt {...props} location={location} />
  </div>
}

function ScopedReceipt({ location, sources, openLocation }: {
  location: ReceiptLocation; sources: DshLocalPanelSources; openLocation?: OpenPanelReceipt
}) {
  const api = useMemo(() => createResourcesApi(createApiClient(localPanelBase,
    createLocalSessionFetcher(sources, location.workspaceId, location.sessionId))),
  [sources, location.workspaceId, location.sessionId])
  const [panel, setPanel] = useState<ReceiptPanel>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigates = openLocation && location.kind !== 'artifact'
  const label = location.kind === 'artifact' ? '打开这份成果' : location.kind === 'decision'
    ? navigates ? '前往审批中心' : '查看这项待办' : '查看任务状态'
  async function show() {
    setBusy(true)
    setError('')
    try {
      if (openLocation && location.kind !== 'artifact') await openLocation(location)
      else setPanel(await readReceiptTarget(api, location))
    }
    catch { setError('暂时无法打开。请在来源会话的 Orchestra 面板中查看此任务：' + location.taskId) }
    finally { setBusy(false) }
  }
  return <section aria-label="回执详情" style={{ marginTop: 6 }}>
    <button type="button" aria-expanded={navigates ? undefined : panel !== undefined} disabled={busy}
      style={{ minHeight: 44, padding: '9px 14px', border: `1px solid ${COLOR.line}`, borderRadius: 8,
        background: navigates ? COLOR.link : COLOR.surface, color: navigates ? '#ffffff' : COLOR.ink,
        fontFamily: 'inherit', fontSize: FONT_PX.body, fontWeight: 600, cursor: busy ? 'wait' : 'pointer' }}
      onClick={() => panel ? setPanel(undefined) : void show()}>{panel ? '收起' : busy ? '正在读取…' : label}</button>
    {error && <p role="alert" style={{ margin: '4px 0', color: '#b42318' }}>{error}</p>}
    {panel && <div style={{ marginTop: 4 }}>
      <strong>{panel.title}</strong>
      {panel.artifact ? <ArtifactContent api={api} artifact={panel.artifact} autoPreview /> : <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 240, overflow: 'auto', margin: '4px 0' }}>{panel.body}</pre>}
    </div>}
  </section>
}
