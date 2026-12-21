import type { roleDirectory } from '../../service/fixed-roles.ts'

type Directory = ReturnType<typeof roleDirectory>
export type RoleEntry = Directory['roles'][number] & {team_refs?:{id:string;name:string;enabled:boolean;duty:string}[]}
export type RoleDirectory = Omit<Directory,'roles'> & {roles:RoleEntry[]}
export type DirectoryFilter = { search: string; project: string; tier: string; enabled: string; start: number }
export const emptyFilter: DirectoryFilter = { search: '', project: '', tier: '', enabled: '', start: 0 }

const glyphs = {
  search:'M20 20l-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  add:'M12 5v14M5 12h14',
  arrow:'m9 5 7 7-7 7',
  back:'m14 5-7 7 7 7',
  folder:'M3 7V5h7l2 2h9v12H3V7Zm0 3h18',
  suggest:'M12 3 14 10 21 12 14 14 12 21 10 14 3 12 10 10 12 3ZM19 2v5m-2.5-2.5h5',
  history:'M4 4v6h6M4 10a8.4 8.4 0 1 1 1 7M12 8v5l3 2',
  user:'M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5 20v-1a7 5 0 0 1 14 0v1',
  edit:'m5 15 12-12 4 4-12 12-5 1 1-5ZM14 6l4 4',
  tools:'M4 7h8m4 0h4M4 17h3m4 0h9M16 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  device:'M3 4h18v12H3zM12 16v4M8 20h8',
  result:'M5 3h14v18H5zM9 8h6M9 14l2 2 4-4',
}
export function RoleIcon({name}:{name:keyof typeof glyphs}) {
  return <svg width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.75"
    fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]}/></svg>
}

function RoleSummary({role,workspace,projects,onOpen,onTeam,onUsage,onDelete,onToggle,busy}:{
  role:RoleEntry; workspace?:string; projects:RoleDirectory['projects']
  onTeam?:(id:string)=>void; onOpen:()=>void; onUsage:()=>void; onDelete:()=>void; onToggle:()=>void; busy:boolean
}) {
  const {name,tags,brief,enabled,projects:scope}=role.definition
  const state=role.needs_repair?'待修复':!enabled?'已停用':role.active?'执行中':role.waiting?'等待中':role.queued?'排队中':'就绪'
  const area=!scope.length?'不限项目':scope.length===1?projects.find(p=>p.id===scope[0])?.label:scope.length+' 个项目'
  const total=workspace&&(role.summary?role.workspace_completed[workspace]??0:
    new Set(role.tasks.filter(t=>t.accepted&&t.origin.workspace_id===workspace).map(t=>t.task_id)).size)
  const refs=role.team_refs
  return <article className={'role-summary role-frame '+role.grade} data-enabled={enabled}>
    <div>
      <header><h2><button className="role-open" data-role-open={role.id} type="button" disabled={busy} onClick={onOpen}>{name}</button></h2>
        <span className="role-state" data-state={state}>{state}</span>
      </header>
      <p className="role-summary-brief" title={brief}>{brief}</p>
      <small>{workspace?'本项目完成 '+total:area}{tags.length>0&&' · '+tags.slice(0,3).join(' / ')}</small>
    </div>
    <div className="role-links">
      <small>所属团队</small>
      {refs?.length?<details><summary>{refs[0]!.name}{refs.length>1&&' 等 '+refs.length+' 个'}</summary>
        {refs.map(team=><p key={team.id}>{onTeam?<button type="button" disabled={busy} onClick={()=>onTeam(team.id)}>{team.name}</button>:<b>{team.name}</b>} · {team.duty}{!team.enabled&&'（已停用）'}</p>)}
      </details>:<span>{refs?'未关联可见团队':'关联情况未读取'}</span>}
    </div>
    <dl className="role-summary-stats">
      <div><dt>累计完成</dt><dd>{role.completed}</dd></div>
      <div><dt>执行中</dt><dd>{role.active}</dd></div>
      <div><dt>排队 / 等待</dt><dd>{role.queued} <span>/</span> {role.waiting??0}</dd></div>
    </dl>
    <div className="role-actions">
      <button className="role-metrics-link" type="button" disabled={busy} onClick={onUsage}>用量</button>
      <button className="role-edit" type="button" disabled={busy} onClick={onOpen}>编辑</button>
      <button className="role-summary-toggle" type="button" disabled={busy||role.needs_repair} role="switch" aria-checked={enabled&&!role.needs_repair}
        aria-label={name+'接收任务'} onClick={onToggle}>{enabled?'停用':'启用'}</button>
      <button className="role-danger" type="button" disabled={busy} onClick={onDelete}>删除</button>
    </div>
  </article>
}

export function RoleOverview({directory,filter,onFilter,onTeam,onRole,onToggle,busy,loading}:{
  directory:RoleDirectory; filter:DirectoryFilter; onFilter:(next:DirectoryFilter)=>void
  onTeam?:(id:string)=>void; onRole:(role:RoleEntry,action?:'history'|'delete')=>void; onToggle:(role:RoleEntry)=>void; busy:boolean; loading:boolean
}) {
  const {search,project,tier,enabled}=filter
  const page=directory.page
  const roles=page?directory.roles:directory.roles.filter(({definition:d,grade})=>
    (!tier||grade===tier)&&(!project||!d.projects.length||d.projects.includes(project))&&(!enabled||d.enabled===(enabled==='yes'))&&
    [d.name,d.brief,...d.tags].some(value=>value.toLowerCase().includes(search.trim().toLowerCase())))
  const workspace=directory.projects.find(p=>p.id===project)?.workspace_id
  const update=(patch:Partial<DirectoryFilter>)=>onFilter({...filter,start:0,...patch})
  return <>
    <div className="role-filters">
      <label className="role-search"><span className="role-visually-hidden">查找角色</span><RoleIcon name="search"/>
        <input type="search" disabled={busy} value={search} maxLength={240} onChange={e=>update({search:e.target.value})} placeholder="搜索角色、标签或简介"/></label>
      <label><span className="role-visually-hidden">项目</span><select disabled={busy} value={project} onChange={e=>update({project:e.target.value})}>
        <option value="">全部项目</option>{directory.projects.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <label><span className="role-visually-hidden">接单状态</span><select disabled={busy} value={enabled} onChange={e=>update({enabled:e.target.value})}>
        <option value="">全部状态</option><option value="yes">已启用</option><option value="no">已停用</option></select></label>
      <label><span className="role-visually-hidden">履历筛选</span><select disabled={busy} value={tier} onChange={e=>update({tier:e.target.value})}>
        <option value="">全部履历等级</option>{['R','SR','SSR','UR'].map(g=><option key={g}>{g}</option>)}</select></label>
    </div>
    {roles.length?<div className="role-grid" aria-busy={loading}>
      {roles.map(r=><RoleSummary key={r.id} role={r} projects={directory.projects} workspace={workspace}
        onTeam={onTeam} onOpen={()=>onRole(r)} onUsage={()=>onRole(r,'history')} onDelete={()=>onRole(r,'delete')} onToggle={()=>onToggle(r)} busy={busy||loading}/>)}
    </div>:<div className="role-list-empty">{loading?'正在筛选角色…':directory.targets?.length||!page&&directory.roles.length?
      <><p>没有符合筛选条件的角色。</p><button type="button" onClick={()=>onFilter(emptyFilter)}>清除筛选</button></>:
      <><RoleIcon name="user"/><h2>创建第一个角色</h2><p>可以让主脑根据描述配置，也可以自己填写工作说明和工具。</p></>}</div>}
    {page&&page.total>page.limit&&<nav className="role-pagination" aria-label="角色分页">
      <span>{page.start+1}–{page.start+roles.length} / {page.total}</span>
      <button type="button" disabled={busy||loading||page.start===0} onClick={()=>update({start:Math.max(0,page.start-page.limit)})}>上一页</button>
      <button type="button" disabled={busy||loading||page.start+page.limit>=page.total} onClick={()=>update({start:page.start+page.limit})}>下一页</button>
    </nav>}
  </>
}
