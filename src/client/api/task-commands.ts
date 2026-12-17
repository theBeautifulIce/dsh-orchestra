import type { AdviceRequest, AssignmentAdvice, AssignmentReply, PlanAssignmentCommand } from '../../core/plan-assignment.ts'
import { isAmbiguous } from './operation-receipt.ts'
import { ApiError, type ApiClient } from './client.ts'
import { postWithOperationReceipt } from './commands.ts'
import { newOperationId } from './workflow-commands.ts'
import type { TaskPlanView } from '../../service/task-planning.ts'
import type { OperatorStopReceipt } from '../../service/operator-run-stop.ts'

export function createTaskCommands(client: ApiClient) {
  return {
    async stopRun(taskId: string, runId: string) {
      return (await client.post<OperatorStopReceipt>('/v1/runs/stop', {
        task_id: taskId, run_id: runId, confirmed: true,
      })).data
    },
    async proposeTaskPlan(goal: string, requirements: string[], signal?: AbortSignal,
      pin?: { workflow_id?: string; workflow_version?: string }, revises?: { plan_id: string; content_hash: string }) {
      return (await client.post<TaskPlanView>('/v1/task-plans', { goal, requirements, ...pin, ...(revises ? { revises } : {}) }, signal)).data
    },
    async discardTaskPlan(planId: string, contentHash: string) {
      return (await client.post<{ plan_id: string; discarded: true; replayed: boolean }>('/v1/task-plans/discard', {
        plan_id: planId, content_hash: contentHash,
      })).data
    },
    async suggestAssignment(input:AdviceRequest,signal:AbortSignal) {
      return (await client.post<AssignmentAdvice>('/v1/task-plans/assignment',input,signal)).data
    },
    async planAssignment(input: PlanAssignmentCommand) {
      return (await client.post<AssignmentReply>('/v1/task-plans/assignment', input)).data
    },
    async grantPlanMaterials(plan_id:string,content_hash:string,nodes:string[],items:Array<{name:string;body:string}>,operation_id:string) {
      return (await client.post<TaskPlanView>('/v1/task-plans/materials',{plan_id,content_hash,nodes,items,operation_id})).data
    },
    async confirmTaskPlan(planId: string, contentHash: string) {
      try {
        return (await client.post<NonNullable<TaskPlanView['launch']>>('/v1/task-plans/confirm', {
          plan_id: planId, content_hash: contentHash, confirmed: true,
        })).data
      } catch (error) {
        if (!isAmbiguous(error)) throw error
        try {
          const { data } = await client.get<TaskPlanView>('/v1/task-plans/get', { plan_id: planId })
          if (data.content_hash === contentHash && data.launch) return data.launch
        } catch { /* same plan ID remains safe to retry */ }
        throw new ApiError('OPERATION_OUTCOME_UNKNOWN', '这份计划的启动回执暂未确认，可用同一计划重试', true)
      }
    },
    startMemory(runId: string, reason: string, operationId: string, retry = false) {
      return postWithOperationReceipt(client, '/v1/memory/runs/start', 'memory.start_run', {
        source_run_id: runId, reason, request_key: operationId, operation_id: operationId, ...(retry && { retry }),
      })
    },
    async previewRecovery(task: import('./types.ts').TaskSummary, action: 'restart' | 'retry_failed', signal: AbortSignal) {
      if (!task.controls || !task.current_run_id) throw new Error('当前服务不支持恢复预览')
      const {data} = await client.get<import('../../service/commands/task-restart.ts').RecoveryPreview>('/v1/tasks/recovery-preview',
        { task_id: task.task_id, run_id: task.current_run_id, revision: task.controls.revision, action }, signal)
      if (data.task_id !== task.task_id || data.run_id !== task.current_run_id || data.action !== action ||
        data.revision !== task.controls.revision || !Array.isArray(data.steps) || !data.steps.length)
        throw new Error('预览与当前任务不一致，请刷新后重试')
      return data
    },
    async control(task: import('./types.ts').TaskSummary, action: import('../../core/task-controls.ts').TaskControlAction, operationId: string) {
      if (!task.controls) throw new Error('当前服务不支持此操作')
      return postWithOperationReceipt(client, '/v1/tasks/control', 'task.' + action, {
        task_id: task.task_id, action, expected_run_id: task.current_run_id, expected_revision: task.controls.revision,
        expected_archived_at: task.archived_at, operation_id: operationId,
      })
    },
    async setArchived(taskId: string, archived: boolean, expectedArchivedAt: string | null) {
      await postWithOperationReceipt(client, '/v1/tasks/archive', archived ? 'task.archive' : 'task.restore', {
        task_id: taskId, archived, expected_archived_at: expectedArchivedAt, operation_id: newOperationId(),
      })
    },
    async start(input: { operationId: string; title: string; workflowId: string; version: string; autonomy: string }) {
      try {
        return (await client.post<{ task_id: string; run_id?: string }>('/v1/runs/start', {
          taskTitle: input.title, workflowId: input.workflowId, workflowVersion: input.version, autonomy: input.autonomy,
          triggerKind: 'manual', operationId: input.operationId,
        })).data
      } catch (error) {
        if (isAmbiguous(error)) {
          throw new ApiError('OPERATION_OUTCOME_UNKNOWN', '建任务结果暂不可确认。使用「查询或重试」保留原请求编号。', true, { operation_id: input.operationId })
        }
        throw error
      }
    },
  }
}

export type TaskCommands = ReturnType<typeof createTaskCommands>
