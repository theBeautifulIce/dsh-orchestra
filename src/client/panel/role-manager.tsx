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

const grades:RoleCardGrade[]=['R','SR','SSR','UR']
const css=`[data-orchestra-role-workbench]{container-type:inline-size;padding:20px;max-width:1120px;margin:auto;color:inherit}
.role-toolbar,.role-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.role-toolbar{justify-content:space-between}
.role-preview{width:min(100%,460px);margin:16px 0}.role-art-controls{display:grid;gap:12px;align-content:start}.role-art-editor{display:grid;grid-template-columns:minmax(240px,460px) minmax(200px,1fr);gap:24px;align-items:start}.role-art-controls label{display:grid;gap:5px}.role-art-controls small{line-height:1.7;color:var(--orchestra-inkMuted,#607066)}
.role-edit{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.role-edit label,.role-field{display:grid;gap:5px}.role-edit .wide,.role-field.wide{grid-column:1/-1}
[data-orchestra-role-workbench] :is(textarea,input:not([type=checkbox]),select){padding:7px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);border-radius:4px;background:Canvas;color:CanvasText;max-width:100%;box-sizing:border-box}
[data-orchestra-role-workbench] button{cursor:pointer}.role-edit textarea{min-height:80px;width:100%}
.role-diff{padding:10px 0;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}.role-diff :is(del,ins){display:block;padding:4px 8px;white-space:pre-wrap;overflow-wrap:anywhere}
.role-diff del{background:#ac3b4120}.role-diff ins{background:#38915e20;text-decoration:none}
.role-assistant{max-width:800px}.role-assistant textarea{width:100%;resize:vertical}.role-assistant form button{margin-top:8px}
.role-chat-history{display:grid;gap:12px;margin-block:16px;max-height:min(40vh,380px);overflow:auto}.role-chat-history p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.role-assistant .role-diff p{margin:6px 0}
@container(max-width:640px){.role-edit,.role-art-editor{grid-template-columns:1fr}}`
const formatted=(v:unknown)=>typeof v==='string'?v:JSON.stringify(v,null,2)
function tokenList(s:string){return s.split(/[,，\n]/u).map(v=>v.trim()).filter(Boolean)}
function ListField({label,values,change}:{label:string;values:string[];change:(v:string[])=>void}){
  return <label>{label}<input defaultValue={values.join('，')} onBlur={e=>{const v=tokenList(e.currentTarget.value);if(JSON.stringify(v)!==JSON.stringify(values))change(v)}} placeholder="多项用逗号分隔"/></label>
}
export function RoleManager({openTask}:{openTask:(origin:TaskLedgerOrigin,task:string,run:string)=>void}){
  const client=useMemo(()=>centerClient(),[]),writer=useMemo(()=>createApiClient(localPanelBase,createCenterFetcher('role-manager')),[])
  const [choices,setChoices]=useState<{models:{id:string;label:string}[];projects:Record<string,Partial<Record<'tools'|'plugins'|'skills'|'mcp',string[]>>>;scope_project?:string|null;local_tools?:{id:string;label:string}[]}>()
  const choicesRead=useRef<AbortController|undefined>(undefined)
  async function loadChoices(){
    choicesRead.current?.abort();const cancel=new AbortController();choicesRead.current=cancel
    try{const result=await roleRead(()=>writer.get<NonNullable<typeof choices>>('/v1/local-role-options',project?{project}:undefined,cancel.signal),client,cancel.signal)
      if(!cancel.signal.aborted){setChoices(result.data);setError('')}
    }catch(e){if(!cancel.signal.aborted)setError(e instanceof Error?e.message:'配置目录暂不可用')}
  }
  const [data,setData]=useState<Directory>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [id,setId]=useState(''),[draft,setDraft]=useState<FixedRole>(),[base,setBase]=useState(0),[project,setProject]=useState(''),[preview,setPreview]=useState<RoleCardGrade>()
  useEffect(()=>{if(choicesRead.current)void loadChoices()},[project])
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
  const refresh=useCallback(async(selected=focus.current,offset=0)=>{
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
    if(!id||!entry?.summary)return
    const cancel=new AbortController()
    void client.get<{items:Entry['tasks'];next:number|null}>('/v1/local-role-history',{id,workspace:filteredWorkspace,offset:historyOffset},cancel.signal)
      .then(({data})=>{if(!cancel.signal.aborted)setHistory(data)}).catch(e=>{if(!cancel.signal.aborted)setError(String(e))})
    return ()=>cancel.abort()
  },[client,id,entry,filteredWorkspace,historyOffset])
  function edit(row?:Entry){
    const generation=++editor.current;artRead.current?.abort();choicesRead.current?.abort()
    focus.current=row?.id??'new'
    if(row?.compact){
      void refresh(row.id).then(latest=>{if(generation!==editor.current)return;const full=latest.roles.find(r=>r.id===row.id)
        if(!full||full.compact)throw Error('角色配置已变化，请刷新后重试');edit(full)
      }).catch(e=>{if(generation===editor.current)setError(String(e))});return
    }
    setHistoryOffset(0);setHistory({items:[],next:null});setThumbnail(null)
    const needsArt=!!row?.has_art&&!row.image;setFullArtReady(!needsArt)
    if(needsArt&&row){const cancel=new AbortController();artRead.current=cancel
      void client.get<{image:string|null}>('/v1/local-role-art',{id:row.id,revision:row.art_revision,size:'full'},cancel.signal)
        .then(({data})=>{if(generation===editor.current&&!cancel.signal.aborted){setImage(data.image);setFullArtReady(true)}})
        .catch(e=>{if(!cancel.signal.aborted&&generation===editor.current)setError(String(e))})}
    setId(row?.id??crypto.randomUUID());setDraft(structuredClone(row?.definition??defaultRole));setBase(row?.version??0);setProject('');setImage(row?.image??null);setPosition(row?.position??50);setFraming({card:{...initialCrop,fit:'cover',y:row?.position??50,...row?.framing?.card},detail:{...initialCrop,y:row?.position??50,...row?.framing?.detail},motion:row?.framing?.motion??'none'});setMotionPaused(false);setFrame('detail');setArtBase(row?.art_revision??0);setPreview(undefined);setError('')}
  async function submit(payload:unknown,after?:(version:number,latest:Directory)=>void){if(lock.current)return;lock.current=true;setBusy(true);setError('')
    try{const r=await writer.post<number>('/v1/local-roles',payload);if((payload as {action:string}).action==='save')focus.current=id;const latest=await refresh();after?.(r.data,latest)}catch(e){setError(e instanceof Error?e.message:'操作失败')}finally{lock.current=false;setBusy(false)}}
  function set<K extends keyof FixedRole>(key:K,value:FixedRole[K]){setDraft(old=>old&&({...old,[key]:value}))}
  const override = project ? draft?.overrides[project] : undefined
  const settings = draft && { ...draft, ...override, template: { ...draft.template, ...override?.template } }
  function capabilityChoices(key:'tools'|'skills'|'plugins'|'mcp') {
    if (!choices || !draft || !settings || (choices.scope_project ?? '') !== project) return []
    const projects = project ? [project] : draft.projects.length ? draft.projects : Object.keys(choices.projects)
    const options = new Map<string,string>()
    for (const id of choices.projects[projects[0] ?? '']?.[key] ?? []) {
      if (projects.every(p => choices.projects[p]?.[key]?.includes(id))) options.set(id,id)
    }
    if (key === 'tools' && settings.endpoint === 'local') {
      for (const tool of choices.local_tools ?? []) options.set(tool.id,tool.label)
    }
    return [...options]
  }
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
    const fields={...draft.overrides[project]};delete fields[key];set('overrides',{...draft.overrides,[project]:fields})
  }
  function label(field:keyof EffectiveRole){return project&&draft?.overrides[project]&&Object.hasOwn(draft.overrides[project],field)?<button type="button" onClick={()=>inherit(field)}>恢复全局设置</button>:null}
  const chooseFile=async(file?:File)=>{if(!file)return;const version=editor.current
    try{if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('请选择小于 12 MB 的 JPG、PNG 或 WebP 图片')
      const bitmap=await createImageBitmap(file);try{const scale=Math.min(1,900/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw Error('浏览器无法处理图片');ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);const src=canvas.toDataURL('image/webp',.82);if(src.length>900000)throw Error('请缩小图片后重试');if(version===editor.current){const factor=Math.min(1,240/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*factor));canvas.height=Math.max(1,Math.round(bitmap.height*factor));ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);const preview=canvas.toDataURL('image/webp',.62);setThumbnail(preview.length<=48000?preview:null);setImage(src);setFullArtReady(true);setPosition(50);setFraming(old=>({...old,motion:'none',card:{...old.card,x:50,y:50,zoom:1,fit:'cover'},detail:{...old.detail,x:50,y:50,zoom:1,fit:'contain'}}))}}finally{bitmap.close()}
    }catch(e){setError(String(e))}}
  const suggestions=(data?.proposals??[]).filter(p=>draft?p.role_id===id||p.proposal_id===id:!p.role_id)
  if(assistant&&data)return <section data-orchestra-role-workbench=""><style>{css}</style><RoleAssistant writer={writer} roles={data.roles} projects={data.projects}
    initialRole={assistant.role} initialProject={assistant.project} onClose={()=>setAssistant(undefined)} onApplied={async(roleId)=>{
      const latest=await refresh()
      if(id===roleId&&draft){const row=latest.roles.find(r=>r.id===roleId);if(row){setDraft(structuredClone(row.definition));setBase(row.version)}}
    }}/></section>
  const manualChanges=!!entry&&!!draft&&JSON.stringify(entry.definition)!==JSON.stringify(draft)
  return <section data-orchestra-role-workbench="" data-role-overview={!draft ? '' : undefined}><style>{ROLE_HOLO_CSS+css+ROLE_OVERVIEW_CSS}</style>
    <div className="role-toolbar"><div><h1>角色管理</h1>{!draft&&data&&<p className="role-directory-count">已启用 <b>{data.roles.filter(row=>row.definition.enabled).length}</b> 位角色 · {data.projects.length} 个项目</p>}</div>
    <div className="role-actions">{draft&&entry&&<button disabled={busy||manualChanges} onClick={()=>setAssistant({role:entry.id,project:project||null})}>让主脑配置</button>}
    {manualChanges&&<small>保存手动修改后可继续让主脑配置。</small>}
    {draft?<button disabled={busy} onClick={()=>{editor.current++;setDraft(undefined);setId('');focus.current=undefined;if(compact.current)void refresh().catch(e=>setError(String(e)))}}>返回角色列表</button>:<button className="role-new" disabled={!data} onClick={()=>edit()}>新增角色</button>}</div></div>
    {error&&<p role="alert">{error} <button onClick={()=>void refresh().then(latest=>{const current=latest.roles.find(r=>r.id===id);if(current)edit(current);else setError('')}).catch(e=>setError(String(e)))}>刷新</button></p>}
    {!data&&!error&&<p role="status">正在读取角色…</p>}
    {!draft&&data&&<RoleOverview client={client} directory={data} query={filter} project={projectFilter} tier={gradeFilter}
      onQuery={setFilter} onProject={setProjectFilter} onTier={setGradeFilter} onRole={edit} onAssistant={()=>setAssistant({role:null,project:projectFilter||null})}/>}
    {draft&&settings&&<><form onSubmit={e=>{e.preventDefault();void submit({action:'save',role_id:id,base,definition:draft},(version,latest)=>{
      const saved=latest.roles.find(row=>row.id===id)
      if(saved)setDraft(structuredClone(saved.definition))
      setBase(saved?.version??version)
    })}}><fieldset disabled={busy}><legend>{base?'编辑角色 · v'+base:'新增角色'}</legend><div className="role-edit">
      <label>角色名称<input required maxLength={64} value={draft.name} onChange={e=>set('name',e.target.value)}/></label>
      <ListField key={id+'tags'} label="标签" values={draft.tags} change={v=>set('tags',v)}/>
      <label className="wide">给主脑的简介<input required maxLength={240} value={draft.brief} onChange={e=>set('brief',e.target.value)}/></label>
      <label><span><input type="checkbox" checked={draft.enabled} onChange={e=>set('enabled',e.target.checked)}/> 接收新任务</span></label>
      <label>适用项目（空选表示所有项目）<select multiple value={draft.projects} onChange={e=>set('projects',[...e.target.selectedOptions].map(o=>o.value))}>{data?.projects.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <label className="wide">当前配置<select value={project} onChange={e=>setProject(e.target.value)}><option value="">全局默认</option>{data?.projects.map(p=><option key={p.id} value={p.id}>{p.label} · 项目覆盖</option>)}</select></label>
      <div className="role-field wide"><label>角色设定<textarea value={settings.instructions} maxLength={6000} onChange={e=>setting('instructions',e.target.value)}/></label>{label('instructions')}</div>
      <div className="role-field wide"><strong>交付模板</strong><p>摘要单行，最多 60 字。每项结果最多 80 字并引用本次证据；部分完成或阻塞时，缺口与下一步各限 80 字。</p>
      <label>最多结果数<select value={settings.template.max_results} onChange={e=>templateRule('max_results',Number(e.target.value))}>{[1,2,3].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>表达规范<textarea value={settings.template.expression} maxLength={1200} onChange={e=>templateRule('expression',e.target.value)}/></label>
      <label><span><input type="checkbox" checked={settings.template.require_attachment} onChange={e=>templateRule('require_attachment',e.target.checked)}/> 必须引用正式附件</span></label>{label('template')}</div>
      <div className="wide"><button type="button" onClick={()=>void loadChoices()}>查看可选模型与业务能力</button>{project&&<details><summary>配对项目编号</summary><code>{project}</code></details>}</div>
      {(['tools','skills','plugins','mcp'] as const).map(k=><div key={id+project+k+JSON.stringify(settings[k])}><ListField label={names[k]!} values={settings[k]} change={v=>setting(k,v)}/>{choices&&<select aria-label={'添加'+names[k]} value="" onChange={e=>{if(e.target.value&&!settings[k].includes(e.target.value))setting(k,[...settings[k],e.target.value])}}><option value="">从已配置的能力中添加</option>{capabilityChoices(k).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>}{label(k)}</div>)}
      <div><label>默认模型<input value={settings.model??''} list="role-models" placeholder="沿用任务模型路由" onChange={e=>setting('model',e.target.value||null)}/></label>{label('model')}<datalist id="role-models">{choices?.models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</datalist></div>
      <div><label>项目记忆<select value={settings.memory} onChange={e=>setting('memory',e.target.value as EffectiveRole['memory'])}><option value="off">关闭</option><option value="project">仅查询原项目</option></select></label>{label('memory')}</div>
      <div><label>执行环境<select value={settings.endpoint} onChange={e=>setting('endpoint',e.target.value as EffectiveRole['endpoint'])}><option value="local">本机 DSH</option><option value="independent">独立执行端</option></select></label>{label('endpoint')}</div>
      </div><p><button type="submit">保存角色设定</button></p></fieldset></form>
      {entry&&<><h2>卡面</h2><div className="role-art-editor"><div className={'role-preview role-hero '+(preview??entry.grade)}><RoleCardFace roleId={entry.id} banner={frame==='card'} detail={frame==='detail'} grade={preview??entry.grade} name={draft.name} portrait={framing.motion==='zhuang-fangyi'?zhuangPortrait:image} animated={animatedPreview?<AnimatedRoleArt active={!motionPaused}/>:undefined} crop={framing[frame]}/></div>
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
      <button disabled={busy||!fullArtReady} onClick={()=>void submit({action:'art',role_id:id,base:artBase,image,...(thumbnail&&{thumbnail}),position,framing},v=>setArtBase(v))}>保存卡面</button></div></div>
      <RoleMetrics key={entry.id} client={client} roleId={entry.id} projects={data?.projects??[]} initialProject={projectFilter} openTask={openTask}/>
      <h2>关联任务</h2>{entry.first_review&&<p>首次验收通过 {entry.first_review.reviewed?entry.first_review.passed+' / '+entry.first_review.reviewed:'暂无可核验的首审记录'}{entry.first_review.unknown?' · 待核实 '+entry.first_review.unknown:''}</p>}<p>完成 {entry.completed} · 执行中 {entry.active} · 排队 {entry.queued} · 等待 {entry.waiting??0}</p>{entry.waits?.map((w,i)=><p key={i}>{w}</p>)}{(entry.summary?history.items:entry.tasks.filter(t=>!filteredWorkspace||t.origin.workspace_id===filteredWorkspace)).map(t=><p key={t.run_id}><button onClick={()=>openTask(t.origin,t.task_id,t.run_id)}>{t.title}</button> {t.accepted?'已验收':'已关联'}</p>)}{entry.summary&&(historyOffset>0||history.next!==null)&&<nav aria-label="关联任务分页"><button disabled={!historyOffset} onClick={()=>setHistoryOffset(n=>Math.max(0,n-20))}>上一页</button> <button disabled={history.next===null} onClick={()=>setHistoryOffset(history.next??historyOffset)}>下一页</button></nav>}</>}</>}
    {data?.compact&&!draft&&focus.current!=='new'&&<button type="button" onClick={()=>{focus.current='new';void refresh('new').catch(e=>setError(String(e)))}}>查看主脑建议</button>}
    {data&&(entry||(!draft&&(focus.current==='new'||data.evidenceTasks.length>0||suggestions.length>0)))&&<><h2>主脑建议</h2>{entry&&<p><label><input type="checkbox" checked={entry.auto_suggest??false} disabled={busy}
      onChange={e=>void submit({action:'auto-suggest',role_id:entry.id,base:entry.version,enabled:e.target.checked})}/> 任务验收后自动生成优化建议</label><br/><small>适用于开启时可见的项目。建议只进入待采纳列表。</small></p>}<div className="role-actions"><label>任务依据 <select value={source} onChange={e=>setSource(e.target.value)}><option value="">选择已有验收记录的任务</option>{data.evidenceTasks.map(t=><option value={t.task_id} key={t.task_id}>{t.title}</option>)}</select></label>
      <button disabled={busy||!source} onClick={()=>void submit({action:'suggest',task_id:source,role_id:entry?.id??null,base:entry?.version??0,...(entry&&project&&{project})})}>{entry?'生成优化建议':'从任务提炼角色'}</button></div>
      {(proposalPage>0||data.proposal_next!=null)&&<nav aria-label="建议分页"><button disabled={!proposalPage} onClick={()=>void refresh(focus.current,Math.max(0,proposalPage-20)).catch(e=>setError(String(e)))}>上一页建议</button> <button disabled={data.proposal_next==null} onClick={()=>void refresh(focus.current,data.proposal_next??0).catch(e=>setError(String(e)))}>下一页建议</button></nav>}
      {suggestions.map(p=>{const pending=p.changes.filter(c=>c.state==='pending').map(c=>c.field);const vote=(action:string,fields:string[])=>void submit({action,proposal_id:p.proposal_id,fields},(_v,latest)=>{const updated=latest.roles.find(r=>r.id===id);if(updated)edit(updated)})
        return <article key={p.proposal_id}><h3>{p.role_id?'角色优化':'新角色建议'}</h3><small>{p.project?(data.projects.find(x=>x.id===p.project)?.label??'原项目')+' · ':'全局 · '}任务依据 · {data.evidenceTasks.find(t=>t.task_id===p.task_id)?.title??p.task_id}</small>
        {p.changes.map(c=><div className="role-diff" key={c.field}><strong>{names[c.field]??c.field}</strong><del>{formatted(c.before)??'未设置'}</del><ins>{formatted(c.after)}</ins>{c.conflict&&<p>当前设定已变更：{formatted(c.current)}</p>}<p>{c.reason}</p>
          {c.state==='pending'&&<><button disabled={busy} onClick={()=>vote('accept',!p.role_id&&!data.roles.some(r=>r.id===p.proposal_id)?[...new Set([...p.changes.filter(v=>['name','brief','projects'].includes(v.field)).map(v=>v.field),c.field])]:[c.field])}>{!p.role_id&&!data.roles.some(r=>r.id===p.proposal_id)?'建卡并采纳此项':'采纳此项'}</button><button disabled={busy} onClick={()=>vote('dismiss',[c.field])}>忽略</button></>}{c.state==='accepted'&&(p.role_id||!['name','brief','projects'].includes(c.field))&&<button disabled={busy} onClick={()=>vote('undo',[c.field])}>撤销采纳</button>}</div>)}
          {!!pending.length&&<button disabled={busy} onClick={()=>vote('accept',pending)}>采纳全部 {pending.length} 项</button>}</article>})}</>}
  </section>
}
