import type { ApiClient } from '../api/client.ts'
import { TeamRuns, type TeamPosition } from './team-runs.tsx'
import type { TeamRun } from '../../core/role-team.ts'
import { useState } from 'react'
import type { TeamDefinition, TeamDirectory, TeamEntry, TeamHistory, TeamReceipt } from '../../core/role-team.ts'

const actionText = { create: '创建', update: '修改', remove: '删除' }
const originText = { manual: '用户配置', assistant: '主脑拟定', assisted_edit: '主脑拟定 · 用户修订' }

/** Identify retained members by role id, including across renames. */
export function TeamChanges({ before, after }: { before: TeamDefinition; after: TeamDefinition }) {
  const changes: string[] = []
  if (before.name !== after.name) changes.push('团队更名为「' + after.name + '」')
  if (before.goal !== after.goal) changes.push(after.goal ? '修改交付目标' : '清空交付目标')
  if (before.enabled !== after.enabled) changes.push(after.enabled ? '启用团队' : '停用团队')
  const index = (team: TeamDefinition) => new Map(team.members.flatMap((m, i) =>
    m.kind === 'existing' ? [[m.role_id, { ...m, index: i }] as const] : []))
  const prior = index(before), next = index(after)
  const byMember = new Map<string, string[]>()
  const mark = (kind: string, name: string) => byMember.set(kind, [...(byMember.get(kind) ?? []), name])
  for (const [id, member] of prior) if (!next.has(id)) mark('移除', member.name)
  let last = -1, reordered = false
  for (const m of after.members) {
    const original = m.kind === 'existing' && prior.get(m.role_id)
    if (!original) { mark('加入', m.name); continue }
    if (original.duty !== m.duty) mark('职责调整', m.name)
    if (original.independent !== m.independent) mark(m.independent ? '设为独立复核' : '取消独立复核', m.name)
    if (original.index < last) reordered = true
    last = original.index
  }
  if (reordered) changes.push('调整成员顺序')
  for (const [kind, names] of byMember)
    changes.push(kind + ' ' + names.slice(0, 3).join('、') + (names.length > 3 ? ' 等 ' + names.length + ' 位' : ''))
  return changes.length ? <div className="tm-delta">{changes.map(line => <strong key={line}>{line}</strong>)}</div> : null
}

export function TeamVersion({ heading, team }: { heading: string; team: TeamDefinition }) {
  return <section className="tm-version">
    <small>{heading} · {team.enabled ? '已启用' : '已停用'}</small>
    <h3>{team.name}</h3>
    {team.goal && <p>{team.goal}</p>}
    <ol>{team.members.map((m, index) => <li key={index}>
      <strong>{m.name}</strong>{m.kind === 'new' && <em>新增角色</em>}{m.independent && <em>独立复核</em>}
      <p>{m.duty}</p>
    </li>)}</ol>
  </section>
}

export function TeamRecords({ items }: { items: TeamHistory[] }) {
  return <div className="tm-records">{items.map(record => <details key={record.team_id + record.revision}>
    <summary>
      <strong>{actionText[record.operation]} · {(record.after ?? record.before)?.name}</strong>
      <span>{record.revision > 1 && 'v' + (record.revision - 1) + ' → '}v{record.revision}</span>
      <span>{originText[record.source]} · 用户确认</span>
      <time dateTime={record.created_at}>{new Date(record.created_at).toLocaleString('zh-CN', { hour12: false })}</time>
    </summary>
    <p>团队编号　<code>{record.team_id}</code></p>
    {record.before && record.after && <TeamChanges before={record.before} after={record.after}/>}
    <div className="tm-versions">
      {record.before && <TeamVersion heading="变更前" team={record.before}/>}
      {record.after && <TeamVersion heading="变更后" team={record.after}/>}
    </div>
  </details>)}</div>
}

function Assignment({ entry }: { entry: TeamEntry }) {
  const [copy, setCopy] = useState<'copied' | 'manual'>()
  const { name, members, goal } = entry.definition
  const text = [
    '本次分工参考「' + name + '」v' + entry.revision,
    ...(goal ? ['团队目标　' + goal] : []),
    ...members.map((m, i) => (i + 1) + '. ' + m.name + (m.independent ? '（独立复核）' : '') + '　' + m.duty),
  ].join('\n')
  return <div className="tm-assignment">
    <div className="tm-actions">
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopy('copied') }
        catch { setCopy('manual') }
      }}>复制分工</button>
      <p role="status">{copy === 'copied' ? '分工已复制，粘贴到新任务后核对实际人选。' :
        copy === 'manual' ? '自动复制不可用，请选中下方分工复制。' : '复制内容只作参考，实际人选以确认的分工为准。'}</p>
    </div>
    {copy === 'manual' && <textarea aria-label="本次分工" rows={5} readOnly value={text} onFocus={e => e.target.select()}/>}
  </div>
}

export type TeamFilter={filter:string;status:string;limit:number;id?:string;history?:TeamPosition}
type ListProps = {
  writer:ApiClient; openRun?:(item:TeamRun,scope:TeamFilter)=>void
  scope:TeamFilter; change:(next:TeamFilter)=>void; onRole?:(id:string)=>void
  view: TeamDirectory
  mind: boolean
  onPlan?: (entry: TeamEntry, mode?:'team-drafts') => void
  modify: (entry: TeamEntry, action: 'edit' | 'toggle' | 'remove' | 'ask') => void
}

export function TeamList({ writer,openRun,view, mind, modify, onPlan,scope,change,onRole }: ListProps) {
  const {filter,status,limit}=scope
  const teams = view.teams.filter(({ id,definition: d }) =>
    (!scope.id||scope.id===id)&&(!status||d.enabled===(status==='enabled'))&&
    [d.name, d.goal, ...d.members.map(m => m.name)].some(s => s.toLowerCase().includes(filter.trim().toLowerCase())))
  const inactive = new Set(view.roles.filter(r => !r.enabled).map(r => r.id))
  return <>
    <div className="tm-row">
      <h2>团队目录 <small>{view.teams.length}</small></h2>
      <div className="tm-actions">
        {scope.id&&<button onClick={()=>change({filter:'',status:'',limit:10})}>查看所有团队</button>}
        <input type="search" aria-label="筛选团队" value={filter} placeholder="团队、目标或角色"
          onChange={e=>change({filter:e.target.value,status,limit:10})}/>
        <select aria-label="团队状态" value={status} onChange={e=>change({filter,status:e.target.value,limit:10})}>
          <option value="">全部状态</option><option value="enabled">已启用</option><option value="disabled">已停用</option>
        </select>
      </div>
    </div>
    {!teams.length && <p>{scope.id?'原团队已变更或不可见':filter||status ? '未找到匹配的团队' : '暂无团队。可以交给主脑拟定，也可以从零添加成员。'}</p>}
    {teams.slice(0, limit).map(entry => {
      const { name, enabled, goal, members } = entry.definition
      const unavailable = members.filter(m => m.kind === 'existing' && inactive.has(m.role_id))
      const history=scope.history?.id===entry.id?scope.history:undefined
      return <article key={entry.id} className="tm-entry">
        <div>
          <h3>{name} <small>v{entry.revision} · {enabled ? '已启用' : '已停用'} · {members.length} 人</small></h3>
          {goal && <p>{goal}</p>}
          {unavailable.length > 0 && <p className="tm-warning">角色停用 · {unavailable.map(m => m.name).join('、')}</p>}
          <details><summary>查看分工 · {members.slice(0, 4).map(m => m.name).join('、')}{members.length > 4 && ' 等'}</summary>
            <p>团队编号　<code>{entry.id}</code></p>
            <ol>{members.map((m, i) => <li key={i}>{m.kind==='existing'&&onRole?<button className="tm-link" type="button" onClick={()=>onRole(m.role_id)}>{m.name}</button>:<strong>{m.name}</strong>}{m.independent && <em>独立复核</em>}　{m.duty}</li>)}</ol>
            {enabled && !unavailable.length && <Assignment key={entry.revision} entry={entry}/>}
          </details>
        </div>
        <div className="tm-actions">
          {openRun&&<button type="button" aria-expanded={!!history} onClick={()=>change({...scope,history:history?undefined:{id:entry.id,page:1}})}>
            {history?'收起执行记录':'执行记录'}</button>}
          {onPlan && <button onClick={()=>onPlan(entry,'team-drafts')}>关联草稿</button>}
          {onPlan && enabled && !unavailable.length && <button className="tm-primary" onClick={()=>onPlan(entry)}>用此团队新建任务</button>}
          {mind && <button onClick={() => modify(entry, 'ask')}>主脑调整</button>}
          <button onClick={() => modify(entry, 'edit')}>编辑</button>
          {!mind && <>
            <button onClick={() => modify(entry, 'toggle')}>{enabled ? '停用' : '启用'}</button>
            <button className="tm-link" onClick={() => modify(entry, 'remove')}>删除</button>
          </>}
        </div>
        {openRun&&history&&<TeamRuns writer={writer} team={entry} position={history}
          key={entry.revision+'-'+history.page} change={next=>change({...scope,history:next})}
          open={item=>openRun(item,{...scope,history:{...history,focus:item.runId}})}/>}
      </article>
    })}
    {teams.length > limit && <button onClick={() => change({...scope,limit:limit+10})}>显示更多团队</button>}
  </>
}

export function receiptText(receipt: TeamReceipt, name: string) {
  return name + ' · 已' + actionText[receipt.operation] + ' v' + receipt.revision + '　' +
    originText[receipt.source] + ' · 用户确认'
}
