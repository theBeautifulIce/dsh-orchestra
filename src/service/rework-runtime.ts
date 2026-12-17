import { requireExecutionReceipts, verifiedReceipts } from './queries/verified-receipts.ts'

import { runtimeEdges } from './rework-edges.ts'
import { OrchError } from '../core/errors.ts'
import { uuidv7 } from '../core/ids.ts'
import { TERMINAL_STATUSES, type NodeStatus } from '../core/state-machine.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import { appendNodeRunEvent } from '../infra/db/ledger.ts'
import { applyTransition, createNodeRun } from './commands/nodes.ts'
import { pinnedTopologyForRun } from './run-topology.ts'
import { readReworkFiles } from './rework-manifest.ts'
import {
  type RuntimeReworkRequest,
  type Node,
  resolved,
  nodeOf,
  assertReworkRunActive,
  reworkBlocksNode,
  assertReworkExecutionAllowed,
  descendants,
  isCandidateReviewer,
  latestLogicalNode,
} from './rework-guards.ts'
export {
  type RuntimeReworkRequest,
  assertReworkRunActive,
  hasUnresolvedRework,
  queuedReworkHolds,
  reworkBlocksNode,
  assertReworkExecutionAllowed,
  isCandidateReviewer,
} from './rework-guards.ts'

const terminal = new Set<string>(TERMINAL_STATUSES)
export type ArtifactInput = { upstream_node_run_id: string; artifact_id: string; artifact_hash: string; file_name: string }
/** Capture exactly the immutable references injected into the executor input, once per attempt. */
export function snapshotArtifactInputs(tx: Tx, consumerNodeRunId: string, upstreamNodeRunIds: readonly string[], now: string): ArtifactInput[] {
  const consumer = nodeOf(tx, consumerNodeRunId)
  assertReworkExecutionAllowed(tx, consumerNodeRunId)
  if (tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id = ?', [consumerNodeRunId])) {
    return tx.all<ArtifactInput>('SELECT c.upstream_node_run_id,c.artifact_id,c.artifact_hash,a.file_name FROM artifact_consumptions c JOIN artifact_contents a USING(artifact_id) WHERE c.consumer_node_run_id = ? ORDER BY c.artifact_id', [consumerNodeRunId])
  }
  const inputs: ArtifactInput[] = []
  const ids = new Set(upstreamNodeRunIds)
  for (const edge of runtimeEdges(tx, consumer.run_id, []).filter(edge => edge.to === consumer.node_id)) ids.add(latestLogicalNode(tx, consumer.run_id, edge.from).node_run_id)
  for (const id of ids) {
    const up = nodeOf(tx, id)
    if (up.run_id !== consumer.run_id || up.status !== 'done' || (reworkBlocksNode(tx, id) && !isCandidateReviewer(tx, consumerNodeRunId, id))) throw new OrchError('STALE_GENERATION', 'upstream result is not accepted and current')
    const available=tx.all<ArtifactInput>('SELECT c.node_run_id AS upstream_node_run_id,a.artifact_id,a.sha256 AS artifact_hash,c.file_name FROM artifacts a JOIN artifact_contents c USING(artifact_id) WHERE c.node_run_id = ? ORDER BY a.artifact_id', [id])
    const sealed=tx.get<{result_manifest_json:string|null}>('SELECT result_manifest_json FROM rework_attempts WHERE new_node_run_id=?',[id])
    if (sealed?.result_manifest_json != null) {
      const files=readReworkFiles(sealed.result_manifest_json)
      const exact=available.filter(file=>files.some(ref=>ref.artifact_id===file.artifact_id && ref.sha256===file.artifact_hash && ref.file_name===file.file_name))
      if (exact.length!==files.length || files.length===0) throw new OrchError('CONFIRMATION_MISMATCH','已封存的返工成果未能完整绑定给下游')
      inputs.push(...exact)
    } else inputs.push(...available)
  }
  if (new Set(inputs.map(i => i.upstream_node_run_id + ':' + i.file_name)).size !== inputs.length) throw new OrchError('STALE_GENERATION', 'ambiguous upstream artifact versions')
  tx.run('INSERT INTO input_snapshots VALUES (?,?,?)', [consumerNodeRunId, consumer.attempt, now])
  for (const i of inputs) tx.run('INSERT INTO artifact_consumptions VALUES (?,?,?,?,?,?)', [consumerNodeRunId, i.upstream_node_run_id, i.artifact_id, i.artifact_hash, consumer.attempt, now])
  return inputs
}
function assertSafe(tx: Tx, n: Node): void {
  if (!['done', 'queued', 'leased', 'dispatched', 'started', 'verifying', 'superseded'].includes(n.status)) throw new OrchError('FORBIDDEN', 'uncertain execution must be resolved before rework')
  if (n.node_type !== 'agent' || n.side_effect_policy !== 'pure' || n.hang_reason) throw new OrchError('FORBIDDEN', 'rework requires a pure agent without unresolved side effects')
  if (tx.get("SELECT 1 FROM bridge_tool_outbox WHERE node_run_id=? AND status='pending' LIMIT 1", [n.node_run_id])) throw new OrchError('FORBIDDEN', 'rework cannot repeat external effects')
}

export function assertReworkReplacementAllowed(tx: ReadTx, node: Pick<Node, 'run_id' | 'node_id' | 'parent_node_run_id'>): void {
  if (node.parent_node_run_id !== null || pinnedTopologyForRun(tx, node.run_id)?.parallelOwner(node.node_id) !== undefined) {
    throw new OrchError('FORBIDDEN', '并行组成员的执行授权固定到编组开启时的尝试，当前返工不能替换该成员', { nodeId: node.node_id })
  }
}

function successor(tx: Tx, secret: string, n: Node, now: string, requestId: string): string {
  assertReworkReplacementAllowed(tx, n)
  if (n.status === 'queued') verifiedReceipts(tx,secret)(n.node_run_id)
  else requireExecutionReceipts(tx,secret,n.node_run_id)
  const id = 'nrun_' + uuidv7()
  createNodeRun(tx, { newNodeRunId: id, runId: n.run_id, nodeId: n.node_id, seq: n.seq, nodeType: n.node_type, attempt: n.attempt + 1, originNodeRunId: n.node_run_id, previousActionGeneration: n.action_generation, reworkRequestId: requestId, now })
  tx.run("UPDATE node_runs SET side_effect_policy='pure' WHERE node_run_id=?", [id])
  appendNodeRunEvent(tx, secret, n.node_run_id, 'rework.replaced', { request_id: requestId, new_node_run_id: id })
  appendNodeRunEvent(tx, secret, id, 'rework.created', { request_id: requestId, origin_node_run_id: n.node_run_id })
  return id
}
export function authorizeReworkRuntime(tx: Tx, secret: string, req: RuntimeReworkRequest, now: string): string {
  assertReworkRunActive(tx, req.run_id)
  const n = nodeOf(tx, req.target_node_run_id)
  if (n.run_id !== req.run_id || n.status !== 'done' || n.replacement_node_run_id) throw new OrchError('STALE_GENERATION', 'rework source must be the current completed attempt')
  assertSafe(tx, n)
  assertReworkReplacementAllowed(tx, n)
  if (!tx.get('SELECT 1 FROM rework_requests WHERE request_id=? AND file_manifest_json IS NOT NULL',[req.request_id]) && (tx.get<{n:number}>('SELECT COUNT(DISTINCT file_name) AS n FROM artifact_contents WHERE node_run_id=?',[n.node_run_id])?.n ?? 0)>1) throw new OrchError('FORBIDDEN','多份原件需要逐份批准处理方式')
  const affected = descendants(tx, req, n)
  const proposedIds = new Set([n.node_run_id, ...affected.map(node => node.node_run_id)])
  for (const other of tx.all<RuntimeReworkRequest>(`SELECT * FROM rework_requests WHERE run_id=? AND request_id<>? AND status NOT IN ${resolved}`, [req.run_id, req.request_id])) {
    const reserved = [other.target_node_run_id, other.new_node_run_id, ...descendants(tx, other, nodeOf(tx, other.target_node_run_id)).map(node => node.node_run_id)]
    if (reserved.some(id => id && proposedIds.has(id))) throw new OrchError('STALE_GENERATION', 'overlapping rework scopes require explicit resolution')
  }
  for (const d of affected) {
    assertSafe(tx, d)
    if (d.status !== 'queued') requireExecutionReceipts(tx,secret,d.node_run_id)
    else verifiedReceipts(tx,secret)(d.node_run_id)
    if (d.status !== 'queued' || d.node_run_id === req.requester_node_run_id
        || tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [d.node_run_id])) assertReworkReplacementAllowed(tx, d)
  }
  for (const d of affected) {
    tx.run('INSERT OR IGNORE INTO rework_impacts(request_id,node_run_id,reason,created_at) VALUES(?,?,?,?)', [req.request_id, d.node_run_id, 'consumed or potentially consumed obsolete input', now])
    const boundQueued = d.status === 'queued' && !!tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [d.node_run_id])
    if (!terminal.has(d.status) && (d.status !== 'queued' || boundQueued)) {
      applyTransition(tx, secret, { nodeRunId: d.node_run_id, from: [d.status as NodeStatus], to: 'superseded', ruleId: 'M-66', attempt: d.attempt, expectedRevision: d.revision, now, context: { hasToolCall: false, cancelResult: null, hangReason: null, sideEffectVerifiedNone: true, reworkAuthorized: true }, patch: { lease_id: null, lease_expires_at: null, executor_session_id: null, executor_agent_id: null } })
      tx.run('UPDATE leases SET expires_at=? WHERE node_run_id=?', [now, d.node_run_id])
      appendNodeRunEvent(tx, secret, d.node_run_id, 'rework.input_invalidated', { request_id: req.request_id })
    }
  }
  return successor(tx, secret, n, now, req.request_id)
}
export function acceptReworkRuntime(tx: Tx, secret: string, req: RuntimeReworkRequest, now: string): void {
  assertReworkRunActive(tx, req.run_id)
  if (!req.new_node_run_id || nodeOf(tx, req.new_node_run_id).status !== 'done') throw new OrchError('STALE_GENERATION', 'revision has not completed')
  requireExecutionReceipts(tx,secret,req.target_node_run_id)
  requireExecutionReceipts(tx,secret,req.new_node_run_id)
  const impacts = tx.all<{ node_run_id: string }>('SELECT node_run_id FROM rework_impacts WHERE request_id=? AND released_at IS NULL', [req.request_id])
  for (const i of impacts) {
    const n = nodeOf(tx, i.node_run_id)
    assertSafe(tx, n)
    // Queued attempts have consumed no inputs and can be released as-is.
    const existing = n.replacement_node_run_id
    const next = existing ?? (n.status === 'queued' && !tx.get('SELECT 1 FROM input_snapshots WHERE consumer_node_run_id=?', [n.node_run_id]) ? null : successor(tx, secret, n, now, req.request_id))
    tx.run('UPDATE rework_impacts SET replacement_node_run_id=?,released_at=? WHERE request_id=? AND node_run_id=? AND released_at IS NULL', [next, now, req.request_id, n.node_run_id])
  }
}

export function previewReworkImpact(tx: ReadTx, req: RuntimeReworkRequest): Array<{ node_id: string; node_run_id: string; status: string }> {
  return descendants(tx, req, nodeOf(tx, req.target_node_run_id)).map(n => ({ node_id: n.node_id, node_run_id: n.node_run_id, status: n.status }))
}
/** Start only the original consumer's fresh review context; all other consumers stay held. */
export function prepareReworkReviewer(tx: Tx, secret: string, req: RuntimeReworkRequest, now: string): string | null {
  assertReworkRunActive(tx, req.run_id)
  if (!req.requester_node_run_id || !req.new_node_run_id) return null
  if (nodeOf(tx, req.new_node_run_id).status !== 'done') return null
  const original = nodeOf(tx, req.requester_node_run_id)
  const n = tx.get<Node>(
    'SELECT n.* FROM rework_impacts i JOIN node_runs n ON n.node_run_id=i.node_run_id WHERE i.request_id=? AND n.run_id=? AND n.node_id=? AND n.replacement_node_run_id IS NULL AND i.released_at IS NULL ORDER BY n.attempt DESC LIMIT 1',
    [req.request_id, req.run_id, original.node_id],
  )
  if (!n) {
    const existing = tx.get<{ node_run_id: string }>(
      'SELECT n.node_run_id FROM rework_impacts i JOIN node_runs n ON n.node_run_id=i.replacement_node_run_id WHERE i.request_id=? AND n.run_id=? AND n.node_id=? AND n.replacement_node_run_id IS NULL AND i.released_at IS NULL ORDER BY n.attempt DESC LIMIT 1',
      [req.request_id, req.run_id, original.node_id],
    )
    return existing?.node_run_id ?? null
  }
  assertSafe(tx, n)
  const id = successor(tx, secret, n, now, req.request_id)
  tx.run('UPDATE rework_impacts SET replacement_node_run_id=? WHERE request_id=? AND node_run_id=?', [id, req.request_id, n.node_run_id])
  return id
}
