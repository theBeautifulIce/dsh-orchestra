import { describe, expect, it } from 'vitest'
import { bindRunVersion, catalogFor, freshLedger, seed, TEST_SECRET } from '../fixtures/ledger.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { acquireLease, loadNodeRun } from '../../src/service/commands/lease.ts'
import { applyCancel } from '../../src/service/commands/cancel.ts'
import { propagateRunCancellation } from '../../src/service/commands/subworkflow.ts'
import { applyReport } from '../../src/service/commands/apply-report.ts'
import { sweep } from '../../src/service/sweep.ts'
import { ScriptedClock } from '../../src/core/clock.ts'
import { transitionNode } from '../../src/service/commands/node-state.ts'
import { TEST_CLOCK } from '../fixtures/clock.ts'
import { rmSync } from 'node:fs'
import { uuidv7 } from '../../src/core/ids.ts'
import { setTaskArchive } from '../../src/service/commands/task-archive.ts'
import { requestHashOf } from '../../src/service/commands/idempotency.ts'
import { getOperationSnapshot } from '../../src/service/queries/get_operation.ts'

const NOW = '2026-11-13T03:00:00.000Z'
const GRACE = '2026-11-13T03:00:30.000Z'
const CATALOG = catalogFor(['n_sw'])

// 一个已派发（dispatched）的节点：租约拿到手、执行器还没起
function setup(nodeRunId = 'nr_sw') {
  const { db } = freshLedger()
  seed(db)
  bindRunVersion(db, CATALOG)
  withTx(db, (tx) => {
    tx.run(
      "INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, revision, created_at, updated_at) VALUES (?, 'r1', 'n_sw', 5, 'agent', 2, 'queued', 10, ?, ?)",
      [nodeRunId, NOW, NOW],
    )
  })
  withTx(db, (tx) => acquireLease(tx, TEST_SECRET, { nodeRunId, ownerEpoch: 1, leaseTtlMs: 600000, now: NOW }))
  return db
}

// 单调钟与墙钟一起推进：只推进单调钟会被当成漂移（阈值 2 秒，规格 3.4 行 171）
const tick = (clock: ScriptedClock, ms: number) => {
  clock.advanceMs(ms)
  clock.setWallClockMs(clock.sample().wallClockMs + ms)
}

// 走到 verifying 并挂上判定锚点：墙钟只作展示，判定读 boot_id 与单调纳秒（规格 3.4 行 171）
function setupVerifying(clock: ScriptedClock, nodeRunId = 'nr_sw') {
  const db = setup(nodeRunId)
  const anchor = { bootId: clock.bootId, monotonicNs: clock.sample().monotonicNs, wallClockMs: Date.parse(NOW) }
  withTx(db, (tx) => {
    const dispatched = loadNodeRun(tx, nodeRunId)
    transitionNode(tx, TEST_SECRET, {
      nodeRunId, from: 'dispatched', to: 'started',
      attempt: dispatched.attempt, revision: dispatched.revision, now: NOW, reason: 'executor_started',
    })
    const started = loadNodeRun(tx, nodeRunId)
    transitionNode(tx, TEST_SECRET, {
      nodeRunId, from: 'started', to: 'verifying',
      attempt: started.attempt, revision: started.revision, now: NOW, reason: 'work_submitted',
      verifyTimeoutMs: 10000, verifyAnchor: anchor,
    })
  })
  return db
}

const row = (db: any, id = 'nr_sw') => db.raw.prepare('SELECT * FROM node_runs WHERE node_run_id=?').get(id) as any
const evCount = (db: any, type: string, id = 'nr_sw') =>
  (db.raw.prepare('SELECT COUNT(*) AS n FROM node_run_events WHERE node_run_id=? AND type=?').get(id, type) as { n: number }).n

function cancel(db: any, result: 'interrupted' | 'not_interruptible' | 'already_stopped' | 'unknown', now = NOW, id = 'nr_sw') {
  const r = row(db, id)
  return withTx(db, (tx) => applyCancel(tx, TEST_SECRET, { clock: TEST_CLOCK,
    nodeRunId: id, attempt: r.attempt, revision: r.revision, cancelResult: result, now, graceMs: 30000,
  }))
}

const lateReport = (id = 'nr_sw') => ({
  report_id: 'rep_late_' + id,
  node_run_id: id,
  attempt: 2,
  status: 'done' as const,
  evidence: { source: 'run_tool' as const, exitCode: 0, stdoutHash: 'h', hashes: {} },
})

describe('维护扫描：围栏撤销、租约过期、判定时限', () => {
  it('节点全部终态但 run 还 running 时，扫描自己收口 run，不靠空 dispatch', () => {
    const { db } = freshLedger()
    withTx(db, (tx) => {
      tx.run("INSERT INTO tasks (task_id, title, status, revision, created_at, updated_at) VALUES ('t1', '收口', 'running', 1, ?, ?)", [NOW, NOW])
      tx.run("INSERT INTO runs (run_id, task_id, status, revision, created_at, updated_at) VALUES ('r1', 't1', 'running', 1, ?, ?)", [NOW, NOW])
      tx.run("INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, revision, side_effect_policy, created_at, updated_at) VALUES ('nr_done', 'r1', 'n_done', 1, 'agent', 1, 'done', 2, 'pure', ?, ?)", [NOW, NOW])
    })
    const result = sweep(db, TEST_SECRET, { now: NOW , clock: TEST_CLOCK})
    expect(result.runs_closed).toContain('r1')
    expect((db.raw.prepare("SELECT status FROM runs WHERE run_id='r1'").get() as { status: string }).status).toBe('succeeded')
  })

  it('围栏立着时再收 unknown：状态不动、围栏还在，宽限到点才撤围栏回 stopping', () => {
    const db = setup()
    const first = cancel(db, 'interrupted')
    expect(first.next_status).toBe('timing_out')
    expect(first.fence_state).toBe('armed')

    const second = cancel(db, 'unknown')
    expect(second.reason).toBe('fence_pending')
    expect(second.next_status).toBe('timing_out')
    expect(row(db).status).toBe('timing_out')
    expect(row(db).fence_state).toBe('armed')

    // 宽限没到点：不许提前撤围栏
    tick(TEST_CLOCK, 10_000)
    const early = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:10.000Z' , clock: TEST_CLOCK})
    expect(early.fence_revoked).toEqual([])
    expect(row(db).status).toBe('timing_out')
    expect(row(db).fence_state).toBe('armed')

    // 宽限到点：撤围栏回 stopping
    tick(TEST_CLOCK, 21_000)
    const late = sweep(db, TEST_SECRET, { now: GRACE , clock: TEST_CLOCK})
    expect(late.fence_revoked).toEqual(['nr_sw'])
    expect(row(db).status).toBe('stopping')
    expect(row(db).fence_state).toBe('revoked')
    expect(evCount(db, 'fence_revoked')).toBe(1)
  })

  it('围栏期间的上报排队，撤围栏后扫描挑出当前 attempt 的队头', () => {
    const db = setup()
    cancel(db, 'interrupted')
    const rejected = withTx(db, (tx) => applyReport(tx, TEST_SECRET, {
      nodeRunId: 'nr_sw', attempt: 2, report: lateReport(), expectedStatus: 'verifying', generation: 1, now: NOW,
    }, CATALOG))
    expect(rejected.accepted).toBe(false)
    expect(rejected.reason).toBe('fence_armed')
    expect(rejected.registry_state).toBe('rejected')

    tick(TEST_CLOCK, 31_000)
    const out = sweep(db, TEST_SECRET, { now: GRACE , clock: TEST_CLOCK})
    expect(out.replay_heads.map((h) => h.report_id)).toEqual(['rep_late_nr_sw'])
    expect(out.replay_heads[0]?.node_run_id).toBe('nr_sw')
  })

  it('扫描可重入：连跑两次第二次没有新副作用', () => {
    const db = setup()
    cancel(db, 'interrupted')
    withTx(db, (tx) => applyReport(tx, TEST_SECRET, {
      nodeRunId: 'nr_sw', attempt: 2, report: lateReport(), expectedStatus: 'verifying', generation: 1, now: NOW,
    }, CATALOG))
    tick(TEST_CLOCK, 31_000)
    const first = sweep(db, TEST_SECRET, { now: GRACE , clock: TEST_CLOCK})
    expect(first.fence_revoked).toEqual(['nr_sw'])
    const second = sweep(db, TEST_SECRET, { now: GRACE , clock: TEST_CLOCK})
    expect(second.lease_expired).toEqual([])
    expect(second.fence_revoked).toEqual([])
    expect(second.verify_timed_out).toEqual([])
    expect(second.replay_heads).toEqual([])
    expect(evCount(db, 'fence_revoked')).toBe(1)
  })

  it('租约过期：dispatched 落 stopping，started 落 startup_unknown，各只记一次', () => {
    const db = setup()
    withTx(db, (tx) => {
      tx.run("INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, revision, lease_expires_at, created_at, updated_at) VALUES ('nr_st', 'r1', 'n_st', 6, 'agent', 1, 'started', 3, ?, ?, ?)", ['2026-11-13T02:59:00.000Z', NOW, NOW])
      tx.run("UPDATE node_runs SET lease_expires_at = ? WHERE node_run_id = 'nr_sw'", ['2026-11-13T02:59:00.000Z'])
    })
    const out = sweep(db, TEST_SECRET, { now: NOW , clock: TEST_CLOCK})
    expect(out.lease_expired.sort()).toEqual(['nr_st', 'nr_sw'])
    expect(row(db, 'nr_sw').status).toBe('stopping')
    expect(row(db, 'nr_st').status).toBe('startup_unknown')
    expect(evCount(db, 'lease_expired', 'nr_sw')).toBe(1)
    // 再跑一次不重复记
    const again = sweep(db, TEST_SECRET, { now: NOW , clock: TEST_CLOCK})
    expect(again.lease_expired).toEqual([])
  })

  it('判定时限没到点：节点还留在 verifying', () => {
    const clock = new ScriptedClock('boot_a', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setupVerifying(clock)
    tick(clock, 5000)
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:05.000Z', clock })
    expect(out.verify_timed_out).toEqual([])
    expect(out.verify_uncertain).toEqual([])
    expect(row(db).status).toBe('verifying')
  })

  it('判定时限到点：转 blocked_post 并留 verify_human（verify_timeout）', () => {
    const clock = new ScriptedClock('boot_a', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setupVerifying(clock)
    tick(clock, 11000)
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:11.000Z', clock })
    expect(out.verify_timed_out).toEqual(['nr_sw'])
    expect(row(db).status).toBe('blocked_post')
    expect(row(db).verify_deadline_at).toBeNull()
    expect(evCount(db, 'verify_human')).toBe(1)
    const payload = db.raw.prepare("SELECT payload FROM node_run_events WHERE node_run_id='nr_sw' AND type='verify_human'").get() as { payload: string }
    expect(JSON.parse(payload.payload).reason).toBe('verify_timeout')
  })

  it('墙钟跳十分钟：不误判超时，按不确定转阻塞（clock_drift）', () => {
    const clock = new ScriptedClock('boot_a', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setupVerifying(clock)
    tick(clock, 5000)
    clock.setWallClockMs(Date.parse(NOW) + 5000 + 600000)
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:10:05.000Z', clock })
    expect(out.verify_timed_out).toEqual([])
    expect(out.verify_uncertain).toEqual(['nr_sw'])
    expect(row(db).status).toBe('blocked_post')
    const payload = db.raw.prepare("SELECT payload FROM node_run_events WHERE node_run_id='nr_sw' AND type='verify_human'").get() as { payload: string }
    expect(JSON.parse(payload.payload).reason).toBe('timer_uncertain')
    expect(JSON.parse(payload.payload).missing).toContain('clock_drift')
  })

  it('跨 boot：按不确定转阻塞，不拿墙钟硬判超时（boot_changed）', () => {
    const clock = new ScriptedClock('boot_a', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setupVerifying(clock)
    clock.reboot('boot_b')
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:05.000Z', clock })
    expect(out.verify_timed_out).toEqual([])
    expect(out.verify_uncertain).toEqual(['nr_sw'])
    const payload = db.raw.prepare("SELECT payload FROM node_run_events WHERE node_run_id='nr_sw' AND type='verify_human'").get() as { payload: string }
    expect(JSON.parse(payload.payload).reason).toBe('timer_uncertain')
    expect(JSON.parse(payload.payload).missing).toContain('boot_changed')
  })

  it('没有判定锚点：按不确定转阻塞，不自动判超时', () => {
    const clock = new ScriptedClock('boot_a', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setup()
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status='verifying', verify_deadline_at=? WHERE node_run_id='nr_sw'", ['2026-11-13T03:00:10.000Z'])
    })
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:11.000Z', clock })
    expect(out.verify_timed_out).toEqual([])
    expect(out.verify_uncertain).toEqual(['nr_sw'])
    expect(row(db).status).toBe('blocked_post')
    const payload = db.raw.prepare("SELECT payload FROM node_run_events WHERE node_run_id='nr_sw' AND type='verify_human'").get() as { payload: string }
    expect(JSON.parse(payload.payload).reason).toBe('timer_uncertain')
    expect(JSON.parse(payload.payload).missing).toContain('verify_deadline_anchor_missing')
  })

  it('桥断信号：置 paused_bridge_missing 并记 resume_state，重复扫描不追加事件', () => {
    const db = setup()
    const first = sweep(db, TEST_SECRET, { now: NOW, bridgeMissing: ['nr_sw'] , clock: TEST_CLOCK})
    expect(first.bridge_paused).toEqual(['nr_sw'])
    expect(row(db).status).toBe('paused_bridge_missing')
    expect(row(db).resume_state).toBe('dispatched')
    const count = () => (db.raw.prepare("SELECT COUNT(*) AS n FROM node_run_events WHERE node_run_id='nr_sw' AND type='recovery.bridge_missing'").get() as { n: number }).n
    expect(count()).toBe(1)
    const second = sweep(db, TEST_SECRET, { now: NOW, bridgeMissing: ['nr_sw'] , clock: TEST_CLOCK})
    expect(second.bridge_paused).toEqual([])
    expect(count()).toBe(1)
  })

  it('freezes verification time across a bridge outage and leaves the action timer running', () => {
    const clock = new ScriptedClock('bridge', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    const db = setupVerifying(clock)
    db.raw.prepare("UPDATE node_runs SET deadline_at=?,deadline_boot_id='bridge',deadline_monotonic_ns=? WHERE node_run_id='nr_sw'").run(NOW,15e9)
    tick(clock,4000)
    expect(sweep(db, TEST_SECRET, { now: NOW, clock, bridgeMissing: ['nr_sw'] }).bridge_paused).toEqual(['nr_sw'])
    expect(row(db)).toMatchObject({ status:'paused_bridge_missing', verify_remaining_ns:6e9, verify_deadline_at:null })
    tick(clock,130000)
    sweep(db, TEST_SECRET, { now: NOW, clock })
    expect(row(db)).toMatchObject({ verify_remaining_ns:6e9, action_remaining_ns:0, deadline_monotonic_ns:15e9 })
    sweep(db, TEST_SECRET, { now: NOW, clock, bridgeRestored: ['nr_sw'] })
    expect(row(db)).toMatchObject({ status:'verifying', verify_deadline_monotonic_ns:140e9 })
    tick(clock,6000)
    expect(sweep(db, TEST_SECRET, { now: NOW, clock }).verify_timed_out).toEqual(['nr_sw'])
    db.raw.close()
  })

  it('keeps an offline stop actionable and forwards it when that attempt reconnects', () => {
    const db = setup()
    const clock = new ScriptedClock('reconnect', { wallClockMs: Date.parse(NOW), monotonicNs:0 })
    sweep(db,TEST_SECRET,{now:NOW, clock, bridgeMissing:['nr_sw']})
    const stop = () => withTx(db,tx=>propagateRunCancellation(tx,TEST_SECRET,{runId:'r1',cancelResult:'unknown',graceMs:30000,now:NOW,clock}))
    const first = stop()
    expect(first.cancelledNodes).toContain('nr_sw')
    expect(first.runStatus).toBe('cancellation_pending')
    expect(stop().pendingHumanDecisions).toEqual(first.pendingHumanDecisions)
    expect(row(db)).toMatchObject({status:'paused_bridge_missing',cancel_requested_at:NOW})
    sweep(db,TEST_SECRET,{now:NOW,clock,ordinaryRecovery:true,bridgeRestored:['nr_sw']})
    expect(row(db)).toMatchObject({status:'stopping',cancel_requested_at:NOW})
    expect(db.raw.prepare('SELECT status,closed_reason FROM decisions WHERE decision_id=?').get(first.pendingHumanDecisions[0]!))
      .toMatchObject({status:'resolved',closed_reason:'cancelled'})
    db.raw.close()
  })

  it('桥恢复：按 resume_state 回原态并 Gr+1，不把 unknown 续成满额', () => {
    const db = setup()
    const clock = new ScriptedClock('boot-b', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status='paused_bridge_missing', resume_state='startup_unknown', startup_unknown_remaining_ns=5000000000, rearm_generation=3 WHERE node_run_id='nr_sw'")
    })
    const out = sweep(db, TEST_SECRET, { now: NOW, clock, bridgeRestored: ['nr_sw'] })
    expect(out.bridge_restored).toEqual(['nr_sw'])
    expect(row(db)).toMatchObject({
      status: 'startup_unknown', resume_state: null, rearm_generation: 4,
      // 重挂后立刻把剩余预算写成检查点：紧接着再重启也有可信剩余（S1 r67 P2-2）
      startup_unknown_remaining_ns: 5_000_000_000,
      startup_unknown_monotonic_ns: 5_000_000_000,
    })
  })

  it('桥恢复回 verifying：剩余量为空时给完整判定窗口，不按 0 立即到期', () => {
    const db = setup()
    const clock = new ScriptedClock('boot-v', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status='paused_bridge_missing', resume_state='verifying', verify_remaining_ns=NULL, rearm_generation=3 WHERE node_run_id='nr_sw'")
    })
    const out = sweep(db, TEST_SECRET, { now: NOW, clock, bridgeRestored: ['nr_sw'] })
    expect(out.bridge_restored).toEqual(['nr_sw'])
    expect(row(db)).toMatchObject({
      status: 'verifying', resume_state: null, rearm_generation: 4,
      // 没有剩余量时给完整判定窗口，并把窗口落成检查点
      verify_remaining_ns: 120_000_000_000,
      verify_deadline_monotonic_ns: 120_000_000_000,
    })
  })

  it('startup_unknown 有单调锚点时：墙钟跳远不误判，单调钟到点才转 indeterminate', () => {
    const db = setup()
    const clock = new ScriptedClock('boot-u', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    withTx(db, (tx) => tx.run(
      "UPDATE node_runs SET status='startup_unknown', startup_unknown_deadline_at=?, startup_unknown_boot_id=?, startup_unknown_monotonic_ns=?, startup_unknown_remaining_ns=? WHERE node_run_id='nr_sw'",
      [NOW, 'boot-u', 120_000_000_000, 120_000],
    ))
    const wallJump = '2026-11-13T06:00:00.000Z'
    const first = sweep(db, TEST_SECRET, { now: wallJump, clock })
    expect(first.startup_unknown_expired).toEqual([])
    expect(row(db).status).toBe('startup_unknown')
    clock.advanceMs(121_000)
    clock.setWallClockMs(clock.sample().wallClockMs + 121_000)
    const second = sweep(db, TEST_SECRET, { now: wallJump, clock })
    expect(second.startup_unknown_expired).toEqual(['nr_sw'])
    expect(row(db).status).toBe('indeterminate_side_effect')
  })

  it('startup_unknown 钟到点转 indeterminate，重复扫描不产生第二个终态', () => {
    const db = setup()
    withTx(db, (tx) => tx.run(
      "UPDATE node_runs SET status='startup_unknown', startup_unknown_deadline_at=? WHERE node_run_id='nr_sw'",
      [NOW],
    ))
    const first = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:01.000Z' , clock: TEST_CLOCK})
    expect(first.startup_unknown_expired).toEqual(['nr_sw'])
    expect(row(db).status).toBe('indeterminate_side_effect')
    const second = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:02.000Z' , clock: TEST_CLOCK})
    expect(second.startup_unknown_expired).toEqual([])
    expect(row(db).status).toBe('indeterminate_side_effect')
    const count = (db.raw.prepare("SELECT COUNT(*) AS n FROM node_run_events WHERE node_run_id='nr_sw' AND type='recovery.startup_unknown_expired'").get() as { n: number }).n
    expect(count).toBe(1)
  })

  it('哈希链断裂：整轮跳过该节点，不写恢复迁移', () => {
    const db = setup()
    // 模拟库外破坏：临时拆掉只追加触发器再改 payload，链头哈希对不上
    db.raw.exec('DROP TRIGGER trg_node_run_events_no_update')
    withTx(db, (tx) => {
      const ev = tx.get<{ seq: number }>("SELECT seq FROM node_run_events WHERE node_run_id='nr_sw' ORDER BY seq DESC LIMIT 1")
      tx.run("UPDATE node_run_events SET payload='{\"tampered\":true}' WHERE node_run_id='nr_sw' AND seq=?", [ev!.seq])
    })
    const out = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:01.000Z', bridgeMissing: ['nr_sw'] , clock: TEST_CLOCK})
    expect(out.chain_broken).toContain('nr_sw')
    expect(out.bridge_paused).toEqual([])
    expect(row(db).status).toBe('dispatched')
  })

  it('动作时限到点：只开 action_overrun 卡并挂起节点，不替人改状态；重复扫描不重复开卡', () => {
    const db = setup()
    cancel(db, 'not_interruptible')
    // 时限只认 boot_id + 单调纳秒：没有锚点就判不确定，绝不用墙钟兜底（S2 第 59 轮 P2-2）
    const clock = new ScriptedClock('boot_sw', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
    tick(clock, 10_000)
    withTx(db, (tx) => tx.run(
      "UPDATE node_runs SET deadline_at=?, deadline_boot_id=?, deadline_monotonic_ns=? WHERE node_run_id='nr_sw'",
      ['2026-11-13T03:00:10.000Z', 'boot_sw', 10_000_000_000],
    ))
    tick(clock, 1000)
    const first = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:11.000Z', clock })
    expect(first.action_overrun).toEqual(['nr_sw'])
    expect(row(db).status).toBe('stopping')
    expect(row(db).hang_reason).toBe('action_overrun')
    tick(clock, 1000)
    const second = sweep(db, TEST_SECRET, { now: '2026-11-13T03:00:12.000Z', clock })
    expect(second.action_overrun).toEqual([])
    const count = (db.raw.prepare("SELECT COUNT(*) AS n FROM decisions WHERE node_run_id='nr_sw' AND kind='action_overrun'").get() as { n: number }).n
    expect(count).toBe(1)
  })

  it('显式执行器失联信号：执行器手上的节点置 orphaned，重复扫描不重复迁移', () => {
    const db = setup()
    const first = sweep(db, TEST_SECRET, { now: NOW, executorLost: ['nr_sw'] , clock: TEST_CLOCK})
    expect(first.executor_orphaned).toEqual(['nr_sw'])
    expect(row(db).status).toBe('orphaned')
    expect(evCount(db, 'recovery.executor_lost')).toBe(1)
    const second = sweep(db, TEST_SECRET, { now: NOW, executorLost: ['nr_sw'] , clock: TEST_CLOCK})
    expect(second.executor_orphaned).toEqual([])
  })

  it('命令回执：在途超时收 rejected，完成满 7 天清 receipt_json', () => {
    const db = setup()
    withTx(db, (tx) => {
      tx.run(
        "INSERT INTO inbox (kind, operation_id, request_hash, status, receipt_json, created_at) VALUES ('command', 'op_inflight', 'h1', 'in_progress', NULL, ?)",
        ['2026-11-13T02:40:00.000Z'],
      )
      tx.run(
        "INSERT INTO inbox (kind, operation_id, request_hash, status, receipt_json, created_at, completed_at) VALUES ('command', 'op_done', 'h2', 'done', '{}', ?, ?)",
        ['2026-11-01T00:00:00.000Z', '2026-11-01T00:00:01.000Z'],
      )
    })
    const out = sweep(db, TEST_SECRET, { now: NOW , clock: TEST_CLOCK})
    expect(out.operations_timed_out).toBe(1)
    expect(out.receipts_expired).toBe(1)
    const inflight = db.raw.prepare("SELECT status, receipt_json FROM inbox WHERE operation_id='op_inflight'").get() as { status: string; receipt_json: string }
    expect(inflight.status).toBe('rejected')
    expect(JSON.parse(inflight.receipt_json).error.code).toBe('OPERATION_TIMEOUT')
    const done = db.raw.prepare("SELECT receipt_json FROM inbox WHERE operation_id='op_done'").get() as { receipt_json: string | null }
    expect(done.receipt_json).toBeNull()
  })

  it.each(['running', 'in_flight'])('Q-36 在途命令 %s 同哈希重发忙，满 10 分钟由维护扫描拒绝且不归档', (status) => {
    const { db, dir } = freshLedger()
    try {
      seed(db)
      const clock = new ScriptedClock('boot-command', { wallClockMs: Date.parse(NOW), monotonicNs: 0 })
      const actor = 'panel-user'
      const operationId = uuidv7()
      const request = { task_id: 't1', archived: true, expected_archived_at: null, operation_id: operationId }
      const requestHash = requestHashOf('task.archive', { task_id: 't1', expected_archived_at: null, actor })
      // 命令登记和业务同事务，夹具直接写已存在的在途记录，重发及维护走实际入口。
      withTx(db, (tx) => tx.run(
        "INSERT INTO inbox (kind, operation_id, request_hash, status, created_at) VALUES ('task.archive', ?, ?, ?, ?)",
        [operationId, requestHash, status, NOW],
      ))
      const nowMs = () => clock.sample().wallClockMs
      const now = () => new Date(nowMs()).toISOString()
      const inbox = () => db.raw.prepare('SELECT status, request_hash FROM inbox WHERE operation_id = ?').get(operationId)
      const effects = () => db.raw.prepare(
        "SELECT archived_at, (SELECT COUNT(*) FROM events WHERE type = 'task.archived') AS archive_events,"
        + " (SELECT COUNT(*) FROM events WHERE type = 'command.applied') AS applied_events FROM tasks WHERE task_id = 't1'",
      ).get()
      const unchanged = { archived_at: null, archive_events: 0, applied_events: 0 }

      tick(clock, 10 * 60_000 - 1)
      expect(() => setTaskArchive(db, request, actor, now())).toThrow(expect.objectContaining({ code: 'COMMAND_BUSY' }))
      expect(sweep(db, TEST_SECRET, { clock, now: now() }).operations_timed_out).toBe(0)
      expect(inbox()).toEqual({ status, request_hash: requestHash })
      expect(effects()).toEqual(unchanged)

      tick(clock, 1)
      expect(sweep(db, TEST_SECRET, { clock, now: now() }).operations_timed_out).toBe(1)
      const { item } = getOperationSnapshot(db, operationId, nowMs())
      expect(item).toMatchObject({ status: 'rejected', completed_at: now() })
      expect(JSON.parse(item.receipt_json!)).toMatchObject({ error: { code: 'OPERATION_TIMEOUT' } })
      expect(() => setTaskArchive(db, request, actor, now())).toThrow(expect.objectContaining({ code: 'OPERATION_ID_CONFLICT' }))
      expect(sweep(db, TEST_SECRET, { clock, now: now() }).operations_timed_out).toBe(0)
      expect(inbox()).toEqual({ status: 'rejected', request_hash: requestHash })
      expect(effects()).toEqual(unchanged)

      // 新操作 ID 的同一业务请求可以归档，证明前面的无写入来自在途保护。
      const newId = uuidv7()
      expect(setTaskArchive(db, { ...request, operation_id: newId }, actor, now())).toEqual({ task_id: 't1', archived_at: now() })
      const applied = getOperationSnapshot(db, newId, nowMs()).item
      expect(JSON.parse(applied.receipt_json!)).toMatchObject({ request_hash: requestHash })
      expect(effects()).toEqual({ archived_at: now(), archive_events: 1, applied_events: 1 })
    } finally {
      db.raw.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('子运行以真实成功终态收口但父节点仍 waiting：维护扫描推进父节点', () => {
    const db = setup()
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status='waiting', wait_started_at=?, side_effect_policy='pure' WHERE node_run_id='nr_sw'", [NOW])
      tx.run("UPDATE node_runs SET status='done', side_effect_policy='pure' WHERE node_run_id='nr1'")
      tx.run(
        "INSERT INTO runs (run_id, task_id, workflow_id, workflow_version, parent_run_id, parent_node_run_id, status, revision, created_at, updated_at) " +
          "VALUES ('r_child','t1','wf',1,'r1','nr_sw','succeeded',1,?,?)",
        [NOW, NOW],
      )
    })
    const out = sweep(db, TEST_SECRET, { now: NOW , clock: TEST_CLOCK})
    expect(out.subworkflow_finished).toContain('nr_sw')
    expect(row(db).status).toBe('done')
    expect((db.raw.prepare("SELECT status FROM runs WHERE run_id='r1'").get() as { status: string }).status).toBe('succeeded')
    expect(evCount(db, 'subworkflow.finished')).toBe(1)
  })
})
