import type { Context } from '@deepseek-ai/cordis'
import { failEnvelope, OrchError } from '../core/errors.ts'
import { artifactBrowserPath, artifactDownloadPath } from './artifact-browser.ts'

export const routePath = '/api/orchestra.request'
export const chatRoutingPath = '/v1/settings/chat-routing'
export const taskCommandPath = '/v1/settings/task-command'
export const taskCommandCheckPath = '/v1/settings/task-command/check'
export const executionPermissionsPath = '/v1/settings/execution-permissions'
export const responseHeaders = ['content-type', 'content-disposition', 'cache-control', 'x-content-type-options']
const catalog = {
  GET: new Set([
    '/v1/local-workflows', '/v1/local-role-options','/v1/local-roles','/v1/local-role-history','/v1/local-role-metrics','/v1/local-task-center', '/v1/local-task-center/origin', '/v1/local-task-center/legacy-archive', '/v1/local-memory-history', '/v1/local-memory-history/items/get',
    '/v1/run-notes', '/v1/run-coordination',
    chatRoutingPath,
    taskCommandPath,
    executionPermissionsPath,
    '/v1/settings/execution-capacity', '/v1/settings/workflow-concurrency',
    '/health', '/v1/management-records', '/v1/activity', '/v1/artifacts', '/v1/artifacts/content', '/v1/artifacts/get', '/v1/attestations/get',
    '/v1/collaboration/scopes', '/v1/collaboration/scopes/get', '/v1/decisions', '/v1/decisions/get', '/v1/effects/review',
    '/v1/effects/unverified', '/v1/events', '/v1/events/stream', '/v1/evidence/get', '/v1/execution-history', '/v1/ledger/verify',
    '/v1/memory/batches', '/v1/memory/items/get', '/v1/model-escalation', '/v1/node-runs', '/v1/node-runs/get', '/v1/operations/get', '/v1/rework', '/v1/rework/get',
    '/v1/rework/holds', '/v1/rework/inspections', '/v1/rework/plan', '/v1/rework/topology', '/v1/runs', '/v1/runs/get', '/v1/run-usage', '/v1/run-trace', '/v1/settings/model-routing', '/v1/settings/planning-timeouts', '/v1/settings/result-review',
    '/v1/task-plans/by-task', '/v1/task-plans/progress', '/v1/task-plans/drafts', '/v1/task-plans/capability', '/v1/task-plans/get', '/v1/task-triggers', '/v1/tasks', '/v1/tasks/get', '/v1/tasks/recovery-preview',
    '/v1/workflows', '/v1/workflows/generate/capability', '/v1/workflows/get', '/v1/workflows/versions/get', '/v1/workspace/overview',
  ]),
  POST: new Set([
    '/v1/local-consult', '/v1/local-supervision', '/v1/local-roles', artifactBrowserPath,
    artifactDownloadPath,
    '/v1/run-notes', '/v1/run-coordination', '/v1/runs/stop',
    chatRoutingPath,
    taskCommandPath, taskCommandCheckPath,
    executionPermissionsPath,
    '/v1/settings/execution-capacity', '/v1/settings/workflow-concurrency',
    '/v1/collaboration/reassign', '/v1/collaboration/review', '/v1/collaboration/scopes', '/v1/decisions/acknowledge',
    '/v1/decisions/resolve', '/v1/effects/resolve', '/v1/model-escalation', '/v1/rework/hold', '/v1/rework/inspect',
    '/v1/rework/plan', '/v1/rework/plan/approve', '/v1/rework/request', '/v1/rework/review', '/v1/runs/start',
    '/v1/settings/model-routing', '/v1/settings/planning-timeouts', '/v1/settings/result-review', '/v1/task-plans', '/v1/task-plans/answer', '/v1/task-plans/confirm', '/v1/task-plans/discard', '/v1/task-plans/assignment', '/v1/task-plans/materials', '/v1/task-plans/materials/revoke', '/v1/tasks/archive', '/v1/tasks/control', '/v1/local-task-library', '/v1/workflows',
    '/v1/workflows/generate', '/v1/workflows/open-draft', '/v1/workflows/publish', '/v1/workflows/status', '/v1/workflows/test',
    '/v1/workflows/update',
  ]),
}

export function failure(status: number, code: ConstructorParameters<typeof OrchError>[0], message: string) {
  return Response.json(failEnvelope(0, new OrchError(code, message)), { status, headers: { 'cache-control': 'no-store' } })
}

export function validTarget(raw: string | null, method: string): URL | undefined {
  if (!raw || raw.length > 8192 || !/^\/(?:health|v1\/[a-z0-9/-]+)(?:\?|$)/u.test(raw) || /[\\#\u0000-\u001f]/u.test(raw)) return
  const target = new URL(raw, 'http://dsh.internal')
  const allowed = method === 'GET' ? catalog.GET : method === 'POST' ? catalog.POST : undefined
  return allowed?.has(target.pathname) ? target : undefined
}

export function localAuthority(request: Request): boolean {
  const authority = request.headers.get('host')
  if (!authority || request.headers.get('sec-fetch-site') === 'cross-site') return false
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/iu.test(authority)
}

export function localListener(host: Context): boolean {
  const address = host.get('webServer')?.host
  return address === undefined || /^(?:localhost|127\.0\.0\.1|::1|\[::1\])$/iu.test(address)
}
