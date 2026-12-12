import { isReleaseWorkflow } from './release-workflow-ids.ts'

export type TaskControlAction = 'pause' | 'resume' | 'trash' | 'recover' | 'restart' | 'retry_failed'
export type TaskControlState = { revision: number; paused_at: string | null; deleted_at: string | null }

export const terminalRunStatuses = ['succeeded', 'succeeded_with_unverified', 'failed', 'failed_with_unverified', 'orphaned', 'cancelled'] as const

export function canPauseTask(workflow: string | null, status: string | null, triggerEnabled: boolean | null | undefined) {
  return workflow !== 'sys.memory_write' && !isReleaseWorkflow(workflow ?? undefined)
    && (status === 'running' || triggerEnabled === true)
}
