import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createApiClient } from '../api/client.ts'
import { centerClient, createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'
import { defaultRole, type FixedRole, type EffectiveRole } from '../../core/fixed-role.ts'
import type { TaskLedgerOrigin } from '../../core/local-task-center.ts'
import {roleRead} from './role-reads.ts'
import { RoleOverview, type RoleDirectory as Directory, type RoleEntry as Entry } from './role-overview.tsx'
import { ROLE_OVERVIEW_CSS } from './role-overview-styles.ts'
import { RoleCardFace, type RoleCardGrade, type RoleCrop } from './role-holo-card.tsx'
import { AnimatedRoleArt, zhuangPortrait } from './animated-role-art.tsx'
import { ROLE_HOLO_CSS } from './role-holo-styles.ts'
import { RoleMetrics } from './role-metrics.tsx'
import { RoleAssistant, roleFieldNames as names } from './role-assistant.tsx'
import type { RoleOptions } from '../../core/role-options.ts'
import { RoleSettings } from './role-settings.tsx'
import { ROLE_SETTINGS_CSS } from './role-settings-styles.ts'

const grades:RoleCardGrade[]=['R','SR','SSR','UR']
const tabs=[['settings','角色设定'],['art','卡面'],['history','履历与任务'],['suggestions','主脑建议']] as const
const css=`[data-orchestra-role-workbench]{container-type:inline-size;padding:20px;max-width:1120px;margin:auto;color:inherit}
.role-toolbar,.role-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.role-toolbar{justify-content:space-between}
.role-preview{width:min(100%,460px);margin:16px 0}.role-art-controls{display:grid;gap:12px;align-content:start}.role-art-editor{display:grid;grid-template-columns:minmax(240px,460px) minmax(200px,1fr);gap:24px;align-items:start}.role-art-controls label{display:grid;gap:5px}.role-art-controls small{line-height:1.7;color:var(--orchestra-inkMuted,#607066)}
.role-field{display:grid;gap:5px}
[data-orchestra-role-workbench] :is(textarea,input:not([type=checkbox]),select){padding:7px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);border-radius:4px;background:Canvas;color:CanvasText;max-width:100%;box-sizing:border-box}
[data-orchestra-role-workbench] button{cursor:pointer}
.role-diff{padding:10px 0;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}.role-diff :is(del,ins){display:block;padding:4px 8px;white-space:pre-wrap;overflow-wrap:anywhere}
.role-diff del{background:#ac3b4120}.role-diff ins{background:#38915e20;text-decoration:none}
.role-assistant{max-width:800px}.role-assistant textarea{width:100%;resize:vertical}.role-assistant form button{margin-top:8px}
.role-chat-history{display:grid;gap:12px;margin-block:16px;max-height:min(40vh,380px);overflow:auto}.role-chat-history p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.role-assistant .role-diff p{margin:6px 0}
@container(max-width:640px){.role-art-editor{grid-template-columns:minmax(0,1fr)}}`
const formatted=(v:unknown)=>typeof v==='string'?v:JSON.stringify(v,null,2)
export function RoleManager({openTask}:{openTask:(origin:TaskLedgerOrigin,task:string,run:string)=>void}){
  const client=useMemo(()=>centerClient(),[]),writer=useMemo(()=>createApiClient(localPanelBase,createCenterFetcher('role-manager')),[])
  const [choices,setChoices]=useState<RoleOptions>()
  const [optionsError,setOptionsError]=useState('')
  const choicesRead=useRef<AbortController|undefined>(undefined)
  const [data,setData]=useState<Directory>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [id,setId]=useState(''),[draft,setDraft]=useState<FixedRole>(),[base,setBase]=useState(0),[project,setProject]=useState(''),[preview,setPreview]=useState<RoleCardGrade>()
  const [tab,setTab]=useState<typeof tabs[number][0]>('settings')
  const [restricted,setRestricted]=useState(false)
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
  const [assistant,setAssistant]=useState<{role:string|null;project:string|null}>()
  const [source,setSource]=useState(''),[image,setImage]=useState<string|null>(null),[position,setPosition]=useState(50)
  const [artBase,setArtBase]=useState(0),[fullArtReady,setFullArtReady]=useState(true)
  const [thumbnail,setThumbnail]=useState<string|null>(null)
  const [history,setHistory]=useState<{items:Entry['tasks'];next:number|null}>({items:[],next:null}),[historyOffset,setHistoryOffset]=useState(0)
  const artRead=useRef<AbortController|undefined>(undefined)
  const directoryRead=useRef<AbortController|undefined>(undefined)
  const focus=useRef<string|undefined>(undefined),compact=useRef(false)
  const [proposalPage,setProposalPage]=useState(0)
  const initialCrop={x:50,y:50,zoom:1,fit:'contain' as 'cover'|'contain',aspect:'portrait' as NonNullable<RoleCrop['aspect']>}
  const [motionPaused,setMotionPaused]=useState(false)
  const [framing,setFraming]=useState<{card:typeof initialCrop;detail:typeof initialCrop;motion?:'none'|'zhuang-fangyi'}>({card:initialCrop,detail:initialCrop}),[frame,setFrame]=useState<'card'|'detail'>('detail')
  function updateCrop(value:Partial<typeof initialCrop>){setFraming(f=>({...f,[frame]:{...f[frame],...value}}));if(value.y!==undefined)setPosition(value.y)}
  const seq=useRef(0),lock=useRef(false),editor=useRef(0)
  const refresh=useCallback(async(selected:string|null|undefined=focus.current,offset=0)=>{
    directoryRead.current?.abort()
    const cancel=new AbortController();directoryRead.current=cancel;const n=++seq.current
    const params=compact.current&&selected?{role:selected,offset}:undefined
    const res=await roleRead(()=>client.get<Directory>('/v1/local-roles',params,cancel.signal),client,cancel.signal)
    if(n===seq.current){compact.current=!!res.data.compact;setData(res.data);setProposalPage(offset);setError('')}
    return res.data
  },[client])
  useEffect(()=>{let active=true;void refresh().catch(e=>{if(active)setError(String(e))});return ()=>{active=false;seq.current++;directoryRead.current?.abort();choicesRead.current?.abort();artRead.current?.abort()}},[refresh])
  const [filter,setFilter]=useState(''),[projectFilter,setProjectFilter]=useState(''),[gradeFilter,setGradeFilter]=useState('')
  const filteredWorkspace=data?.projects.find(p=>p.id===projectFilter)?.workspace_id
  const entry=data?.roles.find(r=>r.id===id)
  const animatedPreview=frame==='detail'&&!!entry&&(preview??entry.grade)==='UR'&&framing.motion==='zhuang-fangyi'
  useEffect(()=>{
    if(!id||!entry?.summary||tab!=='history')return
    const cancel=new AbortController()
    void client.get<{items:Entry['tasks'];next:number|null}>('/v1/local-role-history',{id,workspace:filteredWorkspace,offset:historyOffset},cancel.signal)
      .then(({data})=>{if(!cancel.signal.aborted)setHistory(data)}).catch(e=>{if(!cancel.signal.aborted)setError(String(e))})
    return ()=>cancel.abort()
  },[client,id,entry,filteredWorkspace,historyOffset,tab])
  const artRevision=entry?.art_revision
  useEffect(()=>{
    if(tab!=='art'||fullArtReady||!id||artRevision===undefined)return
    const cancel=new AbortController()
    artRead.current=cancel
    void client.get<{image:string|null}>('/v1/local-role-art',{id,revision:artRevision,size:'full'},cancel.signal)
      .then(({data})=>{if(!cancel.signal.aborted){setImage(data.image);setFullArtReady(true)}})
      .catch(e=>{if(!cancel.signal.aborted)setError(String(e))})
    return ()=>cancel.abort()
  },[artRevision,client,fullArtReady,id,tab])
  function edit(row?:Entry,nextTab:typeof tabs[number][0]='settings'){
    const generation=++editor.current;artRead.current?.abort();choicesRead.current?.abort()
    focus.current=row?.id??'new'
    if(row?.compact){
      void refresh(row.id).then(latest=>{if(generation!==editor.current)return;const full=latest.roles.find(r=>r.id===row.id)
        if(!full||full.compact)throw Error('角色配置已变化，请刷新后重试');edit(full,nextTab)
      }).catch(e=>{if(generation===editor.current)setError(String(e))});return
    }
    setHistoryOffset(0);setHistory({items:[],next:null});setThumbnail(null);setTab(nextTab);setDeleteConfirm(false);setSource('')
    setRestricted(!!row?.definition.projects.length||!!row?.partial_membership)
    setFullArtReady(!row?.has_art||!!row.image)
    setId(row?.id??crypto.randomUUID());setDraft(structuredClone(row?.definition??defaultRole));setBase(row?.version??0);setProject('');setImage(row?.image??null);setPosition(row?.position??50);setFraming({card:{...initialCrop,fit:'cover',y:row?.position??50,...row?.framing?.card},detail:{...initialCrop,y:row?.position??50,...row?.framing?.detail},motion:row?.framing?.motion??'none'});setMotionPaused(false);setFrame('detail');setArtBase(row?.art_revision??0);setPreview(undefined);setError('')}
  function closeEditor(){
    editor.current++
    choicesRead.current?.abort()
    artRead.current?.abort()
    focus.current=undefined
    setDraft(undefined);setId('');setDeleteConfirm(false);setSource('')
  }
  async function submit(payload:{action:string;role_id?:string|null;[key:string]:unknown},after?:(version:number,latest:Directory)=>void){
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{
      const r=await writer.post<number>('/v1/local-roles',payload)
      if(payload.action==='save')focus.current=id
      if(payload.action==='delete'){
        closeEditor()
        setData(current=>current&&({...current,roles:current.roles.filter(row=>row.id!==payload.role_id)}))
      }
      const latest=await refresh()
      after?.(r.data,latest)
    }catch(e){setError(e instanceof Error?e.message:'操作失败')}
    finally{lock.current=false;setBusy(false)}
  }
  function toggleRole(row:Entry){
    void submit({action:'set-enabled',role_id:row.id,base:row.version,enabled:!row.definition.enabled},(version,latest)=>{
      const updated=latest.roles.find(r=>r.id===row.id)
      if(id===row.id&&updated){setDraft(structuredClone(updated.definition));setBase(version)}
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
    if(!project){setDraft(old=>old&&({...old,[key]:value}));return}
    set('overrides',{...draft.overrides,[project]:{...draft.overrides[project],[key]:value}})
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
  const chooseFile=async(file?:File)=>{if(!file)return;const version=editor.current
    try{if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('请选择小于 12 MB 的 JPG、PNG 或 WebP 图片')
      const bitmap=await createImageBitmap(file);try{const scale=Math.min(1,900/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw Error('浏览器无法处理图片');ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);const src=canvas.toDataURL('image/webp',.82);if(src.length>900000)throw Error('请缩小图片后重试');if(version===editor.current){const factor=Math.min(1,240/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);const preview=canvas.toDataURL('image/webp',.62);setThumbnail(preview.length<=48000?preview:null);setImage(src);setFullArtReady(true);setPosition(50);setFraming(old=>({...old,motion:'none',card:{...old.card,x:50,y:50,zoom:1,fit:'cover'},detail:{...old.detail,x:50,y:50,zoom:1,fit:'contain'}}))}}finally{bitmap.close()}
    }catch(e){setError(String(e))}}
  const suggestions=(data?.proposals??[]).filter(p=>draft?p.role_id===id||p.proposal_id===id:!p.role_id)
  if(assistant&&data)return <section data-orchestra-role-workbench=""><style>{css+ROLE_SETTINGS_CSS}</style><RoleAssistant writer={writer} roles={data.roles} projects={data.projects}
    initialRole={assistant.role} initialProject={assistant.project} onClose={()=>setAssistant(undefined)} onApplied={async(roleId)=>{
      const latest=await refresh()
      if(id===roleId&&draft){const row=latest.roles.find(r=>r.id===roleId);if(row){
        setDraft(structuredClone(row.definition));setBase(row.version);setRestricted(!!row.definition.projects.length||row.partial_membership)
        if(project&&row.definition.projects.length&&!row.definition.projects.includes(project))setProject('')
      }}
    }}/></section>
  const manualChanges=!!entry&&!!draft&&JSON.stringify(entry.definition)!==JSON.stringify(draft)
  const chooseMissingProjects=!!draft&&restricted&&!draft.projects.length
  const statusLocked=busy||manualChanges||chooseMissingProjects
  const returnToList=()=>{
    closeEditor()
    if(compact.current)void refresh().catch(e=>setError(String(e)))
  }
  return <section data-orchestra-role-workbench="" data-role-overview={!draft?'':undefined} data-role-detail={draft?'':undefined}>
    <style>{ROLE_HOLO_CSS+css+ROLE_OVERVIEW_CSS+ROLE_SETTINGS_CSS}</style>
    {!draft?<div className="role-toolbar">
      <div><h1>角色管理</h1>{data&&<p className="role-directory-count">已启用 <b>{data.roles.filter(row=>row.definition.enabled).length}</b> 位角色 · {data.projects.length} 个项目</p>}</div>
      <button className="role-new" disabled={!data||busy} onClick={()=>edit()}>新增角色</button>
    </div>:<>
      <button className="role-detail-back" type="button" disabled={busy} onClick={returnToList}>← 返回角色列表</button>
      <header className="role-detail-header">
        <div className="role-detail-title">
          {entry&&<div className="role-detail-caption"><span className="role-status-pill" data-enabled={entry.definition.enabled}>
            <i aria-hidden="true"/>{entry.definition.enabled?'接收新任务':'已停用'}
          </span><span>第 {base} 版</span></div>}
          <h1>{draft.name||'新增角色'}</h1>{draft.brief&&<p>{draft.brief}</p>}
        </div>
        {entry&&<div className="role-detail-actions">
          <button type="button" disabled={busy||manualChanges||chooseMissingProjects} onClick={()=>setAssistant({role:entry.id,project:project||null})}>让主脑配置</button>
          <button type="button" disabled={statusLocked} onClick={()=>toggleRole(entry)}>{entry.definition.enabled?'停用角色':'启用角色'}</button>
          <button ref={deleteButton} className="role-danger" type="button" disabled={statusLocked||deleteConfirm} onClick={()=>setDeleteConfirm(true)}>删除角色</button>
        </div>}
      </header>
      {entry&&deleteConfirm&&<div className="role-delete-confirm" role="group" aria-label="确认删除角色">
        <p>删除「{entry.definition.name}」后，它会从角色列表移除，已有任务和执行记录仍可查看。</p>
        <div className="role-actions">
          <button type="button" autoFocus disabled={busy} onClick={()=>{setDeleteConfirm(false);requestAnimationFrame(()=>deleteButton.current?.focus())}}>取消</button>
          <button className="role-danger" type="button" disabled={busy} onClick={()=>void submit({action:'delete',role_id:entry.id,base:entry.version})}>确认删除</button>
        </div>
      </div>}
      {entry&&<nav className="role-detail-nav" aria-label="角色详情">
        {tabs.map(([value,text])=><button type="button" key={value} aria-pressed={tab===value} disabled={busy}
          onClick={()=>setTab(value)}>{text}</button>)}
      </nav>}
    </>}
    {error&&<p role="alert">{error} <button onClick={()=>{
      const selectedTab=tab
      void refresh(focus.current===id&&id?null:focus.current).then(latest=>{
        const current=latest.roles.find(r=>r.id===id)
        if(current)edit(current,selectedTab)
        else if(entry)closeEditor()
        else setError('')
      }).catch(e=>setError(String(e)))
    }}>刷新</button></p>}
    {!data&&!error&&<p role="status">正在读取角色…</p>}
    {!draft&&data&&<RoleOverview client={client} directory={data} query={filter} project={projectFilter} tier={gradeFilter}
      onQuery={setFilter} onProject={setProjectFilter} onTier={setGradeFilter} onRole={role=>edit(role)}
      onAssistant={()=>setAssistant({role:null,project:projectFilter||null})} onToggle={toggleRole} busy={busy}/>}
    {draft&&settings&&tab==='settings'&&<form className="role-settings-form" onSubmit={e=>{e.preventDefault();if(chooseMissingProjects)return
      void submit({action:'save',role_id:id,base,definition:draft},(version,latest)=>{
      const saved=latest.roles.find(row=>row.id===id)
      if(saved)setDraft(structuredClone(saved.definition))
      setBase(saved?.version??version)
    })}}>
      <fieldset className="role-settings-form role-settings-fields" disabled={busy}>
        <RoleSettings draft={draft} settings={settings} entry={entry} projects={data?.projects??[]} project={project}
          restricted={restricted} options={choices} optionsError={optionsError} reloadOptions={()=>void loadChoices()}
          setProject={setProject} setRestricted={setRestricted} set={set} setting={setting} templateRule={templateRule} inherit={label}/>
      </fieldset>
      <footer className="role-savebar">
        {chooseMissingProjects?<small>选择至少一个项目，或将范围设为「不限项目」。</small>:manualChanges&&<small>设定有未保存的修改</small>}
        <button type="submit" disabled={busy||chooseMissingProjects}>保存角色设定</button>
      </footer>
    </form>}
    {draft&&entry&&tab==='art'&&<section className="role-tab-page" aria-label="卡面"><div className="role-art-editor"><div className={'role-preview role-hero '+(preview??entry.grade)}><RoleCardFace roleId={entry.id} banner={frame==='card'} detail={frame==='detail'} grade={preview??entry.grade} name={draft.name} portrait={framing.motion==='zhuang-fangyi'?zhuangPortrait:image} animated={animatedPreview?<AnimatedRoleArt active={!motionPaused}/>:undefined} crop={framing[frame]}/></div>
      <div className="role-art-controls"><div className="role-actions">{grades.map(g=><button key={g} onClick={()=>setPreview(g)} aria-pressed={(preview??entry.grade)===g}>{g}</button>)}</div><label>上传立绘 <input disabled={!fullArtReady} type="file" accept="image/png,image/webp,image/jpeg" onChange={e=>void chooseFile(e.target.files?.[0])}/></label>
      <label>取景位置 <select value={frame} onChange={e=>setFrame(e.target.value as typeof frame)}><option value="card">列表横幅</option><option value="detail">详情立绘</option></select></label>
      {frame==='detail'&&<label>画幅 <select value={framing[frame].aspect} onChange={e=>updateCrop({aspect:e.target.value as NonNullable<RoleCrop["aspect"]>})}><option value="portrait">竖幅 · 4∶5</option><option value="square">方形 · 1∶1</option><option value="landscape">横幅 · 4∶3</option></select></label>}
      <label>适配 <select disabled={animatedPreview} value={framing[frame].fit} onChange={e=>updateCrop({fit:e.target.value as 'cover'|'contain'})}><option value="cover">铺满裁切</option><option value="contain">完整显示</option></select></label>
      <label>水平取景 <input disabled={animatedPreview} type="range" min="0" max="100" value={framing[frame].x} onChange={e=>updateCrop({x:Number(e.target.value)})}/></label>
      <label>垂直取景 <input disabled={animatedPreview} type="range" min="0" max="100" value={framing[frame].y} onChange={e=>updateCrop({y:Number(e.target.value)})}/></label>
      <label>缩放 <input disabled={animatedPreview} type="range" min="1" max="3" step=".05" value={framing[frame].zoom} onChange={e=>updateCrop({zoom:Number(e.target.value)})}/></label><button disabled={!fullArtReady} onClick={()=>{setImage(null);setThumbnail(null);setFraming(old=>({...old,motion:'none'}))}}>移除立绘</button>
      <label>卡面动画 <select value={framing.motion??'none'} onChange={e=>{setFraming(old=>({...old,motion:e.target.value as 'none'|'zhuang-fangyi'}));setMotionPaused(false)}}><option value="none">静态立绘</option><option value="zhuang-fangyi">庄方宜 · 双形态</option></select></label>
      <small>列表横幅采用独立取景。打开完整卡面可查看 SSR、UR 的出框效果和庄方宜 UR 的动态变身。{animatedPreview&&' 动态预设完整显示，取景控制用于静态立绘。'}</small>
      {animatedPreview&&<button onClick={()=>setMotionPaused(v=>!v)} aria-pressed={motionPaused}>{motionPaused?'播放动画':'暂停动画'}</button>}
      <button disabled={busy||!fullArtReady} onClick={()=>void submit({action:'art',role_id:id,base:artBase,image,...(thumbnail&&{thumbnail}),position,framing},v=>setArtBase(v))}>保存卡面</button></div></div></section>}
    {entry&&tab==='history'&&<section className="role-tab-page" aria-label="履历与任务">
      <RoleMetrics key={entry.id} client={client} roleId={entry.id} projects={data?.projects??[]} initialProject={projectFilter} openTask={openTask}/>
      <div className="role-section">
        <h2>关联任务</h2>
        {entry.first_review&&<p>首次验收通过 {entry.first_review.reviewed?entry.first_review.passed+' / '+entry.first_review.reviewed:'暂无可核验的首审记录'}{entry.first_review.unknown?' · 待核实 '+entry.first_review.unknown:''}</p>}
        <p>完成 {entry.completed} · 执行中 {entry.active} · 排队 {entry.queued} · 等待 {entry.waiting??0}</p>{entry.waits?.map((w,i)=><p key={i}>{w}</p>)}
        <ul className="role-history-list">{(entry.summary?history.items:entry.tasks.filter(t=>!filteredWorkspace||t.origin.workspace_id===filteredWorkspace)).map(t=><li key={t.run_id}>
          <button onClick={()=>openTask(t.origin,t.task_id,t.run_id)}>{t.title}</button><span>{t.accepted?'已验收':'已关联'}</span>
        </li>)}</ul>
        {entry.summary&&(historyOffset>0||history.next!==null)&&<nav aria-label="关联任务分页"><button disabled={!historyOffset} onClick={()=>setHistoryOffset(n=>Math.max(0,n-20))}>上一页</button> <button disabled={history.next===null} onClick={()=>setHistoryOffset(history.next??historyOffset)}>下一页</button></nav>}
      </div>
    </section>}
    {data?.compact&&!draft&&focus.current!=='new'&&<button type="button" onClick={()=>{focus.current='new';void refresh('new').catch(e=>setError(String(e)))}}>查看主脑建议</button>}
    {data&&((entry&&tab==='suggestions')||(!draft&&(focus.current==='new'||data.evidenceTasks.length>0||suggestions.length>0)))&&<section className="role-tab-page" aria-label="主脑建议"><h2>主脑建议</h2>{entry&&<p><label><input type="checkbox" checked={entry.auto_suggest??false} disabled={busy}
      onChange={e=>void submit({action:'auto-suggest',role_id:entry.id,base:entry.version,enabled:e.target.checked})}/> 任务验收后自动生成优化建议</label><br/><small>适用于开启时可见的项目。建议只进入待采纳列表。</small></p>}<div className="role-actions"><label>任务依据 <select value={source} onChange={e=>setSource(e.target.value)}><option value="">选择已有验收记录的任务</option>{data.evidenceTasks.map(t=><option value={t.task_id} key={t.task_id}>{t.title}</option>)}</select></label>
      <button disabled={busy||!source} onClick={()=>void submit({action:'suggest',task_id:source,role_id:entry?.id??null,base:entry?.version??0,...(entry&&project&&{project})})}>{entry?'生成优化建议':'从任务提炼角色'}</button></div>
      {(proposalPage>0||data.proposal_next!=null)&&<nav aria-label="建议分页"><button disabled={!proposalPage} onClick={()=>void refresh(focus.current,Math.max(0,proposalPage-20)).catch(e=>setError(String(e)))}>上一页建议</button> <button disabled={data.proposal_next==null} onClick={()=>void refresh(focus.current,data.proposal_next??0).catch(e=>setError(String(e)))}>下一页建议</button></nav>}
      {suggestions.map(p=>{const pending=p.changes.filter(c=>c.state==='pending').map(c=>c.field);const vote=(action:string,fields:string[])=>void submit({action,proposal_id:p.proposal_id,fields},(_v,latest)=>{const updated=latest.roles.find(r=>r.id===id);if(updated)edit(updated,'suggestions')})
        return <article key={p.proposal_id}><h3>{p.role_id?'角色优化':'新角色建议'}</h3><small>{p.project?(data.projects.find(x=>x.id===p.project)?.label??'原项目')+' · ':'全局 · '}任务依据 · {data.evidenceTasks.find(t=>t.task_id===p.task_id)?.title??p.task_id}</small>
        {p.changes.map(c=><div className="role-diff" key={c.field}><strong>{names[c.field]??c.field}</strong><del>{formatted(c.before)??'未设置'}</del><ins>{formatted(c.after)}</ins>{c.conflict&&<p>当前设定已变更：{formatted(c.current)}</p>}<p>{c.reason}</p>
          {c.state==='pending'&&<><button disabled={busy} onClick={()=>vote('accept',!p.role_id&&!data.roles.some(r=>r.id===p.proposal_id)?[...new Set([...p.changes.filter(v=>['name','brief','projects'].includes(v.field)).map(v=>v.field),c.field])]:[c.field])}>{!p.role_id&&!data.roles.some(r=>r.id===p.proposal_id)?'建卡并采纳此项':'采纳此项'}</button><button disabled={busy} onClick={()=>vote('dismiss',[c.field])}>忽略</button></>}{c.state==='accepted'&&(p.role_id||!['name','brief','projects'].includes(c.field))&&<button disabled={busy} onClick={()=>vote('undo',[c.field])}>撤销采纳</button>}</div>)}
          {!!pending.length&&<button disabled={busy} onClick={()=>vote('accept',pending)}>采纳全部 {pending.length} 项</button>}</article>})}</section>}
  </section>
}
