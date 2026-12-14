import { afterEach, expect, it, vi } from 'vitest'
import { sha256Hex } from '../../src/core/canonical.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { closeRun } from '../../src/service/commands/run-close.ts'
import { sweep } from '../../src/service/sweep.ts'
import { TEST_CLOCK } from '../fixtures/clock.ts'
import { seed, TEST_SECRET } from '../fixtures/ledger.ts'

const now = '2026-11-13T03:00:00.000Z'

function ready() {
  const db = openDb(':memory:')
  applySteps(db, loadSteps(defaultMigrationsDir()))
  seed(db)
  withTx(db, tx => tx.run("UPDATE node_runs SET status='done', side_effect_policy='pure' WHERE node_run_id='nr1'"))
  return db
}

afterEach(() => vi.restoreAllMocks())

it('子运行仍在执行时静默等待，历史 done 允许一次收口', () => {
  const db = ready()
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  try {
    withTx(db, tx => {
      tx.run("INSERT INTO runs (run_id,parent_run_id,task_id,status,created_at,updated_at) VALUES ('child','r1','t1','running',?,?)", [now, now])
      expect(closeRun(tx, TEST_SECRET, 'r1', now)).toBeNull()
      tx.run("UPDATE runs SET status='done' WHERE run_id='child'")
      expect(closeRun(tx, TEST_SECRET, 'r1', now)).toBe('succeeded')
      expect(closeRun(tx, TEST_SECRET, 'r1', now)).toBeNull()
    })
    expect(warning).not.toHaveBeenCalled()
  } finally { db.raw.close() }
})

it('查询子运行故障时留下限频脱敏提示，同轮健康任务完成，恢复后只结算一次', () => {
  const db = ready()
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
  try {
    withTx(db, tx => {
      tx.run("INSERT INTO runs (run_id,task_id,status,created_at,updated_at) VALUES ('r2','t1','running',?,?)", [now, now])
      tx.run("INSERT INTO node_runs (node_run_id,run_id,node_id,seq,node_type,status,revision,side_effect_policy,created_at,updated_at) VALUES ('nr2','r2','n2',1,'agent','done',1,'pure',?,?)", [now, now])
    })
    const prepare = db.raw.prepare.bind(db.raw)
    let failures = 0
    const hook = vi.spyOn(db.raw, 'prepare').mockImplementation(sql => {
      const stmt = prepare(sql)
      if (/SELECT run_id, status FROM runs WHERE parent_run_id = \? AND status NOT IN/.test(sql)) {
        stmt.all = new Proxy(stmt.all, {
          apply(target, receiver, args) {
            if (args[0] === 'r1') {
              failures++
              prepare('SELECT * FROM secret_private_table')
            }
            return Reflect.apply(target, receiver, args)
          },
        })
      }
      return stmt
    })
    const scan = () => sweep(db, TEST_SECRET, { now, clock: TEST_CLOCK }).runs_closed
    expect(scan()).toEqual(['r2'])
    expect(scan()).toEqual([])
    expect(failures).toBe(2)
    expect(warning).toHaveBeenCalledTimes(1)
    expect(warning.mock.calls[0]).toEqual(['Orchestra 运行结束检查异常，保留当前状态。运行摘要 ' + sha256Hex('r1'), 'ORCHESTRA_RUN_CLOSE_CHECK'])
    expect(db.raw.prepare("SELECT status FROM runs WHERE run_id='r1'").get()?.status).toBe('running')
    hook.mockRestore()
    expect(scan()).toEqual(['r1'])
    expect(scan()).toEqual([])
    expect(db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE type='run.terminal' AND run_id='r1'").get()?.n).toBe(1)
  } finally { db.raw.close() }
})

it('诊断通道抛错也不能中断原事务或把运行记成成功', () => {
  const db = ready()
  const warning = vi.spyOn(process, 'emitWarning').mockImplementation(() => { throw new Error('sink unavailable') })
  try {
    withTx(db, tx => {
      const all = tx.all.bind(tx)
      tx.all = (sql, args) => {
        if (sql.includes('FROM runs WHERE parent_run_id = ? AND status NOT IN')) throw new Error('private details')
        return all(sql, args)
      }
      expect(closeRun(tx, TEST_SECRET, 'r1', now)).toBeNull()
    })
    expect(warning).toHaveBeenCalledTimes(1)
    expect(db.raw.prepare("SELECT status FROM runs WHERE run_id='r1'").get()?.status).toBe('running')
  } finally { db.raw.close() }
})
