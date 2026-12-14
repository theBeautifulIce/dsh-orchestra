import { OrchError } from '../../core/errors.ts'
import type { TaskLedgerOrigin } from '../../core/local-task-center.ts'
import { catalogKey, type CatalogWorkflow, type WorkflowCatalogPage, type WorkflowKind } from '../../core/local-workflow-catalog.ts'
import { localWorkflowAccess } from '../local-workflow-directory.ts'
import type { ReadCtx } from './read-tx.ts'
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts'

type Filter = { scope: WorkflowKind; limit: number; status?: string; query?: string; workspace?: string; cursor?: string }
type Row = Omit<CatalogWorkflow, 'origin' | 'readonly_publication'> & { route: string; equivalent: number }
type OriginSet = Map<string, TaskLedgerOrigin>
type Selection = { origins: OriginSet; sql: string; params: string[] }

export function legacySelection(ctx: ReadCtx, origin: TaskLedgerOrigin, imported: string[]): Selection {
  const access = localWorkflowAccess(ctx.tx, origin.ledger_id)
  // The current directory already serves these frozen publications. An old
  // unpublished draft is independent and must remain discoverable.
  const skip = imported.length ? ` AND (d.revision IS NOT NULL OR w.scope<>'reusable'
    OR w.workflow_id NOT IN (SELECT value FROM json_each(?)))` : ''
  return {
    origins: new Map([[origin.ledger_id, origin]]),
    sql: 'SELECT w.workflow_id, ? AS route, 0 AS equivalent FROM workflows w '
      + 'LEFT JOIN workflow_drafts d ON d.workflow_id=w.workflow_id AND d.published_version IS NULL '
      + 'WHERE 1=1' + access.sql + skip,
    params: [origin.ledger_id, ...access.params, ...(imported.length ? [JSON.stringify(imported)] : [])],
  }
}

export function profileSelection(sources: OriginSet): Selection {
  // Only the registered publisher and independently verified equivalent
  // publications can contribute rows. Never join on the active chat or names.
  const routes = [...sources].map(([scope, origin]) => [scope, origin.ledger_id])
  return {
    origins: new Map([...sources.values()].map(origin => [origin.ledger_id, origin])),
    sql: `WITH authorized AS (
      SELECT value ->> 0 AS source_scope, value ->> 1 AS route FROM json_each(?)
    ), bindings AS (
      SELECT workflow_id,source_scope FROM local_workflow_sources
      UNION SELECT workflow_id,source_scope FROM local_equivalent_workflow_sources
    )
    SELECT w.workflow_id, MIN(a.route) AS route,
      EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=w.workflow_id) AS equivalent
    FROM bindings b JOIN authorized a USING(source_scope)
      JOIN local_execution_sources s USING(source_scope) JOIN workflows w USING(workflow_id)
    WHERE w.scope='reusable' OR (w.scope='task_local' AND EXISTS (
      SELECT 1 FROM local_task_sources t WHERE t.task_id=w.owner_task_id AND t.source_scope=b.source_scope))
    GROUP BY w.workflow_id,s.workspace_id,s.workspace_path`,
    params: [JSON.stringify(routes)],
  }
}

const kind = 'local-workflows'
const compare = (a: string, b: string) => Buffer.compare(Buffer.from(b), Buffer.from(a))
export function workflowPage({ cursor, ...filter }: Filter) {
  const after = cursor ? decodeCursor(cursor, kind, filter) : undefined
  if (after && (typeof after.last_key !== 'string' || typeof after.last_id !== 'string')) {
    throw new OrchError('CURSOR_EXPIRED', '流程列表位置已失效')
  }
  const page: WorkflowCatalogPage = { items: [], counts: { reusable: 0, task_local: 0 },
    next_cursor: null, workspaces: [], unavailable_ledgers: 0 }
  function select({ tx }: ReadCtx, selection: Selection) {
    const { sql, origins, params } = selection
    let from = ` FROM (${sql}) p JOIN workflows w USING(workflow_id)
      LEFT JOIN workflow_drafts d ON d.workflow_id=w.workflow_id AND d.published_version IS NULL WHERE 1=1`
    const values = [...params]
    if (filter.status) { from += ' AND w.status=?'; values.push(filter.status) }
    if (filter.query) {
      from += ' AND (instr(lower(w.name),lower(?))>0 OR instr(lower(w.workflow_id),lower(?))>0)'
      values.push(filter.query, filter.query)
    }
    const counts = tx.get<{ reusable: number; task_local: number }>(
      "SELECT COUNT(*) FILTER (WHERE w.scope='reusable') AS reusable, COUNT(*) FILTER (WHERE w.scope='task_local') AS task_local" + from, values)!
    from += ' AND w.scope=?'
    values.push(filter.scope)
    if (after) {
      from += ' AND (w.updated_at, p.route || w.workflow_id) < (?,?)'
      values.push(after.last_key, after.last_id)
    }
    const items = tx.all<Row>(`SELECT p.route,p.equivalent,w.workflow_id,w.name,w.status,w.scope,CAST(w.current_version AS INTEGER) AS current_version,
      w.updated_at,d.revision AS draft_revision${from} ORDER BY w.updated_at DESC, p.route || w.workflow_id DESC LIMIT ?`,
    [...values, filter.limit + 1]).map(({ route, equivalent, ...row }) => {
      const origin = origins.get(route)
      if (!origin) throw new OrchError('FORBIDDEN', '流程来源未获授权')
      return { ...row, origin, readonly_publication: Boolean(equivalent) }
    })
    return { counts, items }
  }
  // Merge only completed snapshots. A failed/expired read contributes no rows
  // or counts. The look-ahead item bounds memory independently of ledger count.
  function merge(part: ReturnType<typeof select>) {
    page.counts.reusable += part.counts.reusable
    page.counts.task_local += part.counts.task_local
    page.items = page.items.concat(part.items)
      .sort((a, b) => compare(a.updated_at, b.updated_at) || compare(catalogKey(a), catalogKey(b)))
      .slice(0, filter.limit + 1)
  }
  function finish() {
    if (page.items.length > filter.limit) {
      page.items.pop()
      const last = page.items.at(-1)!
      page.next_cursor = encodeCursor(makeCursor(kind, filter, last.updated_at, catalogKey(last), 0))
    }
    return page
  }
  return { page, select, merge, finish }
}
