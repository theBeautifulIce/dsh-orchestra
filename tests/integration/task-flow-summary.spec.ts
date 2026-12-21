import { expect, it, vi } from 'vitest'
import { appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { transitionNode } from '../../src/service/commands/node-state.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { createRun } from '../../src/service/runs.ts'
import { getTaskDetailSnapshot, listTaskSummaries } from '../../src/service/queries/tasks.ts'
import { freshLedger, TEST_SECRET } from '../fixtures/ledger.ts'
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

it('binds observed step times to the current node, attempt, and generation in event order', () => {
  const { db } = freshLedger()
  const catalog = new WorkflowCatalog('S2', db)
  const cases = [
    'bound', 'active', 'legacy-bound', 'wrong-generation', 'wrong-observed-generation',
    'wrong-attempt', 'legacy', 'wrong-order', 'clock-reversed',
  ]
  catalog.load({
    workflow_id: 'wf-step-timing', workflow_version: '1',
    pass_conditions: [{ path: 'evidence.exitCode', op: 'eq', value: 0 }],
    nodes: cases.map(node_id => ({ node_id, type: 'agent' as const })),
  })
  const run = createRun(db, catalog, { taskTitle: '步骤计时', workflowId: 'wf-step-timing', workflowVersion: '1', now: NOW })
  const startedAt = '2026-11-26T03:00:00.200Z'
  const endedAt = '2026-11-26T03:00:01.700Z'
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    withTx(db, tx => {
      for (const { node_id, node_run_id } of run.nodes) {
        if (node_id === 'bound' || node_id === 'active') {
          tx.run("UPDATE node_runs SET action_generation=3, status='dispatched', started_at=? WHERE node_run_id=?", [NOW, node_run_id])
          const transition = { nodeRunId: node_run_id, attempt: 1, now: NOW }
          vi.setSystemTime(startedAt)
          expect(() => transitionNode(tx, TEST_SECRET, {
            ...transition, from: 'dispatched', to: 'started', revision: 9, reason: 'executor_started',
          })).toThrowError(expect.objectContaining({ code: 'STALE_GENERATION' }))
          transitionNode(tx, TEST_SECRET, {
            ...transition, from: 'dispatched', to: 'started', revision: 0, reason: 'executor_started',
          })
          for(const [generation,rearm] of [[3,0],[3,8],[4,0]] as const)appendNodeRunEvent(tx,TEST_SECRET,node_run_id,'executor.progress_review',{
            attempt:1,action_generation:generation,rearm_generation:rearm,next_ms:30000,waiting_ms:30000,
            outcome:generation===3&&rearm===0?'permission_wait':'grace',
          })
          if (node_id === 'bound') {
            vi.setSystemTime('2026-11-26T03:00:01.400Z')
            transitionNode(tx, TEST_SECRET, {
              ...transition, from: 'started', to: 'verifying', revision: 1, reason: 'work_submitted',
            })
            vi.setSystemTime(endedAt)
            transitionNode(tx, TEST_SECRET, {
              ...transition, from: 'verifying', to: 'done', revision: 2, reason: 'report_applied',
            })
          }
          const events = tx.all<{ payload: string }>(
            "SELECT payload FROM node_run_events WHERE node_run_id=? AND type='status_changed' ORDER BY seq", [node_run_id],
          ).map(({ payload }) => JSON.parse(payload))
          expect(events.map(({ to }) => to)).toEqual(node_id === 'bound' ? ['started', 'verifying', 'done'] : ['started'])
          for (const event of events) {
            expect(event).toMatchObject({ attempt: 1, observed_action_generation: 3 })
            expect(event).not.toHaveProperty('action_generation')
          }
          continue
        }
        tx.run('UPDATE node_runs SET attempt=2, action_generation=3, status=?, started_at=? WHERE node_run_id=?',
          ['done', NOW, node_run_id])
        const start = () => {
          vi.setSystemTime(node_id === 'clock-reversed' ? endedAt : startedAt)
          appendNodeRunEvent(tx, TEST_SECRET, node_run_id, 'status_changed', {
            to: 'started', attempt: node_id === 'wrong-attempt' ? 1 : 2,
            action_generation: node_id === 'wrong-generation' ? 2 : 3,
            ...(node_id === 'wrong-observed-generation' ? { observed_action_generation: 2 } : {}),
          })
        }
        const end = () => {
          vi.setSystemTime(node_id === 'clock-reversed' ? startedAt : endedAt)
          appendNodeRunEvent(tx, TEST_SECRET, node_run_id, 'status_changed', {
            to: 'done', attempt: 2, ...(node_id === 'legacy' ? {} : { action_generation: 3 }),
          })
        }
        if (node_id === 'wrong-order') end()
        start()
        if (node_id !== 'wrong-order') end()
      }
    })
    const result = listTaskSummaries(db, { now: Date.parse(endedAt), flow: true })
    const steps = new Map(result.items[0]?.flow?.steps.map(step => [step.node_id, step]))
    const detail = getTaskDetailSnapshot(db, result.items[0]!.task_id, Date.parse(endedAt))
    expect(detail.item.flow).toEqual(result.items[0]!.flow)
    expect(detail.item.flow?.as_of_seq).toBe(detail.as_of_seq)
    expect(steps.size).toBe(cases.length)
    expect(steps.get('bound')?.observed_timing).toEqual({ started_at: startedAt, ended_at: endedAt })
    expect(steps.get('active')?.last_review).toEqual({outcome:'permission_wait',at:startedAt,next_ms:30000,waiting_ms:30000})
    expect(steps.get('bound')?.last_review).toBeUndefined()
    expect(steps.get('active')?.observed_timing).toEqual({ started_at: startedAt })
    expect(steps.get('legacy-bound')?.observed_timing).toEqual({ started_at: startedAt, ended_at: endedAt })
    for (const id of cases.slice(3)) expect(steps.get(id)?.observed_timing, id).toBeUndefined()
    expect(steps.get('legacy')).toMatchObject({ started_at: NOW, ended_at: endedAt })
  } finally {
    vi.useRealTimers()
    db.raw.close()
  }
})
