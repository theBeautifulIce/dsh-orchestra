/** Profile-local management identity. A session is provenance, never the global task key. */
import type { TaskSummary } from '../service/queries/tasks.ts'
import type { TaskLane } from './task-workspace.ts'
export type GlobalTaskView = 'tasks' | 'decisions' | 'overview' | 'effects' | 'results'
export const isGlobalTaskView = (view: unknown): view is GlobalTaskView =>
  view === 'tasks' || view === 'decisions' || view === 'overview' || view === 'effects' || view === 'results'
export type TaskLedgerOrigin = { ledger_id: string; workspace_id: string; session_id: string; source_state: 'available' | 'archived' | 'unavailable'; read_only?:boolean }
export type GlobalTaskRef = { origin: TaskLedgerOrigin; task_id: string }
export type GlobalTaskRow = GlobalTaskRef & { filing?: { folder:0|1|2; revision:number; changed_at:string }; task: TaskSummary }
export type GlobalDecisionRow = { origin: TaskLedgerOrigin; decision_id: string; run_id: string; task_id: string; title: string; kind: string; status: string; created_at: string; target_summary?: string | null; workflow_approval?: boolean; summary_truncated?: boolean; expires_at?: string | null; confirm_required?: boolean; priority?: string | null; host_stop_confirmed?: true }
export type GlobalEffectRow = GlobalTaskRef & {
  title: string; run_id: string; node_run_id: string; node_id: string; status: string; side_effect_policy: string; sort_at: string
}
export type GlobalTaskPage = { records?:import('./operator-records.ts').LocatedRecord[]; effects?: GlobalEffectRow[]; items: GlobalTaskRow[]; decisions: GlobalDecisionRow[]; next_cursor: string | null; decision_next_cursor: string | null; lane_counts: Record<TaskLane, number>; total: number; pending_decisions: number; workspaces: { id: string; label: string }[]; ledger_count: number; unavailable_ledgers: number; captured_at: string; engine_state?: 'starting'|'draining'|'active'|'blocked'; engine_message?:string; management_available?:boolean; legacy_archive_available?: boolean }
export function hasReadableTaskIndex(page: GlobalTaskPage): boolean {
  return Boolean(page.captured_at) && (page.ledger_count > 0 || page.unavailable_ledgers === 0)
}
export const globalTaskKey = (ref: GlobalTaskRef) => JSON.stringify([ref.origin.ledger_id,ref.task_id])

/** Optional read-only migration history. These records are not V2 tasks or grants. */
export type LegacyArchiveKind='plan'|'draft'|'publication'
export type LegacyArchiveSource={origin:TaskLedgerOrigin;notices:{code:string;count:number}[]}
export type LegacyArchiveSources={items:LegacyArchiveSource[];next_offset:number|null;unavailable:number}
export type LegacyArchiveItem={id:string;title:string;version?:string;created_at:string}
export type LegacyArchiveItems={items:LegacyArchiveItem[];next_offset:number|null}
export type LegacyArchiveDetail={title:string;content:string}

/** UI routing hint only. The server must still revalidate source, ledger,
 * task, run and decision on every management request. */
export function canManageGlobalDecision(row: GlobalDecisionRow, stale: boolean): boolean {
  return !stale && row.origin.source_state === 'available' && !row.origin.read_only
    && ['pending', 'acknowledged', 'blocked_for_human'].includes(row.status)
}
