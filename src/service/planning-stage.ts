import { beginPlanningEvidence, inPlanningPhase } from '../core/planning-evidence.ts'
import type { PlanningStage } from '../core/diagnostic-fields.ts'
import { OrchError } from '../core/errors.ts'

export async function callPlanningStage<T>(run: (signal: AbortSignal, onProgress?: () => void) => Promise<T>, caller: AbortSignal | undefined,
  messages: { timeout: string; failure: string; stage?: PlanningStage }, maximumMs = 120_000, idleMs: number | null = 30_000): Promise<T> {
  caller?.throwIfAborted()
  const controller = new AbortController()
  const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal
  const expire = (boundary: 'inactivity' | 'maximum') => controller.abort(new OrchError('OPERATION_TIMEOUT', messages.timeout, { boundary, ...(messages.stage && { planning_stage: messages.stage }) }))
  const maximum = setTimeout(() => expire('maximum'), maximumMs)
  const idle = idleMs === null ? undefined : setTimeout(() => expire('inactivity'), idleMs)
  maximum.unref()
  idle?.unref()
  let onAbort: () => void = () => {}
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return inPlanningPhase(messages.stage??'unclassified',async()=>{
  const evidence=beginPlanningEvidence('stage','bounded',signal,{maximum_ms:maximumMs,idle_ms:idleMs})
  let observedError:unknown
  let returned=false
  try {
    const operation = idle ? run(signal, () => { if (!signal.aborted) { idle.refresh(); evidence?.progress() } }) : run(signal)
    const value = await Promise.race([operation, stopped])
    signal.throwIfAborted()
    returned=true
    return value
  } catch (error) {
    observedError=signal.aborted?signal.reason:error
    if (signal.aborted) throw signal.reason
    if (error instanceof OrchError) {
      if (error.code === 'OPERATION_TIMEOUT' && messages.stage)
        throw new OrchError(error.code, error.message, { ...error.details, planning_stage: messages.stage })
      throw error
    }
    throw new OrchError('SERVICE_UNAVAILABLE', messages.failure)
  } finally {
    clearTimeout(maximum)
    clearTimeout(idle)
    signal.removeEventListener('abort', onAbort)
    evidence?.finish(returned?'returned':'threw',{},observedError)
  }
  })
}
