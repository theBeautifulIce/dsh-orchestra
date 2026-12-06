import {useEffect,useRef,useState} from 'react'
import type {ApiClient} from '../api/client.ts'
import type { roleDirectory } from '../../service/fixed-roles.ts'
import { zhuangPortrait } from './role-art-assets.ts'
import { RoleCardFace } from './role-holo-card.tsx'

export type RoleDirectory = ReturnType<typeof roleDirectory>
export type RoleEntry = RoleDirectory['roles'][number]

function RoleSummary({ role, workspace, onOpen,onToggle,busy,client,art }: {
  role:RoleEntry;workspace?:string;onOpen:()=>void;onToggle?:()=>void;busy?:boolean;client?:ApiClient;art:Map<string,string|null>
}) {
  const card=useRef<HTMLElement>(null)
  const key=role.id+'@'+role.art_revision
  const [loaded,setLoaded]=useState<{key:string;image:string|null}>()
  useEffect(()=>{
    if(!client||!role.has_art||role.image||role.framing?.motion==='zhuang-fangyi')return
    const controller=new AbortController()
    const read=()=>{
      if(art.has(key)){setLoaded({key,image:art.get(key)!});return}
      void client.get<{image:string|null}>('/v1/local-role-art',{id:role.id,revision:role.art_revision,size:'thumb'},controller.signal)
        .then(({data})=>{if(!controller.signal.aborted){art.set(key,data.image);setLoaded({key,image:data.image})}}).catch(()=>{})
    }
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer?.disconnect();read()}}):undefined
    if(observer&&card.current)observer.observe(card.current);else read()
    return ()=>{observer?.disconnect();controller.abort()}
  },[key,role,client,art])
  const { name, tags, brief, enabled } = role.definition
  const state = !enabled ? '已停用' : role.active ? '执行中' : role.waiting ? '等待中' : role.queued ? '排队中' : '就绪'
  const review = role.first_review_30d
  const recent = review?.reviewed ? `${review.passed}/${review.reviewed}` : '—'
  const projectCompleted = workspace && (role.summary ? role.workspace_completed[workspace]??0 : new Set(role.tasks.filter(t => t.accepted && t.origin.workspace_id === workspace).map(t => t.task_id)).size)
  return <article ref={card} className={'card role-summary ' + role.grade}>
    <RoleCardFace banner grade={role.grade} name={name} portrait={role.framing?.motion === 'zhuang-fangyi' ? zhuangPortrait : role.image??(loaded?.key===key?loaded.image:null)}
      crop={role.framing?.card ?? { y: role.position }} roleId={role.id} onOpen={onOpen} />
    <div className="role-summary-body">
      <div className="role-summary-title"><h2><button type="button" onClick={onOpen}>{name}</button></h2>
        <span className="role-state" data-state={state}><i aria-hidden="true" />{state}</span></div>
      <p className="role-summary-brief">{brief}</p>
      {tags.length > 0 && <ul className="role-tags" aria-label="角色标签">{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>}
      <dl className="role-summary-stats">
        <div><dt>当前执行步骤</dt><dd>{role.active}</dd></div>
        <div><dt>累计参与完成</dt><dd>{role.completed}</dd></div>
        <div title={review?.unknown ? `另有 ${review.unknown} 项尚无可核验的首审结论` : '近 30 天首验通过步骤数 / 有可核验首审结论的步骤数'}><dt>30 天首验通过</dt><dd>{recent}</dd></div>
      </dl>
      {workspace && <small className="role-project-total">本项目完成 {projectCompleted}</small>}
      {onToggle&&<button type="button" className="role-summary-toggle" disabled={busy}
        aria-label={(enabled?'停用':'启用')+'角色「'+name+'」'}
        onClick={onToggle}>{enabled?'停用':'启用'}</button>}
    </div>
  </article>
}

interface OverviewProps {
  client?:ApiClient
  directory: RoleDirectory
  query: string
  project: string
  tier: string
  onQuery: (value: string) => void
  onProject: (value: string) => void
  onTier: (value: string) => void
  onRole: (role: RoleEntry) => void
  onAssistant: () => void
  onToggle?: (role:RoleEntry) => void
  busy?: boolean
}

export function RoleOverview({ directory, query, project, tier, onQuery, onProject, onTier, onRole, onAssistant,onToggle,busy,client }: OverviewProps) {
  const cache=useRef<{directory:RoleDirectory;art:Map<string,string|null>}>({directory,art:new Map()})
  if(cache.current.directory!==directory)cache.current={directory,art:new Map()}
  const search = query.trim().toLowerCase()
  const roles = directory.roles.filter(({ definition, grade }) => (!tier || grade === tier)
    && (!project || !definition.projects.length || definition.projects.includes(project))
    && [definition.name, definition.brief, ...definition.tags].some(value => value.toLowerCase().includes(search)))
  const workspace = directory.projects.find(p => p.id === project)?.workspace_id
  return <>
    <div className="role-filters">
      <label className="role-search"><span className="role-visually-hidden">查找角色</span><i aria-hidden="true" />
        <input type="search" value={query} onChange={e => onQuery(e.target.value)} placeholder="搜索名称、标签或简介" /></label>
      <label><span className="role-visually-hidden">项目</span><select value={project} onChange={e => onProject(e.target.value)}>
        <option value="">全部适用项目</option>{directory.projects.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <label><span className="role-visually-hidden">履历筛选</span><select value={tier} onChange={e => onTier(e.target.value)}>
        <option value="">全部履历</option>{['R', 'SR', 'SSR', 'UR'].map(grade => <option key={grade}>{grade}</option>)}</select></label>
      <button type="button" className="role-open-assistant" onClick={onAssistant}>让主脑配置</button>
    </div>
    {roles.length ? <div className="role-grid">{roles.map(r => <RoleSummary key={r.id} role={r} client={client} art={cache.current.art}
      workspace={workspace} onOpen={() => onRole(r)} onToggle={onToggle&&(()=>onToggle(r))} busy={busy}/>)}</div>
      : <p className="role-list-empty">{directory.roles.length ? '没有符合筛选条件的角色。' : '还没有固定角色。可以新增角色，或让主脑根据你的描述创建。'}</p>}
  </>
}
