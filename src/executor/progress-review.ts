import { z } from 'zod'
import type { BrainMeasurement } from '../core/brain-usage.ts'
import type { LiveAttemptObservation, ResidentAttemptBinding } from './bridge.ts'

// Only counters from the resident host cross the review boundary. No model
// output, tool arguments, workspace text or execution credentials are forwarded.
export type ProgressSample = {
  chunks: number; completed: number; failed: number; repeated: number; in_flight: number
}
export type ProgressFacts = ProgressSample & { window_ms: number; round: number; waiting_approval: boolean }
export const progressVerdict = z.strictObject({
  decision: z.enum(['continue', 'stalled', 'uncertain']),
  reason: z.enum(['producing', 'tool_progress', 'tool_pending', 'repeated_failure', 'no_progress', 'insufficient']),
})
type ObservedReview = { model?: string; provider?: string; meter?: BrainMeasurement }
export type ProgressVerdict = ObservedReview & (z.infer<typeof progressVerdict> |
  { decision:'unavailable'; reason:'insufficient'; meter:BrainMeasurement })

/** Unusable output may already have been billed. Recheck the live binding
 * before retaining the observation and never infer a verdict from a meter. */
export async function measureProgressReview(route:{model:string;provider:string}, verify:()=>void,
  request:(measured:(value:BrainMeasurement)=>void)=>Promise<unknown>):Promise<ProgressVerdict> {
  let meter:BrainMeasurement | undefined
  const identity = { model:route.model, provider:route.provider }
  try {
    const result = progressVerdict.parse(await request(value=>{meter=value}))
    verify()
    return { ...identity, ...result, meter }
  } catch (error) {
    verify()
    if (!meter) throw error
    return { ...identity, decision:'unavailable', reason:'insufficient', meter:{...meter,partial:true} }
  }
}
export type ReviewProgress = (binding: ResidentAttemptBinding, facts: ProgressFacts, signal: AbortSignal) => Promise<ProgressVerdict>
export const REVIEW_INSTRUCTIONS = [
  '你只判断这一步是否仍在正常推进。只使用宿主本轮统计，不调用工具，不作权限或成果审批。',
  'chunks 是新输出片段数，completed 是新成功工具数，failed 是新失败数，repeated 是末尾相同工具、参数和结果连续重复次数，in_flight 是在途调用数。',
  '有实质输出或新工具结果可继续。没有新结果且反复失败、相同调用循环时判断停滞。正常等候工具时可给观察机会。没有把握时选 uncertain。',
  '只返回 JSON，decision 取 continue、stalled、uncertain，reason 取 producing、tool_progress、tool_pending、repeated_failure、no_progress、insufficient。',
].join('\n')
const REVIEW_MS = 15_000
// Native permission prompts belong to the human. Bound the extra wait per attempt,
// separately from the one-time grace for an inconclusive model review.
const APPROVAL_MS = 300_000
const APPROVAL_POLL_MS = 30_000
const EMPTY = { chunks: 0, completed: 0, failed: 0, repeated: 0, in_flight: 0 }
type Observation = LiveAttemptObservation & { progress: ProgressSample }
type Pending = { generation: number; facts: ProgressFacts; sample: ProgressSample; guard: AbortController
  verdict?: ProgressVerdict | null; expires: number }

export function progressWindow(timeout: number, binding: ResidentAttemptBinding, review?: ReviewProgress) {
  let due = performance.now() + timeout
  let windowMs = timeout
  let round = 0
  let closed = false
  let previous = EMPTY
  let pending: Pending | undefined
  let approvalSpent = 0
  let waitingSince: number | undefined
  let usedGrace = false
  let stopped = false
  const cutoff = () => due + (review && !stopped ? REVIEW_MS + 500 : 0)
  const close = () => { closed = true; pending?.guard.abort(); pending = undefined }
  function check(host: Observation, generation: number, record: (data: Record<string, unknown>) => void) {
    const now = performance.now()
    if (!review || closed || stopped || now < due || now >= cutoff()) return
    if (pending && pending.generation !== generation) { close(); stopped = true; return }
    if (host.waitingApproval) {
      pending?.guard.abort()
      pending=undefined
      waitingSince ??= now
      const next=Math.min(APPROVAL_POLL_MS,APPROVAL_MS-approvalSpent)
      record({round:++round,window_ms:windowMs,waiting_approval:true,waiting_ms:Math.round(now-waitingSince),
        next_ms:next,remaining_ms:APPROVAL_MS-approvalSpent-next,
        outcome:next?'permission_wait':'observe',decision:'unavailable',reason:'insufficient'})
      if (!next) { stopped=true; due=now; return }
      approvalSpent+=next
      windowMs=next
      due=now+next
      return
    }
    waitingSince=undefined
    if (!pending) {
      const sample = host.progress
      const facts: ProgressFacts = { round: ++round, window_ms: windowMs,
        chunks: Math.max(0, sample.chunks - previous.chunks),
        completed: Math.max(0, sample.completed - previous.completed),
        failed: Math.max(0, sample.failed - previous.failed),
        repeated: sample.repeated, in_flight: sample.in_flight, waiting_approval: !!host.waitingApproval }
      const guard = new AbortController()
      const call: Pending = { generation, facts, sample, guard, expires: due + REVIEW_MS }
      pending = call
      // Completion never writes the ledger or extends a lease. The next poll
      // checks that the observed attempt and authority are still current.
      {
        const signal = AbortSignal.any([guard.signal, AbortSignal.timeout(REVIEW_MS)])
        void Promise.resolve().then(() => {
          signal.throwIfAborted()
          return review(binding, facts, signal)
        }).then(value => { call.verdict = signal.aborted ? null : value }, () => { call.verdict = null })
      }
    }
    const { facts, sample, verdict, expires } = pending
    if (verdict === undefined && now < expires) return
    const result = now < expires ? verdict : null
    pending.guard.abort()
    pending = undefined
    const advanced = host.progress.completed > sample.completed || host.progress.chunks > sample.chunks
    const useful = facts.chunks > 0 || facts.completed > 0
    const looping = host.progress.repeated >= 3
    const normal = result?.decision === 'continue' && useful && !looping
    // A stale verdict must not cut off a newly productive attempt. Silence,
    // a stuck request or an unavailable reviewer cannot renew indefinitely.
    const grace = !usedGrace && !looping && (advanced || (result?.decision !== 'stalled' &&
      (useful || facts.in_flight > 0 || !facts.failed)))
    const extend = normal || grace
    const next = extend ? Math.max(timeout, 30_000) : 0
    record({ ...facts, decision: result?.decision ?? 'unavailable', reason: result?.reason ?? 'insufficient',
      model: result?.model, provider: result?.provider, meter:result?.meter, next_ms: next,
      outcome: normal ? 'extended' : grace ? 'grace' : 'observe', advanced, looping })
    previous = sample
    usedGrace = !normal
    stopped = !extend
    windowMs = next
    due = now + next
  }
  return { cutoff, close, check, closed: () => closed, due: () => due, enabled: () => !!review && !closed && !stopped }
}
