import { displayRoleField, roleFieldNames } from './role-assistant.tsx'
import type { RoleDirectory } from './role-overview.tsx'
import { formatTaskDate } from './task-run-steps.tsx'

const stateLabels = {
  pending: '待采纳', accepted: '已采纳', dismissed: '已忽略', undone: '已撤销',
}
const creationFields = ['name', 'brief', 'projects']
export type RoleProposalAction = 'accept' | 'dismiss' | 'undo'

export function RoleProposalRecord({ proposal, projects, createsRole, disabled, vote }: {
  proposal: RoleDirectory['proposals'][number]
  projects: RoleDirectory['projects']
  createsRole: boolean
  disabled: boolean
  vote?: (action: RoleProposalAction, fields: string[]) => void
}) {
  const counts = { pending: 0, accepted: 0, dismissed: 0, undone: 0 }
  for (const change of proposal.changes) counts[change.state]++
  const pending = proposal.changes.filter(change => change.state === 'pending').map(change => change.field)
  const required = createsRole ? proposal.changes.filter(change => creationFields.includes(change.field)) : []
  const cannotCreate = required.some(change => change.state !== 'pending')
  const scope = proposal.project ? (projects.find(project => project.id === proposal.project)?.label ?? '原项目') : '全局默认'

  return <details className="role-proposal">
    <summary>
      <span className="role-proposal-title">
        <strong>{proposal.role_name&&proposal.role_name+' · '}{proposal.role_id ? '角色优化' : '新角色建议'}</strong>
        <time dateTime={proposal.created_at}>{formatTaskDate(proposal.created_at)}</time>
      </span>
      <span className="role-proposal-source">{scope} · {proposal.task_title ?? '任务 ' + proposal.task_id}</span>
      <span className="role-proposal-status">
        {(Object.keys(stateLabels) as (keyof typeof stateLabels)[]).map(state => counts[state] > 0 &&
          <span key={state} data-state={state}>{stateLabels[state]} {counts[state]}</span>)}
        {!proposal.changes.length && <span>暂无可查看的改动</span>}
      </span>
    </summary>
    <div className="role-proposal-body">
      {cannotCreate && <p>创建角色所需字段已被忽略。</p>}
      {vote && !!pending.length && !cannotCreate && <div className="role-proposal-actions">
        <button type="button" disabled={disabled} onClick={() => vote('accept', pending)}>采纳全部 {pending.length} 项</button>
      </div>}
      {proposal.changes.map(change => {
        const field = change.field
        const shown = (value: unknown) => displayRoleField(field, value, projects)
        return <div className="role-proposal-change" key={field}>
          <div className="role-proposal-change-head">
            <strong>{roleFieldNames[field] ?? field}</strong>
            <span className="role-proposal-status"><span data-state={change.state}>{stateLabels[change.state]}</span></span>
          </div>
          <div className="role-proposal-comparison">
            <div><small>修改前</small><div>{shown(change.before)}</div></div>
            <div><small>建议改为</small><div>{shown(change.after)}</div></div>
          </div>
          {change.conflict && <div className="role-help"><strong>当前设定已有其他修改</strong><div>{shown(change.current)}</div></div>}
          <p>{change.reason}</p>
          {vote && change.state === 'pending' && <div className="role-proposal-actions">
            {!cannotCreate && <button type="button" disabled={disabled}
              onClick={() => vote('accept', [...new Set([...required.map(item => item.field), field])])}>
              {createsRole ? '创建角色并采纳此项' : '采纳此项'}
            </button>}
            <button type="button" disabled={disabled} onClick={() => vote('dismiss', [field])}>忽略</button>
          </div>}
          {vote && change.state === 'accepted' && (proposal.role_id || !creationFields.includes(field)) &&
            <div className="role-proposal-actions"><button type="button" disabled={disabled} onClick={() => vote('undo', [field])}>撤销采纳</button></div>}
        </div>
      })}
    </div>
  </details>
}
