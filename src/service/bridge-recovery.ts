import { deadlineFromSample, type ClockProvider } from '../core/clock.ts'
import { canTransition, type NodeStatus } from '../core/state-machine.ts'
import { appendNodeRunEvent, assertChainIntact } from '../infra/db/ledger.ts'
import type { Tx } from '../infra/sqlite/driver.ts'
import { applyTransition } from './commands/nodes.ts'
import { bridgeStopDecision, retireBridgeStopDecision, retireOrdinaryStartupDecision } from './decision/ordinary-recovery.ts'
import { applyCancel } from './commands/cancel.ts'

type BridgeNode = {
  status: NodeStatus; attempt: number; rearm_generation: number; hang_reason: string | null
  resume_state: NodeStatus | null; startup_unknown_remaining_ns: number | null
  verify_remaining_ns: number | null; fence_state: string | null
}

function bridgeNode(tx: Tx, id: string) {
  return tx.get<BridgeNode>(`SELECT status, attempt, rearm_generation, hang_reason, resume_state,
    startup_unknown_remaining_ns, verify_remaining_ns, fence_state FROM node_runs
    WHERE node_run_id = ? AND recovery_uncertain IS NULL`, [id])
}

export function rememberDisconnectedStop(tx: Tx, secret: string, id: string, now: string) {
  assertChainIntact(tx, secret, id)
  const saved = tx.run(`UPDATE node_runs SET cancel_requested_at=?, cancel_result=COALESCE(cancel_result,'unknown'),
    revision=revision+1, updated_at=? WHERE node_run_id=? AND status='paused_bridge_missing' AND cancel_requested_at IS NULL
    AND side_effect_policy<>'irreversible' AND recovery_uncertain IS NULL`, [now,now,id])
  if (saved.changes) appendNodeRunEvent(tx, secret, id, 'cancel.bridge_deferred', { reason:'awaiting_same_attempt' })
  return bridgeStopDecision(tx, secret, id, now)
}

/** Checkpoints have been sampled by this sweep. The action deadline keeps running while offline. */
export function pauseForBridge(tx: Tx, secret: string, id: string, now: string, ordinaryRecovery: boolean) {
  const row = bridgeNode(tx, id)
  if (!row || row.hang_reason || !canTransition(row.status, 'paused_bridge_missing')) return false
  applyTransition(tx, secret, {
    nodeRunId: id, from: [row.status], to: 'paused_bridge_missing', ruleId: 'M-45',
    attempt: row.attempt, rearmGeneration: row.rearm_generation, now, bumpRearm: true,
    patch: {
      resume_state: row.status,
      startup_unknown_deadline_at: null, startup_unknown_boot_id: null, startup_unknown_monotonic_ns: null,
      verify_started_at: null, verify_deadline_at: null, verify_deadline_boot_id: null, verify_deadline_monotonic_ns: null,
      fence_grace_until: null, fence_grace_boot_id: null, fence_grace_monotonic_ns: null,
    },
  })
  appendNodeRunEvent(tx, secret, id, 'recovery.bridge_missing', {
    from: row.status, to: 'paused_bridge_missing', resume_state: row.status,
  })
  if (ordinaryRecovery && row.status === 'startup_unknown') retireOrdinaryStartupDecision(tx, secret, id, now, 'cancelled')
  return true
}

export function restoreFromBridge(tx: Tx, secret: string, id: string, now: string, clock: ClockProvider) {
  const row = bridgeNode(tx, id)
  if (!row || row.status !== 'paused_bridge_missing' || row.hang_reason || !row.resume_state) return false
  const target = row.resume_state
  if (!canTransition(row.status, target)) return false
  retireBridgeStopDecision(tx, secret, id, now)
  const patch: Record<string, string | number | null> = { resume_state: null }
  if (target === 'startup_unknown' || target === 'verifying') {
    const startup = target === 'startup_unknown'
    const prefix = startup ? 'startup_unknown' : 'verify'
    const budget = (startup ? row.startup_unknown_remaining_ns : row.verify_remaining_ns) ?? 120_000 * 1e6
    const anchor = deadlineFromSample(clock, budget / 1e6)
    patch[prefix + '_deadline_at'] = new Date(anchor.wallClockMs).toISOString()
    patch[startup ? 'startup_unknown_boot_id' : 'verify_deadline_boot_id'] = anchor.bootId
    patch[startup ? 'startup_unknown_monotonic_ns' : 'verify_deadline_monotonic_ns'] = anchor.monotonicNs
    patch[prefix + '_remaining_ns'] = budget
    if (!startup) patch.verify_started_at = now
  }
  if (target === 'timing_out' && row.fence_state === 'armed') {
    // Reconnection gives the same cancellation attempt a new acknowledgement window.
    const anchor = deadlineFromSample(clock, 30_000)
    Object.assign(patch, { fence_grace_until: new Date(anchor.wallClockMs).toISOString(),
      fence_grace_boot_id: anchor.bootId, fence_grace_monotonic_ns: anchor.monotonicNs, fence_remaining_ns: 30_000 * 1e6 })
  }
  applyTransition(tx, secret, {
    nodeRunId: id, from: [row.status], to: target, ruleId: 'M-46', attempt: row.attempt,
    rearmGeneration: row.rearm_generation, now, bumpRearm: true, patch,
  })
  appendNodeRunEvent(tx, secret, id, 'recovery.bridge_restored', { resume_state: target, rearm_generation: row.rearm_generation + 1 })
  if (['dispatched','started','verifying'].includes(target)) {
    const pending = tx.get<{revision:number}>(`SELECT n.revision FROM node_runs n JOIN runs r USING(run_id)
      WHERE n.node_run_id=? AND n.cancel_requested_at IS NOT NULL AND r.cancel_requested_at IS NOT NULL
        AND n.side_effect_policy<>'irreversible'`,[id])
    if (pending) applyCancel(tx, secret, { nodeRunId:id, attempt:row.attempt, revision:pending.revision,
      cancelResult:'unknown', graceMs:30_000, now, clock })
  }
  return true
}
