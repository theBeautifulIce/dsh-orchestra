import { OrchError } from '../core/errors.ts'
import { MODEL_COMPLEXITIES, MODEL_REF_RE, type ModelCatalogSnapshot, type ModelRouting } from './model-routing.ts'
import { type DshExecutionModel, type PinnedModel, type CatalogRoute, waitForCatalog } from './dsh-model-session.ts'

export const MODEL_CATALOG_TIMEOUT_MS = 5_000

export type ExecutionCatalogOptions = {
  models: readonly DshExecutionModel[]
  loadModelCatalog?: () => Promise<ModelCatalogSnapshot & { profiles: readonly CatalogRoute[] }>
  sessionExecutionModelRef?: () => string | undefined
  sessionExecutionModelRefForNode?: (nodeRunId: string) => string | undefined
  recommend: ModelRouting['recommend']
}

export function createExecutionCatalog(options: ExecutionCatalogOptions) {
  function indexRoutes(models: readonly CatalogRoute[]) {
    const index = new Map<string, CatalogRoute>()
    for (const entry of models) {
      if (!MODEL_REF_RE.test(entry.ref) || !entry.provider.trim() || !entry.model.trim()
        || (entry.capacity !== null && !MODEL_COMPLEXITIES.includes(entry.capacity)) || index.has(entry.ref)) {
        throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'DSH 执行模型配置不合法或重复')
      }
      index.set(entry.ref, Object.freeze({ ...entry }))
    }
    return index
  }
  let routes = indexRoutes(options.models)
  if (!routes.size && !options.loadModelCatalog) throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'DSH 派发需要至少一个已批准模型')
  let unavailableProviders: readonly string[] = []
  let catalogSessionModelRef: string | undefined
  const nodeSessionModelRef = (nodeRunId: string) => options.sessionExecutionModelRefForNode
    ? options.sessionExecutionModelRefForNode(nodeRunId) : options.sessionExecutionModelRef?.()
  const catalogLifetime = new AbortController()
  let refreshPending: Promise<void> | undefined
  async function refresh(signal?: AbortSignal) {
    signal?.throwIfAborted()
    catalogLifetime.signal.throwIfAborted()
    if (!refreshPending) {
      const deadline = new AbortController()
      const timer = setTimeout(() => deadline.abort(new OrchError('SERVICE_UNAVAILABLE',
        'DSH 模型目录读取超时，当前无法确认可用模型。请检查供应商连接后重新读取。')), MODEL_CATALOG_TIMEOUT_MS)
      const flightSignal = AbortSignal.any([catalogLifetime.signal, deadline.signal])
      const operation = Promise.resolve().then(() => {
        flightSignal.throwIfAborted()
        return options.loadModelCatalog!()
      })
      // The native controller has no cancellation argument. Apply only the result
      // of the flight that settled before its deadline, even if the SDK resolves later.
      refreshPending = waitForCatalog(operation, flightSignal).then((catalog) => {
        flightSignal.throwIfAborted()
        routes = indexRoutes(catalog.profiles)
        unavailableProviders = catalog.unavailable_providers ?? []
        catalogSessionModelRef = catalog.session_execution_model_ref
      }).catch((error) => {
        if (error instanceof OrchError) throw error
        throw new OrchError('SERVICE_UNAVAILABLE', 'DSH 模型目录暂不可用。请检查供应商连接后重新读取。')
      }).finally(() => {
        clearTimeout(timer)
        refreshPending = undefined
      })
    }
    return signal ? waitForCatalog(refreshPending, signal) : refreshPending
  }
  function stopModelRefresh() {
    catalogLifetime.abort(new OrchError('SERVICE_UNAVAILABLE', 'DSH 模型目录服务正在关闭'))
  }

  function routing(): ModelRouting {
    return { get profiles() {
      return [...routes.values()].flatMap((model) => model.capacity === null ? [] : [{ ...model, capacity: model.capacity }])
    }, recommend: options.recommend, ...(options.loadModelCatalog ? {
      refresh, catalog: (context) => {
        const scoped = Boolean(context && options.sessionExecutionModelRefForNode)
        const ref = context ? nodeSessionModelRef(context.nodeRunId) : options.sessionExecutionModelRef?.()
        // A profile catalog may have no single source default. Scoped execution
        // resolves the persisted node origin, never another current session.
        const current = scoped && catalogSessionModelRef === undefined || ref === catalogSessionModelRef
        return { profiles: [...routes.values()], unavailable_providers: unavailableProviders,
          ...(ref && current && routes.has(ref) ? { session_execution_model_ref: ref } : {}) }
      },
    } : {}) }
  }

  async function resolvePlanningModel(ref: string, effort: string | null, signal: AbortSignal): Promise<PinnedModel> {
    if (options.loadModelCatalog) await refresh(signal)
    signal.throwIfAborted()
    const route = routes.get(ref)
    if (!route) throw new OrchError('FORBIDDEN', 'DSH 当前模型目录中没有所选主脑模型，请检查供应商或更改主脑模型设置')
    if (effort !== null && !route.reasoning?.efforts.some(({ id }) => id === effort)) {
      throw new OrchError('FORBIDDEN', '所选主脑模型的思考深度已不可用，请更改主脑模型设置')
    }
    return { provider: route.provider, model: route.model, reasoningEffort: effort }
  }

  return {
    hasRoute: (ref: string) => routes.has(ref),
    routeFor: (ref: string) => routes.get(ref),
    nodeSessionModelRef,
    resolvePlanningModel,
    routing,
    stopModelRefresh,
  }
}
