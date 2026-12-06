import { sha256Hex } from '../core/canonical.ts'
import { readRoleDelivery } from '../core/fixed-role-report.ts'
import type { EffectiveRole } from '../core/fixed-role.ts'
import { assertChainIntact, readChain } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import type { NodeRunRow } from './commands/lease.ts'

const digest = /^[a-f0-9]{64}$/u

/** Bridge receipts tie each signed event to the executor that actually held the attempt. */
function successfulNativeCalls(tx: Tx, node: NodeRunRow, requested: Set<string>) {
  const successful = new Set<string>()
  if (!node.executor_session_id || !node.executor_agent_id) return successful
  const events = tx.all<{ type: string; payload: string }>(`
    SELECT e.type, e.payload FROM bridge_event_receipts b
    JOIN node_run_events e ON e.node_run_id = b.node_run_id AND e.seq = b.ledger_seq AND e.type = b.event_type
    WHERE b.node_run_id = ? AND b.attempt = ? AND b.executor_agent_id = ?
      AND e.type IN ('bridge.tool.start', 'bridge.tool.result') ORDER BY e.seq`,
  [node.node_run_id, node.attempt, node.executor_agent_id])
  const started = new Map<string, string>()
  for (const event of events) {
    const trace = JSON.parse(event.payload).payload
    if (trace?.kind !== 'native_tool' || !requested.has(trace.call_id)
      || trace.executor_session_id !== node.executor_session_id || trace.action_generation !== node.action_generation
      || typeof trace.tool !== 'string' || !digest.test(trace.arguments_hash)) continue
    const identity = JSON.stringify([trace.tool, trace.arguments_hash])
    if (event.type === 'bridge.tool.start') started.set(trace.call_id, identity)
    else if (trace.started === true && trace.succeeded === true
      && digest.test(trace.result_hash) && started.get(trace.call_id) === identity) successful.add(trace.call_id)
  }
  return successful
}

export function roleEvidenceIssue(tx: Tx, secret: string, node: NodeRunRow, role: EffectiveRole, report: unknown, now: string) {
  let delivery
  try { delivery = readRoleDelivery(role, report) } catch { return 'role_delivery_format_invalid' }
  assertChainIntact(tx, secret, node.node_run_id)
  const requested = new Set(delivery.results.map(result => result.evidence))
  const publications = new Set<string>()
  const started = new Set<string>()
  const finished = new Set<string>()
  for (const event of readChain(tx, node.node_run_id)) {
    if (event.type === 'tool_started' || event.type === 'tool_finished') {
      const command = JSON.parse(event.payload)
      if (command.attempt !== node.attempt || !requested.has(command.execution_id)) continue
      if (event.type === 'tool_started' && command.action_generation === node.action_generation) started.add(command.execution_id)
      if (event.type === 'tool_finished' && command.exit_code === 0 && started.has(command.execution_id)) finished.add(command.execution_id)
      continue
    }
    if (event.type !== 'artifact.published_for_attempt') continue
    const publication = JSON.parse(event.payload)
    if (!requested.has(publication.artifact_id) || publication.run_id !== node.run_id
      || publication.attempt !== node.attempt || publication.action_generation !== node.action_generation) continue
    const stored = tx.get<{ bytes: Uint8Array }>(`
      SELECT c.bytes FROM artifacts a JOIN artifact_contents c USING(artifact_id)
      WHERE a.run_id = ? AND c.node_run_id = ? AND c.file_name = ? AND a.artifact_id = ? AND a.sha256 = ?
        AND (a.retain_until IS NULL OR a.retain_until > ?)`,
    [node.run_id, node.node_run_id, publication.file_name, publication.artifact_id, publication.sha256, now])
    if (stored && stored.bytes.byteLength === publication.size_bytes
      && sha256Hex(Buffer.from(stored.bytes)) === publication.sha256) publications.add(publication.artifact_id)
  }

  const native = successfulNativeCalls(tx, node, requested)
  const commands = tx.all<{ execution_id: string }>(
    'SELECT execution_id FROM tool_executions WHERE node_run_id = ? AND attempt = ? AND exit_code = 0',
    [node.node_run_id, node.attempt])
  for (const id of requested) {
    if (!publications.has(id) && !native.has(id) && !(finished.has(id) && commands.some(command => command.execution_id === id))) {
      return 'role_delivery_evidence_unbound'
    }
  }
  if (delivery.status === '完成' && role.template.require_attachment && ![...publications].some(id => !id.startsWith('chat_'))) {
    return 'role_delivery_attachment_missing'
  }
  return null
}
