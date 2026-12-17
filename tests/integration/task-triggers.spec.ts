import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { TaskTriggerCreate, TaskTriggerView } from '../../src/core/task-trigger.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { serveOrchestra } from '../../src/index.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { setTaskArchive } from '../../src/service/commands/task-archive.ts'
import { controlTask } from '../../src/service/commands/task-control.ts'
import { closeRun } from '../../src/service/commands/run-close.ts'
import { createTaskTriggerHost } from '../../src/service/task-triggers.ts'
import { nextDailyFire } from '../../src/service/trigger-schedule.ts'
import type { ResolveTriggerNodeSpecs } from '../../src/service/task-trigger-dispatch.ts'
import { getTaskSummarySnapshot, listTaskSummaries } from '../../src/service/queries/tasks.ts'

const SECRET = 'task-triggers-integration-secret'
const NOW = '2026-11-18T00:59:00.000Z'
const DUE = '2026-11-18T01:00:00.000Z'
const TOMORROW = '2026-11-19T01:00:00.000Z'
const HEADERS = { 'x-orchestra-secret': SECRET, 'content-type': 'application/json' }
const workflowId = 'trigger_test_flow'
const node = (node_id: string, type: string) => ({ node_id, type, title: node_id, position: { x: 0, y: 0 }, config: {} })
const definition = { name: '发布流程', nodes: [node('trigger', 'trigger'), node('read', 'agent')], edges: [{ from: 'trigger', to: 'read' }] }

async function boot(dir: string, resolveTriggerNodeSpecs?: ResolveTriggerNodeSpecs, phase: 'S5' | 'S6' = 'S5') {
  return serveOrchestra({
    dbFile: join(dir, 'orchestra.sqlite'), secret: SECRET, phase,
    asOfSeq: () => 0, listTasks: () => [], listEvents: () => [],
    appendLedgerEvent: () => ({ seq: 0, event_id: 'fixture' }),
    resolveTriggerNodeSpecs,
  })
}

it('S6 retains trigger routes and requires a passing test for the exact draft before publishing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-s6-stage-'))
  const service = await boot(dir, undefined, 'S6')
  try {
    const query = await fetch(service.endpoint + '/v1/task-triggers', { headers: HEADERS })
    expect(query.status).toBe(200)
    expect(await query.json()).toMatchObject({ ok: true, data: { items: [] } })
    const commands = service.orchestra.commands
    commands.createWorkflow({ workflowId, name: definition.name, scope: 'reusable', definition, actor: 'tester', now: NOW, operationId: uuidv7() })
    const input = { workflowId, revision: 1, baseVersion: 0, note: 'stage regression', actor: 'tester', now: NOW, operationId: uuidv7() }
    expect(() => commands.publishWorkflow(input)).toThrow(expect.objectContaining({ code: 'CONFIRMATION_REQUIRED' }))
    expect(commands.testWorkflowDraft({ workflowId, revision: 1, now: NOW }).passed).toBe(true)
    expect(commands.publishWorkflow(input)).toMatchObject({ version: '1' })
  } finally { await service.close(); rmSync(dir, { recursive: true, force: true }) }
})

function publish(service: Awaited<ReturnType<typeof boot>>) {
  service.orchestra.commands.createWorkflow({
    workflowId, name: definition.name, scope: 'reusable', definition, actor: 'tester', now: NOW, operationId: uuidv7(),
  })
  expect(service.orchestra.commands.testWorkflowDraft({ workflowId, revision: 1, now: NOW }).passed).toBe(true)
  service.orchestra.commands.publishWorkflow({
    workflowId, revision: 1, baseVersion: 0, note: 'fixture', actor: 'tester', now: NOW, operationId: uuidv7(),
  })
}

function request(service: Awaited<ReturnType<typeof boot>>, suffix = '', body?: unknown) {
  return fetch(service.endpoint + '/v1/task-triggers' + suffix, {
    headers: HEADERS, method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const scheduled = (): TaskTriggerCreate => ({
  operation_id: uuidv7(), title: '每日 09:00 项目记忆巡检', kind: 'scheduled',
  workflow_id: workflowId, workflow_version: '1', daily_time: '09:00', time_zone: 'Asia/Shanghai',
})

it('按本地时间计算每日触发，DST 跳过不存在的分钟，重复的分钟只触发一次', () => {
  expect(nextDailyFire('09:00', 'Asia/Shanghai', NOW)).toBe(DUE)
  expect(nextDailyFire('09:00', 'Asia/Shanghai', DUE)).toBe(TOMORROW)
  expect(nextDailyFire('02:30', 'America/New_York', '2026-03-08T05:00:00.000Z')).toBe('2026-03-09T06:30:00.000Z')
  expect(nextDailyFire('01:30', 'America/New_York', '2026-11-01T04:00:00.000Z')).toBe('2026-11-01T05:30:00.000Z')
  expect(nextDailyFire('01:30', 'America/New_York', '2026-11-01T05:30:00.000Z')).toBe('2026-11-02T06:30:00.000Z')
  expect(() => nextDailyFire('09:00', '+08:00', NOW)).toThrow(/IANA/)
})

it('同一任务累积真实运行，重启幂等且不并行启动第二次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-trigger-daily-'))
  let service: Awaited<ReturnType<typeof boot>> | undefined
  try {
    service = await boot(dir)
    publish(service)
    const db = service.orchestra.db
    const triggers = createTaskTriggerHost(db, service.orchestra.catalog)
    // Tie fixture time to the future so the actual host timer cannot race the controlled ticks.
    const before = '2099-11-18T00:59:00.000Z'
    const dueAt = '2099-11-18T01:00:00.000Z'
    const dueNext = '2099-11-19T01:00:00.000Z'
    const dueThird = '2099-11-20T01:00:00.000Z'
    const dueFourth = '2099-11-21T01:00:00.000Z'
    const submit = scheduled()
    const rule = triggers.create(submit, 'test', before)
    expect(rule).toMatchObject({ next_fire_at: dueAt, enabled: true, revision: 1 })
    expect(triggers.create(submit, 'test', before)).toEqual(rule)
    const scan = (iso: string) => triggers.tick(iso, (err) => { throw err })
    scan(before)
    expect(db.raw.prepare('SELECT count(*) AS n FROM runs').get()).toMatchObject({ n: 0 })
    scan(dueAt)
    scan(dueAt)
    const first = db.raw.prepare('SELECT run_id, task_id, workflow_version FROM runs').get() as { run_id: string; task_id: string }
    expect(first).toMatchObject({ task_id: rule.task_id, workflow_version: 1 })
    expect(db.raw.prepare('SELECT status FROM node_runs WHERE run_id = ?').get(first.run_id)).toMatchObject({ status: 'queued' })
    scan(dueNext)
    expect(db.raw.prepare('SELECT status, reason FROM task_trigger_occurrences WHERE due_at = ?').get(dueNext))
      .toMatchObject({ status: 'skipped', reason: 'previous_run_active' })
    withTx(db, (tx) => {
      tx.run("UPDATE node_runs SET status = 'done', side_effect_policy = 'pure' WHERE run_id = ?", [first.run_id])
      expect(closeRun(tx, SECRET, first.run_id, dueNext)).toBe('succeeded')
    })
    expect(db.raw.prepare('SELECT status FROM tasks WHERE task_id = ?').get(rule.task_id)).toMatchObject({ status: 'succeeded' })
    const summary = getTaskSummarySnapshot(db, rule.task_id).item
    expect(summary).toMatchObject({ status: 'succeeded', lane: 'upcoming', next_trigger_at: dueThird })
    expect(listTaskSummaries(db, { trigger_kind: 'scheduled' }).items).toEqual([summary])
    await service.close()
    service = undefined

    service = await boot(dir)
    const reopened = createTaskTriggerHost(service.orchestra.db, service.orchestra.catalog)
    expect(reopened.list(rule.task_id).items[0]).toMatchObject({ next_fire_at: dueThird, last_fired_at: dueAt })
    service.orchestra.commands.setWorkflowStatus({
      workflowId, status: 'disabled', expectedStatus: 'active', now: dueNext, actor: 'tester', operationId: uuidv7(),
    })
    reopened.tick(dueThird, (err) => { throw err })
    reopened.tick(dueThird, (err) => { throw err })
    expect(service.orchestra.db.raw.prepare('SELECT status, reason FROM task_trigger_occurrences WHERE due_at = ?').get(dueThird))
      .toMatchObject({ status: 'skipped', reason: 'workflow_inactive' })
    service.orchestra.commands.setWorkflowStatus({
      workflowId, status: 'active', expectedStatus: 'disabled', now: dueThird, actor: 'tester', operationId: uuidv7(),
    })
    reopened.tick(dueFourth, (err) => { throw err })
    const runs = service.orchestra.db.raw.prepare('SELECT task_id, run_id FROM runs ORDER BY created_at').all()
    expect(runs).toHaveLength(2)
    expect(runs.every((run) => run.task_id === rule.task_id)).toBe(true)
    expect(runs[1]?.run_id).not.toBe(first.run_id)
  } finally {
    await service?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('已取消的上次运行不阻止暂停规则，暂停期间的事件不会在继续后补发', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'task-hold-trigger-'))
  const service=await boot(dir)
  try {
    publish(service)
    const {db,catalog,commands}=service.orchestra
    const triggers=createTaskTriggerHost(db,catalog)
    const rule=triggers.create({kind:'event',title:'收到事件',workflow_id:workflowId,workflow_version:'1',event_type:'sample.ready',operation_id:uuidv7()},'tester',NOW)
    const emit=(event_id:string)=>triggers.emit({event_id,event_type:'sample.ready'},'tester',NOW)
    const first=emit('first').items[0]!.run_id!
    commands.cancelRun({runId:first,cancelResult:'unknown',graceMs:100,now:NOW})
    expect(db.raw.prepare('SELECT status,cancel_requested_at FROM runs WHERE run_id=?').get(first)).toMatchObject({status:'cancelled',cancel_requested_at:NOW})
    const input={task_id:rule.task_id,expected_run_id:first,expected_archived_at:null}
    controlTask(db,{...input,action:'pause',expected_revision:0,operation_id:uuidv7()},'tester',NOW)
    expect(emit('during').items).toEqual([])
    controlTask(db,{...input,action:'resume',expected_revision:1,operation_id:uuidv7()},'tester',DUE)
    expect(emit('during')).toEqual({items:[],replayed:true})
    // Continuing restores admission to the normal trigger checks. The cancelled run has unverified effects.
    expect(emit('after').items[0]).toMatchObject({status:'skipped',reason:'unresolved_effects',task_id:rule.task_id})
  } finally {await service.close();rmSync(dir,{recursive:true,force:true})}
})

it('生产宿主在重启时扫描到期定时，按可信节点规格派发进入等待', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-trigger-restart-dispatch-'))
  let service: Awaited<ReturnType<typeof boot>> | undefined
  try {
    service = await boot(dir)
    service.orchestra.commands.createWorkflow({
      workflowId, name: definition.name, scope: 'reusable', actor: 'tester', now: NOW, operationId: uuidv7(),
      definition: {
        ...definition,
        nodes: [node('trigger', 'trigger'), {
          ...node('read', 'wait'), config: { wait_kind: 'event', match: { type: 'project.ready' }, max_wait_ms: 60_000 },
        }],
      },
    })
    expect(service.orchestra.commands.testWorkflowDraft({ workflowId, revision: 1, now: NOW }).passed).toBe(true)
    service.orchestra.commands.publishWorkflow({
      workflowId, revision: 1, baseVersion: 0, note: 'fixture', actor: 'tester', now: NOW, operationId: uuidv7(),
    })
    const creation = await request(service, '', scheduled())
    expect(creation.status).toBe(200)
    const { data: rule } = await creation.json() as { data: TaskTriggerView }
    const due = new Date(Date.now() - 5000).toISOString()
    withTx(service.orchestra.db, (tx) => {
      tx.run('UPDATE task_triggers SET next_fire_at = ? WHERE trigger_id = ?', [due, rule.trigger_id])
    })
    await service.close()
    service = undefined

    const resolve = vi.fn<ResolveTriggerNodeSpecs>(() => ({ read: { tools: [] } }))
    service = await boot(dir, resolve)
    const db = service.orchestra.db
    await vi.waitFor(() => expect(db.raw.prepare("SELECT status FROM node_runs WHERE node_id = 'read'").get()).toMatchObject({ status: 'waiting' }))
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ task_id: rule.task_id, workflow_id: workflowId, workflow_version: '1' }), expect.any(AbortSignal))
    expect(db.raw.prepare('SELECT status, due_at FROM task_trigger_occurrences').all()).toEqual([{ status: 'started', due_at: due }])
  } finally {
    await service?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('真实 HTTP 事件入口要求认证，固定版本，重放同一事件；暂停期间不重新匹配', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-trigger-event-'))
  const service = await boot(dir)
  try {
    publish(service)
    expect((await fetch(service.endpoint + '/v1/task-triggers/event', { method: 'POST' })).status).toBe(401)
    expect((await request(service, '', { ...scheduled(), daily_time: '25:10' })).status).toBe(400)
    expect((await request(service, '', { ...scheduled(), workflow_version: '2' })).status).toBe(409)
    const ruleResponse = await request(service, '', {
      operation_id: uuidv7(), title: '项目就绪触发', kind: 'event',
      workflow_id: workflowId, workflow_version: '1', event_type: 'project.ready',
    })
    expect(ruleResponse.status).toBe(200)
    const { data: rule } = await ruleResponse.json() as { data: TaskTriggerView }
    const list = await request(service, '?task_id=' + rule.task_id)
    expect(await list.json()).toMatchObject({ data: { items: [rule] } })
    const firstEvent = { event_id: 'project-ready-1', event_type: 'project.ready' }
    const response = await request(service, '/event', firstEvent)
    const started = await response.json()
    expect(started).toMatchObject({ data: { replayed: false, items: [{ title: rule.title, trigger_id: rule.trigger_id, task_id: rule.task_id, status: 'started', reason: null }] } })
    expect(await (await request(service, '/event', firstEvent)).json()).toMatchObject({ data: { ...started.data, replayed: true } })
    expect((await request(service, '/event', { ...firstEvent, event_type: 'other' })).status).toBe(409)
    const pause = { operation_id: uuidv7(), trigger_id: rule.trigger_id, expected_revision: rule.revision, enabled: false }
    expect(await (await request(service, '/enabled', pause)).json()).toMatchObject({ data: { enabled: false, revision: rule.revision + 1 } })
    expect((await request(service, '/enabled', { ...pause, operation_id: uuidv7() })).status).toBe(409)
    const paused = { ...firstEvent, event_id: 'project-ready-2' }
    expect(await (await request(service, '/event', paused)).json()).toMatchObject({ data: { replayed: false, items: [] } })
    const archived = { ...pause, expected_revision: rule.revision + 1, enabled: true, operation_id: uuidv7() }
    const archive = (at: string | null) => withTx(service.orchestra.db, tx => {
      tx.run('UPDATE tasks SET archived_at=? WHERE task_id=?', [at, rule.task_id])
    })
    archive(NOW)
    expect(await (await request(service, '/enabled', archived)).json()).toMatchObject({error:{code:'STALE_GENERATION'}})
    expect(await (await request(service, '?task_id=' + rule.task_id)).json()).toMatchObject({
      data:{items:[{enabled:false,revision:rule.revision+1}]},
    })
    archive(null)
    service.orchestra.commands.setWorkflowStatus({
      workflowId,status:'disabled',expectedStatus:'active',now:NOW,actor:'tester',operationId:uuidv7(),
    })
    expect(await (await request(service,'?task_id='+rule.task_id)).json()).toMatchObject({
      data:{items:[{trigger_id:rule.trigger_id,enabled:false,workflow_available:false}]},
    })
    const denied = await request(service, '/enabled', { ...pause, expected_revision: rule.revision + 1, enabled: true, operation_id: uuidv7() })
    expect(await denied.json()).toMatchObject({error:{code:'WORKFLOW_NOT_PUBLISHED'}})
    service.orchestra.commands.setWorkflowStatus({
      workflowId,status:'active',expectedStatus:'disabled',now:NOW,actor:'tester',operationId:uuidv7(),
    })
    expect(await (await request(service, '/enabled', { ...pause, expected_revision: rule.revision + 1, enabled: true, operation_id: uuidv7() })).json())
      .toMatchObject({ data: { enabled: true } })
    expect(await (await request(service, '/event', paused)).json()).toMatchObject({ data: { replayed: true, items: [] } })
    expect(service.orchestra.db.raw.prepare('SELECT task_id FROM runs').all()).toEqual([{ task_id: rule.task_id }])
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it.each(['archive', 'trash', 'disable', 'pause', 'outage'] as const)(
  '定时任务仅在正常停机后追赶错过的时间点，恢复时不补发 %s 期间的任务',
  async state => {
    const dir = mkdtempSync(join(tmpdir(), 'orchestra-return-'))
    const service = await boot(dir)
    try {
      publish(service)
      const { db, catalog, commands } = service.orchestra
      const host = createTaskTriggerHost(db, catalog)
      const initial = '2099-11-18T00:58:00.000Z'
      const before = '2099-11-18T00:59:00.000Z'
      const after = '2099-11-18T01:04:00.000Z'
      const next = '2099-11-19T01:00:00.000Z'
      const rule = host.create(scheduled(), 'tester', initial)
      const task_id = rule.task_id
      const base = { task_id, expected_run_id: null, expected_revision: 0, expected_archived_at: null }
      const restore = { task_id, archived: false, expected_archived_at: before, operation_id: uuidv7() }
      if (state === 'archive') {
        setTaskArchive(db, { task_id, archived: true, expected_archived_at: null, operation_id: uuidv7() }, 'tester', before)
      } else if (state === 'trash') {
        controlTask(db, { ...base, action: 'trash', operation_id: uuidv7() }, 'tester', before)
        controlTask(db, { ...base, expected_revision: 1, expected_archived_at: before, action: 'recover', operation_id: uuidv7() }, 'tester', after)
      } else if (state === 'disable') {
        commands.setWorkflowStatus({ workflowId, status: 'disabled', expectedStatus: 'active', now: before, actor: 'tester', operationId: uuidv7() })
        commands.setWorkflowStatus({ workflowId, status: 'active', expectedStatus: 'disabled', now: after, actor: 'tester', operationId: uuidv7() })
      } else if (state === 'pause') {
        controlTask(db, { ...base, action: 'pause', operation_id: uuidv7() }, 'tester', before)
        controlTask(db, { ...base, expected_revision: 1, action: 'resume', operation_id: uuidv7() }, 'tester', after)
      }
      if (state === 'archive' || state === 'trash') {
        setTaskArchive(db, restore, 'tester', after)
        setTaskArchive(db, restore, 'tester', next) // Replay must not advance the next valid occurrence.
      }
      const runs = () => db.raw.prepare('SELECT task_id FROM runs WHERE task_id=?').all(task_id)
      const tick = (at: string) => host.tick(at, err => { throw err })
      tick(after)
      expect(runs()).toHaveLength(state === 'outage' ? 1 : 0)
      expect(host.list(task_id).items[0]).toMatchObject({ enabled: true, next_fire_at: next, revision: 1 })
      tick(next)
      tick(next)
      expect(runs()).toEqual([{ task_id }])
    } finally { await service.close(); rmSync(dir, { recursive: true, force: true }) }
  },
)

it('回收站拒绝旧窗口的两个方向开关请求，不改变规则和修订号', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-old-trigger-'))
  const service = await boot(dir)
  try {
    publish(service)
    const { db, catalog } = service.orchestra
    const host = createTaskTriggerHost(db, catalog)
    const rule = host.create({ kind: 'event', title: '来自旧页', event_type: 'old.test', workflow_id: workflowId,
      workflow_version: '1', operation_id: uuidv7() }, 'tester', NOW)
    controlTask(db, { task_id: rule.task_id, expected_run_id: null, expected_revision: 0, expected_archived_at: null,
      action: 'trash', operation_id: uuidv7() }, 'tester', NOW)
    for (const enabled of [false, true]) {
      const denied = await request(service, '/enabled', { trigger_id: rule.trigger_id, expected_revision: 1, enabled, operation_id: uuidv7() })
      expect(denied.status).toBe(409)
      expect(await denied.json()).toMatchObject({ error: { code: 'STALE_GENERATION' } })
    }
    expect(host.list(rule.task_id).items[0]).toMatchObject({ enabled: true, revision: 1 })
  } finally { await service.close(); rmSync(dir, { recursive: true, force: true }) }
})
