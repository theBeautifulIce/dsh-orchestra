import { useLayoutEffect, useRef, useState } from 'react'
import { MatchingRole, TeamPresets } from './team-presets.tsx'
import { existingMember, type TeamDefinition, type TeamDirectory, type TeamMember } from '../../core/role-team.ts'

type Props = {
  allowPresets: boolean
  view: TeamDirectory
  team: TeamDefinition
  change: (next: TeamDefinition, source?: 'preset') => void
}

export function TeamEditor({ view, team, change, allowPresets }: Props) {
  const name = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState('')
  const members = team.members
  const list = useRef<HTMLOListElement>(null)
  const reused = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (reused.current === null) return
    list.current?.children[reused.current]?.querySelector('select')?.focus()
    reused.current = null
  }, [members])
  const update = (items: TeamMember[]) => change({ ...team, members: items })
  const replace = (index: number, item: TeamMember) => update(members.map((m, i) => i === index ? item : m))
  function move(index: number, by: number) {
    const items = [...members]
    items.splice(index + by, 0, ...items.splice(index, 1))
    update(items)
  }
  const available = view.roles.filter(r => r.enabled &&
    !members.some(m => m.kind === 'existing' && m.role_id === r.id))
  const choices = available.filter(r => r.name.includes(filter.trim()) || r.brief.includes(filter.trim()))
  return <div className="tm-form">
    {allowPresets && !members.length && <TeamPresets team={team} blank={()=>name.current?.focus()} apply={next => {
      setFilter('')
      change(next, 'preset')
      name.current?.focus()
    }}/>}
    <div className="tm-identity">
      <label>团队名称<input ref={name} maxLength={64} value={team.name} placeholder="例如，开发交付团队"
        onChange={e => change({ ...team, name: e.target.value })}/></label>
      <label>交付目标<input maxLength={600} value={team.goal} placeholder="可选，填写团队共同交付的成果"
        onChange={e => change({ ...team, goal: e.target.value })}/></label>
    </div>
    <div className="tm-row"><h3>成员分工 <small>{members.length} / 32</small></h3>
      <label className="tm-check"><input type="checkbox" checked={team.enabled}
        onChange={e => change({ ...team, enabled: e.target.checked })}/>启用团队</label>
    </div>
    <p>顺序用于展示分工。独立复核表示该成员负责检查其他成员的交付物。</p>
    <ol className="tm-members" ref={list}>
      {members.map((member, i) => <li key={i} aria-label={'成员 ' + (i + 1)}>
        <span className="tm-number">{String(i + 1).padStart(2, '0')}</span>
        {member.kind === 'new'
          ? <label>新增角色<input maxLength={64} value={member.name} placeholder="填写角色名"
            onChange={e => replace(i, { ...member, name: e.target.value })}/></label>
          : <label>角色库<select value={member.role_id} onChange={e => {
            const role = available.find(v => v.id === e.target.value)
            if (role) replace(i, { ...existingMember(role, member.duty), independent: member.independent })
          }}>
            <option value={member.role_id}>{member.name}</option>
            {available.map(r => <option key={r.id} value={r.id}>{r.name} · {r.brief}</option>)}
          </select></label>}
        <label>团队职责<input maxLength={240} value={member.duty} placeholder="负责什么，交付什么"
          onChange={e => replace(i, { ...member, duty: e.target.value })}/></label>
        <div className="tm-actions">
          <label className="tm-check"><input type="checkbox" checked={member.independent}
            onChange={e => replace(i, { ...member, independent: e.target.checked })}/>独立复核</label>
          <button aria-label={'上移第 ' + (i + 1) + ' 位成员'} disabled={!i} onClick={() => move(i, -1)}>↑</button>
          <button aria-label={'下移第 ' + (i + 1) + ' 位成员'} disabled={i === members.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button className="tm-link" onClick={() => update(members.filter((_, n) => i !== n))}>移除</button>
        </div>
        <MatchingRole member={member} roles={view.roles} reuse={next => { reused.current = i; replace(i, next) }}/>
      </li>)}
    </ol>
    {members.length < 32 && <div className="tm-add">
      {available.length > 0 && <>
        {available.length > 8 && <input aria-label="筛选角色" value={filter} placeholder="搜索角色名或职责"
          onChange={e => setFilter(e.target.value)}/>}
        <select aria-label="从角色库添加" value="" onChange={e => {
          const role = choices.find(r => r.id === e.target.value)
          if (role) { update([...members, existingMember(role)]); setFilter('') }
        }}>
          <option value="" disabled>{choices.length ? '从角色库添加 · ' + choices.length : '未找到匹配角色'}</option>
          {choices.map(r => <option key={r.id} value={r.id}>{r.name} · {r.brief}</option>)}
        </select>
      </>}
      <button onClick={() => update([...members, { kind: 'new', name: '', duty: '', independent: false }])}>＋ 新建角色</button>
    </div>}
  </div>
}
