import { okEnvelope } from '../core/errors.ts'
import type { ServerQueries } from './server.ts'
import { activityBrowseParams } from './queries/activity-browse.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import { intParam, stringParam } from './http-query-params.ts'
import { listExecutionHistory } from './queries/execution-history.ts'
import { readRunTrace, traceParams } from './queries/run-trace.ts'
import { readRunUsage, usageParams } from './queries/run-usage.ts'
import { getRun, listRuns } from './queries/runs.ts'

export function executionReads(db: Db, secret: string, isWaiting?: (id: string) => boolean) {
  return {
    listExecutionHistory: (params: Parameters<typeof listExecutionHistory>[1]) => listExecutionHistory(db, params),
    runTrace: (url: URL, actor?:string, source?:string) => readRunTrace(db, traceParams(url), isWaiting, {secret,actor,source}),
    runUsage: (url: URL) => readRunUsage(db, secret, usageParams(url)),
    listRuns: (query: Parameters<typeof listRuns>[1]) => listRuns(db, query),
    getRun: (runId: string) => getRun(db, runId),
  }
}

export type ExecutionReads = ReturnType<typeof executionReads>
export function executionHistoryParams(url: URL) {
  return {
    taskId: stringParam(url, 'task_id', 256), runId: stringParam(url, 'run_id', 256), nodeId: stringParam(url, 'node_run_id', 256),
    before: intParam(url, 'before', Number.MAX_SAFE_INTEGER), limit: intParam(url, 'limit', 35),
    filter: stringParam(url, 'filter', 24),
  }
}

export function readExecutionRoute(queries: ServerQueries, url: URL, scope: { localSourceScope?: string }, actor?:string) {
  if (url.pathname === '/v1/run-usage' && queries.runUsage) {
    const { as_of_seq, data } = queries.runUsage(url)
    return okEnvelope(as_of_seq, data)
  }
  if (url.pathname === '/v1/run-trace' && queries.runTrace) {
    const { as_of_seq, data } = queries.runTrace(url,actor,scope.localSourceScope)
    return okEnvelope(as_of_seq, data)
  }
  if (url.pathname === '/v1/execution-history') {
    const { as_of_seq, ...data } = queries.listExecutionHistory(executionHistoryParams(url))
    return okEnvelope(as_of_seq, data)
  }
  if (url.pathname === '/v1/activity') {
    const { as_of_seq, ...data } = queries.listEventHistory({ ...scope, ...activityBrowseParams(url),
      runId: stringParam(url, 'run_id', 256), taskId: stringParam(url, 'task_id', 256),
      beforeSeq: intParam(url, 'before_seq', Number.MAX_SAFE_INTEGER), limit: Math.min(intParam(url, 'limit', 40), 100),
      filter: stringParam(url, 'filter', 24) })
    return okEnvelope(as_of_seq, data)
  }
}
