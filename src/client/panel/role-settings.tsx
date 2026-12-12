import type { ReactNode } from 'react'
import type { EffectiveRole, FixedRole } from '../../core/fixed-role.ts'
import { ROLE_CAPABILITY_FIELDS, roleCapabilityChoices, roleToolChoice, type RoleOptions } from '../../core/role-options.ts'
import { RoleIcon, type RoleDirectory, type RoleEntry } from './role-overview.tsx'
import { RoleChoicePicker } from './role-choice-picker.tsx'

export const roleCapabilityLabels = {tools:'工具',skills:'技能',plugins:'执行端插件',mcp:'MCP 工具'} as const
const capabilityHint = {
  tools:'可以精确选择每个工具。B 站等插件提供的工具按来源分组。',
  skills:'本机技能提供工作说明。联网查询、脚本和读文件各有自己的权限。',
  plugins:'项目授权后可要求执行端具备指定插件。使用插件的具体功能时，在「工具」里选取。',
  mcp:'选择项目明确授权的 MCP 工具。执行时仍核验来源会话、任务范围和工具权限。',
}

export function RoleSettings({
  draft, settings, entry, projects, project, restricted, options, optionsError, reloadOptions,
  setProject, setRestricted, set, setting, templateRule, inherit,
}: {
  draft:FixedRole; settings:EffectiveRole; entry?:RoleEntry
  projects:RoleDirectory['projects']; project:string; restricted:boolean
  options?:RoleOptions; optionsError:string; reloadOptions:()=>void
  setProject:(project:string)=>void; setRestricted:(restricted:boolean)=>void
  set:<K extends keyof FixedRole>(key:K,value:FixedRole[K])=>void
  setting:<K extends keyof EffectiveRole>(key:K,value:EffectiveRole[K])=>void
  templateRule:<K extends keyof EffectiveRole['template']>(key:K,value:EffectiveRole['template'][K])=>void
  inherit:(field:keyof EffectiveRole)=>ReactNode
}) {
  const matchingOptions = options && (options.scope_project??'')===project ? options : undefined
  const scopeProjects = restricted ? projects.filter(p=>draft.projects.includes(p.id)) : projects
  const applicable = project ? [project] : scopeProjects.map(p=>p.id)
  const paired = applicable.filter(p=>matchingOptions?.projects[p]?.paired).length
  const chooseMembership = (ids:string[])=>{
    set('projects',ids)
    if (project&&!ids.includes(project))setProject('')
  }
  const jump = (section:string, source:HTMLButtonElement)=>{
    const target=source.closest('fieldset')?.querySelector<HTMLElement>('[data-section="'+section+'"]')
    target?.focus({preventScroll:true})
    target?.scrollIntoView?.({block:'start',behavior:'instant'})
  }
  return <>
    <nav className="role-section-nav" aria-label="设置分区">
      {([['user','基本资料'],['folder','适用范围'],['edit','工作说明'],['tools','可用能力'],['device','执行与记忆'],['result','交付要求']] as const)
        .map(([key,label])=><button className="role-jump" type="button" key={key} onClick={e=>jump(key,e.currentTarget)}><RoleIcon name={key}/>{label}</button>)}
    </nav>
    <div className="role-sections">
      <section className="role-section" data-section="user" tabIndex={-1}>
        <h2>基本资料</h2>
        <div className="role-settings-grid">
          <label>角色名称<input required maxLength={64} value={draft.name} onChange={e=>set('name',e.target.value)}/></label>
          <label>标签<input key={entry?.version} defaultValue={draft.tags.join('，')} placeholder="多个标签用逗号分隔"
            onChange={e=>{const tags=[...new Set(e.currentTarget.value.split(/[,，\n]/u).map(value=>value.trim()).filter(Boolean))];set('tags',tags)}}/></label>
        </div>
        <label>给主脑的简介<textarea required maxLength={240} rows={2} value={draft.brief} placeholder="描述擅长的任务，帮助主脑自动分派" onChange={e=>set('brief',e.target.value.replace(/[\r\n]+/gu,' '))}/></label>
        {!entry&&<label className="role-checkbox"><input type="checkbox" checked={draft.enabled} onChange={e=>set('enabled',e.target.checked)}/> 创建后接收新任务</label>}
      </section>
      <section className="role-section" data-section="folder" tabIndex={-1}>
        <h2>适用范围</h2>
        <div className="role-settings-grid">
        <label>适用项目<select value={restricted?'selected':'all'} onChange={e=>{
          const selected=e.currentTarget.value==='selected'
          setRestricted(selected)
          if(!selected)set('projects',[])
          else if(project&&!draft.projects.length)set('projects',[project])
        }}>
          <option value="all" disabled={entry?.partial_membership}>不限项目</option>
          <option value="selected">仅指定项目</option>
        </select></label>
        <label>当前配置<select value={project} onChange={e=>setProject(e.target.value)}>
          <option value="">全局默认</option>{scopeProjects.map(p=><option key={p.id} value={p.id}>{p.label} · 项目覆盖</option>)}
        </select></label>
        </div>
        {restricted&&<RoleChoicePicker label="项目" values={draft.projects} options={projects}
          onChange={chooseMembership} limit={64} empty="当前没有可管理的项目。"/>}
        {entry?.partial_membership && <small>部分适用项目当前不可见。此处只编辑可见项目。</small>}
        <small>{project?'以下设置只覆盖所选项目，其他项目沿用原配置。':'适用项目默认共用以下设置。需要单独调整时，在「当前配置」选择项目。'}</small>
      </section>
    <section className="role-section role-instructions" data-section="edit" tabIndex={-1}>
      <div className="role-section-head"><h2>工作说明</h2><small>{settings.instructions.length} / 6000</small></div>
      <label><span className="role-visually-hidden">工作说明</span><textarea value={settings.instructions} maxLength={6000} rows={10}
        placeholder="写清职责、工作顺序和遇到例外时的处理方式" onChange={e=>setting('instructions',e.target.value)}/></label>
      {inherit('instructions')}
    </section>
    <section className="role-section" data-section="tools" tabIndex={-1}>
      <div className="role-section-head"><h2>可用能力</h2><button type="button" onClick={reloadOptions}>刷新能力目录</button></div>
      {optionsError&&<p className="role-options-error" role="status">{optionsError}</p>}
      {matchingOptions?.project_catalog_error&&<p className="role-help" role="status">{matchingOptions.project_catalog_error}。仍可选择本机能力。</p>}
      {!matchingOptions&&!optionsError&&<p className="role-help" role="status">正在读取当前配置的能力目录…</p>}
      <div className="role-capabilities-grid">
        {ROLE_CAPABILITY_FIELDS.map(key=><div key={key} className="role-capability">
          <RoleChoicePicker key={project} label={roleCapabilityLabels[key]} values={settings[key]}
            options={matchingOptions?roleCapabilityChoices(matchingOptions,key,project,draft.projects,settings.endpoint):[]}
            fallback={key==='tools'?roleToolChoice:undefined}
            loading={!matchingOptions&&!optionsError} unavailable={!!optionsError}
            empty={key==='skills'&&!project?'当前范围没有可选技能。项目里的技能可在该项目的配置中选择。':'当前范围没有可选项。'}
            onChange={values=>setting(key,values)}/>
          <small>{capabilityHint[key]}</small>{inherit(key)}
        </div>)}
      </div>
    </section>
    <section className="role-section" data-section="device" tabIndex={-1}>
      <h2>执行与项目记忆</h2>
      <div className="role-settings-grid">
        <div className="role-section-column">
          <div className="role-field">
            <label>执行环境<select value={settings.endpoint} onChange={e=>setting('endpoint',e.target.value as EffectiveRole['endpoint'])}>
              <option value="local">当前 DSH（本机）</option><option value="independent">已配对的独立端</option>
            </select></label>
            <small>{settings.endpoint==='local'?'在这台电脑的当前 DSH 内开一个执行子会话。'
              :'把步骤发给另一个已配对且正在运行的 DSH，可在这台电脑或另一台电脑上。需要提前配置并启动。'}</small>
            {settings.endpoint==='independent'&&matchingOptions&&<p className="role-help">
              {paired===0?'当前范围没有已配对的项目。分派后会等待执行端。':
                `已配置配对 ${paired} / ${applicable.length} 个项目。连接状态在实际分派时核验。`}
            </p>}
            {settings.endpoint==='independent'&&project&&<details className="role-pairing"><summary>配对使用的项目编号</summary><code>{project}</code></details>}
            {inherit('endpoint')}
          </div>
          <div className="role-field">
            <label>默认模型<select value={settings.model??''} onChange={e=>setting('model',e.target.value||null)}>
              <option value="">沿用任务模型</option>
              {settings.model&&!matchingOptions?.models.some(model=>model.id===settings.model)&&<option value={settings.model}>{settings.model}（已保存）</option>}
              {matchingOptions?.models.map(model=><option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>{inherit('model')}
          </div>
        </div>
        <div className="role-field">
          <label>项目记忆查询<select value={settings.memory} onChange={e=>setting('memory',e.target.value as EffectiveRole['memory'])}>
            <option value="off">关闭查询</option><option value="project">允许查询任务所属项目</option>
          </select></label>
          <small>开启后，角色可从记忆插件按需查找任务原项目已授权的长期记忆。全局角色也按每次任务的原项目查询。</small>
          <p className="role-help"><strong>长期写入</strong> 由主脑按记忆流程处理。角色可以在任务成果或便条里提交依据。</p>
          {inherit('memory')}
        </div>
      </div>
    </section>
    <section className="role-section" data-section="result" tabIndex={-1}>
      <h2>交付要求</h2>
      <div className="role-settings-grid role-delivery-grid">
        <div className="role-section-column">
          <label>最多结果数<select value={settings.template.max_results} onChange={e=>templateRule('max_results',Number(e.target.value))}>
            {[1,2,3].map(n=><option key={n}>{n}</option>)}</select></label>
          <label className="role-checkbox"><input type="checkbox" checked={settings.template.require_attachment}
            onChange={e=>templateRule('require_attachment',e.target.checked)}/> 必须引用正式附件</label>
        </div>
        <label>表达规范<textarea rows={3} value={settings.template.expression} maxLength={1200} onChange={e=>templateRule('expression',e.target.value)}/></label>
      </div>
      <small>摘要最多 60 字。每项结果最多 80 字，并引用本次证据。部分完成或阻塞时填写缺口和下一步。</small>
      {inherit('template')}
    </section>
    </div>
  </>
}
