import { assertExtraStepExecutable } from './rework-extra-steps.ts'
import { runtimeEdges } from './rework-edges.ts'
import { OrchError } from '../core/errors.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { Tx } from '../infra/sqlite/driver.ts'

export type RuntimeReworkRequest = {
  request_id: string; run_id: string; target_node_run_id: string
  approved_scope?: string | null; suggested_scope?: string; status?: string; new_node_run_id?: string | null; requester_node_run_id?: string | null; affected_node_ids?: string[]
}
export type Node = { node_run_id: string; run_id: string; node_id: string; node_type: string; seq: number; attempt: number; status: string; revision: number; side_effect_policy: string; hang_reason: string | null; replacement_node_run_id: string | null; action_generation: number; parent_node_run_id: string | null }
export const resolved = "('declined','closed','accepted','cancelled')"
export function nodeOf(tx: ReadTx, id: string): Node {
  const n = tx.get<Node>('SELECT * FROM node_runs WHERE node_run_id = ?', [id])
  if (!n) throw new OrchError('NOT_FOUND', 'node run does not exist')
  return n
}
export function assertReworkRunActive(tx: Tx, runId: string): void {
  const r = tx.get<{ status: string; cancel_requested_at: string | null }>('SELECT status,cancel_requested_at FROM runs WHERE run_id = ?', [runId])
  if (!r || r.status !== 'running' || r.cancel_requested_at) throw new OrchError('STALE_GENERATION', 'run is not active')
}
export function hasUnresolvedRework(tx: Tx, runId: string): boolean {
  return !!tx.get(`SELECT 1 FROM rework_requests WHERE run_id = ? AND status NOT IN ${resolved} LIMIT 1`, [runId])
}
/** Direct holds are sufficient for a queued run without an active rework traversal. */
export function queuedReworkHolds(tx: ReadTx, runId: string): ReadonlySet<string> {
  const rows = tx.all<{ node_run_id: string }>(`SELECT n.node_run_id FROM node_runs n
    WHERE n.run_id=? AND n.status='queued' AND (
      n.replacement_node_run_id IS NOT NULL
      OR EXISTS (SELECT 1 FROM rework_impacts i WHERE i.node_run_id=n.node_run_id AND i.released_at IS NULL)
      OR EXISTS (SELECT 1 FROM rework_requests q WHERE q.target_node_run_id=n.node_run_id AND q.status NOT IN ${resolved})
    )`, [runId])
  return new Set(rows.map(row => row.node_run_id))
}

export function reworkBlocksNode(tx: ReadTx, nodeRunId: string): boolean {
  const n = nodeOf(tx, nodeRunId)
  if (n.replacement_node_run_id) return true
  if (n.status === 'done' && tx.get(`SELECT 1 FROM rework_requests WHERE new_node_run_id=? AND status NOT IN ${resolved}`, [nodeRunId])) return true
  if (tx.get('SELECT 1 FROM rework_impacts WHERE node_run_id = ? AND released_at IS NULL', [nodeRunId])) return true
  // A revision is executable, but its output cannot release consumers until acceptance.
  if (tx.get(`SELECT 1 FROM rework_requests WHERE target_node_run_id = ? AND status NOT IN ${resolved}`, [nodeRunId])) return true
  for (const request of tx.all<RuntimeReworkRequest>(`SELECT * FROM rework_requests WHERE run_id=? AND status NOT IN ${resolved}`, [n.run_id])) {
    if (request.new_node_run_id && isCandidateReviewer(tx, nodeRunId, request.new_node_run_id)) continue
    if (descendants(tx, request, nodeOf(tx, request.target_node_run_id)).some(affected => affected.node_run_id === nodeRunId)) return true
  }
  return false
}
export function assertReworkExecutionAllowed(tx: Tx, nodeRunId: string, completing = false): void {
  const n = nodeOf(tx, nodeRunId)
  assertExtraStepExecutable(tx,nodeRunId)
  // Legacy recovery can settle a paused run; only rework execution requires an active run.
  if (tx.get('SELECT 1 FROM rework_requests WHERE run_id=? LIMIT 1', [n.run_id])) assertReworkRunActive(tx, n.run_id)
  if (completing && tx.get(`SELECT 1 FROM rework_requests r JOIN node_runs original ON original.node_run_id=r.requester_node_run_id JOIN node_runs n ON n.run_id=original.run_id AND n.node_id=original.node_id JOIN rework_impacts i ON i.request_id=r.request_id AND i.replacement_node_run_id=n.node_run_id WHERE n.node_run_id=? AND r.status NOT IN ${resolved}`, [nodeRunId])) throw new OrchError('STALE_GENERATION', 'reviewer must accept revision before completing')
  if (reworkBlocksNode(tx, nodeRunId)) throw new OrchError('STALE_GENERATION', 'node input or result is held by rework')
  for (const edge of runtimeEdges(tx, n.run_id, []).filter(edge => edge.to === n.node_id)) {
    const upstream = latestLogicalNode(tx, n.run_id, edge.from)
    if (upstream.status !== 'done' || reworkBlocksNode(tx, upstream.node_run_id)) throw new OrchError('STALE_GENERATION', 'approved local dependency is not ready')
    if (tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [nodeRunId]) && tx.get(
      'SELECT 1 FROM artifacts a JOIN artifact_contents c USING(artifact_id) WHERE c.node_run_id=? AND NOT EXISTS (SELECT 1 FROM artifact_consumptions i WHERE i.consumer_node_run_id=? AND i.upstream_node_run_id=? AND i.artifact_id=a.artifact_id AND i.artifact_hash=a.sha256) LIMIT 1',
      [upstream.node_run_id, nodeRunId, upstream.node_run_id],
    )) throw new OrchError('STALE_GENERATION', 'immutable inputs predate the approved local dependency; a fresh attempt is required')
  }
  // Also protect direct callers that bypass Dispatcher dependency checks.
  for (const c of tx.all<{ upstream_node_run_id: string }>('SELECT DISTINCT upstream_node_run_id FROM artifact_consumptions WHERE consumer_node_run_id = ?', [nodeRunId])) {
    if (reworkBlocksNode(tx, c.upstream_node_run_id) && !isCandidateReviewer(tx, nodeRunId, c.upstream_node_run_id)) throw new OrchError('STALE_GENERATION', 'consumed input is obsolete')
  }
}
export function descendants(tx: ReadTx, req: RuntimeReworkRequest, target: Node): Node[] {
  const all = tx.all<Node>('SELECT * FROM node_runs WHERE run_id = ? AND replacement_node_run_id IS NULL ORDER BY seq,attempt', [req.run_id])
  const binding = tx.get<{ definition_json: string }>('SELECT w.definition_json FROM runs r JOIN workflow_versions w ON w.workflow_id=r.workflow_id AND w.version=r.workflow_version WHERE r.run_id=?', [req.run_id])
  if (!binding && all.some(n => n.node_run_id !== target.node_run_id && !tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [n.node_run_id]))) throw new OrchError('FORBIDDEN', 'legacy consumers require a persisted topology before rework')
  const edges = runtimeEdges(tx, req.run_id, binding ? JSON.parse(binding.definition_json).edges ?? [] : [])
  const selected = new Set([target.node_run_id]); const logical = new Set([target.node_id]); const out: Node[] = []
  let changed = true
  while (changed) {
    changed = false
    for (const n of all) {
      if (selected.has(n.node_run_id)) continue
      const consumed = tx.all<{ upstream_node_run_id: string }>('SELECT DISTINCT upstream_node_run_id FROM artifact_consumptions WHERE consumer_node_run_id=?', [n.node_run_id])
      const known = !!tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [n.node_run_id])
      const actual = consumed.some(c => selected.has(c.upstream_node_run_id))
      const possible = edges.some(e => e.to === n.node_id && logical.has(e.from)) || req.affected_node_ids?.includes(n.node_id)
      if (actual || (!known && possible)) { selected.add(n.node_run_id); logical.add(n.node_id); out.push(n); changed = true }
    }
  }
  return out
}

export function isCandidateReviewer(tx: ReadTx, consumerId: string, candidateId: string): boolean {
  return !!tx.get("SELECT 1 FROM rework_requests r JOIN node_runs original ON original.node_run_id=r.requester_node_run_id JOIN node_runs n ON n.run_id=original.run_id AND n.node_id=original.node_id JOIN rework_impacts i ON i.request_id=r.request_id AND i.replacement_node_run_id=n.node_run_id WHERE n.node_run_id=? AND n.replacement_node_run_id IS NULL AND r.new_node_run_id=? AND r.status='awaiting_review'", [consumerId, candidateId])
}

export function latestLogicalNode(tx: ReadTx, runId: string, nodeId: string): Node {
  const node = tx.get<Node>('SELECT * FROM node_runs WHERE run_id=? AND node_id=? ORDER BY attempt DESC,seq DESC LIMIT 1', [runId, nodeId])
  if (!node) throw new OrchError('STALE_GENERATION', 'approved local dependency is missing from the run')
  return node
}
