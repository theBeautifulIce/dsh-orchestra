import { PlanDraftShelf, DiscardDraft } from './plan-draft-shelf.tsx'
import { TeamPlanContext, selectedTeam, type PlanGuard } from './team-plan-context.ts'
import { PlanAssignment } from './plan-assignment.tsx'
import { CURRENT_SOURCE_BOUND_PLANNING, isSourceBoundPlanning } from '../../core/source-bound-planning.ts'
import { safeOrcFields, safeOrcIssueCodes, safePlanningTimeout, planningTimeoutText } from '../../core/diagnostic-fields.ts'
import { buildPlanApprovalReview, groupConstraintQuotes, reviewText } from '../../core/plan-approval-review.ts'
import { operatorPlanQualityIssue } from '../../core/plan-quality-language.ts'
import { PlanMaterialPanel, PlanMaterialList } from './plan-material-panel.tsx'
import { PlanningProgressPanel } from './planning-progress.tsx'
import { useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import type { TaskPlanView } from '../../service/task-planning.ts'
import type { TaskRequirement } from '../../core/task-requirements.ts'
import { MODEL_LEVELS } from '../../executor/model-routing.ts'
import { PanelCommandButton } from './shell.tsx'
import { THEMED_COLOR as COLOR, FONT_PX } from './tokens.ts'

const checkLabels = {
  workflow: '流程版本', coverage: '目标覆盖', deliverables: '交付物验收',
  tools: '工具可用及授权', dependencies: '执行依赖', risks: '启动条件与运行风险',
}

function requirementLabel(constraint: TaskRequirement): string {
  switch (constraint.kind) {
    case 'chat_only': return '在本次聊天中交付正文'
    case 'no_workspace_files': return '不创建或修改工作区文件'
    case 'no_workspace_read': return '不读取工作区文件（可用已授权内部材料）'
    case 'no_network': return '执行工具不访问网络（模型服务连接不变）'
    case 'read_only': return '仅执行只读操作'
    case 'no_external_send': return '不通过执行工具向外发送内容'
    case 'no_external_tools': return '不调用外部工具或服务（保留已授权内部协作与交付）'
    case 'no_extra_agents': return '由任务指定的代理执行，返工沿用原有角色'
    case 'report_data_gap': return '如实报告材料缺口，并完成可独立处理的工作'
    case 'preserve_input': return `保持输入材料不变：${constraint.target}`
    case 'development_repair_budget': return `研发修复预算：${constraint.max_repair_rounds} 轮（必须与已批准宿主策略一致）`
    case 'approval_before': {
      const reviewer = constraint.reviewer.kind === 'named' ? constraint.reviewer.name : '当前操作人'
      return constraint.scope === 'task' ? `开始任务前由${reviewer}批准`
        : `${constraint.gate_name ? `审批「${constraint.gate_name}」：` : ''}执行「${constraint.action}」前由${reviewer}批准`
    }
  }
}

function proposalFailure(error: unknown): string {
  if (error instanceof ApiError && error.code === 'OPERATION_TIMEOUT'
      && error.details && typeof error.details === 'object' && 'boundary' in error.details) {
    const timeout=safePlanningTimeout(error.details)
    if (timeout) {
      const headline = timeout.boundary === 'inactivity' ? '等待可用的规划回复超时'
        : timeout.boundary === 'maximum' ? '规划已达到服务的处理时限' : '整次规划请求达到时限'
      return headline + (timeout.stage ? `（${planningTimeoutText(timeout)}）` : '')
        + '。已保留输入，可以重试。请先核对规划时限和模型状态。'
    }
  }
  if(error instanceof ApiError && error.details && typeof error.details==='object'){
    const details=error.details as Record<string,unknown>
    const fields=safeOrcFields(details.fields),codes=safeOrcIssueCodes(details.validation_codes)
    return error.message+(fields.length?'（校验字段：'+fields.join('、')+'）':'')+(codes.length?'（校验类型：'+codes.join('、')+'）':'')
  }
  return error instanceof Error ? error.message : '暂未生成任务计划。'
}

function Brief({ plan }: { plan: TaskPlanView }) {
  const { brief } = plan
  const sections=buildPlanApprovalReview(plan)
  // Scope, deliverables and risks remain visible; only identity/verification metadata
  // and the full step text live behind explicit expansion. No authority is changed.
  return <div className="plan-approval-review" style={contentStyle}>
    {sections.filter(section=>!section.technical&&section.title!=='目标与步骤').map(section=><section key={section.title} className="plan-approval-section" aria-label={section.title}>
      <h3>{section.title}</h3><dl>{section.fields.filter(item=>item.label!=='用户限制'&&item.label!=='启动方式'&&item.label!=='计划绑定材料').map((item,i)=><div key={i}><dt>{reviewText(item.label)}</dt><dd>{reviewText(item.value)}</dd></div>)}</dl>
    </section>)}
    {brief.requirements_contract && <section className="plan-approval-section" aria-label="执行约束">
      <h3>执行约束</h3>
      <p style={descriptionStyle}>{brief.requirements_contract.start_policy === 'plan_only'
        ? '本次只生成计划，后续执行需另行确认。' : '按已确认的执行条件开始任务。'}</p>
      {brief.requirements_contract.constraints.length > 0 && <ul style={listStyle}>
        {groupConstraintQuotes(brief.requirements_contract.constraints).map(group => <li key={group[0].id}>
          {group.map(constraint => <div key={constraint.id}>{requirementLabel(constraint)}</div>)}
          <p style={descriptionStyle}>原始要求：{group[0].quote}</p>
        </li>)}
      </ul>}
    </section>}
    {!isSourceBoundPlanning(plan.proposal.planning_protocol)&&<><section className="plan-approval-section" aria-label="目标与要求"><h3>目标与要求</h3><p>{brief.goal}</p>
      {brief.requirements.length>0&&<ul style={listStyle}>{brief.requirements.map(r=><li key={r.id}>{r.text}</li>)}</ul>}
    </section>
    <details className="plan-approval-section"><summary>计划步骤 · {plan.proposal.steps.length} 步</summary><dl>{sections.find(section=>section.title==='目标与步骤')?.fields.filter(item=>item.label!=='目标'&&item.label!=='必须满足').map((item,i)=><div key={i}><dt>{reviewText(item.label)}</dt><dd>{reviewText(item.value)}</dd></div>)}</dl></details></>}
    {sections.filter(section=>section.technical).map(section=><details key={section.title} className="plan-approval-section plan-approval-technical"><summary>{section.title} · 展开核对</summary><dl>{section.fields.map((item,i)=><div key={i}><dt>{reviewText(item.label)}</dt><dd>{reviewText(item.value)}</dd></div>)}</dl></details>)}
  </div>
}

export function TaskPlanBrief({ api, taskId }: { api: ResourcesApi; taskId: string }) {
  const [record, setRecord] = useState<{ taskId: string; plan: TaskPlanView } | null>(null)
  useEffect(() => {
    let current = true
    void api.getTaskPlanForTask(taskId).then(({ data }) => {
      if (current) setRecord(data?.launch?.task_id === taskId && data.brief && data.proposal ? { taskId, plan: data } : null)
    }).catch(() => { if (current) setRecord(null) })
    return () => { current = false }
  }, [api, taskId])
  if (record?.taskId !== taskId) return null
  return <section aria-label="已确认任务简报" style={panelStyle}>
    <strong>任务简报</strong><Brief plan={record.plan} /><PlanMaterialList plan={record.plan} api={api}/>
    {record.plan.brief.goal&&<details>
      <summary>在原项目重新准备</summary>
      <p>回到原项目会话，使用 /orc 重新交办。可选中下方目标复制，核对材料、已完成的操作和限制后再提交。原审批不会沿用。</p>
      <textarea aria-label="原任务目标" style={{width:'100%',boxSizing:'border-box'}} rows={4} readOnly
        value={record.plan.brief.goal} onFocus={e=>e.currentTarget.select()}/>
    </details>}
  </section>
}

export type WorkflowPlanRequest = { id: string; version: string; goal: string }
type PlanFormBusy = 'propose' | 'start' | 'discard' | 'materials' | 'assignment' | null

type TaskPlanFormProps = {
  planGuard?:PlanGuard
  api: ResourcesApi; commands: TaskCommands; onStarted?: (taskId: string) => void
  onOpenRun?: (taskId: string, trigger: HTMLButtonElement, runId: string) => void
  workflowRequest?: WorkflowPlanRequest
  onClearWorkflow?: () => void
}

export function TaskPlanForm(props:TaskPlanFormProps) {
  const [source,setSource]=useState({api:props.api,commands:props.commands,epoch:0})
  if(source.api!==props.api || source.commands!==props.commands)
    setSource({api:props.api,commands:props.commands,epoch:source.epoch+1})
  return <TaskPlanFormBody key={source.epoch} {...props}/>
}

function TaskPlanFormBody({api,commands,planGuard,onStarted,onOpenRun,workflowRequest,onClearWorkflow}:TaskPlanFormProps) {
  const active=useRef(true)
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  const hint=useContext(TeamPlanContext)
  const team=selectedTeam(hint)
  const [open, setOpen] = useState(Boolean(workflowRequest || hint))
  const [capability, setCapability] = useState<'loading' | 'enabled' | 'unavailable' | 'error'>('loading')
  const [goal, setGoal] = useState(workflowRequest?.goal ?? '')
  const [criteria, setCriteria] = useState('')
  const [plan, setPlan] = useState<TaskPlanView | null>(null)
  const [savedAssignment,setSavedAssignment]=useState<string>()
  const applied = plan?.brief.assignment_stamp?.team
  const legacy = !!plan && !plan.launch && plan.proposal.planning_protocol !== CURRENT_SOURCE_BOUND_PLANNING &&
    (!!team || isSourceBoundPlanning(plan.proposal.planning_protocol))
  const [leaving, setLeaving] = useState<{go():void; keep?():void; draftTitle?:string}>()
  const confirmLeave = useRef<HTMLDialogElement>(null)
  const pendingTeam = team && (team.id !== applied?.id || team.revision !== applied.revision)
  const [draftRetry, setDraftRetry] = useState(0)
  const planTitle=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{if(plan&&!plan.launch)planTitle.current?.focus()},[plan])
  const [editingDraft, setEditingDraft] = useState<TaskPlanView | null>(null)
  const scopeVersion = useRef(0)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusyState] = useState<PlanFormBusy>(null)
  const busyRef = useRef<PlanFormBusy>(null)
  // Close the response race immediately, before React commits the disabled UI.
  function setBusy(value: PlanFormBusy | ((previous: PlanFormBusy) => PlanFormBusy)) {
    const next = typeof value === 'function' ? value(busyRef.current) : value
    busyRef.current = next
    setBusyState(next)
  }
  const dirty = (!plan && !!(goal.trim() || criteria.trim())) || busy !== null
  const guard = hint?.leaveGuard??planGuard
  useLayoutEffect(() => {
    if (!guard || !dirty) return
    const check = (go:()=>void, keep?:()=>void) => setLeaving({go, keep})
    guard.current = check
    return () => { if (guard.current === check) guard.current = undefined }
  }, [guard, dirty])
  useLayoutEffect(() => {
    if (leaving) confirmLeave.current?.showModal?.()
  }, [leaving])
  function keepEditing() { leaving?.keep?.(); setLeaving(undefined) }
  const proposal = useRef<AbortController | null>(null)
  const [proposalCancelled, setProposalCancelled] = useState(false)
  const [failure, setFailure] = useState('')
  useLayoutEffect(() => {
    scopeVersion.current += 1
    setEditingDraft(null)
    setBusy((value) => value === 'propose' ? null : value)
    return () => {
      scopeVersion.current += 1
      proposal.current?.abort()
      proposal.current = null
    }
  }, [api, commands])
  useEffect(() => {
    if (!open) return
    let current = true
    setCapability('loading')
    void api.getTaskPlanCapability().then(({ data }) => {
      if (current) setCapability(data.enabled ? 'enabled' : 'unavailable')
    }).catch(() => { if (current) setCapability('error') })
    return () => { current = false }
  }, [api, open])

  function resume(draft: TaskPlanView) {
    if (busyRef.current !== null) return
    if (dirty) {
      setLeaving({draftTitle:draft.proposal.title,go:()=>openDraft(draft)})
      return
    }
    openDraft(draft)
  }

  function openDraft(draft: TaskPlanView) {
    if (busyRef.current !== null) return
    setEditingDraft(null)
    setGoal(draft.brief.goal)
    setCriteria(draft.brief.requirements.map((entry) => entry.text).join('\n'))
    setFailure('')
    setConfirmed(false)
    setSavedAssignment(undefined)
    setPlan(draft)
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current || proposal.current || !goal.trim()) return
    const requirements = criteria.split('\n').map((entry) => entry.trim()).filter(Boolean)
    if (requirements.length > 12 || requirements.some((entry) => entry.length > 300)) {
      setFailure('最多 12 项要求，每项不超过 300 字。')
      return
    }
    const request = new AbortController()
    proposal.current = request
    setProposalCancelled(false)
    setBusy('propose')
    setFailure('')
    setConfirmed(false)
    try {
      const pin = workflowRequest
        ? { workflow_id: workflowRequest.id, workflow_version: workflowRequest.version }
        : editingDraft?.brief.workflow_id ? { workflow_id: editingDraft.brief.workflow_id,
          workflow_version: editingDraft.brief.workflow_version } : undefined
      const revises = editingDraft ? { plan_id: editingDraft.plan_id, content_hash: editingDraft.content_hash } : undefined
      const proposed = await commands.proposeTaskPlan(goal.trim(), requirements, request.signal, pin, revises)
      if (proposal.current !== request) return
      if (workflowRequest && (proposed.proposal.workflow_id !== workflowRequest.id
        || proposed.proposal.workflow_version !== workflowRequest.version)) {
        setFailure('主脑给出的流程或版本与所选流程不同。请调整目标或重新选择已发布流程。')
        return
      }
      setPlan(proposed)
      setEditingDraft(null)
      setDraftRetry(value => value + 1)
    } catch (error) {
      if (proposal.current === request) setFailure(proposalFailure(error))
    } finally {
      if (proposal.current === request) {
        proposal.current = null
        setBusy(null)
      }
    }
  }

  async function start() {
    if (plan?.team_notice || pendingTeam || busyRef.current || !confirmed || !plan?.quality.ready || plan.launch) return
    const version = scopeVersion.current
    setBusy('start')
    setFailure('')
    try {
      const launch = await commands.confirmTaskPlan(plan.plan_id, plan.content_hash)
      if (!active.current || version !== scopeVersion.current) return
      setPlan({ ...plan, launch })
      setDraftRetry(v=>v+1)
      onStarted?.(launch.task_id)
    } catch (error) {
      if (version === scopeVersion.current) setFailure(error instanceof Error ? error.message : '暂未获取启动回执。')
    } finally { if (version === scopeVersion.current) setBusy(null) }
  }

  async function discard(draft: TaskPlanView) {
    if (busyRef.current) return
    const version = scopeVersion.current
    setBusy('discard')
    setFailure('')
    try {
      await commands.discardTaskPlan(draft.plan_id, draft.content_hash)
      if (version !== scopeVersion.current) return
      setDraftRetry(value => value + 1)
      if(plan?.plan_id===draft.plan_id || editingDraft?.plan_id===draft.plan_id){
        setGoal('');setCriteria('')
      }
      if (plan?.plan_id === draft.plan_id) setPlan(null)
      if (editingDraft?.plan_id === draft.plan_id) setEditingDraft(null)
      setConfirmed(false)
    } catch (error) {
      if (version === scopeVersion.current) setFailure(error instanceof Error ? error.message : '计划尚未放弃，请重试。')
    } finally { if (version === scopeVersion.current) setBusy(null) }
  }

  return <>
    {leaving && <dialog ref={confirmLeave} aria-labelledby="leave-team-plan" onCancel={keepEditing}
      style={{maxWidth:'min(380px,90vw)',background:COLOR.surface,color:'inherit',border:'1px solid currentColor'}}>
      <h3 id="leave-team-plan">{leaving.draftTitle ? '改为打开「'+leaving.draftTitle+'」？' : '离开当前任务计划？'}</h3>
      <p>尚未保存的输入和分工选择将丢失。已提交的操作可能仍在处理，可在原会话核对。</p>
      <div style={{display:'flex',flexWrap:'wrap',gap:12}}>
        <button className="ops-button" type="button" onClick={keepEditing}>继续编辑</button>
        <button className="ops-button" type="button" onClick={()=>{setLeaving(undefined);leaving.go()}}>{leaving.draftTitle?'放弃输入并打开':'放弃并离开'}</button>
      </div>
    </dialog>}
    <PlanningProgressPanel api={api} disabled={busy !== null || !!leaving} onResume={value=>{
    if (busyRef.current !== null) return
    setOpen(true);resume(value)
  }}/><details style={panelStyle} open={open} onToggle={(event) => {
    if (event.target !== event.currentTarget) return
    const opened = event.currentTarget.open
    if (!opened && proposal.current) {
      proposal.current.abort()
      proposal.current = null
      setBusy(null)
      setProposalCancelled(true)
    }
    setOpen(opened)
  }}>
    <summary>{hint?.mode==='role-drafts'?'角色分工与任务草稿':hint?.mode==='mind-drafts'?'调整任务草稿':hint?.mode==='team-drafts'?'团队草稿与任务规划':'用自然语言规划任务'}</summary>
    <div style={contentStyle}>
      {pendingTeam && !legacy && (!plan || plan.quality.ready) && <p role="status" style={descriptionStyle}>已选「{team.name}」v{team.revision}。生成计划后，请在「选择团队与分工」指定执行角色。应用到草稿后才能启动。</p>}
      {workflowRequest && <button type="button" disabled={busy !== null} style={editStyle} onClick={onClearWorkflow}>
        不指定流程，从目标开始
      </button>}
      {capability==='enabled'&&open&&<PlanDraftShelf api={api} refresh={draftRetry} disabled={busy!==null}
        role={hint?.mode==='role-drafts'?hint.id:undefined} team={hint?.mode==='team-drafts'?hint.id:undefined} selected={plan?.plan_id} resume={resume} browse={!!hint?.mode&&hint.mode!=='create'}/>}
      {capability === 'loading' && <p role="status" style={descriptionStyle}>检查主脑规划服务…</p>}
      {capability === 'unavailable' && <p role="status" style={descriptionStyle}>当前宿主尚未启用主脑规划。</p>}
      {capability === 'error' && <p role="alert" data-orchestra-motion="notice" style={descriptionStyle}>暂时无法获取主脑规划状态。</p>}
      {capability === 'enabled' && !plan && <div>
        <p style={descriptionStyle}>需要本地材料时，请先在这里生成计划，再在「为本次任务补充材料」中选择文件和可读取步骤，最后确认启动。</p>
        <form onSubmit={(event) => { void propose(event) }} style={contentStyle} aria-busy={busy === 'propose'}>
          <label style={contentStyle}>要完成什么
            <textarea className="ops-field" required rows={3} maxLength={2000} value={goal} disabled={busy !== null} autoFocus={Boolean(workflowRequest || team)}
              placeholder="例如，复核本周项目交付清单并整理差异" onChange={(event) => setGoal(event.target.value)} />
          </label>
          <label style={contentStyle}>必须满足的要求（可选，每行一项）
            <textarea className="ops-field" rows={2} maxLength={3612} value={criteria} disabled={busy !== null}
              onChange={(event) => setCriteria(event.target.value)} />
          </label>
          <PanelCommandButton type="submit" disabled={busy !== null || !goal.trim()}>{busy === 'propose' ? '正在规划…' : '生成计划'}</PanelCommandButton>
        </form>
        <div role="status" aria-atomic="true">
          {busy === 'propose' && <p style={descriptionStyle}>
            正在生成计划。如果没有合适的已发布流程，可能会先生成流程，再编排步骤。收起表单会取消这次生成，输入会保留。
          </p>}
          {proposalCancelled && <p style={descriptionStyle}>已取消生成，输入已保留。可以重新生成计划。</p>}
        </div>
      </div>}
      {editingDraft && <p style={descriptionStyle}>正在调整「{editingDraft.proposal.title}」。新计划保存成功后，原计划将被替代。
        {editingDraft.brief.requirements_contract && '原有执行约束和指定流程版本会继续保留；需要解除约束或改用另一流程时，请新建任务并重新核对。'}
      </p>}
      {plan && <section style={contentStyle} aria-label="计划复核">
        <h2 ref={planTitle} tabIndex={-1} style={headingStyle}>{plan.proposal.title}</h2>
        {!plan.launch&&savedAssignment===plan.plan_id&&<p role="status">分工已保存为新草稿。请核对后再启动任务。</p>}
        {!plan.launch&&plan.team_notice&&<p role="status">{plan.team_notice}。原分工已保留。请在「选择团队与分工」重新指定角色{plan.brief.assignment_stamp?.team&&'，或从「角色管理 → 团队管理」恢复团队后载入新版'}。</p>}
        {!plan.launch && plan.quality.ready && plan.proposal.planning_protocol === CURRENT_SOURCE_BOUND_PLANNING &&
          <PlanAssignment key={'assign:'+plan.plan_id} plan={plan} commands={commands} disabled={busy!==null&&busy!=='assignment'}
            onEditing={value=>{if(value)setConfirmed(false);setBusy(value?'assignment':null)}}
            onPlan={next=>{setSavedAssignment(next.plan_id);setPlan(next);setConfirmed(false);setDraftRetry(n=>n+1);setBusy(null)}}/>}
        <Brief plan={plan} />
        <div>
          <strong>{legacy ? '旧版计划需重新规划。请选择「调整目标并重新规划」，原目标和要求将保留。' : plan.quality.ready ? '质量检查通过，待确认' : '质量检查发现阻断项'}</strong>
          {plan.proposal.engine_contract && plan.quality.checks.some(check => check.check === 'risks' && !check.passed) && <p style={descriptionStyle}>主脑报告的待核对条件不等于已证实的材料缺失。请仅核对实际缺口；固定审批、等待和检查结果在运行中处理。安全检查未通过时仍不能启动。</p>}
          {plan.quality.checks.filter(check => !check.passed).map(check => <div key={check.check}>
            {checkLabels[check.check]}需要调整
            <ul style={listStyle}>{check.issues.map((issue, index) => <li key={index}>{operatorPlanQualityIssue(issue)}</li>)}</ul>
          </div>)}
        </div>
        <details>
          <summary>模型建议</summary>
          <ul style={listStyle}>{plan.proposal.steps.map((step, index) => <li key={index}>
            {step.description} · {MODEL_LEVELS[step.complexity].label}。{step.model_reason}
            <details style={detailStyle}><summary>技术依据</summary>
              <p style={descriptionStyle}>步骤编号 {step.node_id} · 依赖 {step.depends_on.length > 0 ? step.depends_on.join('、') : '无'} · 工具 {step.tools.length > 0 ? step.tools.join('、') : '未指定'}</p>
            </details>
            {step.preferred_model_ref && <span> · 建议模型 {step.preferred_model_ref}</span>}
          </li>)}</ul>

        </details>
        {!legacy && !plan.launch && <div hidden={busy==='assignment'}><PlanMaterialPanel key={plan.plan_id} plan={plan} api={api} commands={commands}
          onPlan={next=>{setPlan(next);setConfirmed(false);setDraftRetry(n=>n+1);setBusy(null)}}
          onBusy={value=>setBusy(value?'materials':null)}/></div>}
        {plan.launch && <PlanMaterialList plan={plan} api={api}/>}
        {!plan.launch && <div style={contentStyle}>
          {!legacy && plan.quality.ready && <>
            <label><input type="checkbox" checked={confirmed} disabled={!!plan.team_notice || !!pendingTeam || busy !== null}
              onChange={(event) => setConfirmed(event.target.checked)} /> 我已核对目标、执行约束、交付物、风险和固定流程版本。</label>
            <PanelCommandButton disabled={!!plan.team_notice || !!pendingTeam || !confirmed || busy !== null} onClick={() => { void start() }}>
              {busy === 'start' ? '正在取得启动回执…' : '确认后启动任务'}
            </PanelCommandButton>
          </>}
          <button type="button" disabled={busy !== null} style={editStyle}
            onClick={() => { setEditingDraft(plan); setPlan(null); setConfirmed(false); setFailure('') }}>调整目标并重新规划</button>
          <DiscardDraft key={plan.plan_id} draft={plan} disabled={busy!==null} discard={discard}/>
        </div>}
        {plan.launch && <div>
          <p role="status" style={descriptionStyle}>已建立受监督的任务运行。</p>
          {onOpenRun && <button className="ops-button" type="button" onClick={(event) => {
            if (plan.launch) onOpenRun(plan.launch.task_id, event.currentTarget, plan.launch.run_id)
          }}>查看本次运行</button>}
        </div>}
      </section>}
      {failure && <p role="alert" data-orchestra-motion="notice" style={{ ...descriptionStyle, color: COLOR.danger }}>{failure}</p>}
    </div>
  </details></>
}

const panelStyle = { padding: 20, border: `1px solid ${COLOR.line}`, borderRadius: 12, background: COLOR.surface, color: COLOR.ink }
const contentStyle = { display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 8, marginTop: 5, fontSize: FONT_PX.body, minWidth: 0 }
const headingStyle = { fontSize: FONT_PX.section, margin: '4px 0' }
const descriptionStyle = { margin: '4px 0', color: COLOR.inkMuted, overflowWrap: 'anywhere' as const }
const detailStyle = { marginTop: 4, fontSize: FONT_PX.menu, color: COLOR.inkMuted }
const listStyle = { margin: '5px 0', paddingLeft: 22, overflowWrap: 'anywhere' as const }
const editStyle = { justifySelf: 'start' as const, color: COLOR.ink, background: COLOR.surface, border: `1px solid ${COLOR.line}`, borderRadius: 8, minHeight: 44, padding: '0 14px' }
