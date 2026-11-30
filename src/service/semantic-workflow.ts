import { OrchError } from '../core/errors.ts'
import { makeTx, type Db } from '../infra/sqlite/driver.ts'
import { localWorkflowWorkspace, workspaceWorkflowFilter, assertArchivedWorkflowPinAvailable } from './local-workflow-directory.ts'
import type { TaskWorkflowPin } from '../core/task-workflow-pin.ts'

/** A referenced version is resolved directly against the published directory. */
export function resolveSemanticWorkflow(db: Db, pin: TaskWorkflowPin | undefined, sourceScope?: string): { workflow_id: string; workflow_version: string } | undefined {
  if (!pin) return undefined
  const tx=makeTx(db.raw), workspace=localWorkflowWorkspace(tx,sourceScope)
  assertArchivedWorkflowPinAvailable(tx,workspace,pin.name)
  const filter = workspaceWorkflowFilter(workspace)
  const rows = db.raw.prepare(`SELECT w.workflow_id,w.current_version FROM workflows w
    WHERE w.status='active' AND w.scope='reusable' AND (w.name=? OR w.workflow_id=?)${filter.sql} LIMIT 2`).all(pin.name, pin.name, ...filter.params) as Array<{
    workflow_id: string; current_version: number | null }>
  if (rows.length === 0) throw new OrchError('WORKFLOW_NOT_PUBLISHED', '未找到指定的已发布流程，请核对流程名称')
  if (rows.length > 1) throw new OrchError('RESOLUTION_NOT_AVAILABLE', '有多个同名流程，请在插件面板选择具体流程')
  const row = rows[0]!
  const version = pin.version ?? (row.current_version === null ? undefined : String(row.current_version))
  const published = version && db.raw.prepare(`SELECT version FROM workflow_versions
    WHERE workflow_id=? AND version=? AND published_by IS NOT NULL`).get(row.workflow_id, version)
  if (!published || !version) throw new OrchError('WORKFLOW_NOT_PUBLISHED', '指定的流程版本尚未发布，请核对版本')
  return { workflow_id: row.workflow_id, workflow_version: version }
}
