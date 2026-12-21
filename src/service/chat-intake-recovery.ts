import type { Db } from '../infra/sqlite/driver.ts'
import { taskCommandInput } from '../core/task-command.ts'
import { parseOrcCommand } from '../core/command-handoff.ts'
import { ORCHESTRA_MESSAGE_SOURCE, isIntakeProgress } from '../core/dsh-message-source.ts'
import { uuidv7 } from '../core/ids.ts'
import { type Agent, type Message, fingerprint, intakeKeys, nativeOwnerRequest } from './chat-admission.ts'
import { canResumeIntake } from './chat-intake.ts'

type Queue = 'next-turn' | 'next-step'
type Events = ReturnType<Agent['session']['snapshotEvents']>

/** DSH consumes the inbox before pre-step. A crash there leaves no user/message.
 * Recover only a single, unambiguous claim in the last crash-closed turn. */
export function interruptedCommand(events: Events, parked?: Message): Message | undefined {
  const end = events.findLast(e => e.type === 'turn/end')
  if (!end || end.data.reason.kind !== 'interrupted') return
  const inbox: Record<Queue, Message[]> = { 'next-turn': [], 'next-step': [] }
  let active = false, closed = false
  let input: Message | undefined
  for (const e of events) {
    if (e.type === 'turn/start') {
      if (closed) return
      active = e.data.turn === end.data.turn
    } else if (e.type === 'agent/inbox/spliced') {
      const { target, start, removedCount = 0, inserted, outcome } = e.data
      if (closed) {
        // DSH may park the exact claimed message when the seed is restored.
        if (!parked || !input || target !== 'next-turn' || start !== 0 || removedCount !== 0 || outcome
          || inserted.length !== 1 || inbox[target].length || inserted[0]!.id !== input.id
          || parked.id !== input.id || fingerprint(inserted[0]!) !== fingerprint(input)
          || fingerprint(parked) !== fingerprint(input)) return
        inbox[target].push(parked)
        continue
      }
      if (target !== 'next-turn' && target !== 'next-step') return
      const queue = inbox[target]
      if (start < 0 || start + removedCount > queue.length) return
      const taken = queue.splice(start, removedCount, ...inserted)
      if (active && removedCount) {
        if (input || outcome === 'canceled' || taken.length !== 1 || inserted.length) return
        input = taken[0]
      }
    } else if (e === end) closed = true
    // A progress checkpoint is not admission into a DSH model step. The
    // original identity, digest and ledger proof are still required below.
    else if (active && input && e.type === 'user/message' && isIntakeProgress(e.data.source, input.id)) continue
    else if (active && (e.type === 'step/start' || e.type === 'user/message' || e.type === 'assistant/message')) return
  }
  if (!active || !closed || !input || inbox['next-turn'].length !== (parked ? 1 : 0) || (parked && inbox['next-turn'][0] !== parked) || inbox['next-step'].length || !nativeOwnerRequest(input)) return
  const text = input.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  try {
    const command = parseOrcCommand(text)
    if (command?.body && !command.legacyOptions) return input
  } catch { /* malformed historical input cannot be recovered */ }
}

export function createIntakeRecovery(actor: string) {
  type Claim = { digest: string; turn: number; scope: string }
  const claims = new WeakMap<Agent, Map<string, Claim>>()
  const wakes = new WeakMap<Agent, { id: string; digest: string; original: Message; scope: string }>()
  const checked = new WeakSet<Agent>()
  const onlyReplay = new WeakMap<Agent, Map<string, string>>()
  function remember(agent: Agent, message: Message, scope: string) {
    const bound = onlyReplay.get(agent) ?? new Map()
    bound.set(message.id, scope)
    onlyReplay.set(agent, bound)
    return message
  }
  return {
    claim(agent: Agent, message: Message, turn: number, scope: string | undefined) {
      if (!scope || !nativeOwnerRequest(message)) return
      const text = message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
      if (!taskCommandInput(text)) return
      const pending = claims.get(agent) ?? new Map()
      if (pending.size < 256) pending.set(message.id, { digest: fingerprint(message), turn, scope })
      claims.set(agent, pending)
    },
    discard(agent: Agent, message: Message) {
      claims.get(agent)?.delete(message.id)
      onlyReplay.get(agent)?.delete(message.id)
      if (wakes.get(agent)?.id === message.id) wakes.delete(agent)
    },
    take(agent: Agent, message: Message, turn: number, sole: boolean) {
      const wake = wakes.get(agent)
      if (wake?.id === message.id) {
        wakes.delete(agent)
        if (sole && wake.digest === fingerprint(message) && !agent.inbox.nextTurn.length && !agent.inbox.nextStep?.length)
          return remember(agent, wake.original, wake.scope)
        return
      }
      const saved = claims.get(agent)?.get(message.id)
      claims.get(agent)?.delete(message.id)
      if (saved?.turn === turn && saved.digest === fingerprint(message)) return remember(agent, message, saved.scope)
    },
    scope(agent: Agent, message: Message) {
      const saved = onlyReplay.get(agent)?.get(message.id)
      onlyReplay.get(agent)?.delete(message.id)
      return saved
    },
    wake(agent: Agent, db: Db, scope: string) {
      if (agent.status !== 'idle' || checked.has(agent) || agent.inbox.nextTurn.length > 1 || agent.inbox.nextStep?.length) return
      const parked = agent.inbox.nextTurn[0]
      const original = interruptedCommand(agent.session.snapshotEvents(), parked)
      if (original && canResumeIntake(db, intakeKeys(scope, original), actor, Date.now())) {
        // Never fabricate a user prompt. The private ticket has no task content
        // or authority. The original receipt is checked again on consumption.
        const notice = { id: uuidv7(), role: 'user', source: { kind: ORCHESTRA_MESSAGE_SOURCE, form: 'report_instruction' },
          content: [{ type: 'text', text: '正在核对上次中断的交办。以本轮回执为准。' }] } as unknown as Message
        if (parked) {
          // DSH keeps an idle wake even after removal of the wake message.
          // Leave the original input untouched and never create a second prompt.
          remember(agent, parked, scope)
          agent.followup(notice)
          agent.inbox.remove(notice.id)
          checked.add(agent)
          return
        }
        wakes.set(agent, { id: notice.id, digest: fingerprint(notice), scope, original })
        try { agent.followup(notice) } catch (error) { wakes.delete(agent); throw error }
      }
      checked.add(agent)
    },
  }
}
