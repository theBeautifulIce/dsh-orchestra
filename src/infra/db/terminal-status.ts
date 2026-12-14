import { TERMINAL_STATUSES } from '../../core/state-machine.ts'
import { terminalRunStatuses } from '../../core/task-controls.ts'

// 仅供历史记录读取使用。新运行不接受步骤终态，步骤也不写入 cancelled。
export const childRunEndStates = [...terminalRunStatuses, 'done', 'timeout', 'abandoned_unverified', 'superseded'] as const
export const historicalNodeEndStates = [...TERMINAL_STATUSES, 'cancelled'] as const

// SQL 片段只来自内部固定枚举，不接收请求或数据库字段。
function literals(values: readonly string[]): string {
  return values.map(value => "'" + value.replaceAll("'", "''") + "'").join(',')
}

export const terminalRunSql = literals(terminalRunStatuses)
export const terminalNodeSql = literals(TERMINAL_STATUSES)
export const childRunEndSql = literals(childRunEndStates)
export const historicalNodeEndSql = literals(historicalNodeEndStates)
// 旧时钟记录可能混用运行和步骤状态，两种已结束记录都不重新锚定。
export const closedDeadlineSql = literals([...new Set([...TERMINAL_STATUSES, ...terminalRunStatuses])])
