import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  sameTeam, teamDefinition, teamIssue, type TeamCommand, type TeamDefinition, type TeamDirectory,
  type TeamEntry, type TeamHistory, type TeamProposal, type TeamReceipt,
} from '../../core/role-team.ts'
import { ApiError, createApiClient } from '../api/client.ts'
import { centerClient, createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'
import type { RoleLeaveGuard } from './role-manager.tsx'
import { roleRead } from './role-reads.ts'
import { TeamEditor } from './team-editor.tsx'
import { type TeamFilter, TeamChanges, TeamList, TeamRecords, TeamVersion, receiptText } from './team-records.tsx'
import { TEAM_CSS } from './team-styles.ts'

import { RoleProposalRecord } from './role-proposal-history.tsx'
import { ROLE_SETTINGS_CSS } from './role-settings-styles.ts'
import type { RoleDirectory } from './role-overview.tsx'

type RoleLog = Pick<RoleDirectory,'projects'|'proposals'|'proposal_next'> & {offset:number}
type Page = { history: TeamHistory[]; next: number | null }
type Draft = {
  team: TeamDefinition; original?: TeamEntry; proposal?: string
  nameEdited?: boolean; goalEdited?: boolean
}

/** Keep field provenance in this editor only, including across preview and back. */
function updateDraft(draft: Draft, team: TeamDefinition, source?: 'preset'): Draft {
  if (source === 'preset') {
    return { ...draft, team: {
      ...team,
      name: draft.nameEdited ? draft.team.name : team.name,
      goal: draft.goalEdited ? draft.team.goal : team.goal,
    } }
  }
  return {
    ...draft, team,
    nameEdited: draft.nameEdited || team.name !== draft.team.name,
    goalEdited: draft.goalEdited || team.goal !== draft.team.goal,
  }
}
type Commit = Extract<TeamCommand, { action: 'team-save' | 'team-remove' }>
type Props = {
  mode: 'mind' | 'teams'
  leaveGuard: RoleLeaveGuard
  backToTasks?: () => void
  onPlan?: (entry: TeamEntry, mode?:'team-drafts') => void
  openRun?:(item:import('../../core/role-team.ts').TeamRun,scope:TeamFilter)=>void
  onRole?:(role:string,scope:TeamFilter)=>void; initialFilter?:TeamFilter
  supervision?: import('react').ReactNode
  navigate: (mode: Props['mode'] | 'roles') => void
}
const targetOf = (entry?: TeamEntry) => entry ? { team_id: entry.id, base: entry.revision } : null
const example = '创建一个开发交付团队，包含产品经理、架构师、开发工程师、测试工程师和交付经理。由测试工程师独立复核，明确每个角色的交付物。'

export function TeamWorkbench({ mode, backToTasks, leaveGuard, navigate, onPlan, supervision, initialFilter, onRole, openRun }: Props) {
  const mind = mode === 'mind'
  const client = useMemo(() => centerClient(), [])
  const writer = useMemo(() => createApiClient(localPanelBase, createCenterFetcher('role-manager')), [])
  const [view, setView] = useState<TeamDirectory>()
  const [history, setHistory] = useState<Page|RoleLog>()
  const roleLog=history&&'proposals' in history?history:undefined
  const [pages, setPages] = useState<number[]>([])
  const [listScope,changeList]=useState<TeamFilter>(initialFilter??{filter:'',status:'',limit:10})
  const [selection, select] = useState('auto')
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<Draft>()
  const [review, setReview] = useState<Commit>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [busy, setBusy] = useState('')
  const [exit, setExit] = useState<{ go: () => void; keep?: () => void }>()
  const request = useRef<{ctrl:AbortController;directoryRead:boolean} | null>(null)
  const prompt = useRef<HTMLTextAreaElement>(null)
  const top = useRef<HTMLElement>(null)
  const focus = () => top.current?.scrollIntoView?.({ block: 'start' })
  const dirty = !!draft || !!review || !!text.trim()

  const run = useCallback(async (label: string, fn: (signal: AbortSignal) => Promise<void>, directoryRead=false) => {
    if (request.current) return
    const ctrl = new AbortController()
    request.current = {ctrl,directoryRead}
    setError('')
    setExpired(false)
    setBusy(label)
    try {
      await fn(ctrl.signal)
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setExpired(err instanceof ApiError && err.code === 'OPERATION_EXPIRED')
        setError(err instanceof ApiError ? err.message : '请求未完成，请刷新核实结果后重试')
        focus()
      }
    } finally {
      if (request.current?.ctrl === ctrl) {
        request.current = null
        setBusy('')
      }
    }
  }, [])

  const load = useCallback(async (signal: AbortSignal) => {
    const result = await roleRead(() => writer.post<TeamDirectory>('/v1/local-roles', { action: 'team-list' }, signal), client, signal)
    signal.throwIfAborted()
    if(!Array.isArray(result.data?.teams)||!Array.isArray(result.data.roles))
      throw Error('团队目录暂不可用，请重新读取。')
    setView(result.data)
  }, [client, writer])
  useEffect(() => {
    void run('正在读取团队', load, true)
    return () => { request.current?.ctrl.abort(); request.current = null }
  }, [load, run])
  useLayoutEffect(() => {
    leaveGuard.current = (go, keep) => {
      if (request.current && !request.current.directoryRead) { keep?.(); return }
      if (dirty) { setExit({ go, keep }); focus() } else go()
    }
    return () => { leaveGuard.current = undefined }
  }, [dirty, leaveGuard])
  function reset() {
    setDraft(undefined)
    setText('')
    select('auto')
    setReview(undefined)
    setHistory(undefined)
    setPages([])
    setError('')
    setNotice('')
    focus()
  }
  function closeHistory() {
    if (request.current) {
      if (!request.current.directoryRead) return
      request.current.ctrl.abort()
      request.current = null
      setBusy('')
    }
    reset()
  }
  function refresh() {
    reset()
    setView(undefined)
    void run('正在读取团队', load, true)
  }
  function proposals(offset=0){
    void run('正在读取角色建议',async signal=>{
      const result=await roleRead(()=>client.get<Omit<RoleLog,'offset'>>('/v1/local-roles',{history:'proposals',offset},signal),client,signal)
      signal.throwIfAborted()
      if(!Array.isArray(result.data.proposals)||!Array.isArray(result.data.projects)||!('proposal_next' in result.data))
        throw Error('角色建议暂不可用，请重新读取。')
      setHistory({...result.data,offset})
      focus()
    },true)
  }
  function records(cursors: number[] = []) {
    void run('正在读取记录', async signal => {
      const result = await writer.post<Page>('/v1/local-roles', { action: 'team-history', before: cursors.at(-1) }, signal)
      signal.throwIfAborted()
      setHistory(result.data)
      setPages(cursors)
      focus()
    }, true)
  }
  function begin(entry?: TeamEntry, action: 'edit' | 'toggle' | 'remove' | 'ask' = 'edit') {
    setError('')
    setNotice('')
    focus()
    if (action === 'ask' && entry) {
      select(entry.id)
      prompt.current?.focus()
      return
    }
    const team: TeamDefinition = entry?.definition ?? { name: '', goal: '', members: [], enabled: true }
    const next = action === 'toggle' ? { ...team, enabled: !team.enabled } : team
    setDraft({ original: entry, team: next })
    if (action === 'remove' && entry) setReview({
      action: 'team-remove', request_id: crypto.randomUUID(), confirmed: true, scope: view!.scope,
      team_id: entry.id, base: entry.revision,
    })
    if (action === 'toggle') preview(next, entry)
  }

  function propose() {
    if (!view || !text.trim()) return
    const matched = view.teams.find(t => t.id === selection)
    const target = draft ? targetOf(draft.original) : selection === 'auto' ? 'auto' : targetOf(matched)
    const body: TeamCommand = {
      action: 'team-propose', scope: view.scope, instruction: text, target, draft: draft?.team,
    }
    setNotice('')
    void run('主脑正在拟定分工', async signal => {
      const { data } = await writer.post<TeamProposal>('/v1/local-roles', body, signal)
      signal.throwIfAborted()
      focus()
      if (data.kind === 'clarify') { setNotice(data.message); return }
      const original = view.teams.find(t => t.id === data.target?.team_id)
      setDraft({ team: data.definition, original, proposal: data.proposal_id })
      setText('')
      select('auto')
    })
  }
  function preview(team: TeamDefinition, entry?: TeamEntry) {
    const problem = teamIssue(team, view!, entry?.id)
    if (problem) { setError(problem); return }
    setError('')
    setNotice('')
    setReview({
      action: 'team-save', request_id: crypto.randomUUID(), scope: view!.scope, confirmed: true,
      definition: teamDefinition.parse(team), target: targetOf(entry), proposal_id: draft?.proposal,
    })
    focus()
  }

  function confirm() {
    if (!review || !draft) return
    void run('正在保存', async signal => {
      const { data } = await writer.post<TeamReceipt>('/v1/local-roles', review, signal)
      signal.throwIfAborted()
      reset()
      if(data.operation==='create'||(data.operation==='remove'&&listScope.id===data.team_id))
        changeList({filter:'',status:'',limit:10})
      setNotice(receiptText(data, draft.team.name))
      setView(undefined)
      await load(signal)
    })
  }
  const parsed = draft && teamDefinition.safeParse(draft.team)
  const issue = draft && view && (teamIssue(draft.team, view, draft.original?.id) ||
    (draft.original && parsed?.success && sameTeam(parsed.data, draft.original.definition) ? '分工未变化' : undefined))
  const removing = review?.action === 'team-remove'
  const newCount = draft?.team.members.filter(m => m.kind === 'new').length ?? 0
  const jump = (route: Parameters<Props['navigate']>[0]) => leaveGuard.current?.(() => navigate(route))
  const title = roleLog ? '角色建议记录' : history ? '团队变更记录' : review ? removing ? '确认删除团队' : '核对团队' :
    draft ? draft.original ? '调整团队' : '新建团队' : mind ? '主脑' : backToTasks ? '选择执行团队' : '团队管理'

  return <section ref={top} className="tm-page" aria-label={title}>
    <style>{TEAM_CSS}</style>
    <header className="tm-row">
      <div><h1>{title}</h1>{draft && !review && <small>
        {draft.proposal ? '主脑方案 · 待核对' : '手动配置'}{draft.original && ' · ' + draft.original.definition.name + ' v' + draft.original.revision}
      </small>}</div>
      {!draft && !history && <div className="tm-actions">
        {backToTasks ? <button disabled={!!busy && !request.current?.directoryRead} onClick={()=>leaveGuard.current?.(backToTasks)}>返回任务列表</button>
          : <button disabled={!!busy} onClick={() => jump(mind ? 'teams' : 'roles')}>{mind ? '团队管理' : '返回角色管理'}</button>}
        {!mind && <button disabled={!!busy} onClick={() => jump('mind')}>主脑组队</button>}
        <button disabled={!view || !!busy || dirty} onClick={() => records()}>团队变更记录</button>
        {mind&&<button disabled={!view||!!busy||dirty} onClick={()=>proposals()}>角色建议记录</button>}
        {mind && <button disabled={!view || !!busy} className="tm-primary"
          onClick={()=>{prompt.current?.focus();prompt.current?.scrollIntoView?.({block:'center'})}}>团队指令 ↓</button>}
        <button className={mind ? '' : 'tm-primary'} disabled={!view || !!busy || dirty} onClick={() => begin()}>＋ 新建团队</button>
      </div>}
      {history && <button disabled={!!busy && !request.current?.directoryRead} onClick={closeHistory}>返回{mind ? '主脑' : '团队管理'}</button>}
    </header>
    {backToTasks && !draft && !history && <p>选择「用此团队新建任务」，或先新建团队。分工保存到任务草稿，确认后才会启动。</p>}
    {exit && <div role="alert" className="tm-alert tm-row">离开将丢弃未保存的内容
      <div className="tm-actions"><button autoFocus onClick={() => { exit.keep?.(); setExit(undefined) }}>继续编辑</button>
        <button onClick={() => { setExit(undefined); exit.go() }}>放弃并离开</button></div>
    </div>}
    {busy && <div role="status" className="tm-alert tm-row">{busy}…
      {busy === '主脑正在拟定分工' && <button onClick={() => request.current?.ctrl.abort()}>取消生成</button>}
    </div>}
    {notice && <div role="status" className="tm-alert">{notice}</div>}
    {error && <div role="alert" className="tm-alert tm-row">
      {error}
      {expired && draft && <button onClick={() => {
        setDraft({ ...draft, proposal: undefined, nameEdited: true, goalEdited: true })
        setReview(undefined)
        setError('')
        setNotice('已保留分工，继续按手动配置核对并保存。')
      }}>转为手动草稿</button>}
      <button disabled={!!busy} onClick={() => leaveGuard.current?.(refresh)}>{dirty ? '重新加载目录' : '刷新'}</button>
    </div>}
    {mind && !draft && !history && !exit && supervision}
    {view && <fieldset disabled={!!busy || !!exit} className="tm-body">
      {roleLog ? <section className="tm-block">
        <style>{ROLE_SETTINGS_CSS}</style>
        <div className="tm-row">
          <p>按建议时间排列，显示各项的最新决定。采纳或撤销请到角色管理办理。</p>
          <div className="tm-actions tm-role-pages">
            <button disabled={!roleLog.offset} onClick={()=>proposals(Math.max(0,roleLog.offset-20))}>上一页</button>
            <span>第 {1+roleLog.offset/20} 页</span>
            <button disabled={roleLog.proposal_next==null} onClick={()=>proposals(roleLog.proposal_next!)}>下一页</button>
          </div>
        </div>
        {!roleLog.proposals.length&&<p>本页暂无可见的角色建议。</p>}
        <div className="role-proposals" style={{container:"roles / inline-size"}}>{roleLog.proposals.map(p=>
          <RoleProposalRecord key={p.proposal_id} proposal={p} projects={roleLog.projects} disabled createsRole={false}/>
        )}</div>
      </section> : history && 'history' in history ? <section className="tm-block">
        <div className="tm-row"><p>展开一条记录，核对变更前后的分工。</p>
          <div className="tm-actions">
            <button disabled={!pages.length} onClick={() => records(pages.slice(0, -1))}>上一页</button>
            <span>第 {pages.length + 1} 页</span>
            <button disabled={!history.next} onClick={() => records([...pages, history.next!])}>下一页</button>
          </div>
        </div>
        <TeamRecords items={history.history}/>
        {!history.history.length && <p>本页没有可查看的记录</p>}
      </section> : review && draft ? <section className="tm-block">
        <h2>{removing ? '删除「' + draft.team.name + '」' :
          '共 ' + draft.team.members.length + ' 位成员 · 复用 ' + (draft.team.members.length - newCount) + ' 位 · 新增 ' + newCount + ' 位'}</h2>
        <p>{removing ? '仍有关联草稿时无法删除。删除只解除团队关系，角色库和历史任务保留。' :
          '仅更新团队分工，已有角色的配置和任务保持原样。' + (newCount ? '新增角色将同步保存至全局角色库，职责用作初始说明和指令。' : '')}</p>
        {draft.original && review.action === 'team-save' &&
          <TeamChanges before={draft.original.definition} after={review.definition}/>}
        <div className="tm-versions">
          {draft.original && <TeamVersion heading={'变更前 · v' + draft.original.revision} team={draft.original.definition}/>}
          {review.action === 'team-save' && <TeamVersion heading={'待确认 · v' + ((draft.original?.revision ?? 0) + 1)} team={review.definition}/>}
        </div>
        <div className="tm-row tm-foot">
          <button onClick={() => { if (removing) reset(); else { setReview(undefined); setError(''); focus() } }}>{removing ? '取消' : '返回编辑'}</button>
          {removing&&draft.original&&onPlan&&<button onClick={()=>{const entry=draft.original!;reset();onPlan(entry,'team-drafts')}}>核对关联草稿</button>}
          <button className={removing ? 'tm-danger' : 'tm-primary'} onClick={confirm}>{removing ? '确认删除' : draft.original ? '确认修改' : '确认创建'}</button>
        </div>
      </section> : <>
        {(mind || draft) && <section className={draft ? 'tm-compose tm-follow' : 'tm-compose'}>
          {!draft && <div className="tm-row">
            <h2>组建或调整团队</h2>
            <select aria-label="操作对象" value={selection} onChange={e => select(e.target.value)}>
              <option value="auto">自动识别团队</option><option value="new">创建新团队</option>
              {view.teams.map(t => <option key={t.id} value={t.id}>调整 · {t.definition.name}</option>)}
            </select>
          </div>}
          <textarea ref={prompt} value={text} aria-label="主脑指令" rows={draft ? 1 : 2} maxLength={2000}
            placeholder={draft ? '请主脑调整，例如，增加一位独立复核员' : selection !== 'auto' && selection !== 'new' ? '说明要调整的成员、职责或分工顺序' : example}
            onChange={e => setText(e.target.value)}/>
          <div className="tm-row">
            {!draft && <p>主脑拟定方案，经用户核对确认后保存。</p>}
            <div className="tm-actions">
              {!draft && selection === 'auto' && !text && <button className="tm-link" onClick={() => { select('new'); setText(example); prompt.current?.focus() }}>填入开发交付示例</button>}
              <button className="tm-primary" disabled={!text.trim() || (!!draft && !parsed?.success)} onClick={propose}>{draft ? '更新方案' : '生成方案'}　→</button>
            </div>
          </div>
        </section>}
        {draft ? <section className="tm-block">
          <TeamEditor view={view} team={draft.team} allowPresets={!draft.original && !draft.proposal}
            change={(team, source) => { setError(''); setNotice(''); setDraft(updateDraft(draft, team, source)) }}/>
          <div className="tm-row tm-foot">
            <button onClick={() => leaveGuard.current?.(reset)}>取消编辑</button>
            <p>{text.trim() && parsed?.success ? '请先更新方案或清空指令' : issue}</p>
            <button className="tm-primary" disabled={!!issue || !!text.trim()} onClick={() => preview(draft.team, draft.original)}>核对团队　→</button>
          </div>
        </section> : <section className="tm-block">
          <TeamList writer={writer} openRun={openRun?(item,filter)=>leaveGuard.current?.(()=>openRun(item,filter)):undefined}
            view={view} mind={mind} scope={listScope} change={changeList}
            onRole={onRole?(id)=>leaveGuard.current?.(()=>onRole(id,listScope)):undefined} onPlan={onPlan && ((entry,origin)=>leaveGuard.current?.(()=>onPlan(entry,origin)))} modify={(entry, action) => {
            if (text.trim() && action !== 'ask') leaveGuard.current?.(() => { setText(''); begin(entry, action) })
            else begin(entry, action)
          }}/>
          <button className="tm-link" onClick={() => leaveGuard.current?.(refresh)}>刷新目录</button>
        </section>}
      </>}
    </fieldset>}
  </section>
}
