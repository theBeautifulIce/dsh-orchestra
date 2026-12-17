import { afterEach, expect, it, vi } from 'vitest'
import { uuidv7 } from '../../src/core/ids.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import { existingMember, type TeamDefinition, type TeamDirectory, type TeamHistory, type TeamProposal } from '../../src/core/role-team.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { makeTx, openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { mutateRole, roleConfigDirectory, roleEditScope, roleProjectKey } from '../../src/service/fixed-roles.ts'
import { createTeamCommands } from '../../src/service/role-team-chat.ts'

const clean: (() => void)[] = []
afterEach(() => { while (clean.length) clean.pop()!() })
const engineer = { kind: 'new' as const, name: '开发工程师', duty: '提交变更', independent: false }
const reviewer = { kind: 'new' as const, name: '独立复核员', duty: '审查交付', independent: true }
const definition: TeamDefinition = { name: '交付团队', goal: '按期交付', members: [engineer, reviewer], enabled: true }
const reply = { kind: 'proposal', name: definition.name, goal: definition.goal,
  members: definition.members.map(({ name, duty, independent }) => ({ role_id: null, name, duty, independent })) }
function fixture() {
  const db = openDb(':memory:')
  clean.push(() => db.raw.close())
  const steps = loadSteps(defaultMigrationsDir())
  applySteps(db, steps.filter(s => s.version <= 95))
  const spaces = [{ id: 'A', path: '/team/A' }]
  const projects = new Set(spaces.map(w => roleProjectKey(w.id, w.path)))
  const scope = roleEditScope(projects)
  const change = (input: Parameters<typeof mutateRole>[1]) => withTx(db, tx => mutateRole(tx, input, projects, new Set()))
  const roleId = uuidv7()
  const role = { ...defaultRole, projects: [...projects], name: '产品经理', brief: '定义需求' }
  change({ action: 'save', role_id: roleId, base: 0, definition: role })
  expect(applySteps(db, steps)).toContain(96)
  expect(applySteps(db, steps)).toEqual([])
  const tx = makeTx(db.raw)
  let now = 0
  const dispatch = createTeamCommands(() => now)
  const ctx = { db, workspaces: () => spaces, verify: vi.fn(async () => {}),
    complete: vi.fn(async (_body: unknown, check: () => void): Promise<unknown> => { check(); return reply }) }
  const execute = (raw: unknown) => dispatch(raw, ctx)
  const list = async () => await execute({ action: 'team-list' }) as TeamDirectory
  const roles = () => roleConfigDirectory(tx, spaces).roles
  const ask = { action: 'team-propose', scope, instruction: '创建开发交付团队', target: 'auto' }
  const save = { action: 'team-save', scope, confirmed: true, request_id: uuidv7(), target: null, definition }
  const propose = async () => await execute(ask) as Extract<TeamProposal, { kind: 'proposal' }>
  return { change, roleId, role, ask, save, execute, propose, list, roles, tx, spaces, ctx, expire: () => { now += 1_800_000 } }
}

it('migrates existing roles, proposes without writes and atomically creates a team once even after reply loss', async () => {
  const f = fixture()
  const proposal = await f.propose()
  expect(f.roles()).toHaveLength(1)
  expect((await f.list()).teams).toEqual([])
  const request = { ...f.save, proposal_id: proposal.proposal_id, definition: proposal.definition }
  await expect(f.execute({ ...request, confirmed: false })).rejects.toThrow()
  const receipt = await f.execute(request)
  expect(receipt).toMatchObject({ operation: 'create', revision: 1, source: 'assistant' })
  expect(await f.execute(request)).toEqual(receipt)
  await expect(f.execute({ ...request, definition: { ...definition, name: '变更' } })).rejects.toThrow(/编号/)
  expect(f.roles()).toHaveLength(3)
  for (const r of f.roles()) expect(r.definition).toMatchObject({ tools: [], skills: [], mcp: [], model: null, memory: 'off' })
  expect(f.tx.all("SELECT 1 FROM events WHERE type='role.team_changed'")).toHaveLength(1)
  expect(f.tx.all('SELECT 1 FROM tasks')).toHaveLength(0)
})

it('rejects stale roles, duplicate, ambiguous, disabled and out-of-scope members and preserves existing roles', async () => {
  const f = fixture()
  const view = await f.list()
  const member = existingMember(view.roles[0]!)
  for (const members of [[], [member, member], [engineer, engineer], [{ ...engineer, name: '系统' }],
    [{ ...engineer, name: member.name }], [{ ...member, version: 2 }], [{ ...member, role_id: uuidv7() }]]) {
    await expect(f.execute({ ...f.save, definition: { ...definition, members } })).rejects.toThrow()
  }
  await f.execute({ ...f.save, definition: { ...definition, members: [member, reviewer] } })
  const team = (await f.list()).teams[0]!
  const target = { team_id: team.id, base: 1 }
  const update = { ...f.save, target, request_id: uuidv7(), definition: team.definition }
  await expect(f.execute(update)).rejects.toThrow(/未变化/)
  expect(() => f.change({ action: 'delete', base: 1, role_id: f.roleId })).toThrow(/团队引用/)
  f.change({ action: 'set-enabled', enabled: false, base: 1, role_id: f.roleId })
  await expect(f.execute({ ...update, definition: { ...team.definition, goal: '调整目标' } })).rejects.toThrow(/变更/)
  const live = (await f.list()).teams[0]!
  await expect(f.execute({ ...update, definition: { ...live.definition, goal: '调整目标' } })).rejects.toThrow(/停用/)
  await f.execute({ ...update, definition: { ...live.definition, enabled: false } })
  await expect(f.execute({ ...update, request_id: uuidv7() })).rejects.toThrow(/新版/)
  f.spaces.pop()
  expect((await f.list()).teams).toEqual([])
  expect(await f.execute({ action: 'team-history' })).toMatchObject({ history: [] })
  await expect(f.execute(update)).rejects.toThrow(/项目/)
})

it('allows only one competing edit, separates the model target and retains unrelated roles', async () => {
  const f = fixture()
  await f.execute(f.save)
  const t = (await f.list()).teams[0]!
  const target = { team_id: t.id, base: t.revision }
  const other = { ...definition, name: '文档团队', members: [existingMember((await f.list()).roles[0]!)] }
  await f.execute({ ...f.save, request_id: uuidv7(), definition: other })
  await expect(f.execute({ ...f.ask, instruction: '同时调整交付团队和文档团队' })).rejects.toThrow(/多个团队/)
  expect(f.ctx.complete).not.toHaveBeenCalled()
  const ask = { ...f.ask, target, instruction: '增加一名技术编辑' }
  f.ctx.complete.mockResolvedValueOnce({ ...reply, members: [
    { role_id: null, name: '技术编辑', duty: '核对术语', independent: false },
    ...t.definition.members.map(m => ({ role_id: m.kind === 'existing' ? m.role_id : null,
      name: m.name, duty: m.duty, independent: m.independent })),
  ] })
  const proposal = await f.execute(ask) as Extract<TeamProposal, { kind: 'proposal' }>
  const update = { ...f.save, request_id: uuidv7(), target, proposal_id: proposal.proposal_id, definition: proposal.definition }
  await expect(f.execute({ ...update, target: null })).rejects.toThrow(/不匹配/)
  const race = await Promise.allSettled([f.execute(update), f.execute({ ...update, request_id: uuidv7() })])
  expect(race.filter(o => o.status === 'fulfilled')).toHaveLength(1)
  expect((await f.list()).teams.find(v => v.id === t.id)?.revision).toBe(2)
  expect(f.roles()).toHaveLength(4)
})

it('requires visibility of both the saved and live role versions for teams, past assignments and retries', async () => {
  const f = fixture()
  const original = (await f.list()).roles[0]!
  const saved = { ...f.save, definition: { ...definition, members: [existingMember(original, 'A 的专属职责')] } }
  await f.execute(saved)
  const t = (await f.list()).teams[0]!
  await f.execute({ action: 'team-remove', team_id: t.id, base: 1, confirmed: true, scope: f.save.scope, request_id: uuidv7() })
  await f.execute({ ...saved, request_id: uuidv7(), definition: { ...saved.definition, name: '另一个启用的团队' } })
  const a = f.spaces[0]!, b = { id: 'B', path: '/work/B' }
  f.spaces.push(b)
  const projects = new Set(f.spaces.map(w => roleProjectKey(w.id, w.path)))
  withTx(f.ctx.db, tx => mutateRole(tx, {
    action: 'save', role_id: original.id, base: 1, edit_scope: roleEditScope(projects),
    definition: { ...f.role, projects: [roleProjectKey(b.id, b.path)], name: 'B 项目产品经理' },
  }, projects, new Set()))
  const records = async () => (await f.execute({ action: 'team-history' }) as { history: TeamHistory[] }).history
  expect(await records()).toHaveLength(3)
  expect((await f.list()).teams[0]?.definition.members[0]?.name).toBe('B 项目产品经理')
  f.spaces.splice(0, 1)
  expect((await f.list()).roles).toHaveLength(1)
  expect((await f.list()).teams).toEqual([])
  expect(await records()).toEqual([])
  f.spaces.splice(0, 1, a)
  expect((await f.list()).teams).toEqual([])
  expect(await records()).toEqual([])
  await expect(f.execute(saved)).rejects.toThrow(/不可见/)
})

it('does not select an existing team by substring or send its assignments to the model during creation', async () => {
  const f = fixture()
  await f.execute({ ...f.save, definition: { ...definition, name: '研发' } })
  const ask = { ...f.ask, instruction: '新建研发二队，添加编辑' }
  await expect(f.execute(ask)).rejects.toThrow(/指定要调整/)
  await expect(f.execute({ ...ask, instruction: '调整研发二队的角色' })).rejects.toThrow(/指定要调整/)
  expect(f.ctx.complete).not.toHaveBeenCalled()
  f.ctx.complete.mockResolvedValueOnce({ ...reply, name: '研发二队',
    members: [{ role_id: null, name: '编辑', duty: '编辑稿件', independent: false }] })
  const proposal = await f.execute({ ...ask, target: null }) as Extract<TeamProposal, { kind: 'proposal' }>
  expect(proposal.target).toBeNull()
  expect(f.ctx.complete.mock.calls[0]![0]).toMatchObject({ mode: 'create', current: null })
  await f.execute({ ...f.save, request_id: uuidv7(), target: proposal.target, definition: proposal.definition,
    proposal_id: proposal.proposal_id })
  const teams = (await f.list()).teams
  expect(teams.map(t => [t.definition.name, t.revision])).toEqual([['研发二队', 1], ['研发', 1]])
  for (const instruction of ['调整研发二队的成员', '调整研发 二队的成员', '调整研发　二队的成员']) {
    await expect(f.execute({ ...ask, instruction })).rejects.toThrow(/多个团队/)
  }
  expect(f.ctx.complete).toHaveBeenCalledTimes(1)
  f.ctx.complete.mockResolvedValueOnce({ kind: 'clarify', message: '请指定职责' })
  const target = { team_id: teams[0]!.id, base: 1 }
  await f.execute({ ...ask, target, instruction: '调整研发 二队的成员' })
  expect(f.ctx.complete.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'edit', current: { name: '研发二队' } })
  await f.execute({ ...f.save, request_id: uuidv7(), definition: { ...definition, name: 'QA',
    members: [existingMember((await f.list()).roles[0]!)] } })
  for (const name of ['qa', 'ＱＡ', 'Q A']) {
    f.ctx.complete.mockResolvedValueOnce({ kind: 'clarify', message: '请指定职责' })
    await f.execute({ ...ask, instruction: '调整' + name + '的职责' })
    expect(f.ctx.complete.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'edit', current: { name: 'QA' } })
  }
})

it('rolls back roles, memberships, events and receipt together if the last insert fails', async () => {
  const f = fixture()
  const events = f.tx.all('SELECT * FROM events')
  f.tx.run("CREATE TRIGGER interrupt BEFORE INSERT ON role_team_versions BEGIN SELECT RAISE(ABORT,'fixture'); END")
  await expect(f.execute(f.save)).rejects.toThrow()
  expect(f.tx.all('SELECT * FROM events')).toEqual(events)
  for (const table of ['role_teams', 'role_team_versions', 'role_team_members']) expect(f.tx.all('SELECT * FROM ' + table)).toEqual([])
  expect(f.roles()).toHaveLength(1)
  f.tx.run('DROP TRIGGER interrupt')
  expect(await f.execute(f.save)).toMatchObject({ operation: 'create' })
})

it('checks each authenticated model boundary, refuses unknown output, expired proposals, and arbitrary targets', async () => {
  const f = fixture()
  f.ctx.complete.mockResolvedValueOnce({ ...reply, tools: ['other'] })
  await expect(f.propose()).rejects.toThrow(/格式/)
  f.ctx.complete.mockResolvedValueOnce({ kind: 'clarify', message: '请选择团队' })
  expect(await f.execute(f.ask)).toEqual({ kind: 'clarify', message: '请选择团队' })
  const { proposal_id } = await f.propose()
  f.expire()
  await expect(f.execute({ ...f.save, proposal_id })).rejects.toThrow(/过期/)
  f.ctx.complete.mockImplementationOnce(async () => { f.spaces.pop(); return reply })
  await expect(f.propose()).rejects.toThrow(/变化/)
  f.ctx.verify.mockRejectedValueOnce(Error('owner changed'))
  await expect(f.execute(f.save)).rejects.toThrow(/owner/)
  expect(f.tx.all('SELECT * FROM role_teams')).toEqual([])
})

it('tracks before/after, author and user edits, paginates and releases membership only upon deletion', async () => {
  const f = fixture()
  const { proposal_id } = await f.propose()
  const created = await f.execute({ ...f.save, proposal_id, definition: { ...definition, goal: '人工修订' } })
  expect(created).toMatchObject({ source: 'assisted_edit' })
  const t = (await f.list()).teams[0]!
  const members = t.definition.members.map(m => ({ ...m, role_id: m.kind === 'existing' ? m.role_id : null }))
  f.ctx.complete.mockResolvedValueOnce({ ...reply, members: members.map(({ role_id, name, duty, independent }) =>
    ({ role_id, name, duty, independent })) })
  await expect(f.execute({ ...f.ask, instruction: '调整交付团队' })).resolves.toMatchObject({ target: { team_id: t.id, base: 1 } })
  for (let base = 1; base <= 20; base++) {
    const updated = { ...t.definition, members: t.definition.members.map(m => ({ ...m, duty: m.duty + base })) }
    await f.execute({ ...f.save, target: { team_id: t.id, base }, request_id: uuidv7(), definition: updated })
  }
  const remove = { action: 'team-remove', team_id: t.id, base: 21, scope: f.save.scope, request_id: uuidv7(), confirmed: true }
  const removed = await f.execute(remove)
  expect(await f.execute(remove)).toEqual(removed)
  expect((await f.list()).teams).toEqual([])
  expect(f.roles()).toHaveLength(3)
  const page = await f.execute({ action: 'team-history' }) as { history: TeamHistory[]; next: number }
  expect(page.history).toHaveLength(20)
  expect(page.history[0]).toMatchObject({ revision: 22, after: null, operation: 'remove' })
  expect(page.history[1]?.before?.members[0]?.duty).toBe(engineer.duty + 19)
  const older = await f.execute({ action: 'team-history', before: page.next }) as typeof page
  expect(older.history.map(h => h.revision)).toEqual([2, 1])
  const member = t.definition.members[0]!
  if (member.kind !== 'existing') throw Error('missing role')
  expect(f.change({ action: 'delete', role_id: member.role_id, base: 1 })).toBe(2)
  expect(await f.execute(remove)).toEqual(removed)
  expect(await f.execute({ action: 'team-history' })).toEqual(page)
  f.tx.run("UPDATE role_team_versions SET definition=json_set(definition, '$.goal', '意外修改') WHERE revision=21")
  await expect(f.execute({ action: 'team-history' })).rejects.toThrow(/指纹/)
})
