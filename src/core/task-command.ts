/** Command names use DSH's public command grammar. The slash is presentation. */
export const DEFAULT_TASK_COMMAND = 'orc'
export const TASK_COMMAND_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/u

/** The client and the native owner hook must agree before either can yield
 * to ordinary chat. Never consume a sibling command such as /orchestra. */
export function taskCommandInput(text: string) {
  const line = text.trim()
  const prefix = '/' + DEFAULT_TASK_COMMAND
  if (!line.startsWith(prefix)) return
  const tail = line.slice(prefix.length)
  if (!tail || /^\s/u.test(tail)) return { body: tail.trimStart() }
  if (/^https?:\/\//iu.test(tail) || /^[\p{Script=Han}【「『《“‘（(\["']/u.test(tail)) return { body: tail }
  if (/^[:：]/u.test(tail)) return { body: tail.slice(1).trimStart() }
  if (/^[a-z0-9_-]/iu.test(tail) && !tail.startsWith('--')) return
  return { invalid: true } as const
}

export function normalizeTaskCommandName(value: string): string | undefined {
  const name = value.trim().replace(/^\//u, '').toLowerCase()
  return TASK_COMMAND_NAME_RE.test(name) ? name : undefined
}

export type TaskCommandConflict = { kind: 'host_command' | 'skill' | 'client_command'; name: string; label: string }
export type TaskCommandCheck = { name: string; available: boolean; conflicts: TaskCommandConflict[] }
export type TaskCommandView = { name: string; revision: number; check: TaskCommandCheck }
