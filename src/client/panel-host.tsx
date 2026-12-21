import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { ApiError, createApiClient, type ApiClient, type FetchLike } from './api/client.ts'
import { createConnectedEventStream } from './api/event-stream.ts'
import type { StreamStatus } from './api/sse.ts'
import { usePanelSourceKey } from './panel/source-key.ts'
import { PanelApp, type PanelAppProps } from './panel/app.tsx'
import type { PanelRoute } from './panel/shell.tsx'
import type { ClientCommandReservations } from './dsh-command-reservations.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'

export type PanelHostProps = {
  /** 服务地址，例如 http://127.0.0.1:8787 */
  baseUrl: string
  /** 宿主自己的 fetch（带鉴权头也行）；不给就用全局 fetch。 */
  fetcher?: FetchLike
  /** 宿主已经建好的 API 客户端；给了就不再新建。 */
  client?: ApiClient
  /** 事件流请求的附加参数（请求头等）。 */
  requestInit?: Omit<RequestInit, 'method' | 'signal'>
  /** 面板版本；宿主拿不到就传空，设置屏显示「未知」。 */
  panelVersion?: string
  /** 首屏路由；不给就是任务页。 */
  initialRoute?: PanelRoute
  initialWorkflowId?: string
  leaveGuard?: PanelAppProps['leaveGuard']
  onGlobalNavigate?: PanelAppProps['onGlobalNavigate']
  initialLocation?: PanelReceiptLocation
  initialTaskId?: string
  initialTaskAction?: import('./api/types.ts').TaskNextAction
  embeddedResource?: boolean
  focusOnly?: boolean
  onExitFocus?: () => void
  /** 宿主要求从已发布流程启动前先确认任务计划。 */
  workflowLaunchRequiresPlan?: boolean
  scopeLabel?: string
  clientCommands?: ClientCommandReservations
}

export type PanelHostStatus = {
  serviceConnected?: boolean
  protocolMismatch?: boolean
  phase?: string
  streamStatus?: StreamStatus
  memoryEnabled?: boolean
  memoryProposalOnly?: boolean
  modelRoutingEnabled?: boolean
  planningTimeoutsEnabled?: boolean
  executionCapacityEnabled?: boolean
  workflowConcurrencyEnabled?: boolean
  nativeCommandSettingsEnabled?: boolean
  nativeExecutionPermissionsEnabled?: boolean
  modelEscalationEnabled?: boolean
  collaborationEnabled?: boolean
  reworkEnabled?: boolean
  taskTriggersEnabled?: boolean
  reworkPlannerEnabled?: boolean
  runNotesEnabled?: boolean
  runStopEnabled?: boolean
}

/** 宿主正式入口：把 API 客户端、事件流与面板组装起来，外部宿主一行接入。 */
export function createPanelHost(options: PanelHostProps): () => ReactElement {
  function BoundPanelHost(): ReactElement {
    return <PanelHost {...options} />
  }
  BoundPanelHost.displayName = 'PanelHost'
  return BoundPanelHost
}

export function PanelHost(props: PanelHostProps): ReactElement {
  const source = usePanelSourceKey(props)
  return <BoundSource key={source} {...props} />
}

function BoundSource(props: PanelHostProps): ReactElement {
  const fetcher = useMemo<FetchLike>(
    () => props.fetcher ?? globalThis.fetch.bind(globalThis),
    [props.fetcher],
  )
  const client = useMemo<ApiClient>(
    () => props.client ?? createApiClient(props.baseUrl, fetcher),
    [props.client, props.baseUrl, fetcher],
  )
  const requestInitRef = useRef(props.requestInit)
  useEffect(() => {
    requestInitRef.current = props.requestInit
  }, [props.requestInit])

  const [status, setStatus] = useState<PanelHostStatus>({})
  const probeGeneration = useRef(0)

  // 新来源必须等自己的 /health 回执。失败重试仍保留同一来源的设置表单。
  const probe = useCallback(async (): Promise<boolean> => {
    const generation = ++probeGeneration.current
    try {
      const result = await client.get<{ ok?: boolean; phase?: string; epoch?: number; memory_enabled?: boolean; memory_proposal_only?: boolean; model_routing_enabled?: boolean; planning_timeouts_enabled?: boolean; execution_capacity_enabled?: boolean; workflow_concurrency_enabled?: boolean; native_command_settings_enabled?: boolean; native_execution_permissions_enabled?: boolean; model_escalation_enabled?: boolean; collaboration_enabled?: boolean; rework_enabled?: boolean; rework_planner_enabled?: boolean; run_notes_enabled?: boolean; run_stop_enabled?: boolean; task_triggers_enabled?: boolean }>('/health')
      if (generation !== probeGeneration.current) return false
      setStatus({
        serviceConnected: true,
        protocolMismatch: false,
        phase: typeof result.data.phase === 'string' ? result.data.phase : undefined,
        memoryEnabled: typeof result.data.memory_enabled === 'boolean' ? result.data.memory_enabled : undefined,
        memoryProposalOnly: result.data.memory_proposal_only === true,
        modelRoutingEnabled: result.data.model_routing_enabled === true,
        planningTimeoutsEnabled: result.data.planning_timeouts_enabled === true,
        executionCapacityEnabled: result.data.execution_capacity_enabled === true,
        workflowConcurrencyEnabled: result.data.workflow_concurrency_enabled === true,
        nativeCommandSettingsEnabled: result.data.native_command_settings_enabled === true,
        nativeExecutionPermissionsEnabled: result.data.native_execution_permissions_enabled === true,
        modelEscalationEnabled: result.data.model_escalation_enabled === true,
        collaborationEnabled: result.data.collaboration_enabled === true,
        runNotesEnabled: result.data.run_notes_enabled === true,
        runStopEnabled: result.data.run_stop_enabled === true,
        reworkEnabled: result.data.rework_enabled === true,
        taskTriggersEnabled: result.data.task_triggers_enabled === true,
        reworkPlannerEnabled: result.data.rework_planner_enabled === true,
      })
      return true
    } catch (error) {
      if (generation !== probeGeneration.current) return false
      const mismatch = error instanceof ApiError && error.code === 'PROTOCOL_VERSION_MISMATCH'
      setStatus(previous => ({
        ...previous,
        serviceConnected: mismatch,
        phase: undefined,
        protocolMismatch: mismatch ? true : undefined,
      }))
      return false
    }
  }, [client])

  useEffect(() => {
    void probe()
    return () => { probeGeneration.current += 1 }
  }, [probe])

  // 事件流回调是面板实时状态的唯一来源；身份必须稳定，否则面板会不停重建事件流。
  const createEventStream = useCallback(
    (onInvalidate: (type: string) => void, onStatus: (status: StreamStatus) => void) =>
      createConnectedEventStream({
        client,
        fetcher,
        baseUrl: props.baseUrl,
        requestInit: requestInitRef.current,
        onInvalidate,
        onStatus,
      }),
    [client, fetcher, props.baseUrl],
  )

  return <PanelApp
    client={client}
    serviceConnected={status.serviceConnected}
    protocolMismatch={status.protocolMismatch}
    initialRoute={props.initialRoute}
    initialWorkflowId={props.initialWorkflowId}
    onGlobalNavigate={props.onGlobalNavigate}
    leaveGuard={props.leaveGuard}
    initialLocation={props.initialLocation}
    initialTaskId={props.initialTaskId}
    initialTaskAction={props.initialTaskAction}
    embeddedResource={props.embeddedResource}
    focusOnly={props.focusOnly}
    onExitFocus={props.onExitFocus}
    workflowLaunchRequiresPlan={props.workflowLaunchRequiresPlan}
    scopeLabel={props.scopeLabel}
    runNotesEnabled={status.runNotesEnabled}
    runStopEnabled={status.runStopEnabled}
    memoryEnabled={status.serviceConnected ? status.memoryEnabled : undefined}
    memoryProposalOnly={status.serviceConnected && status.memoryProposalOnly}
    modelRoutingEnabled={status.modelRoutingEnabled}
    planningTimeoutsEnabled={status.planningTimeoutsEnabled}
    executionCapacityEnabled={status.executionCapacityEnabled}
    workflowConcurrencyEnabled={status.workflowConcurrencyEnabled}
    nativeCommandSettingsEnabled={status.nativeCommandSettingsEnabled}
    clientCommands={props.clientCommands}
    nativeExecutionPermissionsEnabled={status.nativeExecutionPermissionsEnabled}
    collaborationEnabled={status.collaborationEnabled}
    reworkEnabled={status.reworkEnabled}
    taskTriggersEnabled={status.taskTriggersEnabled}
    modelEscalationEnabled={status.modelEscalationEnabled}
    reworkPlannerEnabled={status.reworkPlannerEnabled}
    createEventStream={createEventStream}
    servicePhase={status.phase}
    panelVersion={props.panelVersion}
    refreshServiceStatus={probe}
  />
}
