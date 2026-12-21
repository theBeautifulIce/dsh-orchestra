import { useSettingsEdit } from './settings-drafts.tsx'
import { useEffect, useRef, useState } from 'react'
import { ApiError, type ApiClient } from '../api/client.ts'
import { CollaborationMembers, collaborationMemberNames, type SelectedMember } from './collaboration-members.tsx'
import { postWithOperationReceipt } from '../api/commands.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import type { CollaborationHost } from '../../service/collaboration.ts'
import { PanelCommandButton } from './shell.tsx'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'
import { operatorReason, operatorStatus } from '../../core/operator-language.ts'

type Summary = ReturnType<CollaborationHost['listScopes']>['items'][number]
type ScopeDetail = ReturnType<CollaborationHost['getScope']>['item']
type Action = 'authorize' | 'deny' | 'adopt' | 'dismiss' | 'reassign'
const LABELS: Record<string, string> = {
  proposed: '待授权', authorized: '已授权，等接收方读取', delivered: '已送达', accepted: '已接手',
  completed: '核验完成', rejected: '接收方拒绝', denied: '主理人拒绝', expired: '已到期', withdrawn: '已撤回',
  confirmed: '已证实', refuted: '已反证', inconclusive: '证据未能定论', adopted: '已采纳', dismissed: '未采纳',
}
const ACTIONS: Record<Action, string> = {
  authorize: '授权核验', deny: '拒绝请求', adopt: '采纳结论', dismiss: '不采纳结论', reassign: '重新指派',
}

function availableActions(request:ScopeDetail['requests'][number]):Action[]{
  const candidates=request.reassignment_candidates
  const actions: Action[] = request.status === 'proposed' ? candidates === null ? ['authorize', 'deny'] : ['deny']
    : request.status === 'completed' && request.adoption === null ? ['adopt', 'dismiss'] : []
  if (candidates?.length) actions.push('reassign')
  return actions
}

export function CollaborationScreen({ client, reloadVersion, onSnapshot, onOpenRun }: {
  client: ApiClient; reloadVersion: number; onSnapshot: (seq: number) => void; onOpenRun: (task: string, run: string, node:string) => void
}) {
  const [scopes, setScopes] = useState<Summary[]>()
  const [selected, setSelected] = useState('')
  const [detail, setDetail] = useState<ScopeDetail>()
  const [retry, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const [title, setTitle] = useState('')
  const [members, setMembers] = useState<SelectedMember[]>([])
  const [creating, setCreating] = useState(false)
  const pending = useRef(new Map<string, string>())
  const [minutes, setMinutes] = useState(60)
  const [review, setReview] = useState<{ id: string; revision: number; action: Action }>()
  const [note, setNote] = useState('')
  const [replacement, setReplacement] = useState('')
  useSettingsEdit('核验范围与请求',!!title||members.length>0||!!review||minutes!==60,busy,pending.current.size&&!busy)
  const scopeId = scopes?.find(s=>s.scope_id===selected)?.scope_id || scopes?.[0]?.scope_id

  useEffect(() => {
    let current = true
    void client.get<{ items: Summary[] }>('/v1/collaboration/scopes').then(({ data, as_of_seq }) => {
      if (current) { setScopes(data.items); onSnapshot(as_of_seq) }
    }).catch(() => { if (current) { setScopes(undefined);setDetail(undefined);setFailed(true); setNotice('协作范围读取失败。') } })
    return () => { current = false }
  }, [client, onSnapshot, reloadVersion, retry])
  useEffect(() => {
    if (!scopeId) return
    let current = true
    void client.get<ScopeDetail>('/v1/collaboration/scopes/get', { scope_id: scopeId }).then(({ data, as_of_seq }) => {
      if (current) { if(data.scope.scope_id!==scopeId)throw Error();setDetail(data); onSnapshot(as_of_seq) }
    }).catch(() => { if (current) { setDetail(undefined);setFailed(true); setNotice('核验详情读取失败。') } })
    return () => { current = false }
  }, [client, scopeId, onSnapshot, reloadVersion, retry])

  async function command(path: string, kind: string, body: Record<string, unknown>, done: () => void) {
    if (busy) return
    const key = JSON.stringify([kind, body])
    const id = pending.current.get(key) ?? newOperationId()
    pending.current.set(key, id)
    setNotice(''); setFailed(false); setBusy(true)
    try {
      await postWithOperationReceipt(client, path, kind, { ...body, operation_id: id })
      pending.current.delete(key)
      done(); refresh((value) => value + 1); setNotice('已记录。')
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'OPERATION_OUTCOME_UNKNOWN')) pending.current.delete(key)
      setFailed(true); setNotice(error instanceof Error ? operatorReason(error.message) : '操作结果暂不可确认。')
    }
    finally { setBusy(false) }
  }
  const memberIds = members.map((member) => member.id).sort()
  const shown = detail?.scope.scope_id === scopeId ? detail : undefined
  const staleReview=review&&!shown?.requests.some(r=>r.request_id===review.id&&r.revision===review.revision&&availableActions(r).includes(review.action))
  const participantNames = collaborationMemberNames(shown?.members ?? [])
  const participant=(id:string)=>{
    const member=shown?.members.find(m=>m.node_run_id===id)
    return [member?.taskTitle,participantNames.get(id)??'步骤名称暂不可用',member?.role].filter(Boolean).join(' · ')
  }
  const cards=useRef(new Map<string,HTMLElement>())
  const locate=(id:string)=>{
    const card=cards.current.get(id)
    card?.focus({preventScroll:true})
    card?.scrollIntoView?.({block:'center'})
  }
  return <section className="ops-page verification-page">
    <style>{`
      .verification-page{overflow-wrap:anywhere;container-type:inline-size}
      .verification-page :is(form,fieldset,select,input,textarea,label,article,section){min-width:0;max-width:100%;box-sizing:border-box}
      .verification-page fieldset{margin:0;padding:12px;border:1px solid currentColor}
      .verification-page .ops-actions{flex-wrap:wrap}
      .verification-page .ops-field{max-width:100%}
      .verification-page .verify-summary{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
      .verification-page .verify-request{scroll-margin:160px;border-top:1px solid #ccc;padding:14px 0 4px;margin-top:12px}
      .verification-page .verify-request:focus{outline:2px solid currentColor;outline-offset:5px}
      .verification-page .verify-request p{margin:7px 0}
      .verification-page .verify-decision{padding:12px 16px;border-inline-start:4px solid currentColor;background:var(--orchestra-sidebar,#f4f4f3)}
      .verification-page .verify-context{display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px}
      .verification-page .verify-summary b{font-size:16px}
      @container(max-width:520px){
        .verification-page .ops-field{width:100%}
        .verification-page .ops-toolbar{display:grid;grid-template-columns:minmax(0,1fr)}
      }`}</style>
    <header className="ops-page-header"><h1 data-orchestra-motion="title">协作核验</h1>
      <p className="ops-meta">核验请求按协作范围交给指定步骤。送达、接手、提交结论和主理人采纳分别记录，结论不会自动写入长期记忆。</p>
      {scopes && scopes.length > 0 && <label className="ops-actions">协作范围 <select className="ops-field" disabled={busy||!!review} value={scopeId} onChange={(event) => {
        setSelected(event.target.value); setReview(undefined)
      }}>{scopes.map((scope) => <option key={scope.scope_id} value={scope.scope_id}>{scope.title}</option>)}</select></label>}
    </header>
    <p className="ops-meta">选定同一会话的执行步骤。授权后，接收方可读取对应发现并提交核验结论。</p>
    <details className="ops-surface ops-inset" open={creating} onToggle={(event) => setCreating(event.currentTarget.open)}>
      <summary>选择可相互核验的步骤</summary>
      <form style={form} onSubmit={(event) => {
        event.preventDefault()
        void command('/v1/collaboration/scopes', 'collaboration.scope_create',
          { title: title.trim(), node_run_ids: memberIds, ttl_minutes: minutes }, () => { setTitle(''); setMembers([]); setMinutes(60);setSelected(''); setCreating(false) })
      }}>
        <label>本次核验名称 <input className="ops-field" required maxLength={200} placeholder="例如：复核月报汇总金额" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        {creating && <CollaborationMembers client={client} selected={members} onChange={setMembers} disabled={busy} />}
        <label>允许提出核验的时长（分钟） <input className="ops-field" type="number" required min={1} max={10_080} value={minutes} onChange={(event) => setMinutes(Number(event.target.value))} /></label>
        <p className="ops-meta">保存后，选中的步骤可在范围内提出带证据的请求。出现请求时，在这里选择「授权核验」。</p>
        <PanelCommandButton className="ops-button ops-button--primary" type="submit" disabled={busy || !title.trim() || memberIds.length < 2 || memberIds.length > 16}>保存范围</PanelCommandButton>
      </form>
    </details>
    {notice && <p role={failed ? 'alert' : 'status'}>{notice} {failed && <button className="ops-button" type="button" onClick={() => refresh((value) => value + 1)}>刷新</button>}</p>}
    {staleReview&&<p role="status">原请求已变化，未提交旧意见。<button className="ops-button" type="button" onClick={()=>setReview(undefined)}>结束编辑</button></p>}
    {!scopes && !failed && <p role="status">正在读取协作范围…</p>}
    {scopes?.length === 0 && <p className="ops-surface ops-empty">还没有协作范围。</p>}
    {shown && <>
      <div className="verify-summary">
        <b>待授权 {shown.requests.filter(r=>availableActions(r).includes('authorize')).length}　待采纳 {shown.requests.filter(r=>r.status==='completed'&&!r.adoption).length}</b>
        <button className="ops-button" type="button" disabled={busy} onClick={()=>refresh(v=>v+1)}>刷新核验记录</button>
      </div>
      <section style={card}><div className="ops-toolbar"><strong>参与步骤</strong><span className="ops-meta">有效至 {new Date(shown.scope.expires_at).toLocaleString()}</span></div>
        <div className="ops-actions">{shown.members.map((node) => <button className="ops-button ops-button--link"
          key={node.node_run_id} type="button" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
          onClick={() => onOpenRun(node.task_id, node.run_id, node.node_run_id)}>{participant(node.node_run_id)}</button>)}</div>
      </section>
      {shown.findings.map((finding) => <article key={finding.finding_id} style={card}>
        <h2 style={{ margin: 0, fontSize: FONT_PX.section }}>{finding.title}</h2>
        <p>{finding.summary}</p><details><summary>查看原始证据编号</summary><p><code>{finding.evidence_id}</code></p></details>
        {shown.requests.filter((request) => request.finding_id === finding.finding_id).map((request) => {
          const candidates = request.reassignment_candidates
          const actions=availableActions(request)
          const prior=shown.requests.find(row=>row.request_id===request.replaces_request_id)
          return <section className="verify-request" tabIndex={-1} key={request.request_id}
            ref={el=>{if(el)cards.current.set(request.request_id,el);else cards.current.delete(request.request_id)}}>
            <div className="verify-decision">
              {request.adoption && <p><strong>{LABELS[request.adoption]} · {request.adoption_note}</strong></p>}
              {request.result && <p>{LABELS[request.verdict ?? '']} · {request.result}</p>}
            <strong>{LABELS[request.status] ?? operatorStatus(request.status)}</strong>
            {request.withdrawn_from_status && <span> · 撤回前{LABELS[request.withdrawn_from_status]}</span>}
            </div>
            <p>{request.question}</p>
            <div className="verify-context">
            <p>{prior?'重新指派 · '+participant(prior.target_node_run_id)+' → ':'接收步骤 · '}<b>{participant(request.target_node_run_id)}</b></p>
            <p className="ops-meta">请求到期 · {new Date(request.expires_at).toLocaleString()}</p>
            {request.target_attempt != null && <p>第 {request.target_attempt} 次尝试</p>}
            </div>
            {request.replacement_request_id && <button type="button" className="ops-button ops-button--link" onClick={()=>locate(request.replacement_request_id!)}>查看重新指派的请求</button>}
            {prior && <button type="button" className="ops-button ops-button--link" onClick={()=>locate(prior.request_id)}>查看已撤回的请求</button>}
            {candidates?.length === 0 && <p>当前协作范围内没有可用的替代接收方。</p>}
            {request.authorization_note && <p>派发记录 · {request.authorization_note}</p>}

            <details><summary>查看核验登记明细</summary>
              <p>请求编号 <code>{request.request_id}</code> · 接收步骤编号 <code>{request.target_node_run_id}</code></p>
              {request.target_generation != null && <p>派发代次 {request.target_generation}</p>}
              {request.evidence_id && <p>证据编号 <code>{request.evidence_id}</code></p>}
            </details>
            <div className="ops-actions">{actions.map((action) => <PanelCommandButton className="ops-button" key={action} disabled={busy||!!review} onClick={() => {
              setReview({ id: request.request_id, revision: request.revision, action }); setNote(''); setReplacement('')
            }}>{ACTIONS[action]}</PanelCommandButton>)}</div>
            {review?.id === request.request_id && review.revision === request.revision && actions.includes(review.action) && <form style={form} onSubmit={(event) => {
              event.preventDefault()
              const base = { request_id: review.id, expected_revision: review.revision, note: note.trim() }
              if (review.action === 'reassign') {
                void command('/v1/collaboration/reassign', 'collaboration.reassign', { ...base, target_node_run_id: replacement }, () => setReview(undefined))
              } else {
                void command('/v1/collaboration/review', 'collaboration.review', { ...base, action: review.action }, () => setReview(undefined))
              }
            }}>
              {review.action === 'reassign' && <label>新接收步骤 <select className="ops-field" required value={replacement} onChange={(event) => setReplacement(event.target.value)}>
                <option value="">选择接收步骤</option>
                {candidates?.map((id) => <option key={id} value={id}>{participant(id)}</option>)}
              </select></label>}
              <label>处理理由 <textarea className="ops-field" required maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>
              <PanelCommandButton className="ops-button ops-button--primary" type="submit" disabled={busy || !note.trim()
                || (review.action === 'reassign' && !candidates?.includes(replacement))}>确认{ACTIONS[review.action]}</PanelCommandButton>
              <button type="button" className="ops-button" disabled={busy} onClick={()=>{setReview(undefined);setNote('');setReplacement('')}}>取消处理</button>
            </form>}
          </section>
        })}
      </article>)}
      {shown.findings.length === 0 && <p>参与步骤已选好。执行者提交发现后，这里会显示原始证据和待授权的核验请求。</p>}
    </>}
  </section>
}

const card = { border: `1px solid ${COLOR.line}`, background: COLOR.surface, borderRadius: 12, padding: '20px', overflowWrap: 'anywhere' as const }
const form = { display: 'grid', gap: 14, marginTop: 16, gridTemplateColumns:'minmax(0,1fr)',maxWidth: 640 }
