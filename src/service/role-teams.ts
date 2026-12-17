import { hasDraftForTeam } from './queries/plan-drafts.ts'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { defaultRole } from '../core/fixed-role.ts'
import { uuidv7 } from '../core/ids.ts'
import {
  existingMember, sameTeam, teamDefinition, teamIssue, teamNameKey,
  type TeamCommand, type TeamDefinition, type TeamDirectory, type TeamEntry,
  type TeamHistory, type TeamMember, type TeamReceipt, type TeamSource,
} from '../core/role-team.ts'
import { appendEvent } from '../infra/db/ledger.ts'
import { markLedgerChanged, type Tx } from '../infra/sqlite/driver.ts'
import type { ReadTx } from './queries/read-tx.ts'
import { mutateRole, roleConfigDirectory, roleEditScope, roleProjectKey, roleRevisionVisibility } from './fixed-roles.ts'

type Workspaces = readonly { id: string; path: string }[]
type Write = Extract<TeamCommand, { action: 'team-save' | 'team-remove' }>
type Stored = { definition: string; definition_hash: string }
type Snapshot = Stored & { team_id: string; revision: number }
type ReceiptRow = TeamReceipt & { request_hash: string }
const current = `SELECT v.team_id,v.revision,v.definition,v.definition_hash
  FROM role_teams t JOIN role_team_versions v USING(team_id,revision) WHERE t.deleted_at IS NULL`

export function conflict(message = '目录已变化，请刷新后核对分工'): never {
  throw new OrchError('WORKFLOW_REVISION_CONFLICT', message)
}

function decode(json: string, hash: string) {
  if (sha256Hex(json) !== hash) throw new OrchError('CONFIRMATION_MISMATCH', '团队版本指纹不一致')
  const parsed = teamDefinition.safeParse(JSON.parse(json))
  if (!parsed.success || parsed.data.members.some(m => m.kind !== 'existing'))
    throw new OrchError('SERVICE_UNAVAILABLE', '无法读取团队版本，请核对目录')
  return parsed.data
}

function teamVisibility(tx: ReadTx, workspaces: Workspaces, definitions: (TeamDefinition | null)[]) {
  const members = definitions.flatMap(d => d?.members ?? []).filter(m => m.kind === 'existing')
  const visible = roleRevisionVisibility(tx, workspaces, members)
  return (team: TeamDefinition) => team.members.every(m => m.kind === 'existing' && visible(m))
}

export function teamDirectory(tx: ReadTx, workspaces: Workspaces): TeamDirectory {
  const directory = roleConfigDirectory(tx, workspaces)
  const roles = directory.roles.map(({ id, version, definition: { name, brief, enabled } }) =>
    ({ id, version, name, brief, enabled }))
  const byId = new Map(roles.map(r => [r.id, r]))
  const entries = tx.all<Snapshot>(current + ' ORDER BY v.seq DESC').map(row => ({
    id: row.team_id, revision: row.revision, definition: decode(row.definition, row.definition_hash),
  }))
  const visible = teamVisibility(tx, workspaces, entries.map(t => t.definition))
  const teams = entries.flatMap(entry => {
    const { definition } = entry
    if (!visible(definition) || definition.members.some(m => m.kind === 'existing' && !byId.has(m.role_id))) return []
    // Only after checking pinned access, refresh the live names and versions.
    const members = definition.members.map(m => {
      if (m.kind !== 'existing') return m
      const role = byId.get(m.role_id)!
      return { ...m, version: role.version, name: role.name }
    })
    return [{ ...entry, definition: { ...definition, members } }]
  })
  return { scope: roleEditScope(directory.projects.map(p => p.id)), roles, teams }
}

export function teamHistory(tx: ReadTx, workspaces: Workspaces, before?: number) {
  const rows = tx.all<TeamReceipt & Stored & { seq: number; prior: string | null; prior_hash: string | null }>(
    `SELECT v.seq,v.team_id,v.revision,v.operation,v.source,v.created_at,v.definition,v.definition_hash,
      prior.definition prior,prior.definition_hash prior_hash FROM role_team_versions v LEFT JOIN role_team_versions prior
      ON prior.team_id=v.team_id AND prior.revision=v.revision-1
      WHERE v.seq < ? ORDER BY v.seq DESC LIMIT 21`, [before ?? Number.MAX_SAFE_INTEGER])
  const entries = rows.slice(0, 20).map(({ seq: _, prior, prior_hash, definition, definition_hash, ...receipt }) => {
    if (receipt.revision > 1 && !prior) throw new OrchError('CONFIRMATION_MISMATCH', '缺少上一版团队记录')
    const previous = prior ? decode(prior, prior_hash ?? '') : null
    const next = decode(definition, definition_hash)
    return { previous, next, receipt }
  })
  const visible = teamVisibility(tx, workspaces, entries.flatMap(item => [item.previous, item.next]))
  const history: TeamHistory[] = []
  for (const { previous, next, receipt } of entries) {
    if (!visible(next) || (previous && !visible(previous))) continue
    history.push({ ...receipt, before: previous, after: receipt.operation === 'remove' ? null : next })
  }
  return { history, next: rows.length > 20 ? rows[19]!.seq : null }
}

export function teamTarget(view: TeamDirectory, target: { team_id: string; base: number }): TeamEntry {
  const entry = view.teams.find(t => t.id === target.team_id)
  if (!entry) throw new OrchError('NOT_FOUND', '团队已删除或不可见')
  if (entry.revision !== target.base) conflict('团队已有新版，请刷新后重新核对')
  return entry
}

export function checkTeam(view: TeamDirectory, definition: TeamDefinition, original?: TeamEntry) {
  const issue = teamIssue(definition, view, original?.id)
  if (issue) throw new OrchError('PAYLOAD_SCHEMA_INVALID', issue)
  if (original && sameTeam(definition, original.definition)) conflict('团队分工未变化，无需创建新版本')
}

function createMember(tx: Tx, member: TeamMember, projects: Set<string>): TeamMember {
  if (member.kind === 'existing') return member
  const id = uuidv7()
  const definition = { ...defaultRole, name: member.name, brief: member.duty, instructions: member.duty }
  const version = mutateRole(tx, {
    action: 'save', role_id: id, base: 0, definition, edit_scope: roleEditScope(projects),
  }, projects, new Set())
  return { ...existingMember({ id, version, name: member.name, brief: member.duty, enabled: true }),
    independent: member.independent }
}

/** Called inside the authenticated profile writer's single transaction. */
export function saveTeam(tx: Tx, workspaces: Workspaces, command: Write,
  proposalSource: (input: Extract<Write, { action: 'team-save' }>) => TeamSource): TeamReceipt {
  const view = teamDirectory(tx, workspaces)
  if (command.scope !== view.scope) conflict('可见项目发生变化，请重新加载')
  const hash = sha256Hex(canonicalJson(command))
  const prior = tx.get<ReceiptRow & Stored>(
    'SELECT team_id,revision,operation,source,created_at,request_hash,definition,definition_hash FROM role_team_versions WHERE request_id=?',
    [command.request_id])
  if (prior) {
    if (prior.request_hash !== hash) throw new OrchError('OPERATION_ID_CONFLICT', '请求编号已用于其他变更')
    const saved = decode(prior.definition, prior.definition_hash)
    const visible = teamVisibility(tx, workspaces, [saved])
    if (!visible(saved))
      throw new OrchError('NOT_FOUND', '原始变更不可见')
    const { request_hash, definition, definition_hash, ...receipt } = prior
    return receipt
  }

  const removing = command.action === 'team-remove'
  const target = removing ? command : command.target
  const original = target && teamTarget(view, target)
  const teamId = original?.id ?? uuidv7()
  const revision = (original?.revision ?? 0) + 1
  const source = removing ? 'manual' : proposalSource(command)
  let definition: TeamDefinition
  if (removing) {
    if (hasDraftForTeam(tx,teamId)) conflict('仍有未启动的团队草稿。请从「关联草稿」逐个工作区查看，更换分工或放弃计划后再删除。')
    definition = original!.definition
  } else {
    checkTeam(view, command.definition, original ?? undefined)
    const projects = new Set(workspaces.map(w => roleProjectKey(w.id, w.path)))
    definition = { ...command.definition, members: command.definition.members.map(m => createMember(tx, m, projects)) }
  }
  const key = removing ? null : teamNameKey(definition.name)
  if (key && tx.get('SELECT 1 FROM role_teams WHERE name_key=? AND team_id<>?', [key, teamId]))
    conflict('该团队名称不可用')
  const now = new Date().toISOString()
  if (original) {
    const result = tx.run(`UPDATE role_teams SET revision=?,name_key=?,deleted_at=?
      WHERE team_id=? AND revision=? AND deleted_at IS NULL`,
      [revision, key, removing ? now : null, teamId, original.revision])
    if (result.changes !== 1) conflict()
    tx.run('DELETE FROM role_team_members WHERE team_id=?', [teamId])
  } else {
    tx.run('INSERT INTO role_teams(team_id,revision,name_key) VALUES(?,1,?)', [teamId, key])
  }
  if (!removing) for (const m of definition.members) {
    if (m.kind !== 'existing') throw new OrchError('SERVICE_UNAVAILABLE', '角色创建未完成')
    tx.run('INSERT INTO role_team_members(team_id,role_id) VALUES(?,?)', [teamId, m.role_id])
  }
  const operation = removing ? 'remove' : original ? 'update' : 'create'
  const snapshot = canonicalJson(definition)
  tx.run(`INSERT INTO role_team_versions
    (team_id,revision,definition,definition_hash,request_id,request_hash,source,operation,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
    [teamId, revision, snapshot, sha256Hex(snapshot), command.request_id, hash, source, operation, now])
  const receipt = { team_id: teamId, revision, source, operation, created_at: now } satisfies TeamReceipt
  markLedgerChanged(tx)
  appendEvent(tx, { type: 'role.team_changed', payload: { ...receipt, confirmed_by: 'user' } })
  return receipt
}
