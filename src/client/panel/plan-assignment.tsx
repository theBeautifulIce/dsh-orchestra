import { PlanOrder } from './plan-order.tsx'
import { PlanAdvice } from './plan-advice.tsx'
import { PanelCommandButton } from './shell.tsx'
import { TeamPlanContext, selectedTeam } from './team-plan-context.ts'
import { useContext, useEffect, useRef, useState } from 'react'
import type { OrderChange, AssignmentIntent, AssignmentOptions, AssignmentPreview, PlanAssignmentCommand } from '../../core/plan-assignment.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import type { TaskPlanView } from '../../service/task-plan-schema.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { assignmentStyles } from './plan-assignment-styles.ts'

type Props = {
  plan: TaskPlanView; commands: TaskCommands; disabled: boolean
  onEditing(value: boolean): void; onPlan(next: TaskPlanView): void
}
type Review = { preview: AssignmentPreview; request: Extract<PlanAssignmentCommand,{action:'apply'}> }
const pageSize = 5

export function PlanAssignment({ plan, commands, disabled, onEditing, onPlan }: Props) {
  const requested = selectedTeam(useContext(TeamPlanContext))
  const [options,setOptions] = useState<AssignmentOptions>()
  const closing = useRef(false)
  const [advising,setAdvising]=useState(false)
  const [pending,setPending] = useState(false)
  const [error,setError] = useState('')
  const [teamId,setTeamId] = useState('')
  const [selection,setSelection] = useState(new Map<string,string>())
  const [alternates,setAlternates]=useState(new Map<string,string|null>())
  const [removed,setRemoved] = useState(new Map<string,Set<string>>())
  const [order,setOrder]=useState<OrderChange[]>([])
  const snapshot = {teamId,selection,alternates,removed,order}
  const [history,remember]=useState<(typeof snapshot)[]>([])
  const [orderKey,resetOrder]=useState(0)
  function checkpoint() {
    remember(entries=>[...entries.slice(-49),snapshot])
    setError('')
  }
  function undo() {
    const last=history.at(-1)
    if(!last)return
    remember(history.slice(0,-1))
    chooseTeam(last.teamId)
    setSelection(last.selection)
    setAlternates(last.alternates)
    setRemoved(last.removed)
    setOrder(last.order)
    resetOrder(key=>key+1)
  }
  function clear() {
    checkpoint()
    setSelection(new Map())
    setRemoved(new Map())
    setAlternates(new Map())
    setOrder([])
    resetOrder(key=>key+1)
  }
  const [review,setReview] = useState<Review>()
  const [query,setQuery] = useState('')
  const [page,setPage] = useState(0)
  const generation = useRef(0)
  const lock = useRef(false)
  const start = useRef<HTMLButtonElement>(null)
  const focus = useRef<HTMLHeadingElement>(null)
  const base = { plan_id:plan.plan_id, content_hash:plan.content_hash }
  const active = options?.teams.find(t => t.id === teamId)
  const roles = options?.roles.filter(r => !active || active.definition.members.some(m => m.kind === 'existing' && m.role_id === r.id)) ?? []
  const material = plan.brief.materials ?? []
  const stamp = plan.brief.assignment_stamp
  const prior = stamp?.team
  const sameTeam = !!prior && prior.id === active?.id && prior.revision === active.revision
  const changedTeam = !!prior && !sameTeam
  const unassigned = options?.steps.filter(s => s.fromTeam && !selection.has(s.id)) ?? []
  const needsRole = !!active && !sameTeam && !selection.size
  const rows = options?.steps.filter(s => !query.trim() || String(s.ordinal)===query.trim() ||
    [s.title,s.current].some(v => v.toLowerCase().includes(query.trim().toLowerCase()))) ?? []
  const pages = Math.ceil(rows.length/pageSize)
  const dirty = selection.size + removed.size + alternates.size + order.length

  useEffect(() => () => { generation.current++ }, [])
  useEffect(() => {
    if (pending) return
    if (options) focus.current?.focus()
    else if (closing.current) { closing.current=false;start.current?.focus() }
  }, [options,review,pending])

  function chooseTeam(id:string) {
    setTeamId(id)
    setSelection(new Map())
    setQuery('')
    setPage(0)
    setError('')
  }
  function detach() {
    if (!options || !prior || requested || dirty || advising || lock.current) return
    const keep = new Map<string,string>()
    for (const step of options.steps) {
      if (!step.fromTeam || step.locked || !step.current_role_id || !step.eligible.includes(step.current_role_id)) continue
      const previous = plan.proposal.steps.find(s=>s.node_id===step.id)?.role_binding
      if (previous?.role_id===step.current_role_id &&
          options.roles.some(r=>r.id===step.current_role_id && r.version===previous.version))
        keep.set(step.id,step.current_role_id)
    }
    checkpoint()
    chooseTeam('')
    setSelection(keep)
  }
  function close() {
    if (lock.current) return
    setAdvising(false)
    remember([])
    setOptions(undefined)
    setReview(undefined)
    setOrder([])
    chooseTeam('')
    setAlternates(new Map())
    setRemoved(new Map())
    onEditing(false)
    closing.current=true
  }
  function toggleMaterial(id:string, step:string) {
    const next = new Map(removed)
    const omitted = new Set(next.get(id))
    if (omitted.has(step)) omitted.delete(step)
    else omitted.add(step)
    if (omitted.size) next.set(id,omitted)
    else next.delete(id)
    checkpoint()
    setRemoved(next)
  }

  function intent(): AssignmentIntent {
    return { ...base, ...(order.length&&{order}), ...(active && {team:{id:active.id,revision:active.revision}}),
      ...(alternates.size?{models:[...alternates].map(([node_id,ref])=>({node_id,ref}))}:{}),
      assignments:[...selection].map(([node_id, role_id])=>({
        node_id,role_id,version:roles.find(r=>r.id===role_id)!.version,
      })),
      restrict:material.filter(m=>removed.has(m.id)).map(m=>({
        id:m.id,nodes:m.nodes.filter(n=>!removed.get(m.id)!.has(n)),
      })) }
  }

  async function send(input:PlanAssignmentCommand) {
    if (lock.current || disabled) return
    const gen = ++generation.current
    lock.current = true
    onEditing(true)
    setPending(true)
    setError('')
    try {
      const result = await commands.planAssignment(input)
      if (gen !== generation.current) return
      if (result.kind === 'applied' && input.action === 'apply' && result.plan.content_hash === input.preview_hash &&
          result.plan.plan_id !== plan.plan_id && !result.plan.launch) { onPlan(result.plan); return }
      if (result.kind !== 'applied' && result.plan_id === plan.plan_id && result.content_hash === plan.content_hash) {
        if (result.kind === 'options' && input.action === 'options') {
          if (requested && !result.teams.some(t => t.id===requested.id && t.revision===requested.revision))
            throw Error('所选团队版本已变化或不适用于当前工作区。请返回团队目录重新选择。')
          chooseTeam(requested?.id ?? result.teams.find(t => t.id === stamp?.team?.id && t.revision === stamp.team.revision)?.id ?? '')
          setRemoved(new Map())
          setAlternates(new Map())
          setOrder([])
          remember([])
          setOptions(result)
          return
        }
        if (result.kind === 'preview' && input.action === 'preview') {
          setReview({ preview:result, request:{...input,action:'apply',preview_hash:result.preview_hash,operation_id:newOperationId(),confirmed:true} })
          return
        }
      }
      throw Error('分工回执与当前计划不一致，请重新读取草稿')
    } catch (reason) {
      if (gen === generation.current) {
        if (!options) onEditing(false)
        setError(reason instanceof Error ? reason.message : '暂时无法核对分工，请重试')
      }
    } finally {
      if (gen === generation.current) { lock.current=false;setPending(false) }
    }
  }

  return <section className="plan-assign" aria-label="本次执行分工">
    <style>{assignmentStyles}</style>
    {error && <p role="alert">{error}</p>}
    {!options ? <div className="pa-line">
      <div className="pa-summary">
        <strong>{stamp?.team ? stamp.team.name + ' · v' + stamp.team.revision : plan.team_notice ? '分工待更新' : stamp ? '本次分工已更新' : '本次执行分工'}</strong>
        <p>{plan.team_notice ? '更新分工并核对后才能启动。' : stamp ? '请核对已保存的分工，启动前仍可调整。' : '可请主脑建议执行角色，或手动调整分工、执行顺序和备选模型。'}</p>
        {!!stamp?.models?.length&&<details><summary>已指定备选模型 · {stamp.models.length} 步</summary>
          {stamp.models.map(m=><p key={m.node_id}>{plan.proposal.steps.find(s=>s.node_id===m.node_id)?.description} · {m.base.ref} → {m.alternative.ref}</p>)}
        </details>}
      </div>
      <button ref={start} type="button" disabled={disabled || pending}
        onClick={()=>void send({action:'options',...base})}>{pending?'正在核对…':'选择团队与分工'}</button>
    </div> : <fieldset disabled={pending || disabled}>
      <header className="pa-line">
        <h3 tabIndex={-1} ref={focus}>{review ? '分工变更预览' : '设置本次分工'}</h3>
        <button type="button" onClick={close}>取消调整</button>
      </header>
      {review && <>
        <p>{review.preview.team && review.preview.team.name + ' · v' + review.preview.team.revision + '　'}
          {!!order.length&&'应用后生成本次任务的专属流程，后续步骤可接收前置产出。'}保存将替换这份草稿，团队模板保持不变。任务仍需单独确认启动。</p>
        <ol className="pa-diff">{review.preview.changes.map((change,i)=><li key={i}>
          <strong>{change.title}</strong>
          <div className="pa-line"><span>{change.before}</span><span aria-hidden="true">→</span><b>{change.after}</b></div>
          {change.duty && <small>团队职责 · {change.duty}</small>}
          {change.model && <small>模型 · {change.model}</small>}
          {!!change.materials?.length && <small>可读材料 · {change.materials.join('、')}</small>}
        </li>)}</ol>
        <div className="pa-line">
          <button type="button" onClick={()=>{setReview(undefined);setError('')}}>继续编辑</button>
          <PanelCommandButton className="pa-primary" type="button" onClick={()=>void send(review.request)}>{pending?'正在保存…':'应用到草稿'}</PanelCommandButton>
        </div>
      </>}
      <div hidden={!!review}>
        <p>仅修改选中的步骤。固定审批和原始依赖保持不变。</p>
        <div className="pa-line pa-tools">
          <label>候选范围<select value={teamId} disabled={advising||!!requested||selection.size>0} onChange={e=>{checkpoint();chooseTeam(e.target.value)}}>
            <option value="">项目角色库</option>
            {options.teams.map(t=><option key={t.id} value={t.id}>{t.definition.name} · v{t.revision}</option>)}
          </select></label>
          <label>查找步骤<input type="search" value={query} placeholder="步骤号、名称或当前角色" onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
        </div>
        <PlanAdvice key={teamId} commands={commands} options={options} intent={intent}
          selection={selection} busy={advising} setBusy={setAdvising} onChange={(next,first)=>{
            checkpoint();setSelection(next);setQuery('')
            setPage(Math.floor(options.steps.findIndex(s=>s.ordinal===first)/pageSize))
          }}/>
        <fieldset disabled={advising}>
        <PlanOrder key={orderKey} options={options} value={order} change={next=>{checkpoint();setOrder(next)}}/>
        {prior && !requested && !dirty && <div className="pa-line">
          <button type="button" onClick={detach}>解除关联并沿用人选</button>
          <small>仅预填原版本仍符合要求的角色。核对变更并应用后，草稿才会独立于团队。</small>
        </div>}
        {changedTeam && <p role="status">原团队「{prior.name}」v{prior.revision}。{unassigned.length?'角色已换版或尚未指定，请逐项核对。':active?'已选新团队，请核对分工。':'将改用项目角色，预览后再确认。'}
          {unassigned.length>0 && <button type="button" onClick={()=>{setPage(0);setQuery(String(unassigned[0]!.ordinal))}}>定位待指定步骤（{unassigned.length}）</button>}</p>}
        {active && <div className="pa-members">{active.definition.members.map(m=><span key={m.name}>
          <b>{m.name}</b> · {m.duty}{m.independent && ' · 独立复核'}{!roles.some(r=>r.name===m.name)&&' · 当前不可用'}</span>)}</div>}
        {!options.teams.length && <p>此项目暂无启用的团队。可先从角色库指定，或在「角色管理 → 团队」中创建。</p>}
        {!rows.length && <p role="status">{query?'没有匹配的步骤，请调整搜索条件。':'这份计划没有可分配的执行步骤。'}</p>}
        <ol className="pa-steps">{rows.slice(page*pageSize,(page+1)*pageSize).map(s=>{
          const available=roles.filter(r=>s.eligible.includes(r.id))
          return <li key={s.id} data-changed={selection.has(s.id)||alternates.has(s.id)||undefined}>
            <div className="pa-title"><b>第 {s.ordinal} 步　{s.title}{s.fromTeam && ' · 原团队'}</b>
              <small>当前 · {s.current}{s.dependencies.length>0 && '　前置 · '+s.dependencies.join('、')}</small></div>
            {s.locked || !available.length ? <small>{s.locked || '没有符合该步骤权限和交付条件的角色'}</small> :
              <select aria-label={'第 '+s.ordinal+' 步执行角色'} value={selection.get(s.id)??''} onChange={e=>{
                const next=new Map(selection)
                if(e.target.value)next.set(s.id,e.target.value)
                else next.delete(s.id)
                checkpoint()
                setSelection(next)
              }}>
                <option value="">{changedTeam&&s.fromTeam?'请指定执行角色':'保留原分工'}</option>
                {available.map(r=><option value={r.id} key={r.id}>{r.name} · v{r.version}{r.endpoint==='independent'?' · 独立端':''}</option>)}
              </select>}
            {s.models&&<label className="pa-material" style={{flexWrap:'wrap'}}>
              备选模型 · 默认 {s.models.base}
              <select aria-label={'第 '+s.ordinal+' 步备选模型'} value={alternates.has(s.id)?alternates.get(s.id)??'':s.models.prior??''}
                onChange={e=>{
                  const next=new Map(alternates)
                  if(e.target.value===(s.models?.prior??''))next.delete(s.id)
                  else next.set(s.id,e.target.value||null)
                  checkpoint()
                  setAlternates(next)
                }}>
                <option value="">不启用备选</option>
                {s.models.prior&&!s.models.alternatives.includes(s.models.prior)&&<option disabled value={s.models.prior}>原备选不可用，请重新选择</option>}
                {s.models.alternatives.map(ref=><option key={ref} value={ref}>{ref}</option>)}
              </select>
              <small>同一供应商、同档位。只允许在该步骤派发前手动选择，费用按实际调用结算。</small>
            </label>}
            {material.filter(m=>m.nodes.includes(s.id)).map(m=>{
              const skip=removed.get(m.id)
              const last=m.nodes.length-(skip?.size??0)<=1
              return <label className="pa-material" key={m.id}>
                <input type="checkbox" checked={!skip?.has(s.id)} disabled={!!m.source||last&&!skip?.has(s.id)}
                  onChange={()=>toggleMaterial(m.id,s.id)}/>可读 · {m.name}{m.source?'（原件固定）':last?'（至少保留一步）':''}
              </label>
            })}
          </li>
        })}</ol>
        {pages>1 && <div className="pa-line">
          <button type="button" disabled={!page} onClick={()=>setPage(page-1)}>上一页</button>
          <span>{page+1} / {pages}</span>
          <button type="button" disabled={page+1>=pages} onClick={()=>setPage(page+1)}>下一页</button>
        </div>}
        <footer className="pa-line">
          <span>已选 {selection.size} 步{!!order.length&&' · 新增前置 '+order.length+' 条'} · 调整 {removed.size} 份材料{!!alternates.size&&' · 备选模型 '+alternates.size+' 步'}{needsRole&&' · 请指定团队成员'}</span>
          {!!history.length && <button type="button" onClick={undo}>撤销上次调整</button>}
          {!!dirty && <button type="button" onClick={clear}>清空本次选择</button>}
          <button className="pa-primary" type="button" disabled={!dirty||needsRole||changedTeam&&unassigned.length>0}
            onClick={()=>void send({...intent(),action:'preview'})}>{pending?'正在核对…':'预览变更'}</button>
        </footer>
        </fieldset>
      </div>
    </fieldset>}
  </section>
}
