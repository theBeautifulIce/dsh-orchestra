import { expect, it } from 'vitest'
import { isTerminal, NON_TERMINAL_STATUSES, TERMINAL_STATUSES } from '../../src/core/state-machine.ts'
import { isRunTerminal, terminalRunStatuses } from '../../src/core/task-controls.ts'
import {
  childRunEndSql, closedDeadlineSql, historicalNodeEndSql, terminalNodeSql, terminalRunSql,
} from '../../src/infra/db/terminal-status.ts'
import { openDb } from '../../src/infra/sqlite/driver.ts'

it('标准终态与 SQL 一致，旧子流程和时钟读取按各自范围兼容', () => {
  const db = openDb(':memory:')
  try {
    const accepts = (sql: string, value: string) =>
      db.raw.prepare('SELECT ? IN (' + sql + ') AS ok').get(value)?.ok === 1
    for (const status of new Set([...terminalRunStatuses, ...TERMINAL_STATUSES, ...NON_TERMINAL_STATUSES, 'running', 'paused', 'unknown'])) {
      expect(accepts(terminalRunSql, status)).toBe(isRunTerminal(status))
      expect(accepts(terminalNodeSql, status)).toBe(isTerminal(status))
      expect(accepts(childRunEndSql, status)).toBe(isRunTerminal(status) || isTerminal(status))
      expect(accepts(historicalNodeEndSql, status)).toBe(isTerminal(status) || status === 'cancelled')
      expect(accepts(closedDeadlineSql, status)).toBe(isRunTerminal(status) || isTerminal(status))
    }
    expect(isRunTerminal('done')).toBe(false)
    expect(isTerminal('cancelled')).toBe(false)
    expect(isTerminal('indeterminate_side_effect')).toBe(false)
  } finally { db.raw.close() }
})
