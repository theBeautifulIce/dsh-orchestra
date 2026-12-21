import { existingMember, teamNameKey, type TeamDefinition, type TeamMember, type TeamRole } from '../../core/role-team.ts'

const position = (name: string, duty: string, independent = false): TeamMember =>
  ({ kind: 'new', name, duty, independent })

const presets = [
  {
    name: '开发交付', goal: '按验收清单完成开发、独立测试和交付。',
    members: [
      position('产品经理', '明确需求范围，提交验收清单'),
      position('架构师', '明确模块边界，提交设计方案'),
      position('开发工程师', '完成开发，提交变更和自测记录'),
      position('测试工程师', '独立核对验收清单，提交测试报告', true),
      position('交付经理', '核对版本与遗留事项，整理交付说明'),
    ],
  },
  {
    name: '安全合规审查', goal: '依据既有制度、配置记录和整改材料出具审查意见。',
    members: [
      position('合规专员', '整理审查材料与适用制度'),
      position('配置审核员', '依据制度核对已有配置记录，整理差异'),
      position('整改协调员', '汇总整改材料和未结事项'),
      position('合规复核员', '独立复核材料，出具验收意见', true),
    ],
  },
]

export function TeamPresets({ team, apply, blank }: { blank:()=>void; team: TeamDefinition; apply(next: TeamDefinition): void }) {
  return <div className="tm-presets">
    <div><b>选择建队方式</b><p>从零添加成员、复用角色库，或选择预设并逐岗核对。</p></div>
    <div className="tm-actions">
      <button type="button" onClick={blank}>从零创建</button>
      {presets.map(p => <button key={p.name} type="button" onClick={() => apply({
        ...team, name: p.name + '团队', goal: p.goal,
        members: p.members.map(m => ({ ...m })),
      })}>{p.name} · {p.members.length} 岗</button>)}
    </div>
  </div>
}

/** Never bind a role by name alone. Its current version must be explicitly selected. */
export function MatchingRole({ member, roles, reuse }: {
  member: TeamMember; roles: TeamRole[]; reuse(next: TeamMember): void
}) {
  const key = teamNameKey(member.name)
  if (!key || member.kind !== 'new') return null
  const matches = roles.filter(role => teamNameKey(role.name) === key)
  const [role] = matches
  if (!role) return null
  return <div className="tm-match">
    {matches.length > 1 ? <small>有多个同名角色，请更名或移除后从角色库选择。</small>
      : !role.enabled ? <small>同名角色已停用，请更名或先在角色库启用。</small>
      : <>
        <small>角色库 v{role.version}　{role.brief}</small>
        <button type="button" onClick={() => reuse({
          ...existingMember(role, member.duty), independent: member.independent,
        })}>复用「{role.name}」</button>
      </>}
  </div>
}
