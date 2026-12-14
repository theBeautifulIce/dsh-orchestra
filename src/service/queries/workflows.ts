import { terminalRunSql } from '../../infra/db/terminal-status.ts'
import { OrchError } from '../../core/errors.ts'
import { validateSaveLayer, type ValidationIssue } from '../../core/workflow-doc.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { countWorkflowCriticalApprovals, type WorkflowDraftTest } from '../commands/workflows.ts'
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts'
import { withReadTx, type ReadCtx } from './read-tx.ts'
import { localWorkflowAccess, assertLocalWorkflowAccess, equivalentImportedWorkflow } from '../local-workflow-directory.ts'

const WORKFLOWS_LIMIT_MAX = 100
const WORKFLOW_VERSIONS_MAX = 20

export type WorkflowListItem = {
  workflow_id: string
  name: string
  status: string
  scope: string
  owner_task_id: string | null
  current_version: number | null
  has_draft: boolean
  draft_revision: number | null
  node_count: number | null
  active_task_count: number
  readonly_publication?: true
  published_at: string | null
  updated_at: string
  projection_missing: string[]
}

export type WorkflowVersionView = {
  workflow_id: string
  version: number
  based_on_version: number | null
  definition: unknown
  definition_hash: string
  publish_note: string
  published_at: string
  published_by: string | null
  readonly_publication?: true
  projection_missing: string[]
}

export type WorkflowView = {
  workflow: WorkflowListItem
  draft: {
    revision: number
    based_on_version: number | null
    definition: unknown
    definition_hash: string
    updated_at: string
    updated_by: string
  } | null
  current: WorkflowVersionView | null
  validation: { errors: ValidationIssue[]; warnings: ValidationIssue[] }
  versions: Array<{ version: number; published_at: string; publish_note: string }>
  recent_tests?: Array<WorkflowDraftTest & { test_id: number }>
  critical_approval_count?: number
}

export type ListWorkflowParams = {
  owner_task_id?: string
  status?: string
  /** 只取某个使用范围（如 reusable）：先过滤再分页，不靠前端截断（P03）。 */
  scope?: string
  published?: boolean
  query?: string
  limit?: number
  cursor?: string
  now?: number
  /** Internal trusted host scope; never deserialize from HTTP. */
  localSourceScope?:string
}

type SummaryRow = Record<string, unknown> & { workflow_id: string; name: string; updated_at: string }

function nullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function parseJson(raw: unknown): unknown | null {
  if (typeof raw !== 'string') return null
  try { return JSON.parse(raw) as unknown } catch { return null }
}

function nodeCount(raw: unknown): number | null {
  const value = parseJson(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const nodes = (value as { nodes?: unknown }).nodes
  return Array.isArray(nodes) ? nodes.length : null
}

function summaryFromRow(row: SummaryRow, readonlyPublication=false): WorkflowListItem {
  const draftOpen = row.draft_revision !== null && row.draft_published_version === null
  const count = nodeCount(draftOpen ? row.draft_doc_json : row.current_doc_json ?? row.current_runtime_json)
  return {
    workflow_id: row.workflow_id,
    name: row.name,
    status: String(row.status ?? 'unknown'),
    scope: String(row.scope ?? 'unknown'),
    owner_task_id: nullableString(row.owner_task_id),
    current_version: row.current_version === null || row.current_version === undefined ? null : Number(row.current_version),
    has_draft: draftOpen,
    draft_revision: draftOpen ? Number(row.draft_revision) : null,
    node_count: count,
    active_task_count: Number(row.active_task_count ?? 0),
    ...(readonlyPublication && {readonly_publication:true as const}),
    published_at: nullableString(row.current_published_at),
    updated_at: row.updated_at,
    projection_missing: count === null ? ['node_count'] : [],
  }
}

const summarySelect = ({ scope, equivalents }: ReturnType<typeof localWorkflowAccess>) => `SELECT w.workflow_id, w.name, w.status, w.scope, w.owner_task_id,
  w.current_version, w.updated_at, d.revision AS draft_revision,
  d.published_version AS draft_published_version, d.doc_json AS draft_doc_json,
  d.based_on_version AS draft_based_on_version, d.definition_hash AS draft_definition_hash,
  d.updated_at AS draft_updated_at, d.updated_by AS draft_updated_by,
  v.doc_json AS current_doc_json, v.definition_json AS current_runtime_json,
  v.created_at AS current_published_at,
  ${equivalents?'EXISTS(SELECT 1 FROM local_equivalent_workflow_sources e WHERE e.workflow_id=w.workflow_id)':'0'} AS equivalent_publication,
  (SELECT COUNT(DISTINCT r.task_id) FROM runs r
    WHERE r.workflow_id = w.workflow_id
      ${scope?'AND EXISTS(SELECT 1 FROM local_task_sources ts WHERE ts.task_id=r.task_id AND ts.source_scope=?)':''}
      AND r.status NOT IN (${terminalRunSql})) AS active_task_count
FROM workflows w
LEFT JOIN workflow_drafts d ON d.workflow_id = w.workflow_id
LEFT JOIN workflow_versions v ON v.workflow_id = w.workflow_id AND v.version = w.current_version`

function workflowVersionRow(ctx: ReadCtx, workflowId: string, version: string): Record<string, unknown> | undefined {
  return ctx.tx.get<Record<string, unknown>>(
    'SELECT workflow_id, version, content_hash, definition_json, created_at, doc_json, published_by, based_on_version, publish_note '
    + 'FROM workflow_versions WHERE workflow_id = ? AND version = ?',
    [workflowId, version],
  )
}

function versionView(row: Record<string, unknown>, readonlyPublication=false): WorkflowVersionView {
  const document = parseJson(row.doc_json)
  const runtime = parseJson(row.definition_json)
  return {
    workflow_id: String(row.workflow_id),
    version: Number(row.version),
    based_on_version: row.based_on_version === null || row.based_on_version === undefined ? null : Number(row.based_on_version),
    definition: document ?? runtime,
    definition_hash: String(row.content_hash ?? ''),
    publish_note: readonlyPublication ? '历史等价发布定义；原始发布记录见各自历史账本' : String(row.publish_note ?? ''),
    published_at: String(row.created_at ?? ''),
    published_by: readonlyPublication ? null : nullableString(row.published_by),
    ...(readonlyPublication && {readonly_publication:true as const}),
    projection_missing: document === null ? ['workflow_doc'] : [],
  }
}

export function listWorkflowSummaries(db: Db, params: ListWorkflowParams = {}): {
  items: WorkflowListItem[]
  next_cursor: string | null
  as_of_seq: number
} {
  const limit = params.limit ?? 50
  if (!Number.isInteger(limit) || limit < 1) throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'limit 要是正整数', { limit })
  if (limit > WORKFLOWS_LIMIT_MAX) throw new OrchError('RANGE_TOO_LARGE', '一次最多要 ' + String(WORKFLOWS_LIMIT_MAX) + ' 条', { limit })
  const baseFilter = {
    owner_task_id: params.owner_task_id ?? null,
    status: params.status ?? null,
    scope: params.scope ?? null,
    ...(params.published ? { published: true } : {}),
    query: params.query?.toLocaleLowerCase() ?? null,
  }
  return withReadTx(db, (ctx) => {
    const access=localWorkflowAccess(ctx.tx,params.localSourceScope)
    const filter={...baseFilter,...(access.scope&&{local_source_scope:access.scope})}
    const where: string[] = access.sql ? ['1=1'+access.sql] : []
    const values: unknown[] = [...access.params]
    if (filter.owner_task_id !== null) { where.push('w.owner_task_id = ?'); values.push(filter.owner_task_id) }
    if (filter.status !== null) { where.push('w.status = ?'); values.push(filter.status) }
    if (filter.published) where.push('v.published_by IS NOT NULL')
    if (filter.scope !== null) { where.push('w.scope = ?'); values.push(filter.scope) }
    if (filter.query !== null) {
      where.push('(INSTR(LOWER(w.name), ?) > 0 OR INSTR(LOWER(w.workflow_id), ?) > 0)')
      values.push(filter.query, filter.query)
    }
    if (params.cursor) {
      const cursor = decodeCursor(params.cursor, 'workflows', filter, params.now)
      where.push('(w.updated_at < ? OR (w.updated_at = ? AND w.workflow_id < ?))')
      values.push(cursor.last_key, cursor.last_key, cursor.last_id)
    }
    const rows = ctx.tx.all<SummaryRow>(
      summarySelect(access) + (where.length ? ' WHERE ' + where.join(' AND ') : '')
      + ' ORDER BY w.updated_at DESC, w.workflow_id DESC LIMIT ?',
      [...(access.scope?[access.scope]:[]),...values, limit + 1],
    )
    const hasMore = rows.length > limit
    const page = (hasMore ? rows.slice(0, limit) : rows).map(row=>summaryFromRow(row,Number(row.equivalent_publication)===1))
    const last = page[page.length - 1]
    const next_cursor = hasMore && last
      ? encodeCursor(makeCursor('workflows', filter, last.updated_at, last.workflow_id, ctx.as_of_seq, params.now))
      : null
    return { items: page, next_cursor, as_of_seq: ctx.as_of_seq }
  })
}

export function getWorkflowSnapshot(db: Db, workflowId: string, localSourceScope?:string): { item: WorkflowView; as_of_seq: number } {
  return withReadTx(db, ctx => readWorkflowSnapshot(ctx, workflowId, localSourceScope))
}

export function readWorkflowSnapshot(ctx: ReadCtx, workflowId: string, localSourceScope?: string): { item: WorkflowView; as_of_seq: number } {
  assertLocalWorkflowAccess(ctx.tx,workflowId,localSourceScope)
  const access=localWorkflowAccess(ctx.tx,localSourceScope)
  const readonlyPublication=equivalentImportedWorkflow(ctx.tx,workflowId)
  const row = ctx.tx.get<SummaryRow>(summarySelect(access) + ' WHERE w.workflow_id = ?', [...(access.scope?[access.scope]:[]),workflowId])
  if (!row) throw new OrchError('WORKFLOW_NOT_FOUND', '工作流不存在', { workflow_id: workflowId })
  const workflow = summaryFromRow(row,readonlyPublication)
  const draft = workflow.has_draft
    ? {
        revision: Number(row.draft_revision),
        based_on_version: row.draft_based_on_version === null || row.draft_based_on_version === undefined
          ? null : Number(row.draft_based_on_version),
        definition: parseJson(row.draft_doc_json),
        definition_hash: String(row.draft_definition_hash ?? ''),
        updated_at: String(row.draft_updated_at ?? ''),
        updated_by: String(row.draft_updated_by ?? ''),
      }
    : null
  const currentRow = row.current_version === null || row.current_version === undefined
    ? undefined
    : workflowVersionRow(ctx, workflowId, String(row.current_version))
  const current = currentRow ? versionView(currentRow,readonlyPublication) : null
  let errors: ValidationIssue[] = []
  let warnings: ValidationIssue[] = []
  if (draft) {
    const result = validateSaveLayer(draft.definition)
    errors = result.report.errors
    warnings = result.hints.errors
  }
  const versions = ctx.tx.all<Record<string, unknown>>(
    'SELECT version, created_at, publish_note FROM workflow_versions WHERE workflow_id = ? ORDER BY CAST(version AS INTEGER) DESC LIMIT ?',
    [workflowId, WORKFLOW_VERSIONS_MAX],
  ).map((version) => ({
    version: Number(version.version),
    published_at: String(version.created_at ?? ''),
    publish_note: readonlyPublication ? '历史等价发布定义；原始发布记录见各自历史账本' : String(version.publish_note ?? ''),
  }))
  return {
    item: { workflow, draft, current, validation: { errors, warnings }, versions,
      recent_tests: ctx.tx.all<{ test_id: number; result_json: string }>(
        'SELECT test_id,result_json FROM workflow_draft_tests WHERE workflow_id=? ORDER BY test_id DESC LIMIT 20',
        [workflowId],
      ).map(({ test_id, result_json }) => ({ ...JSON.parse(result_json) as WorkflowDraftTest, test_id })),
      critical_approval_count: countWorkflowCriticalApprovals(ctx.tx, workflowId,access.scope),
    },
    as_of_seq: ctx.as_of_seq,
  }
}

export function getWorkflowVersionSnapshot(db: Db, workflowId: string, version: number, localSourceScope?:string): { item: WorkflowVersionView; as_of_seq: number } {
  return withReadTx(db, (ctx) => {
    assertLocalWorkflowAccess(ctx.tx,workflowId,localSourceScope)
    if (!ctx.tx.get('SELECT workflow_id FROM workflows WHERE workflow_id = ?', [workflowId])) {
      throw new OrchError('WORKFLOW_NOT_FOUND', '工作流不存在', { workflow_id: workflowId })
    }
    const row = workflowVersionRow(ctx, workflowId, String(version))
    if (!row) throw new OrchError('WORKFLOW_VERSION_NOT_FOUND', '没找到这个版本', { workflow_id: workflowId, version })
    return { item: versionView(row,equivalentImportedWorkflow(ctx.tx,workflowId)), as_of_seq: ctx.as_of_seq }
  })
}
