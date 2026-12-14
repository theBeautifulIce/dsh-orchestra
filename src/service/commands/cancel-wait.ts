import type { Tx } from '../../infra/sqlite/driver.ts'

/** 组结束/取消时撤等待登记；节点状态由调用方的状态迁移负责。 */
export function cancelWait(tx: Tx, nodeRunId: string, now: string): boolean {
  const res = tx.run(
    "UPDATE wait_registrations SET state = 'cancelled', updated_at = ? WHERE node_run_id = ? AND state = 'active'",
    [now, nodeRunId],
  )
  return res.changes === 1
}
