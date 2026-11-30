// Included by the repository's tsc --noEmit. This is a compile-only fixture:
// it must validate the actual imported guard, not a duplicate implementation.
import { type OrchError } from '../../src/core/errors.ts'
import { isLocalExecutionDenial, type LocalExecutionDenial } from '../../src/service/local-execution-resources.ts'

export function checkLocalExecutionDenialNarrowing(error: OrchError): string {
  if (isLocalExecutionDenial(error)) {
    const denial: LocalExecutionDenial = error
    const code: 'FORBIDDEN' = denial.code
    const reason: 'local_source_unavailable' | 'local_source_mismatch' = denial.details.reason
    return code + ':' + reason
  }
  // In R11 this branch incorrectly became never, breaking task-trigger-dispatch.
  return error.code + ':' + error.message
}

export function checkUnknownLocalExecutionDenial(error: unknown): string | undefined {
  if (!isLocalExecutionDenial(error)) return undefined
  return error.code + ':' + error.details.reason + ':' + error.message
}
