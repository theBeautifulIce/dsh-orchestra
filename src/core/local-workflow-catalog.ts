import type { TaskLedgerOrigin } from './local-task-center.ts'

export type WorkflowKind = 'reusable' | 'task_local'
export type CatalogWorkflow = {
  origin: TaskLedgerOrigin
  workflow_id: string
  name: string
  status: string
  scope: WorkflowKind
  current_version: number | null
  draft_revision: number | null
  updated_at: string
  readonly_publication: boolean
}

export type WorkflowCatalogPage = {
  items: CatalogWorkflow[]
  counts: Record<WorkflowKind, number>
  workspaces: { id: string; label: string }[]
  unavailable_ledgers: number
  next_cursor: string | null
}

// Fixed-width ledger keys precede the ID so equal IDs in different ledgers
// remain distinct both when paging in SQLite and when rendering the list.
export const catalogKey = (row: CatalogWorkflow) => row.origin.ledger_id + row.workflow_id
