import { authorizeLocalProfileHttp } from '../../src/service/local-profile-http.ts'
import { createCollaborationHost } from '../../src/service/collaboration.ts'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { serveDshOrchestra } from '../../src/index.ts'
import { defaultRole, effectiveRole, type FixedRole } from '../../src/core/fixed-role.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { canonicalJson, sha256Hex } from '../../src/core/canonical.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { appendEvent } from '../../src/infra/db/ledger.ts'
import { startAutoRoleSuggestions } from '../../src/service/fixed-role-auto-suggestions.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { makeTx, openDb, withTx, type Tx } from '../../src/infra/sqlite/driver.ts'
import { prepareProfileCutover } from '../../src/service/engine-v2-cutover.ts'
import { generateRoleSuggestion } from '../../src/service/fixed-role-suggestions.ts'
import { assertRolesAcceptNewRun, liveRoleScope, mutateRole, pinRoles, proposeRole, resolveRole, roleCandidates, roleDirectory, roleMutation, roleWorkload, roleEditScope, roleProjectKey } from '../../src/service/fixed-roles.ts'
import { installLocalDshHost, localDshHostConfig } from '../../src/service/local-dsh-host.ts'
import { claimLocalProfileLedgerStartup, localProfileAuthority, localProfileLedgerName } from '../../src/service/local-profile-authority.ts'
import { profileSourceKey, profilePublicOrigin, profileReadSources } from '../../src/service/local-profile-reads.ts'
import { bindLocalPlanSource, bindLocalTaskSource, registerLocalExecutionSource } from '../../src/service/local-task-authority.ts'
import { deriveLedgerSecret, ledgerIdentity } from '../../src/service/local-task-ownership.ts'

const now = '2026-12-01T08:00:00.000Z'
const master = 'e'.repeat(64)
const operator = 'local-dsh:' + userInfo().username
const roleDefinition: FixedRole = { ...defaultRole, name: '审阅员', brief: '按任务核验来源' }

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'orchestra-roles-'))
  const authority = localProfileAuthority(join(directory, 'profile'), operator)
  const secret = deriveLedgerSecret(master, authority.identity)
  const file = join(directory, localProfileLedgerName(authority))
  const workspaces = ['alpha', 'beta'].map(id => ({ id, path: join(directory, id), sessionIds: [id + '-session'] }))
  const [alpha, beta] = workspaces.map(w => ledgerIdentity(w, w.sessionIds[0]!, operator)) as [string, string]
  const projects = workspaces.map(w => roleProjectKey(w.id, w.path))
  const registry = { list: () => workspaces, get: (id: string) => workspaces.find(w => w.id === id), archivedSessionIds: [] }
  const cutover = await prepareProfileCutover({ directory, authority, master, registry, lock: async () => async () => { } })
  bumpEpoch(file, tx => claimLocalProfileLedgerStartup(tx, authority, secret))
  const db = openDb(file)
  applySteps(db, loadSteps(defaultMigrationsDir()))
  await cutover.initialize(db, () => { })
  withTx(db, tx => {
    for (const w of workspaces) registerLocalExecutionSource(tx, {
      workspaceId: w.id, workspacePath: w.path,
      sessionId: w.sessionIds[0]!, identity: ledgerIdentity(w, w.sessionIds[0]!, operator)
    })
  })
  const view = () => {
    const tx = makeTx(db.raw)
    const sources = [...profileReadSources({ tx, as_of_seq: 0 }, authority, registry).values()]
    return roleDirectory(tx, new Map(sources.map(s => [s.origin.identity, profilePublicOrigin(authority, s.origin, s.state)])), workspaces)
  }
  const change = (action: Parameters<typeof mutateRole>[1]) => withTx(db, tx =>
    mutateRole(tx, action.action==='save'?{edit_scope:roleEditScope(workspaces.map(w=>roleProjectKey(w.id,w.path))),...action}:action, new Set(workspaces.map(w => roleProjectKey(w.id, w.path))),
      new Set([...profileReadSources({ tx, as_of_seq: 0 }, authority, registry).values()].map(s => s.origin.identity))))
  return {
    directory, authority, file, db, registry, workspaces, alpha, beta, projects, view, change,
    async close() { db.raw.close(); await cutover.release(); rmSync(directory, { recursive: true, force: true }) }
  }
}

it('removes a role from new assignments and old unstarted drafts while retaining running bindings and contributions',async()=>{
  const f=await setup(),id=uuidv7(),node='review'
  try{
    f.change({action:'save',role_id:id,base:0,definition:{...roleDefinition,tools:['bili_hot'],projects:f.projects}})
    const tx=makeTx(f.db.raw)
    const steps=pinRoles(tx,f.alpha,[{node_id:node,fixed_role_id:id,fixed_role_version:1}] as
      {node_id:string;fixed_role_id:string;fixed_role_version:number;role_binding?:import('../../src/core/fixed-role.ts').RoleBinding}[],[{id:node,type:'agent'}])
    const binding=steps[0]!.role_binding!
    withTx(f.db,t=>originalTask(t,f.alpha,'existing',[{node,role:id,status:'done',reported:true,assessment:'passed'}]))
    expect(roleCandidates(tx,f.alpha)).toMatchObject([{role_id:id,version:1}])
    expect(()=>withTx(f.db,t=>mutateRole(t,{action:'set-enabled',role_id:id,base:1,enabled:false},
      new Set(),new Set()))).toThrow('角色不可见')
    expect(f.change({action:'set-enabled',role_id:id,base:1,enabled:false})).toBe(2)
    expect(roleCandidates(tx,f.alpha)).toEqual([])
    expect(()=>assertRolesAcceptNewRun(tx,steps)).toThrow('重新准备任务')
    expect(liveRoleScope(tx,resolveRole(tx,binding,f.alpha))?.tools).toEqual(['bili_hot'])
    expect(f.change({action:'set-enabled',role_id:id,base:2,enabled:true})).toBe(3)
    expect(()=>assertRolesAcceptNewRun(tx,steps)).not.toThrow()
    expect(f.change({action:'delete',role_id:id,base:3})).toBe(4)
    expect(f.change({action:'delete',role_id:id,base:3})).toBe(4)
    expect(f.view().roles).toEqual([])
    expect(roleCandidates(tx,f.alpha)).toEqual([])
    expect(()=>assertRolesAcceptNewRun(tx,steps)).toThrow('重新准备任务')
    expect(()=>f.change({action:'set-enabled',role_id:id,base:4,enabled:true})).toThrow('已删除')
    expect(()=>f.change({action:'save',role_id:id,base:4,definition:roleDefinition})).toThrow('已删除')
    expect(resolveRole(tx,binding,f.alpha)).toMatchObject({name:'审阅员',version:1,tools:['bili_hot']})
    expect(tx.get('SELECT role_id,role_version FROM fixed_role_contributions')).toEqual({role_id:id,role_version:1})
    expect(tx.all("SELECT type FROM events WHERE type IN ('role.deleted','role.status_changed') ORDER BY seq").map(row=>row.type))
      .toEqual(['role.status_changed','role.status_changed','role.deleted'])
  }finally{await f.close()}
})

type Step = { node: string; role: string; status: string; reported?: boolean; roleVersion?: number; assessment?: 'passed' | 'failed' }
function originalTask(tx: Tx, scope: string, id: string, steps: Step[], status = 'succeeded') {
  const run = id + '-run', plan = id + '-plan', operation = id + '-op'
  tx.run('INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?)', [id, id, status, now, now])
  bindLocalTaskSource(tx, id, scope)
  tx.run('INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES(?,?,?,?,?)', [run, id, status, now, now])
  tx.run('UPDATE tasks SET current_run_id=? WHERE task_id=?', [run, id])
  const proposal = { steps: steps.map(s => ({ node_id: s.node, role_binding: { role_id: s.role } })) }
  tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at,owner_task_id)
    VALUES(?,?,'{}',?,'{}','hash',?,?,?)`, [plan, operator, JSON.stringify(proposal), operation, now, id])
  bindLocalPlanSource(tx, plan, scope)
  tx.run('INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES(?,?,?,?)', [operation, id, run, now])
  for (const [i, step] of steps.entries()) {
    const node = run + '-' + step.node
    tx.run(`INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,created_at,updated_at)
      VALUES(?,?,?,?,'agent',?,?,?)`, [node, run, step.node, i + 1, step.status, now, now])
    if (step.reported) tx.run('INSERT INTO fixed_role_contributions(node_run_id,attempt,role_id,role_version,receipt_id) VALUES(?,1,?,?,?)',
      [node, step.role, step.roleVersion ?? 1, uuidv7()])
    if (step.assessment) tx.run(`INSERT INTO run_acceptance_results(result_id,run_id,plan_id,content_hash,rule_version,
      deliverable_key,kind,outcome,evidence_json,evaluated_at) VALUES(?,?,?,'hash','rule',?,'artifact',?,?,?)`,
      [uuidv7(), run, plan, step.node + '|原件', step.assessment, JSON.stringify({ evidence: { node_run_id: node } }), now])
  }
}

it('opens the signed global directory through the host without any session selection or execution service', async () => {
  const f = await setup()
  const ctx = new Context()
  let handler: ((request: Request) => Promise<Response>) | undefined
  let credential = master
  const serve = vi.fn(async () => { throw new Error('a global read attempted to start an executor') })
  ctx.provide('connection', { fetch: { register(r: { fetch: typeof handler }) { handler = r.fetch } } })
  ctx.provide('workspaceRegistry', f.registry)
  ctx.provide('profileContext', { name: 'desktop', dir: f.authority.profilePath })
  ctx.provide('credentials', { modifyRecord: async () => ({ kind: 'grant', payload: credential }) })
  const plugin = ctx.plugin(host => installLocalDshHost(host,
    localDshHostConfig.parse({ local: { enabled: true, dataDirectory: f.directory } }).local, serve, true))
  try {
    await plugin.await()
    await expect.poll(() => typeof handler).toBe('function')
    const request = (extra: Record<string, string> = {}, headers: Record<string, string> = {}) => {
      const q = new URLSearchParams({ scope: 'task-center', path: '/v1/local-roles', ...extra })
      return handler!(new Request('http://dsh.internal/api/orchestra.request?' + q,
        { headers: { host: 'localhost', 'x-orchestra-request': '1', ...headers } }))
    }
    expect(await (await request()).json()).toMatchObject({ ok: true, data: { roles: [], proposals: [] } })
    const role_id = uuidv7()
    f.change({ action: 'save', role_id, base: 0, definition: roleDefinition })
    const digest = () => createHash('sha256').update(readFileSync(f.file)).digest('hex')
    const before = digest()
    expect(await (await request()).json()).toMatchObject({ data: { roles: [{ id: role_id, version: 1, completed: 0, grade: 'R' }] } })
    expect((await request({ workspaceId: 'alpha', sessionId: 'alpha-session' })).status).toBe(403)
    expect((await request({ ledgerId: f.alpha })).status).toBe(403)
    expect((await request({}, { 'x-orchestra-request': '0' })).status).toBe(403)
    expect((await request({}, { host: 'remote.invalid' })).status).toBe(403)
    credential = 'c'.repeat(64)
    expect((await request()).status).toBe(403)
    expect(digest()).toBe(before)
    expect(serve).not.toHaveBeenCalled()
  } finally {
    await plugin.dispose()
    await f.close()
  }
})

it('counts a role once per accepted task and recomputes the grade, load and task links against current authority', async () => {
  const f = await setup()
  try {
    const role = uuidv7(), other = uuidv7()
    f.change({ action: 'save', role_id: role, base: 0, definition: roleDefinition })
    f.change({ action: 'save', role_id: other, base: 0, definition: { ...roleDefinition, name: '复核员' } })
    const accepted = (node: string): Step => ({ node, role, status: 'done', reported: true, assessment: 'passed' })
    withTx(f.db, tx => {
      for (let i = 0; i < 4; i++) originalTask(tx, f.alpha, 'alpha-' + i, [accepted('read'), accepted('verify')])
      originalTask(tx, f.beta, 'beta-private', [accepted('verify')])
      originalTask(tx, f.alpha, 'incomplete', [accepted('read'), { ...accepted('verify'), assessment: 'failed' }])
      originalTask(tx, f.alpha, 'other-evidence', [{ ...accepted('read'), assessment: undefined }, { ...accepted('verify'), role: other }])
      originalTask(tx, f.alpha, 'active', [{ node: 'at-desk', role, status: 'started' }, { node: 'queued', role, status: 'queued' }], 'running')
    })
    const all = f.view().roles.find(r => r.id === role)!
    expect(all).toMatchObject({ completed: 5, grade: 'SR', active: 1, queued: 1 })
    expect(all.tasks.filter(t => t.task_id === 'alpha-0')).toHaveLength(1)
    expect(all.tasks.find(t => t.task_id === 'other-evidence')?.accepted).toBe(0)
    expect(all.tasks.find(t => t.task_id === 'beta-private')?.origin).toMatchObject({ workspace_id: 'beta', session_id: 'beta-session' })
    f.workspaces.pop()
    const restricted = f.view()
    expect(restricted.roles.find(r => r.id === role)).toMatchObject({ completed: 4, grade: 'R', active: 1, queued: 1 })
    expect(JSON.stringify(restricted)).not.toContain('beta-private')
  } finally { await f.close() }
})

it('counts each attributable first-reviewed step once in its actual 30-day window and visible origins', async () => {
  const f = await setup()
  const at = Date.parse(now), day = 86_400_000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at)
  try {
    const role = uuidv7()
    f.change({ action: 'save', role_id: role, base: 0, definition: roleDefinition })
    withTx(f.db, tx => {
      function reviewed(id: string, firstAt: number | null, outcome: 'passed' | 'failed' = 'passed', scope = f.alpha, attributable = true) {
        originalTask(tx, scope, id, [{ node: 'check', role, status: 'done', reported: true, assessment: 'passed' }])
        const run = id + '-run'
        const evidence = { node_run_id: run + '-check' }
        const digest = sha256Hex(canonicalJson(evidence))
        const latest = new Date(Math.max(at, firstAt ?? at)).toISOString()
        const history = firstAt === null ? [] : [
          { outcome, evaluated_at: new Date(firstAt).toISOString(), evidence_digest: attributable ? digest : 'changed' },
          { outcome: 'passed', evaluated_at: latest, evidence_digest: digest },
        ]
        tx.run('UPDATE run_acceptance_results SET evidence_json=?,evaluated_at=? WHERE run_id=?',
          [JSON.stringify({ evidence, history }), latest, run])
      }
      reviewed('boundary', at - 30 * day)
      // A second deliverable and re-evaluations on this step still produce only one sample.
      tx.run(`INSERT INTO run_acceptance_results(result_id,run_id,plan_id,content_hash,rule_version,
        deliverable_key,kind,outcome,evidence_json,evaluated_at)
        SELECT ?,run_id,plan_id,content_hash,rule_version,'another',kind,outcome,evidence_json,evaluated_at
        FROM run_acceptance_results WHERE run_id='boundary-run'`, [uuidv7()])
      reviewed('old-rechecked-today', at - 30 * day - 1)
      reviewed('first-failed-later-passed', at - day, 'failed')
      reviewed('new-unattributable', at, 'passed', f.alpha, false)
      reviewed('recent-legacy', null)
      reviewed('future-dated', at + day)
      reviewed('private', at, 'passed', f.beta)
    })
    expect(f.view().roles[0]?.first_review_30d).toEqual({ passed: 2, reviewed: 3, unknown: 2 })
    f.workspaces.pop()
    expect(f.view().roles[0]?.first_review_30d).toEqual({ passed: 1, reviewed: 2, unknown: 2 })
  } finally { clock.mockRestore(); await f.close() }
})

it('preserves hidden project overrides, blocks unavailable evidence and compares individual fields during adoption and undo', async () => {
  const f = await setup()
  try {
    const id = uuidv7(), [projectA, projectB] = f.projects as [string, string]
    const original = { ...roleDefinition, overrides: { [projectB]: { instructions: '仅乙项目可见的工作规范' } } }
    f.change({ action: 'save', role_id: id, base: 0, definition: original })
    withTx(f.db, tx => {
      originalTask(tx, f.alpha, 'source-a', [])
      originalTask(tx, f.beta, 'private-evidence', [])
    })
    const proposed = { ...original, instructions: '核对已批准的版本', template: { ...original.template, expression: '先列证据' } }
    const suggestion = { definition: proposed, reasons: { instructions: '甲任务的版本勘误', 'template.expression': '甲任务的交付评审' } }
    const propose = (scope: string, task: string) => withTx(f.db, tx => proposeRole(tx, scope, task, id, 1, suggestion))
    const proposal = propose(f.alpha, 'source-a'), privateProposal = propose(f.beta, 'private-evidence')
    expect(() => propose(f.alpha, 'private-evidence')).toThrow()
    f.workspaces.pop()
    const visible = f.view()
    expect(visible.roles[0]?.definition.overrides).toEqual({})
    expect(visible.proposals.map(p => p.proposal_id)).toEqual([proposal])
    expect(() => f.change({ action: 'accept', proposal_id: privateProposal, fields: ['instructions'] })).toThrow()
    const editable = visible.roles[0]!.definition
    f.change({ action: 'save', role_id: id, base: 1, definition: { ...editable, tags: ['新标签'] } })
    const fields = ['instructions', 'template.expression']
    expect(f.change({ action: 'accept', proposal_id: proposal, fields })).toBe(3)
    expect(f.change({ action: 'accept', proposal_id: proposal, fields })).toBe(3)
    const adopted = f.view().roles[0]!.definition
    expect(adopted).toMatchObject({ tags: ['新标签'], instructions: proposed.instructions, template: { expression: '先列证据' } })
    f.change({ action: 'save', role_id: id, base: 3, definition: { ...adopted, instructions: '使用者后续修改', projects: [projectA] } })
    expect(() => f.change({ action: 'undo', proposal_id: proposal, fields })).toThrow()
    expect(f.view().roles[0]?.definition.template.expression).toBe('先列证据')
    expect(f.change({ action: 'undo', proposal_id: proposal, fields: ['template.expression'] })).toBe(5)
    const stored = JSON.parse(String(f.db.raw.prepare('SELECT definition FROM fixed_role_versions WHERE role_id=? AND version=5').get(id)?.definition))
    expect(stored.overrides[projectB]).toEqual(original.overrides[projectB])
    expect(stored.instructions).toBe('使用者后续修改')
  } finally { await f.close() }
})

it('paginates only visible suggestions and does not reload each role per proposal', async () => {
  const f = await setup()
  try {
    const old = uuidv7()
    f.change({ action:'save', role_id:old, base:0, definition:roleDefinition })
    const ids = withTx(f.db, tx => {
      originalTask(tx, f.alpha, 'reviewed', [{ node:'check', role:old, status:'done', reported:true, assessment:'passed' }])
      return Array.from({length:22}, (_, i) => {
        const proposal = proposeRole(tx, f.alpha, 'reviewed', null, 0, {
          definition: { ...roleDefinition, name:'审阅员 ' + i }, reasons: { name:'名称', brief:'简介' },
        })
        tx.run('UPDATE fixed_role_proposals SET created_at=? WHERE proposal_id=?',[new Date(Date.parse(now)+i*1000).toISOString(),proposal])
        return proposal
      })
    })
    const removed = ids.at(-1)!
    f.change({ action:'accept', proposal_id:removed, fields:['name','brief'] })
    f.change({ action:'delete', role_id:removed, base:1 })
    const tx = makeTx(f.db.raw)
    const sources = [...profileReadSources({tx,as_of_seq:0}, f.authority, f.registry).values()]
    const origins = new Map(sources.map(s => [s.origin.identity, profilePublicOrigin(f.authority, s.origin, s.state)]))
    const get = vi.spyOn(tx, 'get')
    const page = (offset:number) => roleDirectory(tx, origins, f.workspaces, true, 'new', offset)
    const first = page(0), last = page(20)
    const history=(offset:number)=>roleDirectory(tx,origins,f.workspaces,true,undefined,offset,{history:'proposals'})
    expect(history(0).proposals).toEqual(first.proposals)
    expect(history(20).proposals).toEqual(last.proposals)
    expect(roleDirectory(tx,new Map(),f.workspaces,true,undefined,0,{history:'proposals'}).proposals).toEqual([])
    expect(first.proposal_next).toBe(20)
    expect(first.proposals.map(p=>p.proposal_id)).toEqual(ids.slice(1,21).reverse())
    expect(last.proposals.map(p=>p.proposal_id)).toEqual([ids[0]])
    expect(last.proposal_next).toBeNull()
    expect(get.mock.calls.filter(([sql]) => String(sql).includes('FROM fixed_roles r JOIN fixed_role_versions'))).toHaveLength(0)
  } finally { await f.close() }
})

it('withdraws historical proposals when the original role is wholly outside the remaining projects', async () => {
  const f = await setup()
  try {
    const id = uuidv7(), [a, b] = f.projects as [string, string]
    const definition = { ...roleDefinition, projects: [a, b] }
    f.change({ action: 'save', role_id: id, base: 0, definition })
    withTx(f.db, tx => originalTask(tx, f.alpha, 'visible-evidence', [{ node: 'verify', role: id, status: 'done', reported: true, assessment: 'passed' }]))
    const proposal = withTx(f.db, tx => proposeRole(tx, f.alpha, 'visible-evidence', id, 1, {
      definition: { ...definition, instructions: '按原角色工作规范复核' }, reasons: { instructions: '交付记录指出流程缺口' },
    }))
    f.change({ action: 'save', role_id: id, base: 1, definition: { ...definition, projects: [b] } })
    f.workspaces.pop()
    const visible = f.view()
    expect(visible.roles).toEqual([])
    expect(visible.proposals).toEqual([])
    expect(() => f.change({ action: 'dismiss', proposal_id: proposal, fields: ['instructions'] })).toThrow()
    expect(f.db.raw.prepare('SELECT changes FROM fixed_role_proposals WHERE proposal_id=?').get(proposal)?.changes).toContain('"state":"pending"')
  } finally { await f.close() }
})

it('retains dismissal for identical evidence and a still-applicable field after an unrelated version change', async () => {
  const f = await setup()
  try {
    const id = uuidv7()
    f.change({ action: 'save', role_id: id, base: 0, definition: roleDefinition })
    withTx(f.db, tx => originalTask(tx, f.alpha, 'verified', [{ node: 'read', role: id, status: 'done', reported: true, assessment: 'passed' }]))
    const info = (definition: FixedRole) => ({ definition: { ...definition, instructions: '按验收报告核对来源' }, reasons: { instructions: '首次审核的证据不齐' } })
    const first = withTx(f.db, tx => proposeRole(tx, f.alpha, 'verified', id, 1, info(roleDefinition)))
    f.change({ action: 'dismiss', proposal_id: first, fields: ['instructions'] })
    expect(withTx(f.db, tx => proposeRole(tx, f.alpha, 'verified', id, 1, info(roleDefinition)))).toBe(first)
    const renamed = { ...roleDefinition, name: '新的角色名称' }
    f.change({ action: 'save', role_id: id, base: 1, definition: renamed })
    expect(withTx(f.db, tx => proposeRole(tx, f.alpha, 'verified', id, 2, info(renamed)))).toBe(first)
    expect(f.view().proposals).toMatchObject([{ proposal_id: first, changes: [{ state: 'dismissed' }] }])

    const rephrased = info(renamed)
    rephrased.reasons.instructions = '首次审核指出来源证据有缺口'
    withTx(f.db, tx => proposeRole(tx, f.alpha, 'verified', id, 2, rephrased))
    const bundled = { definition: { ...rephrased.definition, tags: ['核验'] }, reasons: { ...rephrased.reasons, tags: '便于找到核验职责' } }
    withTx(f.db, tx => proposeRole(tx, f.alpha, 'verified', id, 2, bundled))
    const pending = f.view().proposals.flatMap(p => p.changes).filter(c => c.state === 'pending')
    expect(pending.map(c => c.field)).toEqual(['tags'])

    withTx(f.db, tx => originalTask(tx, f.alpha, 'new-evidence', [{ node: 'check', role: id, status: 'done', reported: true, assessment: 'passed' }]))
    withTx(f.db, tx => proposeRole(tx, f.alpha, 'new-evidence', id, 2, rephrased))
    expect(f.view().proposals.find(p => p.task_id === 'new-evidence')?.changes).toMatchObject([{ field: 'instructions', state: 'pending' }])
  } finally { await f.close() }
})

it('accepts an individual project template rule while its siblings continue to inherit later global edits', async () => {
  const f = await setup()
  try {
    const id = uuidv7(), project = f.projects[0]!
    f.change({ action: 'save', role_id: id, base: 0, definition: roleDefinition })
    withTx(f.db, tx => originalTask(tx, f.alpha, 'project-review', [
      { node: 'review', role: id, status: 'done', reported: true, assessment: 'passed' },
    ]))
    const propose = () => Promise.resolve({
      definition: { ...roleDefinition, template: { ...roleDefinition.template, max_results: 1, require_attachment: true } },
      reasons: { 'template.max_results': '每次只交一项结论', 'template.require_attachment': '附件需要可追溯' },
    })
    const request = { action: 'suggest', task_id: 'project-review', role_id: id, base: 1, project }
    const proposal = await generateRoleSuggestion(f.db, f.authority, f.registry, request, () => {}, propose, new AbortController().signal)
    f.change({ action: 'accept', proposal_id: proposal, fields: ['template.max_results'] })
    const row = f.view().roles.find(role => role.id === id)!
    expect(row.definition.overrides[project]!.template).toEqual({ max_results: 1 })
    const edited = { ...row.definition, template: { ...row.definition.template, max_results: 2, expression: '只报告实际核实的文件' } }
    f.change({ action: 'save', role_id: id, base: row.version, definition: edited })
    expect(effectiveRole(edited, project).template).toEqual({ max_results: 1, require_attachment: false, expression: edited.template.expression })
    f.change({ action: 'undo', proposal_id: proposal, fields: ['template.max_results'] })
    expect(effectiveRole(f.view().roles.find(role => role.id === id)!.definition, project).template).toEqual(edited.template)
    await expect(generateRoleSuggestion(f.db, f.authority, f.registry, { ...request, base: 4, project: f.projects[1] },
      () => {}, propose, new AbortController().signal)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  } finally { await f.close() }
})

it('sends only the authorized task to the suggestion model and rechecks its scope before persisting any fields', async () => {
  const f = await setup()
  try {
    const id = uuidv7(), betaProject = f.projects[1]!
    const original = { ...roleDefinition, overrides: { [betaProject]: { instructions: '另一个项目的专用工作规范' } } }
    f.change({ action: 'save', role_id: id, base: 0, definition: original })
    withTx(f.db, tx => {
      originalTask(tx, f.alpha, 'visible-task', [{ node: 'read', role: id, status: 'done', reported: true, assessment: 'passed' }])
      originalTask(tx, f.beta, 'hidden-task', [{ node: 'read', role: id, status: 'done', reported: true, assessment: 'passed' }])
    })
    const finish = vi.fn(async (evidence: Record<string, unknown>) => {
      expect(evidence.task).toBe('visible-task')
      expect(JSON.stringify(evidence)).not.toContain('hidden-task')
      expect(JSON.stringify(evidence)).not.toContain('另一个项目的专用工作规范')
      f.workspaces.shift()
      return { definition: { ...roleDefinition, instructions: '先核实测试凭据' }, reasons: { instructions: '该项验收缺乏前置核实' } }
    })
    const input = { action: 'suggest', task_id: 'visible-task', role_id: id, base: 1 }
    await expect(generateRoleSuggestion(f.db, f.authority, f.registry, input, () => { }, finish, new AbortController().signal)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(finish).toHaveBeenCalledTimes(1)
    expect(f.view().proposals).toEqual([])
  } finally { await f.close() }
})

it('creates and edits through the live DSH profile writer without a source, and fences writes if the owner proof changes', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orchestra-role-writer-'))
  const ctx = new Context()
  let handler: ((request: Request) => Promise<Response>) | undefined
  let credential = master
  const resolveAgent = vi.fn(async () => ({ error: 'no session selected' }))
  ctx.provide('connection', { fetch: { register(r: { fetch: typeof handler }) { handler = r.fetch } } })
  ctx.provide('workspaceRegistry', { list: () => [], get: () => undefined, archivedSessionIds: [] })
  ctx.provide('profileContext', { name: 'desktop', dir: join(directory, 'profile') })
  ctx.provide('credentials', { modifyRecord: async () => ({ kind: 'grant', payload: credential }) })
  ctx.provide('agents', { get: () => undefined })
  ctx.provide('llm', {})
  ctx.provide('tools', {})
  ctx.provide('sessionController', { resolveAgent, modelCatalog: async () => ({ groups: [] }) })
  const plugin = ctx.plugin(host => installLocalDshHost(host, localDshHostConfig.parse({ local: { enabled: true, dataDirectory: directory } }).local, serveDshOrchestra, true))
  try {
    await plugin.await()
    await expect.poll(() => typeof handler).toBe('function')
    const path = '/v1/local-roles'
    const write = (payload: unknown, scope = 'role-manager', extra: Record<string, string> = {}) => handler!(new Request(
      'http://dsh.internal/api/orchestra.request?' + new URLSearchParams({ scope, path, ...extra }), {
      method: 'POST', headers: { host: 'localhost', 'x-orchestra-request': '1', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }))
    const read = (location = path) => handler!(new Request('http://dsh.internal/api/orchestra.request?' + new URLSearchParams({ scope: 'task-center', path: location }), {
      headers: { host: 'localhost', 'x-orchestra-request': '1' },
    }))
    const role_id = uuidv7(), request = { action: 'save', role_id, base: 0, definition: roleDefinition }
    const saved = await write(request)
    expect(await saved.json()).toMatchObject({ ok: true, data: 1 })
    expect(await (await write(request)).json()).toMatchObject({ ok: true, data: 1 })
    expect((await write(request, 'task-manage')).status).toBe(403)
    expect((await write(request, 'role-manager', { sessionId: 'selected' })).status).toBe(403)
    const directoryScope=(await (await read(path+"?role="+role_id)).json() as {data:ReturnType<typeof roleDirectory>}).data.roles[0]!.edit_scope
    expect((await write({...request,base:1})).ok).toBe(false)
    const update = { ...request, edit_scope:directoryScope, base: 1, definition: { ...roleDefinition, instructions: '核验原件' } }
    expect(await (await write(update)).json()).toMatchObject({ ok: true, data: 2 })
    credential = 'c'.repeat(64)
    expect((await read()).status).toBe(403)
    expect((await write({ ...update, base: 2, definition: { ...roleDefinition, instructions: '越过撤回的凭据' } })).status).toBe(403)
    credential = master
    expect(await (await read()).json()).toMatchObject({ data: { roles: [{ compact: true, version: 2, definition: { instructions: '' } }] } })
    expect(await (await read(path + '?role=' + role_id)).json()).toMatchObject({ data: { roles: [{ compact: false, version: 2, definition: { instructions: '核验原件' } }] } })
    expect(resolveAgent).not.toHaveBeenCalled()
  } finally { await plugin.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

function terminalTask(tx: Tx, scope: string, id: string, steps: Step[]) {
  originalTask(tx,scope,id,steps)
  appendEvent(tx,{type:'run.terminal',runId:id+'-run',payload:{status:'succeeded'}})
}

it('only sends newly accepted contributions in the consented projects, once per task, role and pinned version across restarts', async () => {
  const f=await setup(),id=uuidv7(),other=uuidv7()
  const calls: Array<{task:unknown;version:number}> = []
  let outstanding=0,peak=0,resume: (()=>void)|undefined
  const hold=new Promise<void>(resolve=>{resume=resolve})
  const owner=vi.fn(async () => {})
  const launch=()=>startAutoRoleSuggestions(f.db,f.authority,f.registry,owner,(raw,signal,guard,version)=>
    generateRoleSuggestion(f.db,f.authority,f.registry,raw,()=>{},async evidence=>{
      calls.push({task:evidence.task,version}); peak=Math.max(peak,++outstanding)
      try {
        if(calls.length===1) await hold
        return {definition:{...roleDefinition,instructions:'核验任务 '+String(evidence.task)+' 的 v'+version+' 记录'},reasons:{instructions:'补充该任务的验收步骤'}}
      } finally {outstanding--}
    },signal,guard,version))
  let pump=launch()
  const step:Step={node:'read',role:id,status:'done',reported:true,assessment:'passed'}
  try {
    f.change({action:'save',role_id:id,base:0,definition:roleDefinition})
    f.change({action:'save',role_id:other,base:0,definition:roleDefinition})
    withTx(f.db,tx=>terminalTask(tx,f.alpha,'before-consent',[step]))
    expect(f.view().roles.every(role=>!role.auto_suggest)).toBe(true)
    const beta=f.workspaces.pop()!
    f.change({action:'auto-suggest',role_id:id,base:1,enabled:true})
    f.workspaces.push(beta)
    f.change({action:'save',role_id:id,base:1,definition:{...roleDefinition,brief:'更新适用的项目规范'}})
    withTx(f.db,tx=>{
      terminalTask(tx,f.alpha,'without-report',[{...step,reported:false}])
      terminalTask(tx,f.alpha,'failed-review',[{...step,assessment:'failed'}])
      terminalTask(tx,f.alpha,'other-role',[{...step,role:other}])
      terminalTask(tx,f.beta,'project-outside-consent',[step])
      terminalTask(tx,f.alpha,'two-versions',[step,{...step,node:'second'},{...step,node:'third',roleVersion:2}])
      terminalTask(tx,f.alpha,'next-approved',[step])
    })
    await expect.poll(()=>calls).toEqual([{task:'two-versions',version:1}])
    expect(f.db.raw.prepare('SELECT COUNT(*) n FROM fixed_role_auto_tasks').get()?.n).toBe(1)
    resume!()
    await expect.poll(()=>f.view().proposals.length).toBe(3)
    expect(calls).toEqual([{task:'two-versions',version:1},{task:'two-versions',version:2},{task:'next-approved',version:1}])
    expect(peak).toBe(1)
    expect(f.view().roles.find(r=>r.id===id)).toMatchObject({version:2,auto_suggest:true,definition:{instructions:roleDefinition.instructions}})
    expect(f.view().proposals.every(p=>p.project===f.projects[0]&&p.changes.every(c=>c.state==='pending'))).toBe(true)
    await pump.close();pump=launch()
    withTx(f.db,tx=>terminalTask(tx,f.alpha,'after-restart',[step]))
    await expect.poll(()=>f.view().proposals.length).toBe(4)
    expect(calls.at(-1)).toEqual({task:'after-restart',version:1})
    f.change({action:'auto-suggest',role_id:id,base:2,enabled:false})
    withTx(f.db,tx=>terminalTask(tx,f.alpha,'disabled-again',[step]))
    f.change({action:'auto-suggest',role_id:id,base:2,enabled:true})
    withTx(f.db,tx=>terminalTask(tx,f.alpha,'enabled-again',[step]))
    await expect.poll(()=>f.view().proposals.length).toBe(5)
    expect(calls.map(c=>c.task)).toEqual(['two-versions','two-versions','next-approved','after-restart','enabled-again'])
    expect(owner).toHaveBeenCalledTimes(5)
  } finally {resume!();await pump.close();await f.close()}
})

it.each(['consent','project','role','acceptance','shutdown'] as const)('discards an in-flight automatic suggestion when %s changes',async reason=>{
  const f=await setup(),id=uuidv7()
  let resolveModel:(()=>void)|undefined,signalSeen:AbortSignal|undefined
  const hold=new Promise<void>(resolve=>{resolveModel=resolve})
  const complete=vi.fn(async (_:unknown,signal:AbortSignal)=>{
    signalSeen=signal;await hold
    return {definition:{...roleDefinition,instructions:'不得落库的建议'},reasons:{instructions:'已失效'}}
  })
  const pump=startAutoRoleSuggestions(f.db,f.authority,f.registry,async()=>{},(raw,signal,guard,version)=>
    generateRoleSuggestion(f.db,f.authority,f.registry,raw,()=>{},complete,signal,guard,version))
  try {
    f.change({action:'save',role_id:id,base:0,definition:roleDefinition})
    f.change({action:'auto-suggest',role_id:id,base:1,enabled:true})
    withTx(f.db,tx=>terminalTask(tx,f.alpha,'changing',[{node:'read',role:id,status:'done',reported:true,assessment:'passed'}]))
    await expect.poll(()=>complete.mock.calls.length).toBe(1)
    switch(reason){
      case 'consent':
        f.change({action:'auto-suggest',role_id:id,base:1,enabled:false})
        f.change({action:'auto-suggest',role_id:id,base:1,enabled:true})
        break
      case 'project': f.workspaces.shift();break
      case 'role': f.change({action:'save',role_id:id,base:1,definition:{...roleDefinition,enabled:false}});break
      case 'acceptance': withTx(f.db,tx=>{tx.run("UPDATE run_acceptance_results SET outcome='failed' WHERE run_id='changing-run'");appendEvent(tx,{type:'run.reviewed',runId:'changing-run'})});break
      case 'shutdown': void pump.close();break
    }
    if(reason==='consent'||reason==='shutdown')await expect.poll(()=>signalSeen?.aborted).toBe(true)
    const later=uuidv7()
    // The held model resolves even after cancellation. Wait for the write check before closing the reader.
    resolveModel!()
    if(reason!=='shutdown'){
      f.change({action:'save',role_id:later,base:0,definition:roleDefinition})
      f.change({action:'auto-suggest',role_id:later,base:1,enabled:true})
      withTx(f.db,tx=>terminalTask(tx,f.beta,'still-authorized',[{node:'read',role:later,status:'done',reported:true,assessment:'passed'}]))
      await expect.poll(()=>f.view().proposals.length).toBe(1)
    }
    await pump.close()
    expect(f.db.raw.prepare("SELECT COUNT(*) n FROM fixed_role_proposals WHERE task_id='changing'").get()?.n).toBe(0)
  } finally{resolveModel!();await pump.close();await f.close()}
})

it('runs the role conversation through the registered owner writer and pinned tool-free brain, with project-isolated facts and no task side effects',async()=>{
  const f=await setup(),host=new Context()
  let handler:((r:Request)=>Promise<Response>)|undefined,credential=master
  let output:unknown,afterPrepare=()=>{},assistant='角色配置助手'
  const role=uuidv7()
  const reg=f.registry
  const stream=vi.fn(async function*(options:{tools:unknown[];messages:unknown[];system:string}){
    expect(options.tools).toEqual([])
    expect(options.system).toContain(assistant)
    if(assistant==='任务咨询助手')yield {type:'usage',usage:{totalTokens:612}}
    yield {type:'block-end',block:{type:'text',text:JSON.stringify(output)}}
    yield {type:'finish',reason:{kind:'stop'}}
  })
  host.provide('connection',{fetch:{register(route:{fetch:typeof handler}){handler=route.fetch}}})
  host.provide('workspaceRegistry',reg)
  host.provide('profileContext',{name:'desktop',dir:f.authority.profilePath})
  host.provide('credentials',{modifyRecord:async()=>({kind:'grant',payload:credential})})
  host.provide('agents',{get:()=>undefined});host.provide('tools',{})
  host.provide('agentDefaultModel',{currentSelection:()=>({provider:'fixture',model:'reviewer'})})
  host.provide('llm',{async prepareCall(config:unknown){afterPrepare();return {config,stream}}})
  host.provide('sessionController',{resolveAgent:vi.fn(async()=>({error:'no session'})),modelCatalog:async()=>({groups:[{id:'fixture',models:[{id:'reviewer'}]}]})})
  f.change({action:'save',role_id:role,base:0,definition:roleDefinition})
  withTx(f.db,tx=>{
    originalTask(tx,f.alpha,'primary-load',[{node:'busy',role,status:'started'}],'running')
    originalTask(tx,f.beta,'outside-load',[{node:'busy',role,status:'started'},{node:'queued',role,status:'queued'}],'running')
  })
  const plugin=host.plugin(ctx=>installLocalDshHost(ctx,localDshHostConfig.parse({local:{enabled:true,dataDirectory:f.directory}}).local,serveDshOrchestra,true))
  const post=(data:unknown,scope='role-manager',headers:Record<string,string>={})=>handler!(new Request(
    'http://dsh.internal/api/orchestra.request?'+new URLSearchParams({scope,path:'/v1/local-roles'}),{
      method:'POST',headers:{host:'localhost','x-orchestra-request':'1','content-type':'application/json',...headers},body:JSON.stringify(data),
    }))
  const ask={action:'role-chat',role_id:role,project:f.projects[0],message:'查看这个项目的角色负载'}
  try{
    await plugin.await();await expect.poll(()=>typeof handler).toBe('function')
    const bootstrap=await post({action:'save',role_id:role,base:0,definition:roleDefinition})
    expect(await bootstrap.json()).toMatchObject({ok:true})
    output={kind:'answer',view:'load'}
    const answer=await (await post(ask)).json()
    expect(answer).toMatchObject({ok:true,data:{kind:'answer',message:expect.stringContaining('当前执行 1 步，排队 0 步')}})
    const {draft_id,revision}=answer.data
    output={kind:'draft',message:'核对交付上限',changes:[{field:'template.max_results',value:2,reason:'按操作人选择缩短交付'}]}
    const edits=await (await post({...ask,message:'以后最多报两条',draft_id,revision})).json()
    expect(edits).toMatchObject({ok:true,data:{kind:'draft',changes:[{field:'template.max_results',before:3,after:2}]}})
    expect(f.view().roles[0]?.version).toBe(1)
    const adoption={action:'role-chat-apply',draft_id,revision:edits.data.revision,fields:['template.max_results']}
    expect((await post(adoption,'task-manage')).status).toBe(403)
    expect((await post(adoption,'role-manager',{'x-orchestra-request':'0'})).status).toBe(403)
    credential='b'.repeat(64)
    expect((await post(adoption)).status).toBe(403)
    credential=master
    expect(await (await post(adoption)).json()).toMatchObject({ok:true,data:{kind:'applied',changes:[]}})
    const updated=f.view().roles[0]!
    expect(updated.definition.template.max_results).toBe(3)
    expect(effectiveRole(updated.definition,f.projects[0]!).template.max_results).toBe(2)
    expect(effectiveRole(updated.definition,f.projects[1]!).template.max_results).toBe(3)
    const consult=(patch:Record<string,unknown>={},scope='brain-consult')=>handler!(new Request(
      'http://dsh.internal/api/orchestra.request?'+new URLSearchParams({scope,path:'/v1/local-consult'}),{
        method:'POST',headers:{host:'localhost','x-orchestra-request':'1','content-type':'application/json'},
        body:JSON.stringify({source:profileSourceKey(f.authority,f.alpha),run:'primary-load-run',task:'primary-load',
          confirmed:true,question:'当前应该先核对哪一步？',...patch}),
      }))
    const beforeConsult=stream.mock.calls.length
    const authTarget={source:profileSourceKey(f.authority,f.alpha),run:'primary-load-run',task:'primary-load'}
    const supervise=(fields:object={},scope='brain-supervision')=>handler!(new Request(
      'http://dsh.internal/api/orchestra.request?'+new URLSearchParams({scope,path:'/v1/local-supervision'}),{
        method:'POST',headers:{host:'localhost','x-orchestra-request':'1','content-type':'application/json'},
        body:JSON.stringify({action:'read',target:authTarget,...fields}),
      }))
    expect((await supervise({},'brain-consult')).status).toBe(403)
    expect((await supervise({target:{...authTarget,task:'outside-load'}})).status).toBe(403)
    expect((await supervise({action:'approve'})).status).toBe(422)
    const before=await (await supervise()).json()
    expect(before).toMatchObject({ok:true,data:{policy:{mode:'inherit'},effective:{mode:'manual'}}})
    const change={action:'policy',version:before.data.version,operation_id:uuidv7(),mode:'escalate',days:1}
    expect((await supervise(change)).status).toBe(422)
    expect((await supervise({...change,confirm:true})).ok).toBe(true)
    expect(await (await supervise()).json()).toMatchObject({data:{effective:{mode:'escalate',revision:1}}})
    expect((await consult({action:'approve'})).status).toBe(422)
    expect((await consult({question:'  '})).status).toBe(422)
    expect((await consult({confirmed:false})).ok).toBe(false)
    expect((await consult({task:'outside-load',run:'outside-load-run'})).status).toBe(403)
    expect((await consult({run:'wrong'})).ok).toBe(false)
    expect((await consult({},'role-manager')).status).toBe(403)
    expect(stream.mock.calls).toHaveLength(beforeConsult)
    assistant='任务咨询助手'
    output={answer:'先核对运行中的步骤。'}
    const reply=await (await consult()).json()
    expect(reply).toMatchObject({ok:true,data:{answer:'先核对运行中的步骤。',meter:{tokens:612,partial:false,elapsed:expect.any(Number)},run:'primary-load-run',task:'primary-load'}})
    expect(JSON.stringify(stream.mock.calls.at(-1))).not.toContain('outside-load')
    output={answer:'错误变更',action:'approve'}
    expect((await consult()).ok).toBe(false)
    afterPrepare=()=>{credential='b'.repeat(64)}
    const beforeRevoke=stream.mock.calls.length
    expect((await consult()).ok).toBe(false)
    expect(stream.mock.calls.length).toBe(beforeRevoke)
    credential=master;afterPrepare=()=>{}
    assistant='团队配置助手'
    const directory=(await (await post({action:'team-list'})).json()).data
    expect(directory.teams).toEqual([])
    expect(directory.roles).toHaveLength(1)
    output={kind:'proposal',name:'开发交付团队',goal:'检查交付质量',members:[
      {role_id:role,name:roleDefinition.name,duty:'独立复核交付物',independent:true},
      {role_id:null,name:'交付负责人',duty:'组织验收',independent:false},
    ]}
    const request={action:'team-propose',scope:directory.scope,target:null,instruction:'创建开发交付团队'}
    const proposed=await (await post(request)).json()
    expect(proposed).toMatchObject({ok:true,data:{kind:'proposal',target:null}})
    expect(f.view().roles).toHaveLength(1)
    const {proposal_id,definition}=proposed.data
    const save={action:'team-save',scope:directory.scope,confirmed:true,request_id:uuidv7(),target:null,proposal_id,definition}
    expect((await post(save,'task-center')).status).toBe(403)
    expect((await post(save,'role-manager',{'x-orchestra-request':'0'})).status).toBe(403)
    credential='b'.repeat(64)
    expect((await post(save)).status).toBe(403)
    credential=master
    const receipt=await (await post(save)).json()
    expect(receipt).toMatchObject({ok:true,data:{revision:1,source:'assistant',operation:'create'}})
    const lookup={action:'team-runs',team_id:receipt.data.team_id,base:1,page:1}
    expect(await (await post(lookup)).json()).toMatchObject({ok:true,data:{tasks:0,runs:0,items:[]}})
    expect((await post({...lookup,page:-1})).ok).toBe(false)
    expect((await post(lookup,'task-center')).ok).toBe(false)
    expect((await (await post(save)).json()).data).toEqual(receipt.data)
    expect(f.view().roles).toHaveLength(2)
    const inspect=await handler!(new Request('http://dsh.internal/api/orchestra.request?'+new URLSearchParams({
      scope:'task-center',path:'/v1/local-roles',
    }),{headers:{host:'localhost','x-orchestra-request':'1'}}))
    const info=await inspect.json()
    expect(info).toMatchObject({ok:true,data:{roles:expect.arrayContaining([
      expect.objectContaining({id:role,team_refs:[expect.objectContaining({name:'开发交付团队',duty:'独立复核交付物'})]}),
    ])}})
    expect((await (await post({action:'team-history'})).json()).data.history).toHaveLength(1)
    afterPrepare=()=>{credential='b'.repeat(64)}
    const streamsBefore=stream.mock.calls.length
    expect((await post(request)).ok).toBe(false)
    credential=master
    assistant='角色配置助手'
    expect((await post(ask)).ok).toBe(false)
    expect(stream).toHaveBeenCalledTimes(streamsBefore)
    expect(makeTx(f.db.raw).get('SELECT (SELECT COUNT(*) FROM tasks) AS tasks,(SELECT COUNT(*) FROM fixed_role_proposals) AS evidence')).toEqual({tasks:2,evidence:0})
  }finally{await plugin.dispose();await f.close()}
})

it('pages after visibility and filtering, reads only the selected role’s reviews, never reads old art', async () => {
  const f=await setup()
  try {
    const ids=Array.from({length:25},()=>uuidv7()).sort()
    for(const [i,id] of ids.entries())f.change({action:'save',role_id:id,base:0,definition:{
      ...roleDefinition,name:'审核 '+i,enabled:i!==20,projects:i===8?[f.projects[1]!]:[]}})
    withTx(f.db,tx=>{
      for(let i=0;i<5;i++)originalTask(tx,f.alpha,'passed'+i,[{node:'check',role:ids[20]!,status:'done',reported:true,assessment:'passed'}])
      tx.run("UPDATE fixed_roles SET art='opaque-old-data',framing='{}' WHERE role_id=?",[ids[20]])
    })
    const tx=makeTx(f.db.raw)
    const sources=[...profileReadSources({tx,as_of_seq:0}, f.authority, f.registry).values()]
    const origins=new Map(sources.map(s=>[s.origin.identity,profilePublicOrigin(f.authority,s.origin,s.state)]))
    const spaces=f.workspaces.slice(0,1)
    const read=vi.spyOn(tx,'all')
    const first=roleDirectory(tx,origins,spaces,true)
    const second=roleDirectory(tx,origins,spaces,true,undefined,0,{start:12})
    expect(first.page).toEqual({start:0,limit:12,total:24})
    expect([...first.roles,...second.roles].map(r=>r.id)).toEqual(ids.filter(id=>id!==ids[8]))
    expect(second.roles.find(r=>r.id===ids[20])).toMatchObject({grade:'SR',completed:5})
    expect(first.targets.map(r=>r.id)).not.toContain(ids[8])
    expect(first.enabled_count).toBe(23)
    const visible=roleDirectory(tx,origins,spaces,true,undefined,0,{tier:'SR',search:'核 2',enabled:'no'})
    expect(visible.roles.map(r=>r.id)).toEqual([ids[20]])
    expect(JSON.stringify(visible)).not.toContain('opaque-old-data')
    expect(read.mock.calls.some(([sql])=>sql.includes('a.evidence_json,a.evaluated_at'))).toBe(false)
    expect(roleWorkload(tx,origins,spaces,ids[20]!)).toMatchObject({completed:5})
    expect(()=>roleWorkload(tx,origins,spaces,ids[8]!)).toThrow('角色不可见')
    const detail=roleDirectory(tx,origins,spaces,true,ids[20]!)
    expect(detail.roles).toHaveLength(1)
    expect(detail.roles[0]).not.toHaveProperty('image')
    const review=read.mock.calls.filter(([sql])=>sql.includes('a.evidence_json,a.evaluated_at'))
    expect(review).toHaveLength(1)
    expect(review[0]![1]?.[0]).toBe(JSON.stringify([ids[20]]))
    expect(roleMutation.safeParse({action:'art',role_id:ids[20],base:0,image:null,position:50}).success).toBe(false)
  }finally{await f.close()}
})

for(const kind of ['projects','overrides'] as const)it('reject hidden overflow and repair a historical over-limit '+kind,async()=>{
 const f=await setup()
 try{
  const id=uuidv7()
  for(let i=2;i<64;i++){const tag='workspace-'+i;f.workspaces.push({id:tag,path:join(f.directory,tag),sessionIds:[]})}
  const keys=()=>f.workspaces.map(w=>roleProjectKey(w.id,w.path))
  const data=()=>kind==='projects'?{projects:keys()}:{overrides:Object.fromEntries(keys().map(p=>[p,{instructions:'check'}]))}
  const save=(def:FixedRole,base:number)=>f.change(roleMutation.parse({action:'save',role_id:id,base,definition:def}))
  expect(save({...roleDefinition,...data()},0)).toBe(1)
  expect(roleCandidates(makeTx(f.db.raw),f.alpha)).toHaveLength(1)
  const previous=f.workspaces.pop()!
  const edit=f.view().roles[0]!.definition
  const visible=Object.keys(edit[kind]).length
  f.workspaces.push({id:'new',path:join(f.directory,'new'),sessionIds:[]})
  expect(visible).toBe(63)
  expect(()=>save({...edit,...data()},1)).toThrow('64')
  expect(f.view().roles[0]!.version).toBe(1)
  const prevKey=roleProjectKey(previous.id,previous.path)
  const over={...edit,...data()}
  if(kind==='projects')over.projects.push(prevKey)
  else over.overrides[prevKey]={instructions:'check'}
  const json=canonicalJson(over)
  withTx(f.db,tx=>{
    tx.run('UPDATE fixed_roles SET revision=2 WHERE role_id=?',[id])
    tx.run('INSERT INTO fixed_role_versions VALUES(?,?,?,?,?)',[id,2,json,sha256Hex(json),new Date().toISOString()])
  })
  const other=uuidv7()
  f.change({action:'save',role_id:other,base:0,definition:roleDefinition})
  expect(roleCandidates(makeTx(f.db.raw),f.alpha).map(r=>r.role_id)).toEqual([other])
  expect(f.view().roles.find(r=>r.id===id)?.needs_repair).toBe(true)
  expect(save(edit,2)).toBe(3)
  expect(roleCandidates(makeTx(f.db.raw),f.alpha)).toHaveLength(2)
 }finally{await f.close()}
})
for (const global of [false,true])it('reject a stale project view '+global,async()=>{
 const f=await setup()
 try{
  const id=uuidv7()
  const [a,b]=f.projects
  const save=(def:FixedRole,base:number)=>f.change(roleMutation.parse({action:'save',role_id:id,base,definition:def}))
  const src={...roleDefinition,projects:global?[]:[a!,b!],tools:['read'],memory:'project' as const,overrides:{[b!]:{instructions:'B专属规则',tools:[],memory:'off' as const}}}
  save(src,0)
  const beta=f.workspaces.pop()!
  const filtered=f.view().roles[0]!.definition
  const v2=save({...filtered,instructions:'仅编辑一般说明'},1)
  f.workspaces.push(beta)
  const initial=f.view().roles[0]!.definition
  const effectiveBefore=effectiveRole(initial,b!)
  f.workspaces.pop()
  const stale=f.view().roles[0]!
  f.workspaces.push(beta)
  expect(()=>f.change({action:'save',role_id:id,base:v2,edit_scope:stale.edit_scope,definition:{...stale.definition,instructions:'仅编辑一般说明2'}})).toThrow('可见项目已变化')
  const row=f.view().roles[0]!
  expect(row.version).toBe(v2)
  expect(effectiveRole(row.definition,b!)).toEqual(effectiveBefore)
  expect(effectiveBefore).toMatchObject({memory:'off',tools:[]})
  expect(row.definition.projects).toEqual(initial.projects)
 }finally{await f.close()}
})

for(const changed of [false,true]) it('undo across repaired over-limit history still detects intervening edits: '+changed,async()=>{
 const f=await setup()
 try{
  const id=uuidv7()
  f.change({action:'save',role_id:id,base:0,definition:roleDefinition})
  const suggestion={definition:{...roleDefinition,instructions:'比较次序和版本'},reasons:{instructions:'验收后调整'}}
  const proposal_id=withTx(f.db,tx=>{
   originalTask(tx,f.alpha,'source-a',[])
   return proposeRole(tx,f.alpha,'source-a',id,1,suggestion)
  })
  const edit={proposal_id,fields:['instructions']}
  expect(f.change({action:'accept',...edit})).toBe(2)
  for(let i=2;i<65;i++){const t='p-'+i;f.workspaces.push({id:t,path:join(f.directory,t),sessionIds:[]})}
  const keys=f.workspaces.map(w=>roleProjectKey(w.id,w.path))
  const definition=f.view().roles[0]!.definition
  const over=canonicalJson({...definition,projects:keys,...(changed&&{instructions:'临时人工调整'})})
  withTx(f.db,tx=>{
   tx.run('UPDATE fixed_roles SET revision=3 WHERE role_id=?',[id])
   tx.run('INSERT INTO fixed_role_versions VALUES(?,?,?,?,?)',[id,3,over,sha256Hex(over),new Date().toISOString()])
  })
  expect(f.change({action:'save',role_id:id,base:3,definition})).toBe(4)
  const undo=()=>f.change({action:'undo',...edit})
  if(changed)expect(undo).toThrow('已被再次修改')
  else expect(undo()).toBe(5)
 }finally{await f.close()}
})

it('keeps verification within one live origin for the profile owner even with historic mixed membership',async()=>{
  const f=await setup()
  try{
    const gateway={db:f.db,assertCurrent:(source:string)=>{if(source!==f.alpha&&source!==f.beta)throw Error()}}
    const host=createCollaborationHost(f.db,deriveLedgerSecret(master,f.authority.identity))
    const can=(source:string,method:string,path:string,body?:object)=>authorizeLocalProfileHttp(gateway,source,method,
      new URL('http://localhost/v1/collaboration/'+path),body)
    withTx(f.db,tx=>{
      for(const [source,name] of [[f.alpha,'a'],[f.alpha,'b'],[f.beta,'c']] as const)
        originalTask(tx,source,name,[{node:'n',role:uuidv7(),status:'started'}],'running')
    })
    const base={operation_id:uuidv7(),node_run_ids:['a-run-n','b-run-n'],title:'两份稿件核验',ttl_minutes:60}
    const mixed={...base,node_run_ids:['a-run-n','c-run-n']}
    expect(()=>can(f.alpha,'POST','scopes',mixed)).toThrow()
    expect(()=>host.createScope(mixed,operator,now)).toThrow()
    expect(f.db.raw.prepare('SELECT count(*) n FROM collaboration_scopes').get()).toEqual({n:0})
    expect(can(f.alpha,'POST','scopes',base)).toBe(f.alpha)
    const first=host.createScope(base,operator,now)
    expect(host.createScope(base,operator,now)).toEqual(first)
    expect(host.listScopes(operator).items).toHaveLength(0)
    expect(host.listScopes(operator,f.alpha).items).toEqual([first])
    expect(host.listScopes(operator,f.beta).items).toHaveLength(0)
    const detail='scopes/get?scope_id='+first.scope_id
    expect(can(f.alpha,'GET',detail)).toBe(f.alpha)
    expect(()=>can(f.beta,'GET',detail)).toThrow()
    expect(()=>can(f.alpha,'GET',detail+'&scope_id=other')).toThrow()
    expect(()=>can(f.alpha,'POST','reassign',{target_node_run_id:'c-run-n',request_id:'missing'})).toThrow()
    withTx(f.db,tx=>tx.run('INSERT INTO collaboration_members(scope_id,node_run_id) VALUES(?,?)',[first.scope_id,'c-run-n']))
    expect(host.listScopes(operator,f.alpha).items).toHaveLength(0)
    expect(()=>can(f.alpha,'GET',detail)).toThrow()
    expect(()=>host.getScope(first.scope_id,operator,now)).toThrow()
    const binding=f.db.raw.prepare("SELECT node_run_id,attempt,action_generation FROM node_runs WHERE node_run_id='a-run-n'").get()
    expect(()=>host.listMemberships(binding as Parameters<typeof host.listMemberships>[0],now)).toThrow(/来源/)
  }finally{await f.close()}
})

it('opens verification through the registered profile service, checks the source and reads back one scope',async()=>{
  const f=await setup(),host=new Context()
  let handler!: (req:Request)=>Promise<Response>
  const agents=f.workspaces.map(w=>({session:{id:w.sessionIds[0],header:{cwd:w.path}},model:{current:()=>({provider:'fixture',model:'reviewer'})}}))
  const find=(id:string)=>agents.find(a=>a.session.id===id)
  host.provide('connection',{fetch:{register(route:{fetch:typeof handler}){handler=route.fetch}}})
  host.provide('workspaceRegistry',f.registry)
  host.provide('profileContext',{name:'desktop',dir:f.authority.profilePath})
  host.provide('credentials',{modifyRecord:async()=>({kind:'grant',payload:master})})
  host.provide('agents',{get:find});host.provide('tools',{})
  host.provide('agentDefaultModel',{currentSelection:()=>({provider:'fixture',model:'reviewer'})})
  host.provide('llm',{})
  host.provide('sessionController',{resolveAgent:async(id:string)=>({agent:find(id)}),modelCatalog:async()=>({groups:[{id:'fixture',models:[{id:'reviewer'}]}]})})
  const plugin=host.plugin(ctx=>installLocalDshHost(ctx,localDshHostConfig.parse({local:{enabled:true,dataDirectory:f.directory}}).local,serveDshOrchestra,true))
  const call=(workspaceId:string,path:string,body?:object)=>handler(new Request('http://dsh.internal/api/orchestra.request?'+
    new URLSearchParams({workspaceId,sessionId:workspaceId+'-session',path}),{
    method:body?'POST':'GET',headers:{host:'localhost','x-orchestra-request':'1','content-type':'application/json'},
    ...(body&&{body:JSON.stringify(body)}),
  }))
  try{
    withTx(f.db,tx=>{
      for(const [source,name] of [[f.alpha,'a'],[f.beta,'b']] as const)
        originalTask(tx,source,name,['first','second'].map(node=>({node,role:uuidv7(),status:'started'})),'running')
    })
    await plugin.await();await expect.poll(()=>typeof handler).toBe('function')
    expect(await (await call('alpha','/health')).json()).toMatchObject({ok:true,data:{collaboration_enabled:true}})
    const path='/v1/collaboration/scopes'
    const create={title:'复核发布说明',node_run_ids:['a-run-first','a-run-second'],ttl_minutes:60,operation_id:uuidv7()}
    expect((await call('beta',path,create)).status).toBe(403)
    const result=await (await call('alpha',path,create)).json()
    expect(result).toMatchObject({ok:true,data:{title:create.title}})
    expect(await (await call('alpha',path,create)).json()).toMatchObject({data:result.data})
    expect(await (await call('alpha',path)).json()).toMatchObject({data:{items:[result.data]}})
    expect(await (await call('beta',path)).json()).toMatchObject({data:{items:[]}})
    const detail=path+'/get?scope_id='+result.data.scope_id
    expect((await call('beta',detail)).status).toBe(403)
    expect(await (await call('alpha',detail)).json()).toMatchObject({data:{members:[{taskTitle:'a'},{taskTitle:'a'}]}})
  }finally{await plugin.dispose();await f.close()}
})
