import { OrchError } from '../core/errors.ts'
import type { Tx } from '../infra/sqlite/driver.ts'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const DAILY_TIME = /^([01]\d|2[0-3]):[0-5]\d$/

function localFormatter(timeZone: string): Intl.DateTimeFormat {
  // Offset strings are accepted by some Intl runtimes but do not carry DST rules.
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{0,99}$/.test(timeZone)) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '时区须为 IANA 名称，例如 Asia/Shanghai')
  }
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
  } catch {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '无法识别此 IANA 时区')
  }
}

function wallMinute(formatter: Intl.DateTimeFormat, at: number): number {
  const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!)
}

/** A wall-clock minute occurs once per local day. In a fold use the first instant, and in a gap skip that day. */
export function nextDailyFire(dailyTime: string, timeZone: string, after: string): string {
  const start = Date.parse(after)
  if (!DAILY_TIME.test(dailyTime) || !Number.isFinite(start)) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '每日时间或计算起点无效')
  }
  const formatter = localFormatter(timeZone)
  const [hour, minute] = dailyTime.split(':').map(Number)
  const localDay = Math.floor(wallMinute(formatter, start) / DAY_MS) * DAY_MS
  for (let day = 0; day < 4; day += 1) {
    const wall = localDay + day * DAY_MS + hour! * HOUR_MS + minute! * 60_000
    const candidateOffsets = [wall - DAY_MS, wall, wall + DAY_MS].map((near) => wallMinute(formatter, near) - near)
    const first = candidateOffsets.map((offset) => wall - offset)
      .filter((instant) => wallMinute(formatter, instant) === wall)
      .sort((left, right) => left - right)[0]
    if (first !== undefined && first > start) return new Date(first).toISOString()
  }
  throw new OrchError('PAYLOAD_SCHEMA_INVALID', '无法计算下一次触发时间')
}

/** A deliberately inactive period must not turn into a catch-up run.
 * Advance only enabled rules already due, in the same transaction as
 * the transition. A normal restart still catches up one occurrence. */
export function skipInactiveSchedules(tx: Tx, scope: { taskId: string } | { workflowId: string }, now: string) {
  const [column, id] = 'taskId' in scope ? ['task_id', scope.taskId] : ['workflow_id', scope.workflowId]
  const due = tx.all<{ trigger_id: string; daily_time: string; time_zone: string }>(
    `SELECT trigger_id, daily_time, time_zone FROM task_triggers
     WHERE ${column} = ? AND kind = 'scheduled' AND enabled = 1 AND next_fire_at <= ?`, [id, now])
  for (const rule of due) {
    tx.run('UPDATE task_triggers SET next_fire_at = ? WHERE trigger_id = ?',
      [nextDailyFire(rule.daily_time, rule.time_zone, now), rule.trigger_id])
  }
}
