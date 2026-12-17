import type { Db } from '../infra/sqlite/driver.ts'
import { intParam, stringParam } from './http-query-params.ts'
import { listExecutionHistory } from './queries/execution-history.ts'
import { readRunUsage, usageParams } from './queries/run-usage.ts'
import { getRun, listRuns } from './queries/runs.ts'

export function executionReads(db: Db, secret: string) {
  return {
    listExecutionHistory: (params: Parameters<typeof listExecutionHistory>[1]) => listExecutionHistory(db, params),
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
