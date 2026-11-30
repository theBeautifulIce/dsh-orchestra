import { expect, it } from 'vitest'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { createRun } from '../../src/service/runs.ts'
import { listTaskSummaries } from '../../src/service/queries/tasks.ts'
import { freshLedger } from '../fixtures/ledger.ts'
const NOW = '2026-11-26T03:00:00.000Z'
it('returns the current flow for every requested task on the same snapshot, without changing default task summaries', () => {
  const {db} = freshLedger()
  const catalog = new WorkflowCatalog('S2', db)
  catalog.load({workflow_id:'wf-flow-overview',workflow_version:'1',pass_conditions:[{path:'evidence.exitCode',op:'eq',value:0}],nodes:[{node_id:'n1',type:'agent'}]})
  const a = createRun(db,catalog,{taskTitle:'研发 A',workflowId:'wf-flow-overview',workflowVersion:'1',now:NOW})
  const b = createRun(db,catalog,{taskTitle:'研发 B',workflowId:'wf-flow-overview',workflowVersion:'1',now:NOW})
  const normal = listTaskSummaries(db,{now:Date.parse(NOW)})
  expect(normal.items.every(item=>item.flow===undefined)).toBe(true)
  const result = listTaskSummaries(db,{now:Date.parse(NOW),flow:true},()=>true)
  expect(result.items.map(item=>item.task_id).sort()).toEqual([a.task_id,b.task_id].sort())
  for (const item of result.items) {
    expect(item.flow?.run_id).toBe(item.current_run_id)
    expect(item.flow?.workflow_id).toBe('wf-flow-overview')
    expect(item.flow?.workflow_version).toBe('1')
    expect(item.flow?.as_of_seq).toBe(result.as_of_seq)
    expect(item.flow?.steps).toHaveLength(1)
    expect(item.flow?.steps[0]?.run_id).toBe(item.current_run_id)
    expect(item.flow?.omitted).toBe(0)
  }
})
