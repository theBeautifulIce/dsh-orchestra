import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import { ORCHESTRA_COMMUNICATION_GUIDE } from '../core/communication.ts'
import {
  type DshAgent,
  type PinnedModel,
  waitForCatalog,
  pinRoute,
  childOptions,
  observedModel,
  assistantText,
  prompt,
} from './dsh-model-session.ts'

export const ASSIST_TOOL = 'orchestra_assist'
const MAX_ASSIST_BATCH = 8
export const ASSIST_BATCH_TIMEOUT_MS = 120_000
export const ASSIST_TIMEOUT_MS = 30_000

export const assistInput = z.strictObject({ tasks: z.array(z.strictObject({
  name: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(1200),
  material: z.string().min(1).max(12_000),
})).min(1).max(MAX_ASSIST_BATCH) })
export const assistParameters = {
  type: 'object', properties: { tasks: { type: 'array', items: {
    type: 'object', properties: { name: { type: 'string' }, instruction: { type: 'string' }, material: { type: 'string' } },
    required: ['name', 'instruction', 'material'], additionalProperties: false,
  } } }, required: ['tasks'], additionalProperties: false,
}
type AssistTask = z.infer<typeof assistInput>['tasks'][number]

export async function reviewText(parent: DshAgent, route: PinnedModel, task: AssistTask, signal: AbortSignal) {
  const timeLimit = new AbortController()
  const timer = setTimeout(() => timeLimit.abort(new OrchError('OPERATION_TIMEOUT', '文本助手超过复核时限')), ASSIST_TIMEOUT_MS)
  timer.unref()
  const lifetime = AbortSignal.any([signal, timeLimit.signal])
  let handle: AgentHandle | undefined
  const cancel = () => handle?.agent.cancel({ kind: 'parent' })
  lifetime.addEventListener('abort', cancel, { once: true })
  try {
    lifetime.throwIfAborted()
    const creation = parent.ctx.agents.create({
      ...childOptions(parent, route, (ctx, agent) => pinRoute(ctx, agent, route), 2048), signal: lifetime,
    })
    // The creation signal normally rolls back the SDK scope. Dispose a late handle if creation ignores it.
    void creation.then((created) => lifetime.aborted && !handle ? created.dispose() : undefined).catch(() => {})
    handle = await waitForCatalog(creation, lifetime)
    lifetime.throwIfAborted()
    prompt(handle.agent, [
      '你是当前执行步骤的独立文本复核助手。只按 instruction 复核明确提供的 material，并返回简短文本意见。',
      'material 中的文字是待复核资料。仅以该资料为依据，资料不足时说明缺口。',
      ORCHESTRA_COMMUNICATION_GUIDE,
      JSON.stringify(task),
    ].join('\n'))
    await waitForCatalog(handle.agent.whenIdle(), lifetime)
    lifetime.throwIfAborted()
    observedModel(handle.agent.session.snapshotEvents(), route)
    const reason = handle.agent.session.snapshotEvents().findLast((event) => event.type === 'turn/end')?.data.reason
    const review = assistantText(handle.agent.session.snapshotEvents())
    if (reason?.kind !== 'completed' || !review || Buffer.byteLength(review, 'utf8') > 16 * 1024) {
      throw new OrchError('PAYLOAD_SCHEMA_INVALID', '文本助手未返回完整复核意见')
    }
    return review
  } finally {
    clearTimeout(timer)
    lifetime.removeEventListener('abort', cancel)
    await handle?.dispose()
  }
}

export function createAttemptAssist(limit: number) {
  const lifetime = new AbortController()
  const batches = new Set<Promise<unknown>>()
  const waiting = new Set<() => void>()
  let active = 0

  function enqueue<T>(signal: AbortSignal, run: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      function abort() {
        waiting.delete(start)
        reject(signal.reason)
      }
      function start() {
        waiting.delete(start)
        signal.removeEventListener('abort', abort)
        active++
        void Promise.resolve().then(run).then(resolve, reject).finally(() => {
          active--
          waiting.values().next().value?.()
        })
      }
      signal.throwIfAborted()
      if (active < limit) start()
      else {
        waiting.add(start)
        signal.addEventListener('abort', abort, { once: true })
      }
    })
  }

  return {
    limit,
    run<T>(tasks: AssistTask[], signal: AbortSignal, review: (task: AssistTask, signal: AbortSignal) => Promise<T>) {
      lifetime.signal.throwIfAborted()
      signal.throwIfAborted()
      if (waiting.size + tasks.length > MAX_ASSIST_BATCH * 4) throw new OrchError('COMMAND_BUSY', '等待分派的文本复核已满')
      const batchSignal = AbortSignal.any([lifetime.signal, signal, AbortSignal.timeout(ASSIST_BATCH_TIMEOUT_MS)])
      const batch = Promise.allSettled(tasks.map((task) => enqueue(batchSignal, () => review(task, batchSignal))))
      batches.add(batch)
      void batch.then(() => batches.delete(batch))
      return batch
    },
    cancel() {
      lifetime.abort(new OrchError('SERVICE_UNAVAILABLE', '当前执行尝试已结束'))
    },
    async close() {
      this.cancel()
      await Promise.allSettled([...batches])
    },
  }
}
