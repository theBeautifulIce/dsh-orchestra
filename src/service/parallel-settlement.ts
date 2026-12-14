import { deadlineFromAnchors, deadlineFromSample, type ClockProvider } from '../core/clock.ts'
import { isTerminal } from '../core/state-machine.ts'
import { appendNodeRunEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import { cancelDecision } from './commands/decision-store.ts'
import { loadNodeRun, releaseLease } from './commands/lease.ts'
import { applyTransition } from './commands/nodes.ts'
import { cancelDisposition, deriveGroupState, type ParallelGroup, type SideEffectPolicy } from './commands/parallel.ts'
import { cancelWait } from './commands/cancel-wait.ts'
import { readBoundSubworkflowRun, verifiedBranchSkip } from './branch-evidence.ts'
import { isRunTerminal, type RunTerminal } from '../core/task-controls.ts'
import { finishSubworkflowChild, propagateRunCancellation } from './commands/subworkflow.ts'
import { pinnedTopologyForRun } from './run-topology.ts'
import { pruneInactiveParallelPaths } from './run-readiness.ts'
import {
  type Member,
  type ParallelPathNode,
  TOLERABLE_FAILURE,
  intact,
  parallelOpening,
  isVerifiedParallelMembership,
  parallelMembershipIsConsistent,
  groupStopIntent,
  requestedGroupStop,
  stoppedByGroup,
} from './parallel-membership.ts'

type CloseChild = (tx: Tx, secret: string, runId: string, now: string) => RunTerminal | null

export type GroupStop = { nodeRunId: string; attempt: number; groupId: string }
export const EFFECT_RANK = { pure: 0, compensable: 1, irreversible: 2 } as const

export function toChild(child: Member) { return { nodeRunId: child.node_run_id, status: child.status, sideEffectPolicy: child.side_effect_policy } }

function groupClockExpired(tx: Tx, parent: { node_run_id: string; wait_remaining_ns: number | null; wait_deadline_at: string | null;
  wait_deadline_boot_id: string | null; wait_deadline_monotonic_ns: number | null }, members: Member[], clock?: ClockProvider): boolean {
  if (!clock || parent.wait_remaining_ns === null) return false
  const pending = members.filter(member => !isTerminal(member.status))
  if (!pending.length) return false
  const waitingForDecision = pending.every(member => member.status === 'blocked_pre' || member.status === 'blocked_post')
  const current = deadlineFromAnchors({ deadlineAt: parent.wait_deadline_at, bootId: parent.wait_deadline_boot_id, monotonicNs: parent.wait_deadline_monotonic_ns })
  const verdict = current ? clock.decide(current) : null
  if (waitingForDecision) {
    if (verdict && verdict.kind !== 'uncertain') {
      tx.run('UPDATE node_runs SET wait_deadline_at=NULL,wait_deadline_boot_id=NULL,wait_deadline_monotonic_ns=NULL,wait_remaining_ns=? WHERE node_run_id=?',
        [verdict.kind === 'pending' ? Math.max(1, Math.round(verdict.remainingMs * 1e6)) : parent.wait_remaining_ns, parent.node_run_id])
    }
    return false
  }
  if (!current) {
    const deadline = deadlineFromSample(clock, parent.wait_remaining_ns / 1e6)
    tx.run('UPDATE node_runs SET wait_deadline_at=?,wait_deadline_boot_id=?,wait_deadline_monotonic_ns=? WHERE node_run_id=?',
      [new Date(deadline.wallClockMs).toISOString(), deadline.bootId, deadline.monotonicNs, parent.node_run_id])
    return false
  }
  return verdict?.kind === 'expired'
}

/** Refresh one run from durable membership and receipts. Captured stop intents are delivered separately. */
export function reconcileParallelGroups(
  tx: Tx, secret: string, runId: string, now: string, closeChild: CloseChild, clock?: ClockProvider,
): GroupStop[] {
  const parents = tx.all<ParallelPathNode & { wait_deadline_at: string | null;
    wait_deadline_boot_id: string | null; wait_deadline_monotonic_ns: number | null; wait_remaining_ns: number | null }>(
    "SELECT node_run_id,node_id,attempt,status,node_type,parent_node_run_id,wait_deadline_at,wait_deadline_boot_id,wait_deadline_monotonic_ns,wait_remaining_ns FROM node_runs WHERE run_id=? AND node_type='parallel' AND status='waiting' ORDER BY seq DESC",
    [runId],
  )
  const topology = parents.length ? pinnedTopologyForRun(tx, runId) : null
  const waitingGroups = new Map(parents.map(parent => [parent.node_run_id,parent]))
  const stop: GroupStop[] = []
  for (const parent of parents) {
    const groupId = parent.node_run_id
    if (!waitingGroups.has(groupId) || !topology || !parallelMembershipIsConsistent(tx, secret, runId, topology, parent)) continue
    if (!intact(tx, secret, groupId, true)) continue
    const opened = parallelOpening(tx, groupId)
    if (!opened) continue
    const members = tx.all<Member>('SELECT * FROM node_runs WHERE run_id=? AND parent_node_run_id=? ORDER BY seq', [runId, groupId])
    const byId = new Map(members.map(child => [child.node_run_id, child]))
    if (opened.members.length !== members.length || !opened.members.every(member => {
      const actual = byId.get(member.node_run_id)
      return actual?.node_id === member.node_id && actual.attempt === member.attempt && intact(tx, secret, member.node_run_id, isTerminal(actual.status))
    })) continue
    for (const authorized of opened.members) {
      const member = byId.get(authorized.node_run_id)!
      if (member.side_effect_policy !== authorized.minimum_effect && EFFECT_RANK[authorized.minimum_effect] > EFFECT_RANK[member.side_effect_policy]
          && authorized.minimum_effect === 'irreversible') member.side_effect_policy = authorized.minimum_effect
    }
    const group: ParallelGroup = { nodeRunId: groupId, mode: opened.mode, quorum: opened.quorum, allowIrreversibleChildren: opened.allow_irreversible_children,
      childNodeRunIds: opened.members.map(member => member.node_run_id) }
    const state = deriveGroupState(group, members.map(toChild))
    const previousTimeout = tx.get("SELECT 1 FROM node_run_events WHERE node_run_id=? AND type='parallel.timeout'", [groupId])
    const timeout = Boolean(previousTimeout || groupClockExpired(tx, parent, members, clock))
    const inherited = parent.parent_node_run_id && isVerifiedParallelMembership(tx, secret, parent.parent_node_run_id, groupId)
      ? groupStopIntent(tx, groupId, parent.parent_node_run_id) : undefined
    if (timeout && !previousTimeout) appendNodeRunEvent(tx, secret, groupId, 'parallel.timeout', { pending_children: members.filter(child => !isTerminal(child.status)).map(child => child.node_run_id) })
    const successful = opened.mode === 'all'
      ? state.settled && members.every(child => child.status === 'done' || (child.status === 'superseded' && verifiedBranchSkip(tx, secret, runId, child.node_run_id)))
      : state.settled
    if (timeout || inherited || (successful && opened.mode !== 'all')) {
      const reason = inherited?.reason ?? (timeout ? 'group_timeout' : 'join_satisfied')
      for (const member of members) {
        if (!cancelDisposition(toChild(member)).cancel) continue
        const cancelled = cancelUnstartedMember(tx, secret, member, groupId, now, reason)
        if (cancelled) {
          member.status = cancelled
          member.side_effect_policy = 'pure'
        }
        else if (member.status === 'waiting' && member.node_type === 'subworkflow') {
          stop.push(...stopSubworkflowMember(tx, secret, runId, groupId, member, now, reason, closeChild, clock))
        } else if (member.status === 'waiting' && member.node_type === 'parallel') {
          const nested = waitingGroups.get(member.node_run_id)
          if (recordGroupStop(tx, secret, member.node_run_id, groupId, reason) && nested) parents.push(nested)
        } else if (['dispatched','started','verifying'].includes(member.status)) {
          recordGroupStop(tx, secret, member.node_run_id, groupId, reason)
          stop.push({ nodeRunId: member.node_run_id, attempt: member.attempt, groupId })
        }
      }
    }
    const pending = members.filter(child => !isTerminal(child.status))
    if ((successful || timeout || inherited) && pending.length > 0) {
      const projection = { pending_children: pending.map(member => member.node_run_id), pending_irreversible_children: state.pendingIrreversible }
      const prior = tx.get<{ payload: string }>("SELECT payload FROM node_run_events WHERE node_run_id=? AND type='parallel.progress' ORDER BY seq DESC LIMIT 1", [groupId])
      if (prior?.payload !== JSON.stringify(projection)) appendNodeRunEvent(tx, secret, groupId, 'parallel.progress', projection)
    }
    if (state.settling || pending.length > 0) continue
    const tolerableFailure = (member: Member) => member.side_effect_policy === 'pure'
      && TOLERABLE_FAILURE.has(member.status)
    const tolerable = members.every(member => member.status === 'done' || tolerableFailure(member)
      || (member.status === 'superseded' && verifiedBranchSkip(tx, secret, runId, member.node_run_id)))
    const status = inherited ? 'superseded' : timeout ? 'timeout' : successful && tolerable ? 'done' : 'failed'
    const tolerated = status === 'done' && opened.mode !== 'all' ? members.filter(tolerableFailure).map(member => member.node_run_id) : []
    const children = members.map(member => ({ node_run_id: member.node_run_id, node_id: member.node_id, status: member.status,
      cancel_reason: stoppedByGroup(tx, member.node_run_id, groupId),
      partial_artifact: tx.get<{ artifact_id: string }>('SELECT artifact_id FROM artifact_contents WHERE node_run_id=? ORDER BY artifact_id LIMIT 1', [member.node_run_id])?.artifact_id ?? null,
    }))
    const effect = parent.parent_node_run_id ? members.reduce<SideEffectPolicy>((highest, member) =>
      EFFECT_RANK[member.side_effect_policy] > EFFECT_RANK[highest] ? member.side_effect_policy : highest, 'pure') : 'pure'
    applyTransition(tx, secret, { nodeRunId: groupId, from: ['waiting'], to: status,
      ruleId: status === 'done' ? 'M-63' : status === 'failed' ? 'M-64' : status === 'superseded' ? 'M-65' : 'M-22', attempt: parent.attempt, now,
      context: { hasToolCall: false, cancelResult: null, hangReason: null, sideEffectVerifiedNone: true, controlCompletion: true },
      patch: { wait_started_at: null, wait_deadline_at: null, wait_deadline_boot_id: null, wait_deadline_monotonic_ns: null,
        wait_remaining_ns: null, side_effect_policy: effect, side_effect_verified_none: 1 },
    })
    const output = { status, join: opened.mode, children, pending_children: [], tolerated_member_ids: tolerated }
    appendNodeRunEvent(tx, secret, groupId, 'parallel.result', output)
    appendNodeRunEvent(tx, secret, groupId, 'workflow.output', output)
    if (inherited) appendNodeRunEvent(tx, secret, groupId, 'parallel.member_cancelled', { group_id: parent.parent_node_run_id, reason: inherited.reason, from: 'waiting', to: status })
    waitingGroups.delete(groupId)
    const owner = parent.parent_node_run_id ? waitingGroups.get(parent.parent_node_run_id) : undefined
    if (owner) parents.push(owner)
  }
  pruneInactiveParallelPaths(tx, secret, runId, now)
  return [...new Map(stop.map(intent => [intent.nodeRunId,intent])).values()]
}

function stopSubworkflowMember(tx: Tx, secret: string, runId: string, groupId: string, member: Member,
  now: string, reason: string, closeChild: CloseChild, clock?: ClockProvider): GroupStop[] {
  const bound = readBoundSubworkflowRun(tx, secret, runId, member.node_run_id)
  if (!bound) return []
  const descendants = tx.all<{ run_id: string; parent_run_id: string | null; parent_node_run_id: string | null }>(`WITH RECURSIVE scope(id) AS (
      SELECT ? UNION SELECT r.run_id FROM runs r JOIN scope s ON r.parent_run_id=s.id
    ) SELECT r.run_id,r.parent_run_id,r.parent_node_run_id FROM runs r JOIN scope s ON s.id=r.run_id`, [bound.id])
  if (descendants.some(run => !run.parent_run_id || !run.parent_node_run_id
      || readBoundSubworkflowRun(tx, secret, run.parent_run_id, run.parent_node_run_id)?.id !== run.run_id)) return []
  const subtree = tx.all<{ node_run_id: string; attempt: number; status: string; side_effect_policy: SideEffectPolicy; recovery_uncertain: string | null }>(`WITH RECURSIVE scope(id) AS (
      SELECT ? UNION SELECT r.run_id FROM runs r JOIN scope s ON r.parent_run_id=s.id
    ) SELECT n.node_run_id,n.attempt,n.status,n.side_effect_policy,n.recovery_uncertain FROM node_runs n JOIN scope s ON s.id=n.run_id`, [bound.id])
  if (subtree.some(node => node.recovery_uncertain !== null || (!isTerminal(node.status) && node.side_effect_policy === 'irreversible')
      || !intact(tx, secret, node.node_run_id, isTerminal(node.status)))) return []

  recordGroupStop(tx, secret, member.node_run_id, groupId, reason, { child_run_id: bound.id })
  if (clock && !bound.cancel_requested_at && !isRunTerminal(bound.status)) {
    const cancellation = propagateRunCancellation(tx, secret, { runId: bound.id, cancelResult: 'unknown', graceMs: 0, extendDeadlineMs: 30_000, now, clock })
    for (const nodeRunId of cancellation.cancelledNodes) {
      if (loadNodeRun(tx, nodeRunId).status === 'stopping') recordGroupStop(tx, secret, nodeRunId, groupId, reason, { member_id: member.node_run_id, child_run_id: bound.id })
    }
    closeChild(tx, secret, bound.id, now)
  }
  const child = tx.get<{ status: string }>('SELECT status FROM runs WHERE run_id=?', [bound.id])
  if (child && isRunTerminal(child.status)) {
    finishSubworkflowChild(tx, secret, { childRunId: bound.id, now, closeHealthyChild: true })
    const settled = loadNodeRun(tx, member.node_run_id)
    member.status = settled.status
    member.side_effect_policy = settled.side_effect_policy
  }
  return subtree.filter(node => requestedGroupStop(tx, node.node_run_id, groupId) && loadNodeRun(tx, node.node_run_id).status === 'stopping')
    .map(node => ({ nodeRunId: node.node_run_id, attempt: node.attempt, groupId }))
}

function cancelUnstartedMember(tx: Tx, secret: string, member: Member, groupId: string, now: string, reason: string): string | undefined {
  const before = member.status
  const isWaiting = before === 'waiting' && member.node_type === 'wait'
  const isApproval = before === 'blocked_pre' && !!member.blocked_decision_id && member.node_type === 'approval'
  const isBranch = before === 'blocked_post' && member.node_type === 'branch' && member.side_effect_policy === 'pure'
    && !!member.blocked_decision_id && !!tx.get("SELECT 1 FROM decisions WHERE decision_id=? AND node_run_id=? AND kind='rule_ambiguous'",
      [member.blocked_decision_id,member.node_run_id])
  if (!isWaiting && !isApproval && !isBranch && !['queued','leased'].includes(before)) return undefined
  const current = loadNodeRun(tx, member.node_run_id)
  if (isWaiting) cancelWait(tx, member.node_run_id, now)
  if ((isApproval || isBranch) && !cancelDecision(tx, secret, { decisionId: member.blocked_decision_id!, now, reason: 'cancelled' }).changed) return undefined
  const next = isApproval || isBranch ? 'failed' : 'superseded'
  applyTransition(tx, secret, { nodeRunId: member.node_run_id, from: [before as 'waiting' | 'blocked_pre' | 'blocked_post' | 'queued' | 'leased'], to: next,
    ruleId: isWaiting ? 'M-65' : isApproval ? 'M-41' : isBranch ? 'M-43' : 'M-62', attempt: member.attempt, expectedRevision: current.revision, now,
    context: { hasToolCall: false, cancelResult: null, hangReason: null, sideEffectVerifiedNone: true, controlCompletion: true },
    patch: { blocked_decision_id: null, wait_started_at: null, side_effect_policy: 'pure', side_effect_verified_none: 1 },
  })
  releaseLease(tx, { nodeRunId: member.node_run_id, now })
  appendNodeRunEvent(tx, secret, member.node_run_id, 'parallel.member_cancelled', { group_id: groupId, reason, from: before, to: next })
  return next
}

function recordGroupStop(tx: Tx, secret: string, nodeRunId: string, groupId: string, reason: string, binding?: { member_id?: string; child_run_id: string }): boolean {
  if (groupStopIntent(tx, nodeRunId, groupId)) return false
  appendNodeRunEvent(tx, secret, nodeRunId, 'parallel.cancel_requested', { group_id: groupId, reason, ...binding })
  return true
}
