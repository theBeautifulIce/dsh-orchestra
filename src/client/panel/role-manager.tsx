import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createApiClient } from '../api/client.ts'
import { centerClient, createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'
import { defaultRole, type FixedRole, type EffectiveRole } from '../../core/fixed-role.ts'
import type { TaskLedgerOrigin } from '../../core/local-task-center.ts'
import {roleRead} from './role-reads.ts'
import { RoleIcon, RoleOverview, emptyFilter, type DirectoryFilter, type RoleDirectory as Directory, type RoleEntry as Entry } from './role-overview.tsx'
import { ROLE_OVERVIEW_CSS } from './role-overview-styles.ts'
import { RoleMetrics } from './role-metrics.tsx'
import { RoleAssistant } from './role-assistant.tsx'
import { RoleProposalRecord } from './role-proposal-history.tsx'
import type { RoleOptions } from '../../core/role-options.ts'
import { RoleSettings, type RoleSection } from './role-settings.tsx'
import { ROLE_SETTINGS_CSS } from './role-settings-styles.ts'

const tabs=[['settings','角色设定'],['history','履历与任务'],['suggestions','主脑建议']] as const
const css=ROLE_OVERVIEW_CSS+ROLE_SETTINGS_CSS

export type RoleLeaveGuard={current:((go:()=>void,keep?:()=>void)=>void)|undefined}
export function RoleManager({openTask,leaveGuard,onTeams,onDrafts,initialRole,startAssistant}:{startAssistant?:boolean;initialRole?:string;onDrafts?:(id:string,name:string)=>void;onTeams?:(team?:string)=>void;leaveGuard?:RoleLeaveGuard;openTask:(origin:TaskLedgerOrigin,task:string,run:string)=>void}){
  const client=useMemo(()=>centerClient(),[]),writer=useMemo(()=>createApiClient(localPanelBase,createCenterFetcher('role-manager')),[])
  const [choices,setChoices]=useState<RoleOptions>()
  const [optionsError,setOptionsError]=useState('')
  const choicesRead=useRef<AbortController|undefined>(undefined)
  const [data,setData]=useState<Directory>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [id,setId]=useState(''),[draft,setDraft]=useState<FixedRole>(),[base,setBase]=useState(0),[project,setProject]=useState('')
  const original=useRef(defaultRole)
  const pendingLeave=useRef<{go:()=>void;keep?:()=>void}|undefined>(undefined)
  const editScope=useRef<string|undefined>(undefined)
  const [section,setSection]=useState<RoleSection>('edit')
  const [showRequired,setShowRequired]=useState(false)
  const [tab,setTab]=useState<typeof tabs[number][0]>('settings')
  const [restricted,setRestricted]=useState(false)
  const [pause,setPause]=useState<Entry>()
  const [deleteConfirm,setDeleteConfirm]=useState(false)
  const deleteButton=useRef<HTMLButtonElement>(null)
  const loadChoices=useCallback(async()=>{
    choicesRead.current?.abort()
    const cancel=new AbortController()
    choicesRead.current=cancel
    setOptionsError('')
    setChoices(undefined)
    try{
      const result=await roleRead(()=>writer.get<RoleOptions>('/v1/local-role-options',project?{project}:undefined,cancel.signal),client,cancel.signal)
      if(!cancel.signal.aborted)setChoices(result.data)
    }catch(e){
      if(!cancel.signal.aborted)setOptionsError(e instanceof Error?e.message:'能力目录暂不可用')
    }
  },[client,project,writer])
  useEffect(()=>{
    if(!id||tab!=='settings')return
    void loadChoices()
    return ()=>choicesRead.current?.abort()
  },[id,tab,loadChoices])
  const [assistant,setAssistant]=useState<{role:string|null;project:string|null}|undefined>(startAssistant?{role:null,project:null}:undefined)
  const [source,setSource]=useState('')
  const [filter,setFilter]=useState(emptyFilter)
  const projectFilter=filter.project
  const latestFilter=useRef(emptyFilter)
  const [loading,setLoading]=useState(false)
  const root=useRef<HTMLElement>(null)
  const directoryAction=useRef<'history'|'delete'|undefined>(undefined)
  const restoreFocus=useRef<string|undefined>(undefined)
  const [notice,setNotice]=useState('')
  const [discard,setDiscard]=useState(false)
  const delayed=useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [history,setHistory]=useState<{items:Entry['tasks'];next:number|null}>({items:[],next:null}),[historyOffset,setHistoryOffset]=useState(0)
  const directoryRead=useRef<AbortController|undefined>(undefined)
  const focus=useRef<string|undefined>(undefined),compact=useRef(!!initialRole)
  const [proposalPage,setProposalPage]=useState(0)
  const seq=useRef(0),lock=useRef(false),editor=useRef(0)
  const refresh=useCallback(async(selected:string|null|undefined=focus.current,offset=0)=>{
    directoryRead.current?.abort()
    const cancel=new AbortController();directoryRead.current=cancel;const n=++seq.current
    clearTimeout(delayed.current)
    const f=latestFilter.current
    const params={
      ...(compact.current&&selected?{role:selected,offset}:{}),
      ...(f.project&&{project:f.project}),...(f.tier&&{tier:f.tier}),
      ...(f.search&&{search:f.search}),...(f.start&&{start:f.start}),...(f.enabled&&{enabled:f.enabled}),
    }
    setLoading(true)
    try {
      const res=await roleRead(()=>client.get<Directory>('/v1/local-roles',params,cancel.signal),client,cancel.signal)
      if(n!==seq.current)throw new DOMException('已切换角色','AbortError')
      setPause(undefined)
      compact.current=!!res.data.compact
      setData(res.data);setProposalPage(offset);setError('')
      return res.data
    } finally { if(n===seq.current)setLoading(false) }
  },[client])
  useEffect(()=>{
    let active=true
    void refresh(initialRole).then(latest=>{
      if(!active||!initialRole)return
      const target=latest.roles.find(r=>r.id===initialRole)
      if(target)edit(target)
      else setError('指定角色已变更或不可见')
    }).catch(e=>{if(active)setError(String(e))})
    return ()=>{active=false;clearTimeout(delayed.current);seq.current++;directoryRead.current?.abort();choicesRead.current?.abort()}
  },[refresh,initialRole])
  function changeFilter(next:DirectoryFilter){
    const changedSearch=next.search!==latestFilter.current.search
    latestFilter.current=next;setFilter(next)
    if(!data?.page)return
    focus.current=undefined
    seq.current++;directoryRead.current?.abort();clearTimeout(delayed.current)
    setLoading(true)
    const run=()=>void refresh().catch(e=>{if(e?.name!=='AbortError')setError(String(e))})
    if(changedSearch)delayed.current=setTimeout(run,180)
    else run()
  }
  useEffect(()=>{
    if (assistant) return
    if (id) root.current?.querySelector<HTMLElement>('.role-detail-back')?.scrollIntoView?.({block:'nearest'})
  },[id,assistant])
  useEffect(()=>{
    if (!restoreFocus.current || id || busy || loading) return
    const previous=[...(root.current?.querySelectorAll<HTMLButtonElement>('[data-role-open]')??[])]
      .find(button=>button.dataset.roleOpen===restoreFocus.current)
    const action=directoryAction.current
    const exact=action&&previous?.closest('.role-summary')?.querySelector<HTMLButtonElement>(action==='history'?'.role-metrics-link':'.role-danger')
    directoryAction.current=undefined
    const target=exact??previous??root.current?.querySelector<HTMLButtonElement>('.role-primary')
    target?.focus({preventScroll:true})
    target?.scrollIntoView?.({block:'nearest'})
    restoreFocus.current=undefined
  },[id,busy,loading,data])
  const filteredWorkspace=data?.projects.find(p=>p.id===projectFilter)?.workspace_id
  const entry=data?.roles.find(r=>r.id===id)
  useEffect(()=>{
    if(!id||!entry?.summary||tab!=='history')return
    const cancel=new AbortController()
    void client.get<{items:Entry['tasks'];next:number|null}>('/v1/local-role-history',{id,workspace:filteredWorkspace,offset:historyOffset},cancel.signal)
      .then(({data})=>{if(!cancel.signal.aborted)setHistory(data)}).catch(e=>{if(!cancel.signal.aborted)setError(String(e))})
    return ()=>cancel.abort()
  },[client,id,entry,filteredWorkspace,historyOffset,tab])
  function edit(row?:Entry,nextTab:typeof tabs[number][0]='settings',removing=false){
    setPause(undefined)
    const generation=++editor.current;setNotice('');setDiscard(false);choicesRead.current?.abort()
    focus.current=row?.id??'new'
    if(row?.compact){
      void refresh(row.id).then(latest=>{if(generation!==editor.current)return;const full=latest.roles.find(r=>r.id===row.id)
        if(!full||full.compact)throw Error('角色配置已变化，请刷新后重试');edit(full,nextTab,removing)
      }).catch(e=>{
        if(generation!==editor.current)return
        focus.current=undefined
        if(e?.name!=='AbortError')setError(String(e))
      });return
    }
    setSection(row?'edit':'user');setShowRequired(false)
    setHistoryOffset(0);setHistory({items:[],next:null});setTab(nextTab);setDeleteConfirm(removing);setSource('')
    setRestricted(!!row?.definition.projects.length||!!row?.partial_membership)
    original.current=row?.definition??defaultRole
    editScope.current=row?.edit_scope
    setId(row?.id??crypto.randomUUID());setDraft(structuredClone(row?.definition??defaultRole))
    setBase(row?.version??0);setProject('');setError('')
  }
  function closeEditor(){
    editor.current++
    choicesRead.current?.abort()
    setDiscard(false);setNotice('')
    setPause(undefined)
    restoreFocus.current=id
    focus.current=undefined
    setDraft(undefined);setId('');setDeleteConfirm(false);setSource('')
  }
  async function submit(payload:{action:string;role_id?:string|null;[key:string]:unknown},after?:(version:number,latest:Directory)=>void,offset=0){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{
      const r=await writer.post<number>('/v1/local-roles',payload)
      if(payload.action==='save')focus.current=id
      if(payload.action==='delete'){
        closeEditor()
        setData(current=>current&&({...current,roles:current.roles.filter(row=>row.id!==payload.role_id)}))
      }
      const latest=await refresh(focus.current,offset)
      after?.(r.data,latest)
      if(payload.action==='save')setNotice('已保存 · 第 '+r.data+' 版')
    }catch(e){setError(e instanceof Error?e.message:'操作失败')}
    finally{lock.current=false;setBusy(false)}
  }
  function draftLink(role:Entry,label:string){
    if(onDrafts)return <button type="button" disabled={busy||loading} onClick={()=>confirmLeave(()=>onDrafts(role.id,role.definition.name))}>{label}</button>
  }
  function toggleRole(row:Entry,confirmed=false){
    if(row.definition.enabled&&(onDrafts||row.team_refs?.length)&&!confirmed){setPause(row);return}
    setPause(undefined)
    void submit({action:'set-enabled',role_id:row.id,base:row.version,enabled:!row.definition.enabled},(_,latest)=>{
      const updated=latest.roles.find(r=>r.id===row.id)
      if(id===row.id&&updated)syncEditedRole(updated)
    })
  }
  function set<K extends keyof FixedRole>(key:K,value:FixedRole[K]){setDraft(old=>old&&({...old,[key]:value}))}
  const override = project ? draft?.overrides[project] : undefined
  const settings = draft && { ...draft, ...override, template: { ...draft.template, ...override?.template } }
  function templateRule<K extends keyof EffectiveRole['template']>(key: K, value: EffectiveRole['template'][K]) {
    if (!draft) return
    if (!project) { set('template', { ...draft.template, [key]: value }); return }
    set('overrides', { ...draft.overrides, [project]: { ...override, template: { ...override?.template, [key]: value } } })
  }
  function setting<K extends keyof EffectiveRole>(key:K,value:EffectiveRole[K]){
    if(!draft)return
    const field=key==='tools'?'optional_tools':key==='mcp'?'optional_mcp':undefined
    const change:Partial<EffectiveRole>={[key]:value}
    if(field&&Array.isArray(value)&&settings?.[field]?.some(name=>!value.includes(name))){
      change[field]=settings[field].filter(name=>value.includes(name))
    }
    if(!project){setDraft(old=>old&&({...old,...change}));return}
    set('overrides',{...draft.overrides,[project]:{...draft.overrides[project],...change}})
  }
  function inherit(key:keyof EffectiveRole){
    if(!draft)return
    const fields={...draft.overrides[project]};delete fields[key]
    const overrides={...draft.overrides}
    if(Object.keys(fields).length)overrides[project]=fields
    else delete overrides[project]
    set('overrides',overrides)
  }
  function label(field:keyof EffectiveRole){return project&&draft?.overrides[project]&&Object.hasOwn(draft.overrides[project],field)?<button className="role-restore" type="button" onClick={()=>inherit(field)}>恢复全局设置</button>:null}
  const suggestions=(data?.proposals??[]).filter(p=>draft?p.role_id===id||p.proposal_id===id:!p.role_id)
  function syncEditedRole(row:Entry){
    original.current=row.definition
    editScope.current=row.edit_scope
    setDraft(structuredClone(row.definition));setBase(row.version)
    setRestricted(!!row.definition.projects.length||row.partial_membership)
    if(project&&row.definition.projects.length&&!row.definition.projects.includes(project))setProject('')
  }
  const manualChanges=!!draft&&JSON.stringify(original.current)!==JSON.stringify(draft)
  function confirmLeave(go:()=>void,keep?:()=>void){
    if(!manualChanges){go();return}
    pendingLeave.current={go,keep}
    setDiscard(true)
  }
  useLayoutEffect(()=>{
    if(!leaveGuard)return
    leaveGuard.current=manualChanges&&!assistant?confirmLeave:undefined
    return ()=>{leaveGuard.current=undefined}
  })
  useEffect(()=>{
    if(!manualChanges){pendingLeave.current=undefined;setDiscard(false)}
  },[manualChanges])
  if(assistant&&data)return <section data-orchestra-role-workbench=""><style>{css}</style><RoleAssistant writer={writer} roles={data.targets??data.roles} projects={data.projects}
    initialRole={assistant.role} initialProject={assistant.project} onClose={()=>setAssistant(undefined)} onApplied={async(roleId)=>{
      const latest=await refresh()
      const row=latest.roles.find(r=>r.id===roleId)
      if(id===roleId&&draft&&row)syncEditedRole(row)
    }}/></section>
  const chooseMissingProjects=!!draft&&restricted&&!draft.projects.length
  const statusLocked=busy||entry?.needs_repair||manualChanges||chooseMissingProjects
  const returnToList=()=>{
    closeEditor()
    if(compact.current)void refresh().catch(e=>setError(String(e)))
  }
  return <section ref={root} data-orchestra-role-workbench="" data-role-overview={!draft?'':undefined} data-role-detail={draft?'':undefined}>
    <style>{css}</style>
    {!draft?<header className="role-toolbar">
      <div><h1>角色管理</h1><strong>角色库</strong>{data&&<p className="role-directory-count">已启用 <b>{data.enabled_count??data.roles.filter(row=>row.definition.enabled).length}</b> 位角色 · {data.projects.length} 个项目</p>}</div>
      <div className="role-actions">
        {onTeams&&<button type="button" disabled={busy} onClick={()=>onTeams()}><RoleIcon name="folder"/>团队管理</button>}
        {data?.compact&&<button type="button" disabled={busy||loading} aria-pressed={focus.current==='new'} onClick={()=>{
          focus.current=focus.current==='new'?undefined:'new'
          setSource('');void refresh().catch(e=>setError(String(e)))
        }}><RoleIcon name="history"/>{focus.current==='new'?'返回目录':'查看主脑建议'}</button>}
        <button type="button" disabled={!data||busy||loading} onClick={()=>setAssistant({role:null,project:projectFilter||null})}><RoleIcon name="suggest"/>让主脑配置</button>
        <button className="role-primary" disabled={!data||busy||loading} onClick={()=>edit()}><RoleIcon name="add"/>新增角色</button>
      </div>
    </header>:<>
      <button className="role-detail-back" type="button" disabled={busy} onClick={()=>confirmLeave(returnToList)}><RoleIcon name="back"/>返回角色列表</button>
      {discard&&manualChanges&&<div className="role-delete-confirm" role="group" aria-label="放弃未保存的修改">
        <p>角色设定还没有保存。离开会丢失这次修改。</p>
        <div className="role-actions"><button type="button" autoFocus onClick={()=>{pendingLeave.current?.keep?.();pendingLeave.current=undefined;setDiscard(false)}}>继续编辑</button>
          <button type="button" className="role-danger" disabled={busy} onClick={()=>{const next=pendingLeave.current;pendingLeave.current=undefined;setDiscard(false);next?.go()}}>放弃修改并返回</button></div>
      </div>}
      <header className={'role-detail-header role-frame '+(entry?.grade??'R')}>

        <div className="role-detail-title">
          <h1>{draft.name||'新增角色'}</h1>
          {entry&&<div className="role-detail-caption"><span className="role-status-pill" data-enabled={entry.definition.enabled}>
            <i aria-hidden="true"/>{entry.definition.enabled?'接收新任务':'已停用'}
          </span><span>第 {base} 版</span></div>}

        </div>
        {entry&&<div className="role-detail-actions">
          <button type="button" disabled={statusLocked} onClick={()=>setAssistant({role:entry.id,project:project||null})}><RoleIcon name="suggest"/>让主脑配置</button>
          {draftLink(entry,'关联草稿')}
          <button type="button" disabled={statusLocked} onClick={()=>toggleRole(entry)}>{entry.definition.enabled?'停用角色':'启用角色'}</button>
          <button ref={deleteButton} className="role-danger" type="button" disabled={statusLocked||deleteConfirm} onClick={()=>setDeleteConfirm(true)}>删除角色</button>
        </div>}
      </header>
      {entry&&deleteConfirm&&<div className="role-delete-confirm" role="group" aria-label="确认删除角色">
        {entry.team_refs?.length?<div><p>需先在以下团队中移除或替换「{entry.definition.name}」。</p>
          {entry.team_refs.map(t=><p key={t.id}>{t.name} · {t.duty}　{onTeams&&<button type="button" disabled={busy} onClick={()=>confirmLeave(()=>onTeams(t.id))}>查看团队</button>}</p>)}
        </div>:<p>删除「{entry.definition.name}」后，它会从角色列表移除，已有任务和执行记录仍可查看。</p>}
        <div className="role-actions">
          {draftLink(entry,'核对草稿分工')}
          <button type="button" autoFocus disabled={busy} onClick={()=>{setDeleteConfirm(false);requestAnimationFrame(()=>deleteButton.current?.focus())}}>取消</button>
          <button className="role-danger" type="button" disabled={statusLocked||!!entry.team_refs?.length} onClick={()=>void submit({action:'delete',role_id:entry.id,base:entry.version})}>确认删除</button>
        </div>
      </div>}
      {entry&&<nav className="role-detail-nav" aria-label="角色详情">
        {tabs.map(([value,text])=><button className="role-tab" type="button" key={value} aria-pressed={tab===value} disabled={busy}
          onClick={()=>setTab(value)}>{text}</button>)}
      </nav>}
    </>}
    {pause&&data?.roles.includes(pause)&&(!draft||entry===pause)&&<section className="role-delete-confirm" role="group" aria-label="停用影响">
      <div><p>停用「{pause.definition.name}」后，该角色将不再接收新任务。已分配的草稿需重新核对。</p>
        {pause.team_refs?.map(t=><p key={t.id}>{t.name} · {t.duty}</p>)}</div>
      <div className="role-actions"><button type="button" autoFocus onClick={()=>setPause(undefined)}>取消停用</button>
        {draftLink(pause,'核对草稿分工')}
        <button type="button" disabled={statusLocked||loading} onClick={()=>toggleRole(pause,true)}>确认停用</button></div>
    </section>}
    {data?.unreadable&&<p role="alert">有角色记录未通过校验，已隔离。请核对账本备份。</p>}
    {entry?.needs_repair&&<p role="alert">历史配置超限，已暂停分派。请将适用项目和项目专属设置各减至 64 项以内后保存。</p>}
    {error&&<p role="alert">{error} <button onClick={()=>confirmLeave(()=>{
      const selectedTab=tab
      void refresh(focus.current).then(latest=>{
        const current=latest.roles.find(r=>r.id===id)
        if(current)edit(current,selectedTab)
        else if(entry)closeEditor()
        else setError('')
      }).catch(e=>setError(String(e)))
    })}>刷新</button></p>}
    {!data&&!error&&<p role="status">正在读取角色…</p>}
    {!draft&&data&&(!data.compact||focus.current!=='new')&&<RoleOverview directory={data} filter={filter} onFilter={changeFilter} onTeam={onTeams}
      onRole={(role,action)=>{directoryAction.current=action;edit(role,action==='history'?'history':'settings',action==='delete')}} onToggle={toggleRole} busy={busy} loading={loading}/>}
    {draft&&settings&&tab==='settings'&&<form className="role-settings-form" noValidate onKeyDown={e=>{
      if(e.key==='Enter' && e.target instanceof HTMLInputElement && e.target.type==='search')e.preventDefault()
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'&&!e.nativeEvent.isComposing){
        e.preventDefault()
        if(!busy&&!chooseMissingProjects)e.currentTarget.requestSubmit()
      }
    }} onSubmit={e=>{e.preventDefault();if(chooseMissingProjects||busy)return
      // Required fields can be on a different page. Open that page before focusing the missing input.
      if(!draft.name.trim()||!draft.brief.trim()){
        setShowRequired(true);setSection('user')
        requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>('[data-section=user] [aria-invalid=true]')?.focus())
        return
      }
      if(!e.currentTarget.reportValidity())return
      void submit({action:'save',role_id:id,base,edit_scope:editScope.current,definition:draft},(version,latest)=>{
      const saved=latest.roles.find(row=>row.id===id)
      if(saved){syncEditedRole(saved);setTab('settings')}
      setDiscard(false)
      setBase(saved?.version??version)
    })}}>
      <fieldset className="role-settings-form role-settings-fields" disabled={busy}>
        <RoleSettings section={section} onSection={setSection} showRequired={showRequired} draft={draft} settings={settings} entry={entry} projects={data?.projects??[]} project={project}
          restricted={restricted} options={choices} optionsError={optionsError} reloadOptions={()=>void loadChoices()}
          setProject={setProject} setRestricted={setRestricted} set={set} setting={setting} templateRule={templateRule} inherit={label}/>
      </fieldset>
      <footer className="role-savebar">
        <span className="role-save-scope"><RoleIcon name="folder"/>{section==='user'||section==='folder'?'角色通用设置':data?.projects.find(p=>p.id===project)?.label??'全局默认'}</span>
        {chooseMissingProjects?<button type="button" className="role-fix-scope" onClick={()=>{
          setSection('folder')
          requestAnimationFrame(()=>root.current?.querySelector<HTMLSelectElement>('[data-section=folder] select')?.focus())
        }}>请选项目或改为不限项目</button>
          :manualChanges&&<small role="status">有未保存的修改</small>}
        {!manualChanges&&!chooseMissingProjects&&notice&&<small role="status">{notice}</small>}
        <button className="role-primary" type="submit" title="保存本角色所有分区的改动（Ctrl / ⌘ + S）" aria-keyshortcuts="Control+s Meta+s" disabled={busy||chooseMissingProjects}>{busy?'正在保存…':'保存角色设定'}</button>
      </footer>
    </form>}
    {entry&&tab==='history'&&<section className="role-tab-page" aria-label="履历与任务">
      <RoleMetrics initiallyOpen={directoryAction.current==='history'} key={entry.id} client={client} roleId={entry.id} projects={data?.projects??[]} initialProject={projectFilter} openTask={openTask}/>
      <div className="role-section">
        <h2>关联任务</h2>
        {entry.first_review_30d&&<p>30 天首验通过 {entry.first_review_30d.reviewed?entry.first_review_30d.passed+' / '+entry.first_review_30d.reviewed:'暂无可核验记录'}</p>}
        {entry.first_review&&<p>首次验收通过 {entry.first_review.reviewed?entry.first_review.passed+' / '+entry.first_review.reviewed:'暂无可核验的首审记录'}{entry.first_review.unknown?' · 待核实 '+entry.first_review.unknown:''}</p>}
        <p>完成 {entry.completed} · 执行中 {entry.active} · 排队 {entry.queued} · 等待 {entry.waiting??0}</p>{entry.waits?.map((w,i)=><p key={i}>{w}</p>)}
        <ul className="role-history-list">{(entry.summary?history.items:entry.tasks.filter(t=>!filteredWorkspace||t.origin.workspace_id===filteredWorkspace)).map(t=><li key={t.run_id}>
          <button onClick={()=>openTask(t.origin,t.task_id,t.run_id)}>{t.title}</button><span>{t.accepted?'已验收':'已关联'}</span>
        </li>)}</ul>
        {entry.summary&&(historyOffset>0||history.next!==null)&&<nav aria-label="关联任务分页"><button disabled={!historyOffset} onClick={()=>setHistoryOffset(n=>Math.max(0,n-20))}>上一页</button> <button disabled={history.next===null} onClick={()=>setHistoryOffset(history.next??historyOffset)}>下一页</button></nav>}
      </div>
    </section>}
    {data&&((entry&&tab==='suggestions')||(!draft&&(focus.current==='new'||data.evidenceTasks.length>0||suggestions.length>0)))&&<section className="role-tab-page" aria-label="主脑建议"><h2>主脑建议</h2>{entry&&<p><label><input type="checkbox" checked={entry.auto_suggest??false} disabled={busy}
      onChange={e=>void submit({action:'auto-suggest',role_id:entry.id,base:entry.version,enabled:e.target.checked})}/> 任务验收后自动生成优化建议</label><br/><small>适用于开启时可见的项目。建议只进入待采纳列表。</small></p>}<div className="role-actions"><label>任务依据 <select value={source} onChange={e=>setSource(e.target.value)}><option value="">选择已有验收记录的任务</option>{data.evidenceTasks.map(t=><option value={t.task_id} key={t.task_id}>{t.title}</option>)}</select></label>
      <button disabled={busy||!source} onClick={()=>void submit({action:'suggest',task_id:source,role_id:entry?.id??null,base:entry?.version??0,...(entry&&project&&{project})})}>{entry?'生成优化建议':'从任务提炼角色'}</button></div>
      {(proposalPage>0||data.proposal_next!=null)&&<nav aria-label="建议分页"><button disabled={!proposalPage} onClick={()=>void refresh(focus.current,Math.max(0,proposalPage-20)).catch(e=>setError(String(e)))}>上一页建议</button> <button disabled={data.proposal_next==null} onClick={()=>void refresh(focus.current,data.proposal_next??0).catch(e=>setError(String(e)))}>下一页建议</button></nav>}
      {manualChanges&&suggestions.length>0&&<small>请先保存角色设定中的修改，再处理建议。</small>}
      {!suggestions.length?<p>暂无建议记录。</p>:<div className="role-proposals">
        {suggestions.map(proposal=><RoleProposalRecord key={proposal.proposal_id} proposal={proposal} projects={data.projects}
          createsRole={!proposal.role_id&&!(data.targets??data.roles).some(role=>role.id===proposal.proposal_id)} disabled={busy||manualChanges}
          vote={(action,fields)=>{
            const generation=editor.current
            void submit({action,proposal_id:proposal.proposal_id,fields},(_version,latest)=>{
              const row=latest.roles.find(role=>role.id===id)
              if(row&&generation===editor.current)syncEditedRole(row)
            },proposalPage)
          }}/>)}
      </div>}
    </section>}
  </section>
}
