import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { withTx, type Db } from '../infra/sqlite/driver.ts'
import { requestHashOf, runIdempotentCommand, UUID_V7_RE } from './commands/idempotency.ts'
import { withReadTx, type ReadTx } from './queries/read-tx.ts'

const key = 'orchestra.result_review.v1'
const kind = 'result_review.save'
const mode = z.enum(['standard','sources','off'])
const state = z.strictObject({revision:z.number().int().nonnegative(), mode})
export const resultReviewSchema = z.strictObject({
  operation_id: z.string().regex(UUID_V7_RE), expected_revision: state.shape.revision, mode,
})
export type ResultReviewState = z.infer<typeof state>
export function readResultReview(tx: ReadTx): ResultReviewState {
  const row = tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[key])
  return row ? state.parse(JSON.parse(row.value)) : {revision:0, mode:'standard'}
}
export function createResultReviewSettings(db: Db) {
  return {
    get: () => withReadTx(db, ({tx,as_of_seq})=>({item:readResultReview(tx),as_of_seq})),
    save(request: z.input<typeof resultReviewSchema>, actor: string, now: string) {
      const input = resultReviewSchema.parse(request)
      return withTx(db, tx => runIdempotentCommand(tx, {
        kind, operationId:input.operation_id, requestHash:requestHashOf(kind,{actor,...input}), now,
      }, () => {
        const current = readResultReview(tx)
        if (input.expected_revision !== current.revision) throw new OrchError('STALE_GENERATION','成果复核设置已变化，请重新读取')
        const next = {revision:current.revision+1,mode:input.mode}
        tx.run('INSERT INTO service_meta (key,value,updated_at) VALUES (?, ?, ?) '
          + 'ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',[key,JSON.stringify(next),now])
        appendEvent(tx,{type:'result_review.updated',payload:{...next,actor}})
        return next
      }).result)
    },
  }
}
