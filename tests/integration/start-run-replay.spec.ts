import { rmSync } from 'node:fs'
import { expect, it } from 'vitest'
import { appendEvent } from '../../src/infra/db/ledger.ts'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { startRun } from '../../src/service/commands/start-run.ts'
import { catalogFor, freshLedger, seed } from '../fixtures/ledger.ts'

it.each(['1', '01', 'release-2.4'])('只读重开后仍重放首次启动的版本原文 %s', version => {
  const { db, dir, file } = freshLedger()
  const input = {
    taskTitle: '重放', workflowVersion: version, startedBy: 'human:owner',
    operationId: 'op-reopen', now: '2026-12-14T01:00:00.000Z',
  }
  try {
    const first = startRun(db, catalogFor(['check'], { version }), input)
    expect(first).toMatchObject({ workflow_version: version, replayed: false })
    db.raw.close()

    const history = openDb(file, { readonly: true })
    try {
      // 已撤下的旧版本也能查原回执，不使用本次请求的版本或当前目录。
      const catalog = catalogFor(['check'], { version: '2' })
      const repeat = { ...input, workflowVersion: '2' }
      expect(startRun(history, catalog, repeat)).toEqual({ ...first, replayed: true })
      expect(() => startRun(history, catalog, { ...repeat, startedBy: 'human:other' }))
        .toThrowError(expect.objectContaining({ code: 'OPERATION_ID_CONFLICT' }))
    } finally { history.raw.close() }
  } finally {
    if (db.raw.isOpen) db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('旧记录没有可核对的创建事件时只读原任务版本，忽略不匹配的版本原文', () => {
  const { db, dir } = freshLedger()
  const now = '2026-12-14T01:00:00.000Z'
  try {
    seed(db)
    const catalog = catalogFor(['agent'], { version: '2' })
    const replay = () => startRun(db, catalog, { taskTitle: '旧任务', workflowVersion: '2', operationId: 'op-old', now })
    withTx(db, tx => {
      tx.run("UPDATE tasks SET workflow_id='default', workflow_version=1 WHERE task_id='t1'")
      tx.run("UPDATE runs SET workflow_id='default', workflow_version=1, workflow_definition_hash='old' WHERE run_id='r1'")
      tx.run("INSERT INTO start_run_operations (operation_id,task_id,run_id,created_at) VALUES ('op-old','t1','r1',?)", [now])
    })
    const original = replay()
    expect(original).toMatchObject({ task_id: 't1', run_id: 'r1', workflow_version: '1', replayed: true })

    withTx(db, tx => {
      const payload = { run_id: 'r1', workflow_id: 'default', workflow_version: '01', workflow_definition_hash: 'old' }
      for (const mismatch of [{ workflow_definition_hash: 'other' }, { workflow_version: '2' }, { run_id: 'r2' }]) {
        appendEvent(tx, { type: 'run.created', runId: 'r1', payload: { ...payload, ...mismatch } })
      }
    })
    expect(replay()).toEqual(original)
  } finally {
    db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
