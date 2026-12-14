import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import { withLegacyTaskLedger, type Activation } from './engine-v2-cutover.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { authorizeLocalProfileHttp } from './local-profile-http.ts'
import { localProfileActivation, profileLedgerPresent, profilePublicOrigin, profileReadSources, withAuthorizedProfileReader } from './local-profile-reads.ts'
import { authorizeLedger, legacyOrigins, listLedgerIds, publicOrigin, sourceState, type LedgerOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { localAuthorityScope } from './local-task-authority.ts'
import { assertLocalWorkflowAccess } from './local-workflow-directory.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { readRunPage } from './queries/runs.ts'
import { legacySelection, profileSelection, workflowPage } from './queries/workflow-catalog.ts'
import { readWorkflowSnapshot } from './queries/workflows.ts'

type Options = { directory: string; human: string; registry: LocalRegistry; profile?: LocalProfileAuthority }
type Source = { origin: LedgerOrigin; state: TaskLedgerOrigin['source_state'] }
const badInput = () => new OrchError('PAYLOAD_SCHEMA_INVALID', '流程目录查询参数无效')
const denied = () => new OrchError('FORBIDDEN', '流程来源未获授权或已变化')
const cursor = z.string().min(1).max(4096).optional()
const list = z.strictObject({
  scope: z.enum(['reusable', 'task_local']).default('reusable'),
  workspace: z.string().min(1).max(256).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  query: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20), cursor,
})
const detail = z.strictObject({ workflow_id: z.string().min(1).max(256) })
const runs = detail.extend({ limit: z.coerce.number().int().min(1).max(100).default(30), cursor })

function params(target: URL) {
  const values = Object.fromEntries(target.searchParams)
  if (Object.keys(values).length !== target.searchParams.size) throw badInput()
  return values
}

function checkSource(source: Source, { registry, human }: Options) {
  if (sourceState(source.origin, registry, human) !== source.state) throw denied()
}

// Frozen history and the working copy of a settling task have different proofs.
// Authenticate and project in a single read transaction, including pre-082 ledgers.
function history<T>(options: Options, master: string, activation: Activation | undefined,
  id: string, legacy: LedgerOrigin | undefined, read: (ctx: ReadCtx, source: Source) => T): T {
  const { directory, registry, human } = options
  return withLegacyTaskLedger(directory, id, activation, master, db => withReadTxOnReader(db, ctx => {
    const { origin, state } = authorizeLedger(db, id, master, registry, human, legacy)
    if (activation && !activation.settlementIds?.includes(id)) {
      const stamp = activation.backups.find(item => item.ledger_id === id)
      if (!stamp || db.epoch !== stamp.epoch || ctx.as_of_seq !== stamp.as_of_seq) throw denied()
    }
    localAuthorityScope(ctx.tx, id)
    const result = read(ctx, { origin, state })
    checkSource({ origin, state }, options)
    return result
  }))
}

function importedPublications(ctx: ReadCtx, sources: Map<string, TaskLedgerOrigin>, activation: Activation) {
  const imported = new Map<string, string[]>()
  const stamps = new Map(activation.backups.map(stamp => [stamp.ledger_id, stamp]))
  const rows = ctx.tx.all<{ workflow_id: string; source_scope: string; source_epoch: number; source_as_of_seq: number }>(`
    SELECT workflow_id,source_scope,source_epoch,source_as_of_seq FROM local_imported_workflow_versions
    UNION SELECT workflow_id,source_scope,source_epoch,source_as_of_seq FROM local_equivalent_workflow_sources`)
  for (const row of rows) {
    const id = row.source_scope, stamp = stamps.get(id)
    if (!sources.has(id) || !stamp || stamp.epoch !== row.source_epoch || stamp.as_of_seq !== row.source_as_of_seq) continue
    const ids = imported.get(id) ?? []
    ids.push(row.workflow_id)
    imported.set(id, ids)
  }
  return imported
}

export async function readWorkflowCatalog(options: Options, master: string, target: URL, signal: AbortSignal) {
  const parsed = list.safeParse(params(target))
  if (!parsed.success) throw badInput()
  const filter = parsed.data, result = workflowPage(filter)
  const { directory, registry, human, profile } = options
  const ids = listLedgerIds(directory), legacy = legacyOrigins(registry, human, ids)
  const observed: Source[] = []
  const started = performance.now()
  const check = () => {
    signal.throwIfAborted()
    if (performance.now() - started > 5000) throw new OrchError('QUERY_TIMEOUT', '读取流程目录超时，请重试')
  }
  const matches = (source: Source) => !filter.workspace || filter.workspace === source.origin.workspaceId
  const activation = profile && master ? localProfileActivation(directory, profile, master) : undefined
  let imported = new Map<string, string[]>()
  if (profile && activation) {
    const current = withAuthorizedProfileReader(directory, profile, master, (_db, ctx) => {
      const sources = new Map<string, TaskLedgerOrigin>()
      for (const source of profileReadSources(ctx, profile, registry).values()) {
        if (!matches(source)) continue
        observed.push(source)
        sources.set(source.origin.identity, profilePublicOrigin(profile, source.origin, source.state))
      }
      return { part: result.select(ctx, profileSelection(sources)), imported: importedPublications(ctx, sources, activation) }
    })
    result.merge(current.part)
    imported = current.imported
  } else if (profile && profileLedgerPresent(directory, profile)) {
    result.page.unavailable_ledgers++
  }
  let scanned = 0
  for (const id of ids) {
    if (++scanned % 16 === 0) await new Promise<void>(resolve => setImmediate(resolve))
    check()
    try {
      const part = history(options, master, activation, id, legacy.get(id), (ctx, source) => {
        if (!matches(source)) return
        observed.push(source)
        const origin = { ...publicOrigin(source.origin, source.state), ...(activation && { read_only: true }) }
        return result.select(ctx, legacySelection(ctx, origin, imported.get(id) ?? []))
      })
      if (part) result.merge(part)
    } catch {
      result.page.unavailable_ledgers++
    }
  }
  if (profile && master && localProfileActivation(directory, profile, master)?.directory !== activation?.directory) throw denied()
  for (const source of observed) checkSource(source, options)
  result.page.workspaces = registry.list().map(w => ({ id: w.id, label: w.path.split(/[\\/]/).filter(Boolean).at(-1) ?? w.id }))
  check()
  return result.finish()
}

// A catalog key is a locator only. Revalidate membership and the original
// authorization for every definition and every page of its run history.
export function readWorkflowResource(options: Options, master: string, id: string, target: URL) {
  if (!/^[a-f0-9]{64}$/u.test(id)) throw denied()
  const { directory, registry, human, profile } = options
  const values = params(target)
  const runQuery = target.pathname === '/v1/runs' ? runs.safeParse(values) : undefined
  const input = runQuery ?? detail.safeParse(values)
  if (!input.success) throw badInput()
  const read = (ctx: ReadCtx, sourceScope: string) => {
    const workflowId = input.data.workflow_id
    if (runQuery?.success) {
      assertLocalWorkflowAccess(ctx.tx, workflowId, sourceScope)
      if (!ctx.tx.get('SELECT 1 FROM workflows WHERE workflow_id=?', [workflowId])) throw denied()
      const page = readRunPage(ctx, { workflow_id: workflowId, cursor: runQuery.data.cursor, localSourceScope: sourceScope }, runQuery.data.limit)
      return { item: { items: page.items, next_cursor: page.next_cursor }, as_of_seq: page.as_of_seq }
    }
    return readWorkflowSnapshot(ctx, workflowId, sourceScope)
  }
  if (listLedgerIds(directory).has(id)) {
    const activation = profile && localProfileActivation(directory, profile, master)
    return history(options, master, activation, id, legacyOrigins(registry, human, new Set([id])).get(id), ctx => read(ctx, id))
  }
  if (!profile) throw denied()
  return withAuthorizedProfileReader(directory, profile, master, (db, ctx) => {
    const source = profileReadSources(ctx, profile, registry).get(id)
    if (!source) throw denied()
    authorizeLocalProfileHttp({ db, assertCurrent: () => checkSource(source, options) }, source.origin.identity, 'GET', target)
    const result = read(ctx, source.origin.identity)
    checkSource(source, options)
    return result
  })
}
