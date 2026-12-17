import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import type { serveDshOrchestra } from '../../src/index.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { openDb, withTx, type Tx } from '../../src/infra/sqlite/driver.ts'
import { fileHistoryTask } from '../../src/service/local-history-task-folders.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { scanLegacyCutover } from '../../src/service/engine-v2-legacy-inventory.ts'
import { prepareProfileCutover } from '../../src/service/engine-v2-cutover.ts'
import { installLocalDshHost, localDshHostConfig } from '../../src/service/local-dsh-host.ts'
import { claimLocalProfileLedgerStartup, localProfileAuthority, localProfileLedgerName } from '../../src/service/local-profile-authority.ts'
import { profileSourceKey } from '../../src/service/local-profile-reads.ts'
import { adoptProvenLocalLegacyAuthority, bindLocalTaskSource, registerLocalExecutionSource } from '../../src/service/local-task-authority.ts'
import { deriveLedgerSecret, ledgerIdentity, ledgerOwnerRecord, OWNER_KEY } from '../../src/service/local-task-ownership.ts'
import { openOrdinaryRecoveryDecision, recordOrdinaryHostStop } from '../../src/service/decision/ordinary-recovery.ts'
import { createRun } from '../../src/service/runs.ts'
import { createWorkflow, openDraft, publishDraft } from '../../src/service/commands/workflows.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { freshLedger } from '../fixtures/ledger.ts'

type Handler = (request: Request) => Promise<Response>
type Workspace = { id: string; path: string; sessionIds: string[] }
const master = 'a'.repeat(64)
const human = `local-dsh:${userInfo().username}`
const now = '2026-12-01T00:00:00.000Z'

// Like the official Connection service, registrations belong to the caller
// fiber. A plain callback mock would miss route removal on dependency loss.
class Connection extends Service {
  private readonly routes = new Map<string, { fetch: Handler }>()
  registrations = 0
  removals = 0
  constructor(ctx: Context) { super(ctx, 'connection') }
  get handler() { return this.routes.get('/api/orchestra.request')?.fetch }
  get fetch() {
    const owner = this.ctx
    return { register: (route: { path: string; fetch: Handler }) => owner.effect(() => {
      expect(this.routes.has(route.path)).toBe(false)
      this.routes.set(route.path, { fetch: route.fetch })
      this.registrations++
      // Cordis wraps function properties on Service reads. The real Connection
      // stores route records in a Map and removes by path, never by comparing a
      // freshly wrapped function property with the original callback.
      return () => { this.routes.delete(route.path); this.removals++ }
    }) }
  }
}

function catalog(db: ReturnType<typeof openDb>) {
  const value = new WorkflowCatalog('S2', db)
  value.load({ workflow_id: 'cold-history', workflow_version: '1', pass_conditions: [{ path: 'evidence.exitCode', op: 'eq', value: 0 }],
    nodes: [{ node_id: 'read', type: 'agent' }] })
  return value
}
function seedLegacy(directory: string, workspace: Workspace, sessionId: string, owner = human, schema?:number) {
  const identity = ledgerIdentity(workspace, sessionId, owner)
  const file = join(directory,'orchestra.db')
  const db = schema ? openDb(file) : freshLedger(directory).db
  try {
    if(schema)applySteps(db,loadSteps(defaultMigrationsDir()).filter(step=>step.version<=schema))
    const run = createRun(db, catalog(db), { taskTitle: `${workspace.id}/${sessionId}`, workflowId: 'cold-history', workflowVersion: '1', now })
    db.raw.prepare('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)').run(OWNER_KEY,
      ledgerOwnerRecord({ identity, workspaceId: workspace.id, workspacePath: workspace.path, sessionId }, deriveLedgerSecret(master, identity)), now)
    return { identity, ...run, file: join(directory, identity + '.sqlite') }
  } finally { db.raw.close(); renameSync(file, join(directory, identity + '.sqlite')) }
}
function seedAdditionalTasks(file: string, count: number) {
  const db = openDb(file)
  try {
    const definitions = catalog(db)
    for (let index = 2; index <= count; index++) {
      createRun(db, definitions, { taskTitle: `running ${index}`, workflowId: 'cold-history', workflowVersion: '1', now })
    }
  } finally { db.raw.close() }
}
const bytes = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

function openRecovery(db: ReturnType<typeof openDb>, nodeRunId: string, decisionId: string, secret: string, at: string) {
  withTx(db, tx => {
    tx.run("UPDATE node_runs SET status='stopping',action_generation=2,executor_agent_id='worker' WHERE node_run_id=?", [nodeRunId])
    expect(openOrdinaryRecoveryDecision(tx, secret, nodeRunId, 'action_overrun', at, decisionId)).toBe(true)
  })
}

function recordStop(db: ReturnType<typeof openDb>, nodeRunId: string, secret: string) {
  withTx(db, tx => recordOrdinaryHostStop(tx, secret, { nodeRunId, attempt: 1, generation: 2, agentId: 'worker', stoppedAt: now }))
}

async function hostFixture(directory: string, workspaces: Workspace[], nativeChat = true, profileHome?: string, profileName = 'desktop') {
  const ctx = new Context(), connection = new Connection(ctx)
  const profileDir = profileHome ? join(profileHome, 'profiles', profileName) : join(directory, 'desktop-profile')
  const archivedSessionIds: string[] = []
  const registry = { list: () => workspaces, get: (id: string) => workspaces.find(w => w.id === id), archivedSessionIds }
  let credential: { kind: 'grant'; payload: string } | undefined = { kind: 'grant', payload: master }
  const updateCredential = vi.fn(async (_key: string, update: (current: typeof credential) => Promise<typeof credential>) => {
    const proposed = await update(credential)
    expect(proposed).toBeUndefined()
    return credential
  })
  ctx.provide('credentials', { modifyRecord: updateCredential })
  ctx.provide('workspaceRegistry', registry)
  ctx.provide('profileContext', { name: profileName, dir: profileDir, home: profileHome })
  const serve = vi.fn<typeof serveDshOrchestra>(async (_options) => {
    throw new Error('Global reads must not start an execution service')
  })
  const plugin = ctx.plugin(host => installLocalDshHost(host, localDshHostConfig.parse({ local: { enabled: true, dataDirectory: profileHome ? undefined : directory } }).local, serve, nativeChat))
  await plugin.await()
  await expect.poll(() => typeof connection.handler).toBe('function')
  const request = (path = '/v1/local-task-center', options: { scope?: string; ledgerId?: string; method?: 'POST'; body?: unknown; headers?: Record<string, string>; source?: Record<string, string> } = {}) => {
    const query = new URLSearchParams({ scope: options.scope ?? 'task-center', path, ...options.source, ...(options.ledgerId ? { ledgerId: options.ledgerId } : {}) })
    return connection.handler!(new Request('http://dsh.internal/api/orchestra.request?' + query, {
      method: options.method ?? 'GET', headers: { host: '127.0.0.1:3210', 'x-orchestra-request': '1',
        ...(options.method ? { 'content-type': 'application/json' } : {}), ...options.headers },
      ...(options.method ? { body: JSON.stringify(options.body ?? {}) } : {}),
    }))
  }
  return { ctx, connection, plugin, serve, request, registry, profileDir, updateCredential, setCredential: (next: typeof credential) => { credential = next } }
}

function publishExample(tx: Tx, workflowId: string, name: string, localSourceScope?: string) {
  createWorkflow(tx, { workflowId, name, localSourceScope, actor: human, now,
    definition: { name, nodes: [
      { node_id: 'start', type: 'trigger', title: '开始', position: { x: 0, y: 0 } },
      { node_id: 'read', type: 'agent', title: '读取', position: { x: 100, y: 0 }, config: { side_effect_policy: 'pure' } },
    ], edges: [{ from: 'start', to: 'read' }] } })
  return publishDraft(tx, { workflowId, revision: 1, baseVersion: 0, note: '冻结读取夹具', localSourceScope, actor: human, now },
    { registeredNodeTypes: new Set(['agent']), publishedVersions: () => false })
}

function addPrivateFlow(db: ReturnType<typeof openDb>, name: string, localSourceScope?: string) {
  withTx(db, tx => {
    tx.run("INSERT INTO tasks (task_id,title,status,revision,created_at,updated_at) VALUES ('owner',?,'reserved',0,?,?)", [name, now, now])
    if (localSourceScope) bindLocalTaskSource(tx, 'owner', localSourceScope)
    createWorkflow(tx, { workflowId: 'task-flow', name, localSourceScope, scope: 'task_local', ownerTaskId: 'owner', actor: human, now,
      definition: { name, nodes: [{ node_id: 'start', type: 'trigger', title: name, position: { x: 0, y: 0 } }], edges: [] } })
  })
}

it.each([81, 82, 83, 84, 85, 86, 87, 95, 96])('reads workflow drafts and publications without upgrading signed schema %i', async schema => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-catalog-schema-'))
  const workspace = { id: 'project', path: directory, sessionIds: ['source'] }
  const saved = seedLegacy(directory, workspace, 'source', human, 81)
  const db = openDb(saved.file)
  try {
    addPrivateFlow(db, '历史专属流程')
    withTx(db, tx => publishExample(tx, 'published-old', '历史发布'))
    applySteps(db, loadSteps(defaultMigrationsDir()).filter(step => step.version <= schema))
    if (schema >= 83) withTx(db, tx => adoptProvenLocalLegacyAuthority(tx, {
      identity: saved.identity, workspaceId: workspace.id, workspacePath: directory, sessionId: 'source',
    }, deriveLedgerSecret(master, saved.identity)))
  } finally { db.raw.close() }
  const before = bytes(saved.file)
  const test = await hostFixture(directory, [workspace])
  const source = { ledgerId: saved.identity }
  try {
    const data = await (await test.request('/v1/local-workflows?scope=task_local')).json()
    expect(data.data).toMatchObject({ counts: { task_local: 1, reusable: 1 }, unavailable_ledgers: 0, items: [{ workflow_id: 'task-flow' }] })
    const draft = '/v1/workflows/get?workflow_id=task-flow'
    const current = '/v1/workflows/get?workflow_id=published-old'
    expect((await (await test.request(draft, source)).json()).data.draft.definition.name).toBe('历史专属流程')
    expect((await (await test.request(current, source)).json()).data.current.version).toBe(1)
    expect((await (await test.request('/v1/runs?workflow_id=published-old', source)).json()).data.items).toEqual([])
    workspace.path += '-revoked'
    expect((await test.request(draft, source)).status).toBe(403)
    expect((await test.request(current, source)).status).toBe(403)
    expect(bytes(saved.file)).toBe(before)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('lists archived and disconnected workflows independently of chat, without merging duplicate IDs or opening a writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-flow-center-'))
  const a = { id: 'alpha', path: join(directory, 'alpha'), sessionIds: ['first'] }
  const b = { id: 'beta', path: join(directory, 'beta'), sessionIds: ['second'] }
  const files = [seedLegacy(directory, a, 'first', human, 81), seedLegacy(directory, b, 'second'),
    seedLegacy(directory, a, 'first', 'local-dsh:another-user')]
  for (const [i, item] of files.entries()) {
    const db = openDb(item.file)
    try { addPrivateFlow(db, ['老流程', '新流程', '不可见'][i]!) } finally { db.raw.close() }
  }
  const before = files.map(f => bytes(f.file))
  const test = await hostFixture(directory, [a, b])
  const url = '/v1/local-workflows?scope=task_local&limit=1'
  const get = '/v1/workflows/get?workflow_id=task-flow'
  const read = async (path: string) => (await (await test.request(path)).json()).data
  try {
    test.registry.archivedSessionIds.push('first')
    b.sessionIds.length = 0
    const first = await read(url)
    expect(first).toMatchObject({ counts: { task_local: 2 }, unavailable_ledgers: 1 })
    expect(first.items).toHaveLength(1)
    const second = await read(url + '&cursor=' + first.next_cursor)
    expect(second.next_cursor).toBeNull()
    const rows = [first.items[0], second.items[0]]
    expect(rows.map(r => r.name).sort()).toEqual(['老流程', '新流程'].sort())
    expect(rows.map(r => r.origin.source_state).sort()).toEqual(['archived', 'unavailable'])
    expect(JSON.stringify(rows)).not.toContain('definition')
    for (const row of rows) {
      const detail = await (await test.request(get, { ledgerId: row.origin.ledger_id })).json()
      expect(detail.data.draft.definition.name).toBe(row.name)
    }
    expect((await read(url + '&workspace=alpha&query=老&status=active')).items[0].name).toBe('老流程')
    expect((await read(url + '&status=disabled')).items).toEqual([])
    expect((await test.request(get, { ledgerId: files[2]!.identity })).status).toBe(403)
    expect((await test.request(url, { source: { sessionId: 'first' } })).ok).toBe(false)
    expect((await test.request(url + '&scope=reusable')).ok).toBe(false)
    expect((await test.request(url + '&cursor=' + first.next_cursor + '&query=老')).ok).toBe(false)
    expect((await test.request(url, { headers: { 'x-orchestra-request': '' } })).status).toBe(403)
    expect((await test.request('/v1/workflows/publish', { method: 'POST', ledgerId: files[0]!.identity })).status).toBe(403)
    a.path += '-changed'
    expect((await read(url)).counts.task_local).toBe(1)
    expect((await test.request(get, { ledgerId: files[0]!.identity })).status).toBe(403)
    expect(files.map(f => bytes(f.file))).toEqual(before)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('shows the imported publication once, retains the separate frozen draft and refuses changed history', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-flow-history-'))
  const workspace = { id: 'alpha', path: join(directory, 'alpha'), sessionIds: ['A'] }
  const identity = ledgerIdentity(workspace, 'A', human)
  const original = join(directory, identity + '.sqlite')
  const old = freshLedger(directory).db
  try {
    withTx(old, tx => {
      tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)', [OWNER_KEY,
        ledgerOwnerRecord({ identity, workspaceId: 'alpha', workspacePath: workspace.path, sessionId: 'A' },
          deriveLedgerSecret(master, identity)), now])
      for (const workflowId of ['unchanged', 'with-draft']) {
        publishExample(tx, workflowId, workflowId)
      }
      openDraft(tx, { workflowId: 'with-draft', baseVersion: 1, actor: human, now })
    })
  } finally { old.raw.close(); renameSync(join(directory, 'orchestra.db'), original) }
  const test = await hostFixture(directory, [workspace])
  const authority = localProfileAuthority(test.profileDir, human)
  const file = join(directory, localProfileLedgerName(authority))
  const cutover = await prepareProfileCutover({ directory, authority, master, registry: test.registry, lock: async () => async () => {} })
  try {
    bumpEpoch(file, tx => claimLocalProfileLedgerStartup(tx, authority, deriveLedgerSecret(master, authority.identity)))
    const db = openDb(file)
    try {
      applySteps(db, loadSteps(defaultMigrationsDir()))
      await cutover.initialize(db, () => {})
    } finally { db.raw.close() }
    const before = [file, original].map(bytes)
    const get = '/v1/workflows/get?workflow_id=with-draft'
    const catalog = async () => (await (await test.request('/v1/local-workflows')).json()).data
    const initial = await catalog()
    expect(initial).toMatchObject({ counts: { reusable: 3, task_local: 0 }, unavailable_ledgers: 0 })
    expect(initial.items.filter((r: {workflow_id:string}) => r.workflow_id === 'unchanged')).toHaveLength(1)
    expect(initial.items.find((r: {origin:{read_only:boolean}}) => r.origin.read_only)).toMatchObject({
      workflow_id: 'with-draft', origin: { ledger_id: identity }, draft_revision: 2,
    })
    expect((await (await test.request(get, { ledgerId: identity })).json()).data.draft.revision).toBe(2)
    expect((await (await test.request(get, { ledgerId: profileSourceKey(authority, identity) })).json()).data.draft).toBeNull()
    expect([file, original].map(bytes)).toEqual(before)
    bumpEpoch(original)
    expect(await catalog()).toMatchObject({ counts: { reusable: 2 }, unavailable_ledgers: 1 })
    expect((await test.request(get, { ledgerId: identity })).ok).toBe(false)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await cutover.release(); await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('cold global route reads all workspaces without execution dependencies and isolates inaccessible sources', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-cold-center-'))
  const workspaces = [{ id: 'alpha', path: join(directory, 'alpha'), sessionIds: ['A', 'unused'] },
    { id: 'beta', path: join(directory, 'beta'), sessionIds: ['B'] }]
  const a = seedLegacy(directory, workspaces[0]!, 'A'), b = seedLegacy(directory, workspaces[1]!, 'B')
  const foreign = seedLegacy(directory, workspaces[0]!, 'A', 'local-dsh:another-user')
  const before = [a, b, foreign].map(item => bytes(item.file))
  const test = await hostFixture(directory, workspaces)
  try {
    expect(await (await test.request('/health')).json()).toMatchObject({ ok: true, data: { ok: true, scope: 'task-center', read_only: true, engine_state: 'blocked' } })
    const all = await (await test.request()).json()
    expect(all.data.items.map((row: { task_id: string }) => row.task_id).sort()).toEqual([a.task_id, b.task_id].sort())
    expect(all.data.unavailable_ledgers).toBe(1)
    expect(all.data.engine_message).toContain('执行组件尚未就绪')
    // A UI selection, including a source that never submitted work, is not an
    // implicit filter or authority for this all-workspace endpoint.
    const selected = await (await test.request('/v1/local-task-center', { source: { workspaceId: 'alpha', sessionId: 'unused' } })).json()
    expect(selected.data.total).toBe(2)
    const detail = await (await test.request('/v1/tasks/get?task_id=' + b.task_id, { ledgerId: b.identity })).json()
    expect(detail.data.task_id).toBe(b.task_id)
    const trace = '/v1/run-trace?run_id=' + b.run_id + '&step=1'
    const focused = await test.request(trace, { ledgerId: b.identity })
    expect(focused.status).toBe(200)
    expect(await focused.json()).toMatchObject({ ok:true, data:{ task_id:b.task_id, selected:b.nodes[0]!.node_run_id } })
    expect((await test.request(trace, { ledgerId:a.identity })).status).toBe(404)
    expect((await test.request('/v1/run-usage?run_id='+b.run_id, { ledgerId:b.identity })).status).toBe(200)
    const events = await test.request('/v1/activity?page=1&limit=7&run_id='+b.run_id, { ledgerId:b.identity })
    expect(await events.json()).toMatchObject({ok:true,data:{page_info:{page:1}}})
    expect((await test.request('/v1/tasks/get?task_id=' + foreign.task_id, { ledgerId: foreign.identity })).status).toBe(403)
    expect((await test.request('/v1/tasks/get?task_id=' + b.task_id, { ledgerId: a.identity })).status).toBe(404)
    workspaces.splice(1, 1)
    const revoked = await (await test.request()).json()
    expect(revoked.data.items.map((row: { task_id: string }) => row.task_id)).toEqual([a.task_id])
    expect(revoked.data.unavailable_ledgers).toBe(2)
    expect((await test.request(trace, { ledgerId:b.identity })).status).toBe(403)
    expect((await test.request('/v1/tasks/get?task_id=' + b.task_id, { ledgerId: b.identity })).status).toBe(403)
    for (const path of ['/v1/decisions/resolve', '/v1/task-plans/materials', '/v1/runs/start', '/v1/runs/stop']) {
      expect((await test.request(path, { method: 'POST' })).status).toBe(403)
    }
    expect((await test.request('/v1/runs/stop', { scope: 'task-manage', ledgerId: a.identity, method: 'POST' })).status).toBe(503)
    const rejectedHeaders: Record<string, string>[] = [{ host: 'remote.invalid' }, { 'sec-fetch-site': 'cross-site' }, { 'x-orchestra-request': '' }]
    for (const headers of rejectedHeaders) {
      expect((await test.request('/v1/local-task-center', { headers })).status).toBe(403)
    }
    expect(test.serve).not.toHaveBeenCalled()
    expect([a, b, foreign].map(item => bytes(item.file))).toEqual(before)
    expect(test.connection.registrations).toBe(1)
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
  expect(test.connection.handler).toBeUndefined()
})

it('overview reads a bounded preview but counts the complete authorized index', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-overview-index-'))
  const workspace = { id: 'alpha', path: directory, sessionIds: ['A'] }
  const saved = seedLegacy(directory, workspace, 'A')
  seedAdditionalTasks(saved.file, 25)
  const other = { id: 'beta', path: join(directory, 'beta'), sessionIds:['B'] }
  const finished = seedLegacy(directory, other, 'B')
  const db = openDb(finished.file)
  let attentionId: string
  try {
    const attention = createRun(db, catalog(db), {taskTitle:'等待复核',workflowId:'cold-history',workflowVersion:'1',now})
    attentionId = attention.task_id
    db.raw.prepare("UPDATE runs SET status='succeeded',ended_at=? WHERE run_id=?").run(now,finished.run_id)
    db.raw.prepare("UPDATE tasks SET status='succeeded' WHERE task_id=?").run(finished.task_id)
    db.raw.prepare("UPDATE tasks SET status='paused' WHERE task_id=?").run(attentionId)
  } finally { db.raw.close() }
  const test = await hostFixture(directory, [workspace, other])
  try {
    const firstPage = await (await test.request('/v1/local-task-center?view=tasks')).json()
    expect(firstPage.data.items).toHaveLength(20)
    expect(firstPage.data.items.every((row:{task:{lane:string}})=>row.task.lane==='running')).toBe(true)
    const desk = '/v1/local-task-center?view=tasks&projection=view&limit=5&lane='
    const attention = await (await test.request(desk+'attention')).json()
    expect(attention.data.items).toMatchObject([{task_id:attentionId,origin:{ledger_id:finished.identity},task:{lane:'attention'}}])
    expect(attention.data.next_cursor).toBeNull()
    const active = await (await test.request(desk+'active')).json()
    expect(active.data.items).toHaveLength(5)
    expect(active.data.lane_counts).toEqual({running:25,attention:1,finished:1,upcoming:0})
    const changed = await test.request(desk+'finished&cursor='+encodeURIComponent(active.data.next_cursor))
    expect(changed.ok).toBe(false)
    expect((await test.request(desk+'unknown')).status).toBe(422)
    expect((await test.request('/v1/local-task-center?view=overview&lane=running')).status).toBe(422)
    const response = await test.request('/v1/local-task-center?view=overview&limit=20')
    expect(response.status).toBe(200)
    const data = (await response.json()).data
    expect(data.items.filter((row: { task: { lane: string } }) => row.task.lane === 'running')).toHaveLength(4)
    expect(data.total).toBe(27)
    expect(data.lane_counts).toEqual({running:25, attention:1, finished:1, upcoming:0})
    expect(data.items).toContainEqual(expect.objectContaining({task_id:finished.task_id,origin:expect.objectContaining({ledger_id:finished.identity})}))
    expect(data.items).toContainEqual(expect.objectContaining({task_id:attentionId,origin:expect.objectContaining({ledger_id:finished.identity})}))
    expect(data.items).toHaveLength(6)
    expect(data.next_cursor).toBeNull()
    expect(data.decision_next_cursor).toBeNull()
    expect(data.decisions).toEqual([])
    expect(data.unavailable_ledgers).toBe(0)
    expect((await test.request('/v1/tasks/get?task_id=' + saved.task_id, { ledgerId: saved.identity })).status).toBe(200)
    const untrustedOrigin = await test.request('/v1/local-task-center?view=overview', { headers: { host: 'remote.invalid' } })
    expect(untrustedOrigin.status).toBe(403)
    expect((await test.request('/v1/local-task-center?view=overview&workspace=alpha')).status).toBe(422)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('fresh profile without a credential is an authenticated empty state and never creates a ledger', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-empty-center-'))
  const test = await hostFixture(directory, [])
  test.setCredential(undefined)
  const before = readdirSync(directory)
  try {
    const response = await test.request()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, data: { total: 0, items: [], unavailable_ledgers: 0, ledger_count: 0 } })
    expect(readdirSync(directory)).toEqual(before)
    expect(test.serve).not.toHaveBeenCalled()
    expect(test.updateCredential).toHaveBeenCalledTimes(1)
    expect((await (await test.request('/v1/local-workflows')).json()).data).toMatchObject({ items: [], unavailable_ledgers: 0 })
    expect(readdirSync(directory)).toEqual(before)
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('missing ledger credentials reports unavailable protected history instead of a confirmed empty profile', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-unproven-center-'))
  const workspaces = [{ id: 'alpha', path: directory, sessionIds: ['A'] }]
  const saved = seedLegacy(directory, workspaces[0]!, 'A'), before = bytes(saved.file)
  const test = await hostFixture(directory, workspaces)
  test.setCredential(undefined)
  try {
    expect(await (await test.request()).json()).toMatchObject({ ok: true, data: { total: 0, unavailable_ledgers: 1 } })
    expect(await (await test.request('/v1/local-task-center?view=overview')).json()).toMatchObject({ ok: true, data: { total: 0, unavailable_ledgers: 1, items: [] } })
    expect((await (await test.request('/v1/local-workflows')).json()).data).toMatchObject({ items: [], unavailable_ledgers: 1 })
    const detail = await test.request('/v1/tasks/get?task_id=' + saved.task_id, { ledgerId: saved.identity })
    expect(detail.status).toBe(403)
    expect(await detail.text()).toContain('账本凭据不可用')
    expect(bytes(saved.file)).toBe(before)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('全局审批分页使用各旧账本的密钥核实停止，缺证或签名错误保留原摘要', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-center-stop-pages-'))
  const workspaces = ['alpha', 'beta', 'gamma'].map(id => ({ id, path: join(directory, id), sessionIds: [id] }))
  const [first, missing, wrong] = workspaces.map(w => seedLegacy(directory, w, w.id))
  const indexUrl = '/v1/local-task-center?view=decisions', decisionId = 'shared-recovery-id'
  const test = await hostFixture(directory, workspaces)
  try {
    const firstSecret = deriveLedgerSecret(master, first!.identity)
    for (const [index, ledger, key] of [[0, first!, firstSecret], [1, missing!, deriveLedgerSecret(master, missing!.identity)], [2, wrong!, firstSecret]] as const) {
      const db = openDb(ledger.file)
      try {
        const nodeId = ledger.nodes[0]!.node_run_id
        openRecovery(db, nodeId, decisionId, key, `2026-12-01T00:00:0${index}.000Z`)
        if (index === 2) recordStop(db, nodeId, key)
      } finally { db.raw.close() }
    }
    const prior = await (await test.request(indexUrl + '&limit=1')).json()
    expect(prior.data.decisions).toHaveLength(1)
    expect(prior.data.decisions[0]).toMatchObject({ run_id: first!.run_id, status: 'pending' })
    expect(prior.data.decisions[0].host_stop_confirmed).toBeUndefined()
    expect(prior.data.decision_next_cursor).toBeTruthy()
    const db = openDb(first!.file)
    try { recordStop(db, first!.nodes[0]!.node_run_id, firstSecret) } finally { db.raw.close() }
    const before = [first!, missing!, wrong!].map(item => bytes(item.file))
    const second = await (await test.request(indexUrl + '&limit=1&decision_cursor=' + prior.data.decision_next_cursor)).json()
    expect(second.data.decisions).toMatchObject([{ run_id: missing!.run_id }])
    expect(second.data.decisions[0].host_stop_confirmed).toBeUndefined()
    const third = await (await test.request(indexUrl + '&limit=1&decision_cursor=' + second.data.decision_next_cursor)).json()
    expect(third.data.decisions).toMatchObject([{ run_id: wrong!.run_id }])
    expect(third.data.decisions[0].host_stop_confirmed).toBeUndefined()
    const current = await (await test.request(indexUrl + '&limit=1')).json()
    expect(current.data.decisions).toEqual([{ ...prior.data.decisions[0], host_stop_confirmed: true }])
    const detail = await (await test.request('/v1/decisions/get?decision_id=' + decisionId, { ledgerId: first!.identity })).json()
    expect(detail.data).toMatchObject({ decision_id: decisionId, run_id: first!.run_id, status: 'pending', host_stop_confirmed: true })
    expect([first!, missing!, wrong!].map(item => bytes(item.file))).toEqual(before)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('封存任务按来源整理，列表计数与游标反映移动，旧账本内容保持可核对',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'orch-history-folders-'))
  const workspace={id:'alpha',path:join(directory,'alpha'),sessionIds:['A']}
  const original=seedLegacy(directory,workspace,'A')
  seedAdditionalTasks(original.file,5)
  const finish=openDb(original.file)
  try {
    withTx(finish,tx=>{
      for(const node of tx.all<{node_run_id:string}>('SELECT node_run_id FROM node_runs'))
        appendNodeRunEvent(tx,deriveLedgerSecret(master,original.identity),node.node_run_id,'done',{status:'done'})
    })
    finish.raw.exec("UPDATE node_runs SET status='done',side_effect_policy='pure'; UPDATE runs SET status='succeeded'; UPDATE tasks SET status='succeeded'; UPDATE tasks SET archived_at='2026-12-01',deleted_at='2026-12-02' WHERE title='running 5'; PRAGMA wal_checkpoint(TRUNCATE)")
  } finally {finish.raw.close()}
  const test=await hostFixture(directory,[workspace])
  const authority=localProfileAuthority(test.profileDir,human), secret=deriveLedgerSecret(master,authority.identity)
  const file=join(directory,localProfileLedgerName(authority))
  try {
    expect(scanLegacyCutover(directory,test.registry,human,master,true).blockers).toEqual([])
    const cutover=await prepareProfileCutover({directory,authority,master,registry:test.registry,lock:async()=>async()=>{}})
    bumpEpoch(file,tx=>claimLocalProfileLedgerStartup(tx,authority,secret))
    const db=openDb(file),legacy=openDb(original.file,{readonly:true})
    try {
      applySteps(db,loadSteps(defaultMigrationsDir()))
      await cutover.initialize(db,()=>{})
      const hash=bytes(original.file)
      const read=async(query='')=>(await (await test.request('/v1/local-task-center?view=tasks&limit=1'+query)).json()).data
      const first=await read(),a=first.items[0],b=(await read('&cursor='+encodeURIComponent(first.next_cursor))).items[0]
      expect(first.total).toBe(4)
      expect(a).toMatchObject({origin:{read_only:true},filing:{folder:0,revision:0}})
      const move=(id:string,folder:0|1|2,expected_revision:number)=>fileHistoryTask(db,authority,secret,legacy,original.identity,workspace.id,
        {task_id:id,folder,expected_revision,operation_id:uuidv7()},now).revision
      const av=move(a.task_id,1,0)
      const page=await read()
      expect(page.total).toBe(3)
      const bv=move(b.task_id,1,0)
      move(a.task_id,0,av)
      const invalid=await test.request('/v1/local-task-center?view=tasks&limit=1&cursor='+encodeURIComponent(page.next_cursor))
      expect(await invalid.json()).toMatchObject({ok:false,error:{code:'CURSOR_EXPIRED'}})
      const trash=move(b.task_id,2,bv)
      expect((await read('&archived=1')).total).toBe(0)
      expect((await read('&archived=2&query='+encodeURIComponent(b.task.title))).items[0]).toMatchObject({task_id:b.task_id,filing:{folder:2,revision:trash}})
      expect(()=>move(b.task_id,0,trash)).toThrow()
      move(b.task_id,1,trash)
      expect((await read('&archived=1&workspace=alpha')).total).toBe(1)
      expect((await read('&archived=1&workspace=other')).total).toBe(0)
      expect((await read('&archived=1&query='+encodeURIComponent(b.task.title))).total).toBe(1)
      const removed=(await read('&archived=2')).items[0]
      expect(removed).toMatchObject({task:{title:'running 5'},filing:{folder:2,revision:0,changed_at:'2026-12-02'}})
      expect(()=>move(removed.task_id,0,0)).toThrow()
      move(removed.task_id,1,0)
      expect((await read('&archived=2')).total).toBe(0)
      expect(()=>move('missing',1,0)).toThrow()
      expect(bytes(original.file)).toBe(hash)
    } finally {legacy.raw.close();db.raw.close()}
  } finally {await test.plugin.dispose();rmSync(directory,{recursive:true,force:true})}
})

it('首次读取已授权的旧结算副本就能办理，分页不会提前写入旧库',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'orch-legacy-first-control-'))
  const workspace={id:'alpha',path:join(directory,'alpha'),sessionIds:['A']}
  const original=seedLegacy(directory,workspace,'A',human,89)
  const test=await hostFixture(directory,[workspace])
  const authority=localProfileAuthority(test.profileDir,human),secret=deriveLedgerSecret(master,authority.identity)
  const file=join(directory,localProfileLedgerName(authority))
  try {
    const cutover=await prepareProfileCutover({directory,authority,master,registry:test.registry,lock:async()=>async()=>{}})
    bumpEpoch(file,tx=>claimLocalProfileLedgerStartup(tx,authority,secret))
    const db=openDb(file)
    try{
      applySteps(db,loadSteps(defaultMigrationsDir()))
      const activation=await cutover.initialize(db,()=>{})
      expect(activation.settlementIds).toContain(original.identity)
      const hash=bytes(original.file)
      const reply=await (await test.request('/v1/local-task-center?view=tasks')).json()
      expect(reply.data.items[0]).toMatchObject({task_id:original.task_id,task:{controls:{revision:0,paused_at:null,deleted_at:null}}})
      expect(reply.data.items[0].filing).toBeUndefined()
      expect(test.serve).not.toHaveBeenCalled()
      expect(bytes(original.file)).toBe(hash)
    }finally{db.raw.close();await cutover.release()}
  }finally{await test.plugin.dispose();rmSync(directory,{recursive:true,force:true})}
})

it('cold V2 reads verify published profile authority without attaching any source or writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-v2-cold-center-'))
  const workspaces = [{ id: 'alpha', path: join(directory, 'alpha'), sessionIds: ['A'] }, { id: 'beta', path: join(directory, 'beta'), sessionIds: ['B'] }]
  const test = await hostFixture(directory, workspaces)
  const authority = localProfileAuthority(test.profileDir, human), secret = deriveLedgerSecret(master, authority.identity)
  const file = join(directory, localProfileLedgerName(authority))
  const cutover = await prepareProfileCutover({ directory, authority, master, registry: test.registry, lock: async () => async () => {} })
  try {
    bumpEpoch(file, tx => claimLocalProfileLedgerStartup(tx, authority, secret))
    const db = openDb(file)
    const refs: { identity: string; task_id: string; run_id: string; decisionId: string }[] = []
    try {
      applySteps(db, loadSteps(defaultMigrationsDir()))
      const staging = await (await test.request()).json()
      expect(staging.data.unavailable_ledgers).toBe(1)
      expect(staging.data.legacy_archive_available).toBe(false)
      expect(staging.data.engine_message).toContain('尚未完成签名切换')
      await cutover.initialize(db, () => {})
      let unboundPublication: unknown
      try { catalog(db) } catch (error) { unboundPublication = error }
      expect(unboundPublication).toMatchObject({ code: 'SERVICE_UNAVAILABLE', details: { cause: 'profile workflow version requires bound workflow' } })
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM workflow_versions').get()?.n).toBe(0)
      const definitions = new WorkflowCatalog('S6', db)
      for (const workspace of workspaces) {
        const sessionId = workspace.sessionIds[0]!, identity = ledgerIdentity(workspace, sessionId, human)
        const workflowId = 'cold-history-' + workspace.id
        const published = withTx(db, tx => {
          registerLocalExecutionSource(tx, { identity, workspaceId: workspace.id, workspacePath: workspace.path, sessionId })
          return publishExample(tx, workflowId, workspace.id, identity)
        })
        definitions.adopt(published.definition, published.definition_hash)
        const run = createRun(db, definitions, { taskTitle: workspace.id, workflowId, workflowVersion: published.version, localSourceScope: identity, now })
        db.raw.prepare("UPDATE node_runs SET side_effect_policy='irreversible' WHERE node_run_id=?").run(run.nodes[0]!.node_run_id)
        const decisionId = 'profile-recovery-' + workspace.id, nodeId = run.nodes.find(node => node.node_type === 'agent')!.node_run_id
        const signingKey = workspace.id === 'alpha' ? secret : deriveLedgerSecret(master, identity)
        openRecovery(db, nodeId, decisionId, signingKey, now)
        recordStop(db, nodeId, signingKey)
        refs.push({ identity, task_id: run.task_id, run_id: run.run_id, decisionId })
      }
    } finally { db.raw.close() }
    const before = bytes(file)
    const all = await (await test.request()).json()
    expect(all.data.total).toBe(2)
    expect(all.data).toMatchObject({ engine_state: 'blocked', management_available: false, legacy_archive_available: true })
    expect(all.data.unavailable_ledgers).toBe(0)
    expect(all.data.items.map((row: { origin: { ledger_id: string } }) => row.origin.ledger_id).sort()).toEqual(refs.map(ref => profileSourceKey(authority, ref.identity)).sort())
    const approvals = await (await test.request('/v1/local-task-center?view=decisions')).json()
    expect(approvals.data.decisions).toHaveLength(2)
    const review = await (await test.request('/v1/local-task-center?view=effects&workspace=alpha')).json()
    expect(review.data.effects).toMatchObject([{run_id: refs[0]!.run_id, origin: {ledger_id:profileSourceKey(authority, refs[0]!.identity)}}])
    const verified = approvals.data.decisions.find((row: { decision_id: string }) => row.decision_id === refs[0]!.decisionId)
    const deniedStop = approvals.data.decisions.find((row: { decision_id: string }) => row.decision_id === refs[1]!.decisionId)
    expect(verified).toMatchObject({ run_id: refs[0]!.run_id, host_stop_confirmed: true })
    expect(deniedStop.run_id).toBe(refs[1]!.run_id)
    expect(deniedStop.host_stop_confirmed).toBeUndefined()
    expect((await test.request('/v1/decisions/get?decision_id=' + refs[1]!.decisionId, { ledgerId: verified.origin.ledger_id })).status).toBe(403)
    expect((await test.request('/v1/tasks/get?task_id=' + refs[1]!.task_id, { ledgerId: profileSourceKey(authority, refs[0]!.identity) })).status).toBe(403)
    expect((await test.request('/v1/local-task-center/legacy-archive')).status).toBe(200)
    expect(bytes(file)).toBe(before)

    const setup = openDb(file)
    const alpha = workspaces[0]!
    const sibling = ledgerIdentity(alpha, 'another', human)
    alpha.sessionIds.push('another')
    try {
      withTx(setup, tx => registerLocalExecutionSource(tx, {
        identity: sibling, workspaceId: alpha.id, workspacePath: alpha.path, sessionId: 'another',
      }))
      addPrivateFlow(setup, '任务流程', refs[0]!.identity)
    } finally { setup.raw.close() }
    const proof = bytes(file)
    const library = await (await test.request('/v1/local-workflows')).json()
    expect(library.data.counts).toEqual({ reusable: 2, task_local: 1 })
    expect(library.data.items.map((item: {name: string}) => item.name).sort()).toEqual(['alpha', 'beta'])
    const mine = await (await test.request('/v1/local-workflows?scope=task_local')).json()
    const pinned = profileSourceKey(authority, refs[0]!.identity)
    expect(mine.data.items).toMatchObject([{ workflow_id: 'task-flow', origin: { ledger_id: pinned } }])
    const detailPath = '/v1/workflows/get?workflow_id=task-flow'
    const detail = await (await test.request(detailPath, { ledgerId: pinned })).json()
    expect(detail.data.draft.definition.name).toBe('任务流程')
    const other = profileSourceKey(authority, refs[1]!.identity)
    expect((await test.request(detailPath, { ledgerId: other })).ok).toBe(false)
    const trace = '/v1/run-trace?run_id=' + refs[0]!.run_id
    expect(await (await test.request(trace,{ ledgerId:pinned })).json()).toMatchObject({ok:true,data:{task_id:refs[0]!.task_id}})
    expect((await test.request(trace, {ledgerId:other})).ok).toBe(false)
    const runs = '/v1/runs?workflow_id=cold-history-alpha'
    expect((await (await test.request(runs, { ledgerId: pinned })).json()).data.items).toMatchObject([{ run_id: refs[0]!.run_id }])
    expect((await test.request(runs, { ledgerId: other })).ok).toBe(false)
    expect((await test.request('/v1/runs?workflow_id=', { ledgerId: pinned })).ok).toBe(false)
    const siblingKey = profileSourceKey(authority, sibling)
    expect((await test.request(detailPath, { ledgerId: siblingKey })).ok).toBe(false)
    expect((await test.request('/v1/workflows/get?workflow_id=cold-history-alpha', { ledgerId: siblingKey })).ok).toBe(true)
    expect((await (await test.request(runs, { ledgerId: siblingKey })).json()).data.items).toEqual([])
    expect(bytes(file)).toBe(proof)
    test.setCredential({ kind: 'grant', payload: 'b'.repeat(64) })
    expect((await test.request('/v1/local-workflows')).status).toBe(403)
    const denied = await test.request()
    expect(denied.status).toBe(403)
    expect(await denied.text()).toContain('签名不一致')
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await cutover.release(); await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('execution dependencies may arrive and leave while one global route stays available', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-center-lifecycle-'))
  const workspaces = [{ id: 'alpha', path: directory, sessionIds: ['A'] }]
  const test = await hostFixture(directory, workspaces, false)
  const agent = { session: { id: 'A', header: { cwd: directory } }, model: { current: () => ({ provider: 'fixture', model: 'model' }) } }
  const resolveAgent = vi.fn(async () => ({ agent })), close = vi.fn(async () => {})
  test.serve.mockImplementation(async () => ({ endpoint: 'http://127.0.0.1:55555', close }) as unknown as Awaited<ReturnType<typeof serveDshOrchestra>>)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data: { ok: true } })))
  const route = test.connection.handler
  const activate = () => test.ctx.plugin(host => {
    host.provide('agents', { get: () => agent })
    host.provide('llm', {})
    host.provide('tools', {})
    host.provide('sessionController', { resolveAgent, modelCatalog: async () => ({ groups: [] }) })
  })
  let execution = activate()
  try {
    await execution.await()
    await expect.poll(async () => (await test.request('/health', { scope: 'source', source: { workspaceId: 'alpha', sessionId: 'A' } })).status).toBe(200)
    expect(test.serve).toHaveBeenCalledTimes(1)
    await execution.dispose()
    expect(close).toHaveBeenCalledTimes(1)
    expect(test.connection.handler).toBe(route)
    expect((await test.request()).status).toBe(200)
    expect(await (await test.request('/health')).json()).toMatchObject({ data: { engine_state: 'blocked', management_available: false } })
    expect((await test.request('/v1/runs/stop', { scope: 'source', source: { workspaceId: 'alpha', sessionId: 'A' }, method: 'POST' })).status).toBe(503)
    expect(resolveAgent).toHaveBeenCalledTimes(1)
    execution = activate()
    await execution.await()
    await expect.poll(async () => (await test.request('/health', { scope: 'source', source: { workspaceId: 'alpha', sessionId: 'A' } })).status).toBe(200)
    expect(test.serve).toHaveBeenCalledTimes(2)
    expect(test.connection.registrations).toBe(1)
    expect(test.connection.removals).toBe(0)
  } finally { await execution.dispose(); await test.plugin.dispose(); vi.unstubAllGlobals(); rmSync(directory, { recursive: true, force: true }) }
  expect(test.connection.removals).toBe(1)
})

it('an in-flight read cannot publish a snapshot after its authenticated read scope is disposed', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-center-read-revoked-'))
  const test = await hostFixture(directory, [])
  let release!: (credential: { kind: 'grant'; payload: string }) => void
  test.updateCredential.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
  try {
    const pending = test.request()
    await test.plugin.dispose()
    release({ kind: 'grant', payload: master })
    const response = await pending
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '任务中心读取已取消' } })
    expect(test.connection.handler).toBeUndefined()
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it.each(['desktop', 'web'])('rediscovers old tasks only in the launched %s home across reloads with identical source credentials', async profileName => {
  const root = mkdtempSync(join(tmpdir(), 'orch-home-isolation-'))
  const workspace = {id:'shared', path:join(root,'workspace'), sessionIds:['shared-session']}
  const homes = [join(root,'production'),join(root,'isolated')]
  const ledgers = homes.map(home => {
    const directory = join(home,'orchestra','personal')
    mkdirSync(directory,{recursive:true})
    return seedLegacy(directory,workspace,'shared-session')
  })
  vi.stubEnv('DSH_HOME', homes[0]!)
  try {
    for (const index of [1,0,1]) {
      const test = await hostFixture(root,[workspace],profileName === 'desktop',homes[index],profileName)
      try {
        const result = await (await test.request()).json()
        expect(result.data.items.map((row: {task_id:string}) => row.task_id)).toEqual([ledgers[index]!.task_id])
        expect(result.data.unavailable_ledgers).toBe(0)
        expect(test.serve).not.toHaveBeenCalled()
      } finally { await test.plugin.dispose() }
    }
  } finally { vi.unstubAllEnvs(); rmSync(root,{recursive:true,force:true}) }
})

it('lists outstanding effects across authorized legacy sources without opening a writer and binds pagination to that view', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orch-cold-effects-'))
  const workspaces = ['alpha','beta'].map(id=>({id,path:join(directory,id),sessionIds:[id]}))
  const ledgers = workspaces.map(w=>seedLegacy(directory,w,w.id))
  for (const ledger of ledgers) {
    const db=openDb(ledger.file)
    try { db.raw.prepare("UPDATE node_runs SET status='indeterminate_side_effect',side_effect_policy='irreversible' WHERE node_run_id=?").run(ledger.nodes[0]!.node_run_id) }
    finally { db.raw.close() }
  }
  const test=await hostFixture(directory, workspaces)
  try {
    const first=await (await test.request('/v1/local-task-center?view=effects&limit=1')).json()
    expect(first.data.effects).toHaveLength(1)
    expect(first.data.items).toEqual([])
    const next=encodeURIComponent(first.data.next_cursor)
    const second=await (await test.request('/v1/local-task-center?view=effects&limit=1&cursor='+next)).json()
    expect([...first.data.effects,...second.data.effects].map(row=>row.run_id).sort()).toEqual(ledgers.map(ledger=>ledger.run_id).sort())
    const wrongList=await (await test.request('/v1/local-task-center?view=tasks&limit=1&cursor='+next)).json()
    expect(wrongList.error.code).toBe('CURSOR_FILTER_MISMATCH')
    workspaces.splice(1,1)
    const remaining=await (await test.request('/v1/local-task-center?view=effects')).json()
    expect(remaining.data.effects).toMatchObject([{origin:{workspace_id:'alpha'},run_id:ledgers[0]!.run_id}])
    expect(remaining.data.unavailable_ledgers).toBe(1)
    expect(test.serve).not.toHaveBeenCalled()
  } finally { await test.plugin.dispose(); rmSync(directory,{recursive:true,force:true}) }
})
