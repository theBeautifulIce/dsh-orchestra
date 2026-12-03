import { expect, it } from 'vitest'
import { uuidv7 } from '../../src/core/ids.ts'
import { makeTx } from '../../src/infra/sqlite/driver.ts'
import { sweep } from '../../src/service/sweep.ts'
import { countUnsettledCommands, TIMEOUT_RECEIPT } from '../../src/service/commands/rejected-receipts.ts'
import { freshLedger, TEST_SECRET } from '../fixtures/ledger.ts'
import { TEST_CLOCK } from '../fixtures/clock.ts'

it('retains the distinction between timed-out and unknown commands after their receipt bodies expire', () => {
  const {db} = freshLedger()
  try {
    const tx = makeTx(db.raw)
    const insert = (status:string, receipt:string | null, completed:string | null, expiry:string | null) =>
      tx.run('INSERT INTO inbox(kind,operation_id,request_hash,status,receipt_json,created_at,completed_at,receipt_expired_at) VALUES (?,?,?,?,?,?,?,?)',
        ['task.archive',uuidv7(),'a'.repeat(64),status,receipt,'2025-01-01T00:00:00.000Z',completed,expiry])
    insert('running',null,null,null)
    insert('rejected','{"error":{"code":"OTHER"}}','2025-01-01T01:00:00.000Z','2025-01-08T01:00:00.000Z')
    insert('rejected',TIMEOUT_RECEIPT,null,null)
    expect(countUnsettledCommands(tx)).toBe(3)
    sweep(db,TEST_SECRET,{now:'2025-01-01T02:00:00.000Z',clock:TEST_CLOCK})
    expect(countUnsettledCommands(tx)).toBe(2)
    for (let i=0;i<2;i++) sweep(db,TEST_SECRET,{now:'2025-02-01T00:00:00.000Z',clock:TEST_CLOCK})
    expect(countUnsettledCommands(tx)).toBe(2)
    expect(tx.get("SELECT count(*) AS n FROM events WHERE type='command.rejected'")).toEqual({n:1})
    expect(tx.get("SELECT count(*) AS n FROM events WHERE type='command.unverified_rejection'")).toEqual({n:1})
  } finally { db.raw.close() }
})
