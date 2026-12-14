import { deadlineFromSample, type ClockProvider } from '../core/clock.ts'
import { OrchError } from '../core/errors.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { uuidv7 } from '../core/ids.ts'
import { parallelMemberIds, type WorkflowDefinition, type WorkflowNodeDef } from '../core/workflow-def.ts'
import { appendEvent, appendNodeRunEvent } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import { openDecision } from './commands/decision-store.ts'
import { loadNodeRun, releaseLease } from './commands/lease.ts'
import { applyTransition, enterBlockedPre } from './commands/nodes.ts'
import { assertIrreversibleChildrenAllowed, type SideEffectPolicy } from './commands/parallel.ts'
import { definitionHashOf, type WorkflowCatalog } from './workflows.ts'
import { readBoundSubworkflowRun } from './branch-evidence.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { type Member, type OpeningMember, type GroupOpening, isVerifiedParallelMembership, groupStopIntent } from './parallel-membership.ts'
import { EFFECT_RANK, toChild } from './parallel-settlement.ts'

export type { GroupStop } from './parallel-settlement.ts'
export { refreshWorkflowParallelGroups } from './commands/run-close.ts'

export {
  type ParallelPathNode,
  parallelOpening,
  isVerifiedParallelMembership,
  parallelMembershipIsConsistent,
  unopenedParallelMember,
  parallelMemberMayStart,
  parallelToleratesMember,
  parallelMemberPath,
  groupStopIntent,
  requestedGroupStop,
} from './parallel-membership.ts'

function staticEffect(catalog: WorkflowCatalog, definition: WorkflowDefinition, role: WorkflowNodeDef, active = new Set<WorkflowNodeDef>()): SideEffectPolicy {
  if (active.has(role)) throw new OrchError('WORKFLOW_GRAPH_CYCLE', '并行组的成员定义形成循环')
  if (role.type === 'agent') return catalog.initialAgentEffect(role)
  if (!role.subworkflow && !role.parallel) return 'pure'
  active.add(role)
  const childDefinition = role.subworkflow ? catalog.getImmutable(role.subworkflow.workflow_id, role.subworkflow.pinned_version) : definition
  const members = new Set(parallelMemberIds(definition.edges ?? [], role.node_id))
  const children = role.subworkflow ? childDefinition.nodes : childDefinition.nodes.filter(node => members.has(node.node_id))
  let maximum: SideEffectPolicy = 'pure'
  for (const child of children) {
    const effect = staticEffect(catalog, childDefinition, child, active)
    if (EFFECT_RANK[effect] > EFFECT_RANK[maximum]) maximum = effect
  }
  active.delete(role)
  return maximum
}

export function openWorkflowParallel(tx: Tx, secret: string, catalog: WorkflowCatalog, clock: ClockProvider, p: {
  runId: string; nodeRunId: string; definition: WorkflowDefinition; role: WorkflowNodeDef; input: unknown; now: string
}): void {
  const parent = loadNodeRun(tx, p.nodeRunId)
  const config = p.role.parallel!
  const memberIds = parallelMemberIds(p.definition.edges ?? [], p.role.node_id)
  const roles = new Map(p.definition.nodes.map(role => [role.node_id, role]))
  const members = memberIds.map(nodeId => {
    const row = tx.get<Member & { parent_node_run_id: string | null }>(
      'SELECT * FROM node_runs WHERE run_id=? AND node_id=? ORDER BY attempt DESC,seq DESC LIMIT 1', [p.runId, nodeId],
    )
    if (!row || row.status !== 'queued' || row.parent_node_run_id !== null || !roles.has(nodeId) || roles.get(nodeId)?.type !== row.node_type) {
      throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '并行组成员缺失、类型不符或已经取得运行授权', { nodeId })
    }
    const pinnedEffect = staticEffect(catalog, p.definition, roles.get(nodeId)!)
    return { ...row, side_effect_policy: EFFECT_RANK[pinnedEffect] > EFFECT_RANK[row.side_effect_policy] ? pinnedEffect : row.side_effect_policy }
  })
  const group = { nodeRunId: p.nodeRunId, mode: config.join, quorum: config.quorum, allowIrreversibleChildren: config.allow_irreversible_children === true,
    childNodeRunIds: members.map(child => child.node_run_id) }
  assertIrreversibleChildrenAllowed(group, members.map(toChild))
  const openingMembers: OpeningMember[] = []
  for (const member of members) {
    const changed = tx.run('UPDATE node_runs SET parent_node_run_id=?,side_effect_policy=?,revision=revision+1 WHERE node_run_id=? AND status=\'queued\' AND parent_node_run_id IS NULL',
      [parent.node_run_id, member.side_effect_policy, member.node_run_id])
    if (changed.changes !== 1) throw new OrchError('STALE_GENERATION', '并行组成员状态已变化')
    const binding: OpeningMember = { node_run_id: member.node_run_id, node_id: member.node_id, attempt: member.attempt, minimum_effect: member.side_effect_policy }
    if (member.side_effect_policy === 'irreversible') {
      const decisionId = 'dec_' + uuidv7()
      const contentHash = sha256Hex(canonicalJson({ ...binding, group_id: p.nodeRunId, definition_hash: definitionHashOf(p.definition) }))
      openDecision(tx, { decisionId, runId: p.runId, nodeRunId: member.node_run_id, kind: 'pre_execution', approver: 'human', contentHash,
        payload: { node_type: member.node_type, action_category: 'irreversible', target_summary: `确认并行组成员 ${member.node_id} 的执行授权` }, createdAt: p.now })
      enterBlockedPre(tx, secret, { nodeRunId: member.node_run_id, attempt: member.attempt, decisionId,
        actionGeneration: loadNodeRun(tx, member.node_run_id).action_generation, now: p.now })
      appendEvent(tx, { type: 'decision.created', runId: p.runId, nodeRunId: member.node_run_id, decisionId, payload: { kind: 'pre_execution' } })
      binding.approval = { id: decisionId, content_hash: contentHash }
    }
    openingMembers.push(binding)
  }
  const deadline = config.timeout_ms && members.some(member => member.side_effect_policy !== 'irreversible')
    ? deadlineFromSample(clock, config.timeout_ms) : null
  applyTransition(tx, secret, { nodeRunId: p.nodeRunId, from: ['started'], to: 'waiting', ruleId: 'M-20', attempt: parent.attempt, now: p.now,
    patch: { wait_started_at: p.now, wait_remaining_ns: config.timeout_ms ? config.timeout_ms * 1e6 : null,
      ...(deadline ? { wait_deadline_at: new Date(deadline.wallClockMs).toISOString(), wait_deadline_boot_id: deadline.bootId,
        wait_deadline_monotonic_ns: deadline.monotonicNs } : {}),
    } })
  releaseLease(tx, { nodeRunId: p.nodeRunId, now: p.now })
  const opening: GroupOpening = { mode: config.join, quorum: config.quorum, allow_irreversible_children: group.allowIrreversibleChildren,
    members: openingMembers, input: p.input }
  appendNodeRunEvent(tx, secret, p.nodeRunId, 'parallel.opened', opening)
}

export function verifiedPropagatedGroupStop(tx: ReadTx, secret: string, groupId: string, targetRunId: string, memberId: string, childRunId: string): boolean {
  const owner = tx.get<{ run_id: string }>("SELECT run_id FROM node_runs WHERE node_run_id=? AND node_type='parallel' AND status='waiting'", [groupId])
  if (!owner || !isVerifiedParallelMembership(tx, secret, groupId, memberId)
      || readBoundSubworkflowRun(tx, secret, owner.run_id, memberId)?.id !== childRunId
      || groupStopIntent(tx, memberId, groupId)?.child_run_id !== childRunId) return false
  return !!tx.get(`WITH RECURSIVE scope(id) AS (SELECT ? UNION SELECT r.run_id FROM runs r JOIN scope s ON r.parent_run_id=s.id)
    SELECT 1 FROM scope WHERE id=?`, [childRunId,targetRunId])
}
