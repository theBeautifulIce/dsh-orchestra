import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../api/client.ts'
import type { RoleChatResult } from '../../service/fixed-role-chat.ts'
import { RoleToolGroups } from './role-choice-picker.tsx'

export const roleFieldNames: Record<string, string> = {
  name: '名称', brief: '简介', tags: '标签', enabled: '接收新任务', projects: '适用项目',
  overrides: '项目配置', instructions: '角色设定', tools: '工具', plugins: '执行端插件', skills: '技能',
  mcp: 'MCP 工具', model: '默认模型', memory: '项目记忆查询', endpoint: '执行环境',
  'template.max_results': '最多结果数', 'template.expression': '表达规范',
  'template.require_attachment': '必须附正式文件',
}

type Project = { id: string; label: string }
type Target = { id: string; definition: { name: string; brief: string; projects: string[] } }
type Message = { speaker: '你' | '主脑'; text: string }

export function displayRoleField(field: string, value: unknown, projects: Project[]) {
  if (value == null || value === '') return field === 'model' ? '沿用任务模型路由' : '未设置'
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (Array.isArray(value)) {
    if (!value.length) return field === 'projects' ? '所有项目' : '无'
    if(field==='tools')return <RoleToolGroups ids={value.filter((id):id is string=>typeof id==='string')}/>
    return value.map(item => field === 'projects' ? projects.find(p => p.id === item)?.label ?? item : item).join('、')
  }
  if (field === 'endpoint') return value === 'local' ? '当前 DSH（本机）' : '已配对的独立端'
  if (field === 'memory') return value === 'off' ? '关闭查询' : '允许查询任务所属项目'
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
}

export function RoleAssistant({
  writer, roles, projects, initialRole, initialProject, onApplied, onClose,
}: {
  writer: ApiClient; roles: Target[]; projects: Project[]
  initialRole: string | null; initialProject: string | null
  onApplied: (id: string) => Promise<void>; onClose: () => void
}) {
  const [roleId, setRoleId] = useState(initialRole ?? '')
  const [project, setProject] = useState(initialProject ?? '')
  const [message, setMessage] = useState('')
  const [turn, setTurn] = useState<RoleChatResult>()
  const [history, setHistory] = useState<Message[]>([])
  const [busy, setBusy] = useState<'ask' | 'apply'>()
  const [error, setError] = useState('')
  const request = useRef<AbortController>()
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [history])
  useEffect(() => {
    input.current?.focus()
    return () => request.current?.abort()
  }, [])
  const locked = !!turn?.changes.length || !!busy
  const target = roles.find(role => role.id === (turn?.role_id ?? roleId))
  const available = projects.filter(p => p.id === project || !target?.definition.projects.length || target.definition.projects.includes(p.id))
  const nameCounts = new Map<string, number>()
  for (const {definition} of roles) nameCounts.set(definition.name, (nameCounts.get(definition.name) ?? 0) + 1)
  const scopeUnavailable = !!project && !!target?.definition.projects.length && !target.definition.projects.includes(project)
  const scope = projects.find(p => p.id === project)?.label ?? '全局默认'
  const required = turn?.required ?? []
  const pending = turn?.changes ?? []
  function resetTarget() {
    if (!turn) return
    if (turn.kind === 'clarify' && !message.trim()) setMessage(history.filter(m => m.speaker === '你').at(-1)?.text ?? '')
    setRoleId(turn.role_id ?? roleId)
    setTurn(undefined)
    setHistory([])
    setError('')
  }
  const chooseRole = (id: string) => {
    resetTarget()
    setRoleId(id)
  }
  async function exchange(fields?: string[]) {
    const text = message.trim()
    if (request.current || scopeUnavailable || (fields ? !turn || !fields.length : !text)) return
    const ctrl = new AbortController()
    request.current = ctrl
    setBusy(fields ? 'apply' : 'ask')
    setError('')
    try {
      const version = turn && { draft_id: turn.draft_id, revision: turn.revision }
      const body = fields
        ? { action: 'role-chat-apply', ...version, fields: [...new Set([...required, ...fields])] }
        : { action: 'role-chat', ...version, role_id: turn?.role_id ?? (roleId || null),
            project: project || null, message: text }
      const { data } = await writer.post<RoleChatResult>('/v1/local-roles', body, ctrl.signal)
      if (ctrl.signal.aborted) return
      setTurn(data)
      setHistory(prior => [...prior, ...(!fields ? [{ speaker: '你' as const, text }] : []),
        { speaker: '主脑' as const, text: data.message }])
      if (!fields) setMessage('')
      if (fields && data.role_id) {
        try { await onApplied(data.role_id) }
        catch { if (!ctrl.signal.aborted) setError('变更已采纳，角色列表暂未刷新。重新打开角色管理可查看最新设定。') }
      }
    } catch (cause) {
      if (!ctrl.signal.aborted) setError(cause instanceof Error ? cause.message : '请求失败，请重试。')
    } finally {
      if (!ctrl.signal.aborted) { request.current = undefined; setBusy(undefined) }
    }
  }

  return <section className="role-assistant" aria-label="让主脑配置">
    <div className="role-toolbar"><h2>让主脑配置</h2><button type="button" disabled={busy === 'apply'} onClick={onClose}>返回角色管理</button></div>
    <div className="role-actions">
      <label>目标角色 <select value={turn?.role_id ?? roleId} disabled={locked || !!initialRole}
        onChange={e => chooseRole(e.currentTarget.value)}>
        <option value="">创建新角色</option>
        {roles.map(r => <option key={r.id} value={r.id} disabled={!!project && !!r.definition.projects.length && !r.definition.projects.includes(project)}>
          {r.definition.name}{nameCounts.get(r.definition.name)! > 1 ? ' · ' + r.definition.brief + ' · ' + r.id.slice(-8) : ''}
        </option>)}
        {turn?.role_id && !target && <option value={turn.role_id}>新建角色</option>}
      </select></label>
      <label>配置范围 <select value={project} disabled={locked} onChange={e => { resetTarget(); setProject(e.currentTarget.value) }}>
        <option value="">全局默认</option>{available.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select></label>
    </div>
    <div className="role-chat-history" ref={log} role="log" aria-label="配置对话" aria-live="polite">
      {history.map((m, i) => <div key={i}><strong>{m.speaker}</strong><p>{m.text}</p></div>)}
    </div>
    {!!pending.length && <section aria-label="待采纳变更">
      <div className="role-toolbar"><h3>待采纳变更 · {scope}</h3><button disabled={!!busy}
        onClick={() => void exchange(pending.map(c => c.field))}>采纳全部 {pending.length} 项</button></div>
      {!!required.length && <p>首次创建角色一并采用{required.map(k => roleFieldNames[k] ?? k).join('、')}。</p>}
      {pending.map(change => <article key={change.field} className="role-diff">
        <strong>{roleFieldNames[change.field] ?? change.field}</strong>
        <del aria-label="修改前">{displayRoleField(change.field, change.before, projects)}</del>
        <ins aria-label="修改后">{displayRoleField(change.field, change.after, projects)}</ins>
        <p>{change.reason}</p>
        <button disabled={!!busy} onClick={() => void exchange([change.field])}>{required.length ? '创建角色并采纳此项' : '采纳此项'}</button>
      </article>)}
    </section>}
    {error && <p role="alert">{error}</p>}
    {scopeUnavailable && <p role="status">此角色不适用于所选项目，请选择它的适用项目或全局默认。</p>}
    {busy && <p role="status">{busy === 'apply' ? '正在采纳…' : '主脑正在处理…'}</p>}
    <form onSubmit={e => { e.preventDefault(); void exchange() }}>
      <label className="role-field">{turn ? '继续补充要求或提问' : '描述你的需求'}
        <textarea ref={input} value={message} disabled={!!busy} maxLength={2400} rows={3}
          onChange={e => setMessage(e.currentTarget.value)}
          placeholder={target ? '例如：只报最重要的两条结果，每条附测试日志。' : '例如：创建补丁审查员，重点查兼容性和回归，每条结论附证据。'} />
      </label>
      <button type="submit" disabled={!!busy || scopeUnavailable || !message.trim()}>发送</button>
    </form>
  </section>
}
