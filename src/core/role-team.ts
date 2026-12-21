import { z } from 'zod'

const label = z.string().trim().min(1).max(64).regex(/^[^\r\n]+$/u)
export const teamMemberFields = {
  name: label, duty: z.string().trim().min(1).max(240).regex(/^[^\r\n]+$/u), independent: z.boolean(),
}
const revision = z.number().int().positive()
const member = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing'), role_id: z.uuid(), version: revision, ...teamMemberFields }),
  z.strictObject({ kind: z.literal('new'), ...teamMemberFields }),
])

export const teamNameKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
export const teamDefinition = z.strictObject({
  name: label,
  goal: z.string().trim().max(600),
  enabled: z.boolean(),
  members: z.array(member).min(1).max(32),
})
export type TeamDefinition = z.infer<typeof teamDefinition>
export type TeamMember = TeamDefinition['members'][number]
export type TeamRole = { id: string; version: number; name: string; brief: string; enabled: boolean }
export type TeamEntry = { id: string; revision: number; definition: TeamDefinition }
export type TeamRun = {
  origin: import('./local-task-center.ts').TaskLedgerOrigin
  taskId:string;runId:string;title:string;at:string;status:string;team:string;revision:number;actors:string[]
}
export type TeamRunPage = { id:string; base:number; items:TeamRun[]; tasks:number; runs:number; more:boolean; page:number }
export type TeamDirectory = { scope: string; teams: TeamEntry[]; roles: TeamRole[] }
export type TeamSource = 'manual' | 'assistant' | 'assisted_edit'
export type TeamOperation = 'create' | 'update' | 'remove'
export type TeamReceipt = {
  team_id: string; revision: number; operation: TeamOperation; source: TeamSource; created_at: string
}
export type TeamHistory = TeamReceipt & { before: TeamDefinition | null; after: TeamDefinition | null }

const scope = z.string().regex(/^[a-f0-9]{64}$/u)
const target = { team_id: z.uuid(), base: revision }
const confirmation = { request_id: z.uuid(), confirmed: z.literal(true), scope }
export const teamCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('team-list') }),
  z.strictObject({ action: z.literal('team-runs'), ...target, page:z.number().int().min(1).max(1_000_000) }),
  z.strictObject({ action: z.literal('team-history'), before: z.number().int().positive().optional() }),
  z.strictObject({
    action: z.literal('team-propose'), scope, instruction: z.string().trim().min(1).max(2000),
    target: z.union([z.literal('auto'), z.strictObject(target), z.null()]),
    draft: teamDefinition.optional(),
  }),
  z.strictObject({
    action: z.literal('team-save'), ...confirmation, target: z.strictObject(target).nullable(),
    definition: teamDefinition, proposal_id: z.uuid().optional(),
  }),
  z.strictObject({ action: z.literal('team-remove'), ...confirmation, ...target }),
])
export type TeamCommand = z.infer<typeof teamCommand>
export type TeamProposal = {
  kind: 'proposal'; target: { team_id: string; base: number } | null
  proposal_id: string; definition: TeamDefinition
} | { kind: 'clarify'; message: string }

export const existingMember = (r: TeamRole, job = r.brief): TeamMember => ({
  kind: 'existing', role_id: r.id, version: r.version, name: r.name, duty: job, independent: false,
})

/** Compare the team's own fields. Refreshing a role's display name or version isn't a team edit. */
export function sameTeam(a: TeamDefinition, b: TeamDefinition): boolean {
  return a.name === b.name && a.goal === b.goal && a.enabled === b.enabled &&
    a.members.length === b.members.length && a.members.every((v, i) => {
      const w = b.members[i]!
      return w.independent === v.independent && w.duty === v.duty &&
        (v.kind === 'existing' ? w.kind === 'existing' && v.role_id === w.role_id :
          w.kind === 'new' && w.name === v.name)
    })
}

export function teamIssue(team: TeamDefinition, view: TeamDirectory, id?: string) {
  if (!team.name.trim()) return '请填写团队名称'
  if (!team.members.length) return '请添加执行角色'
  if (view.teams.some(t => t.id !== id && teamNameKey(t.definition.name) === teamNameKey(team.name)))
    return '团队名称已存在，请更换名称'
  const seen = new Set<string>()
  const retained = view.teams.find(t => t.id === id)?.definition.members ?? []
  const blocked = new Set(['主脑', '系统', '用户', '本人', '你', 'orc'])
  for (const [i, m] of team.members.entries()) {
    const name = teamNameKey(m.name)
    if (!name || !m.duty.trim()) return '请补全第 ' + (i + 1) + ' 位成员的名称和职责'
    if (blocked.has(name)) return '该角色名称由系统保留'
    if (seen.has(name)) return '团队内有重复角色，请核对第 ' + (i + 1) + ' 位成员'
    seen.add(name)
    if (m.kind === 'existing') {
      const r = view.roles.find(v => v.id === m.role_id)
      if (!r || r.version !== m.version || r.name !== m.name) return '角色已变更，请刷新后核对'
      if (!r.enabled && (team.enabled || !retained.some(v => v.kind === 'existing' && v.role_id === r.id))) return r.name + ' 已停用，请先替换或启用该角色'
    } else {
      if (view.roles.some(r => teamNameKey(r.name) === name)) return '角色「' + m.name + '」已存在，请从角色库添加'
    }
  }
  if (!teamDefinition.safeParse(team).success) return '请检查名称、职责、交付目标及成员数量'
}
