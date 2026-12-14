import { isTerminal } from '../core/state-machine.ts'
import { chainIsIntact, readChain, readChainHead } from '../infra/db/ledger.ts'
import type { ParallelGroup, SideEffectPolicy } from './commands/parallel.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { pinnedTopologyForRun } from './run-topology.ts'
import type { PinnedTopology } from './pinned-topology.ts'

export type Member = { node_run_id: string; node_id: string; attempt: number; status: string; node_type: string; side_effect_policy: SideEffectPolicy; blocked_decision_id: string | null }
export type OpeningMember = Pick<Member, 'node_run_id' | 'node_id' | 'attempt'> & { minimum_effect: SideEffectPolicy; approval?: { id: string; content_hash: string } }
export type GroupOpening = { mode: ParallelGroup['mode']; quorum?: number; allow_irreversible_children: boolean; members: OpeningMember[]; input: unknown }
export type ParallelPathNode = Pick<Member, 'node_run_id' | 'node_id' | 'attempt' | 'status' | 'node_type'> & { parent_node_run_id: string | null }
type ParallelBinding = { owner: ParallelPathNode; child: ParallelPathNode; receipt: OpeningMember }
const NO_BINDINGS: readonly ParallelBinding[] = []
export const TOLERABLE_FAILURE = new Set(['failed','timeout','superseded','orphaned'])

export function intact(tx: ReadTx, secret: string, nodeRunId: string, needsEvents: boolean): boolean {
  return chainIsIntact(secret, readChain(tx, nodeRunId), readChainHead(tx, nodeRunId), needsEvents)
}

export function parallelOpening(tx: ReadTx, nodeRunId: string): GroupOpening | undefined {
  const opened = tx.get<{ payload: string }>("SELECT payload FROM node_run_events WHERE node_run_id=? AND type='parallel.opened' ORDER BY seq DESC LIMIT 1", [nodeRunId])
  return opened ? JSON.parse(opened.payload) as GroupOpening : undefined
}

export function isVerifiedParallelMembership(tx: ReadTx, secret: string | undefined, parentId: string, childId: string): boolean {
  const child = tx.get<Pick<Member, 'node_run_id' | 'node_id' | 'attempt'>>(`SELECT c.node_run_id,c.node_id,c.attempt FROM node_runs c
    JOIN node_runs p ON p.node_run_id=c.parent_node_run_id AND p.run_id=c.run_id AND p.node_type='parallel'
    WHERE c.node_run_id=? AND p.node_run_id=?`, [childId,parentId])
  return !!child && !!openingMember(tx, secret, parentId, child)
}

function openingMember(tx: ReadTx, secret: string | undefined, parentId: string, child: Pick<Member, 'node_run_id' | 'node_id' | 'attempt'>) {
  if (secret && !intact(tx, secret, parentId, true)) return undefined
  return parallelOpening(tx, parentId)?.members.find(candidate => candidate.node_run_id === child.node_run_id
    && candidate.node_id === child.node_id && candidate.attempt === child.attempt)
}

function currentParallelOwner(tx: ReadTx, runId: string, nodeId: string): ParallelPathNode | undefined {
  const row = tx.get<ParallelPathNode>(`SELECT node_run_id,node_id,attempt,status,node_type,parent_node_run_id FROM node_runs
    WHERE run_id=? AND node_id=? ORDER BY attempt DESC,seq DESC LIMIT 1`, [runId,nodeId])
  return row?.node_type === 'parallel' ? row : undefined
}

/** The fixed graph identifies the logical owner, and only its signed opening authorizes a particular attempt. */
function membershipChain(tx: ReadTx, secret: string | undefined, runId: string, topology: PinnedTopology | null,
  member: ParallelPathNode): readonly ParallelBinding[] | undefined {
  if (!topology) return undefined
  if (topology.parallelOwner(member.node_id) === undefined) return member.parent_node_run_id === null ? NO_BINDINGS : undefined
  const bindings: ParallelBinding[] = []
  const seen = new Set<string>()
  let child = member
  for (;;) {
    if (seen.has(child.node_id)) return undefined
    seen.add(child.node_id)
    const ownerId = topology.parallelOwner(child.node_id)
    if (ownerId === undefined) return child.parent_node_run_id === null ? bindings : undefined
    if (ownerId === null || child.parent_node_run_id === null) return undefined
    const owner = currentParallelOwner(tx, runId, ownerId)
    if (!owner || owner.node_run_id !== child.parent_node_run_id) return undefined
    const receipt = openingMember(tx, secret, owner.node_run_id, child)
    if (!receipt) return undefined
    bindings.push({ owner, child, receipt })
    child = owner
  }
}

export function parallelMembershipIsConsistent(tx: ReadTx, secret: string, runId: string, topology: PinnedTopology, node: ParallelPathNode): boolean {
  return membershipChain(tx, secret, runId, topology, node) !== undefined
}

/** Signed pruning may explain a member reached only through an owner which never opened. */
export function unopenedParallelMember(tx: ReadTx, secret: string | undefined, runId: string, topology: PinnedTopology, node: ParallelPathNode): boolean {
  const ownerId = topology.parallelOwner(node.node_id)
  if (!ownerId || node.parent_node_run_id !== null) return false
  const owner = currentParallelOwner(tx, runId, ownerId)
  return !!owner && owner.status === 'superseded' && (!secret || intact(tx, secret, owner.node_run_id, true))
    && !parallelOpening(tx, owner.node_run_id)
}

export function parallelMemberMayStart(tx: ReadTx, secret: string | undefined, parentId: string, childId: string,
  topology?: PinnedTopology | null): boolean {
  const child = tx.get<ParallelPathNode & { run_id: string }>(
    'SELECT node_run_id,node_id,attempt,status,node_type,parent_node_run_id,run_id FROM node_runs WHERE node_run_id=? AND replacement_node_run_id IS NULL', [childId])
  if (!child) return false
  const bindings = membershipChain(tx, secret, child.run_id, topology === undefined ? pinnedTopologyForRun(tx, child.run_id) : topology, child)
  if (!bindings?.length || bindings[0]!.owner.node_run_id !== parentId || bindings.some(({ owner, child: member }) =>
    owner.status !== 'waiting' || groupStopIntent(tx, member.node_run_id, owner.node_run_id) || parallelResult(tx, owner.node_run_id))) return false
  const member = bindings[0]!.receipt
  if (!member.approval) return member.minimum_effect !== 'irreversible'
  return !!tx.get(`SELECT 1 FROM decisions WHERE decision_id=? AND node_run_id=? AND kind='pre_execution'
    AND status='resolved' AND closed_reason='approved' AND approver='human' AND content_hash=?`, [member.approval.id,childId,member.approval.content_hash])
}

export function parallelToleratesMember(tx: ReadTx, secret: string | undefined, parentId: string, memberId: string): boolean {
  const member = tx.get<ParallelPathNode & { run_id: string; side_effect_policy: SideEffectPolicy }>(
    'SELECT node_run_id,node_id,attempt,status,node_type,parent_node_run_id,run_id,side_effect_policy FROM node_runs WHERE node_run_id=? AND parent_node_run_id=?', [memberId,parentId])
  return !!member && member.side_effect_policy === 'pure' && TOLERABLE_FAILURE.has(member.status)
    && parallelMemberPath(tx, secret, member.run_id, member) === 'inactive'
}

function parallelResult(tx: ReadTx, parentId: string): { status: string; tolerated_member_ids: string[] } | undefined {
  const result = tx.get<{ payload: string }>("SELECT payload FROM node_run_events WHERE node_run_id=? AND type='parallel.result' ORDER BY seq DESC LIMIT 1", [parentId])
  return result ? JSON.parse(result.payload) : undefined
}

/** External edges wait for the entire membership ancestry, including a nested group's owner. */
export function parallelMemberPath(tx: ReadTx, secret: string | undefined, runId: string, member: ParallelPathNode,
  topology = pinnedTopologyForRun(tx, runId)): 'active' | 'inactive' | 'waiting' | 'failed' {
  const bindings = membershipChain(tx, secret, runId, topology, member)
  if (!bindings) return 'waiting'
  let state: ReturnType<typeof parallelMemberPath> = 'active'
  for (const { owner, child } of bindings) {
    if (!isTerminal(owner.status)) return 'waiting'
    const result = parallelResult(tx, owner.node_run_id)
    if (result?.status !== owner.status) return 'waiting'
    if (result.status !== 'done') state = 'failed'
    else if (result.tolerated_member_ids.includes(child.node_run_id)) state = 'inactive'
  }
  return bindings.length && isTerminal(member.status) && secret && !intact(tx, secret, member.node_run_id, true) ? 'waiting' : state
}

export function groupStopIntent(tx: ReadTx, memberId: string, groupId: string) {
  return tx.get<{ reason: string; member_id: string | null; child_run_id: string | null }>(`SELECT json_extract(payload,'$.reason') AS reason,
    json_extract(payload,'$.member_id') AS member_id,json_extract(payload,'$.child_run_id') AS child_run_id FROM node_run_events
    WHERE node_run_id=? AND type='parallel.cancel_requested' AND json_extract(payload,'$.group_id')=? ORDER BY seq DESC LIMIT 1`, [memberId,groupId])
}

export function requestedGroupStop(tx: ReadTx, memberId: string, groupId: string): boolean {
  return !!groupStopIntent(tx, memberId, groupId)
}

export function stoppedByGroup(tx: ReadTx, memberId: string, groupId: string): string | null {
  return tx.get<{ reason: string }>("SELECT json_extract(payload,'$.reason') AS reason FROM node_run_events WHERE node_run_id=? AND type='parallel.member_cancelled' AND json_extract(payload,'$.group_id')=? ORDER BY seq DESC LIMIT 1",
    [memberId,groupId])?.reason ?? null
}
