import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { effectiveRole, type EffectiveRole, type FixedRole } from '../../core/fixed-role.ts'
import { genericRoleTool } from '../../core/role-eligibility.ts'
import { AI_HOT_ROLE_TOOL, ROLE_CAPABILITY_FIELDS, roleCapabilityChoices, roleToolChoice, type RoleCapabilityField, type RoleOptions } from '../../core/role-options.ts'
import { RoleIcon, type RoleDirectory, type RoleEntry } from './role-overview.tsx'
import { RoleChoicePicker } from './role-choice-picker.tsx'

export const roleCapabilityLabels = {tools:'工具',skills:'技能',plugins:'执行端插件',mcp:'MCP 工具'} as const
const capabilityHint = {
  tools:'可以精确选择每个工具。B 站等插件提供的工具按来源分组。',
  skills:'本机技能提供工作说明。联网查询、脚本和读文件各有自己的权限。',
  plugins:'项目授权后可要求执行端具备指定插件。使用插件的具体功能时，在「工具」里选取。',
  mcp:'选择项目明确授权的 MCP 工具。执行时仍核验来源会话、任务范围和工具权限。',
}

const sections = [
  ['user','基本资料'],['folder','适用范围'],['edit','工作说明'],['tools','可用能力'],['device','执行与记忆'],['result','交付要求'],
] as const
export type RoleSection = typeof sections[number][0]

export function RoleSettings({
  section, onSection, showRequired,
  draft, settings, entry, projects, project, restricted, options, optionsError, reloadOptions,
  setProject, setRestricted, set, setting, templateRule, inherit,
}: {
  section:RoleSection; onSection:(section:RoleSection)=>void; showRequired:boolean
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
  const [capability,setCapability] = useState<RoleCapabilityField>('tools')
  const optionalField = capability==='tools'?'optional_tools':capability==='mcp'?'optional_mcp':undefined
  const selectable = settings[capability].filter(name=>!genericRoleTool(name)&&name!==AI_HOT_ROLE_TOOL)
  const optional = optionalField ? (settings[optionalField]??[]).filter(name=>selectable.includes(name)) : []
  const previous = entry && optionalField ? effectiveRole(entry.definition,project)[optionalField]??[] : []
  const [expanded,setExpanded] = useState(false)
  const wide = expanded && section==='edit'
  const id = useId()
  const content = useRef<HTMLDivElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  const focusSection = useRef(false)
  const activeTitle = sections.find(([key])=>key===section)![1]
  const common = section==='user'||section==='folder'
  const descriptions:Record<RoleSection,string> = {
    user:draft.tags.length ? draft.tags.length+' 个标签' : '名称、简介与标签',
    folder:restricted ? draft.projects.length+' 个指定项目' : '不限项目',
    edit:settings.instructions.trim().length ? settings.instructions.length+' 字' : '职责与工作步骤',
    tools:settings.tools.length+' 工具 · '+settings.skills.length+' 技能',
    device:(settings.endpoint==='local'?'本机':'独立端')+' · '+(settings.memory==='off'?'记忆关闭':'可查记忆'),
    result:'最多 '+settings.template.max_results+' 项'+(settings.template.require_attachment?' · 附件必填':''),
  }
  function focusCurrent() {
    const panel=content.current?.querySelector<HTMLElement>('[data-section]:not([hidden])')
    panel?.focus({preventScroll:true})
    const box=content.current?.getBoundingClientRect()
    if (box && (box.top < 0 || box.top > window.innerHeight * .65)) content.current?.scrollIntoView?.({block:'start'})
  }
  useLayoutEffect(()=>{
    if (focusSection.current) { focusSection.current=false;focusCurrent() }
  },[section])
  function activate(key:RoleSection) {
    if (key===section) return focusCurrent()
    focusSection.current=true
    setExpanded(false)
    onSection(key)
  }
  function resizeEditor(next:boolean) {
    setExpanded(next)
    requestAnimationFrame(()=>{
      editor.current?.focus({preventScroll:true})
      content.current?.scrollIntoView?.({block:'nearest'})
    })
  }
  const panel = (key:RoleSection) => ({
    id:id+key, 'data-section':key, 'aria-labelledby':id+key+'-button', hidden:section!==key, tabIndex:-1,
  })
  return <div className="role-editor" data-expanded={wide || undefined}
    onKeyDown={e=>{if(wide&&e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();resizeEditor(false)}}}>
    <nav className="role-section-nav" aria-label="设置分区" hidden={wide}>
      {sections.map(([key,label])=><button type="button" className="role-jump" key={key} id={id+key+'-button'}
        aria-pressed={section===key} aria-controls={id+key} aria-description={descriptions[key]} data-info={descriptions[key]}
        onClick={()=>activate(key)}><RoleIcon name={key}/><span>{label}</span></button>)}
    </nav>
    <div className="role-sections" ref={content}>
      <header className="role-pane-title">
        <h2><RoleIcon name={section}/>{activeTitle}</h2>
        {common ? <small>适用于整个角色</small> :
          <label className="role-scope-picker">当前配置<select value={project} onChange={e=>setProject(e.target.value)}>
            <option value="">全局默认</option>{scopeProjects.map(p=><option key={p.id} value={p.id}>{p.label} · 项目覆盖</option>)}
          </select></label>}
      </header>
      {!common&&project&&<p className="role-project-hint">当前仅编辑此项目。未单独修改的设置沿用全局默认。</p>}
      <section className="role-section" {...panel('user')}>
        <div className="role-settings-grid">
          <label>角色名称<input required aria-invalid={showRequired&&!draft.name.trim()||undefined} maxLength={64} placeholder="例如：资料核验员" value={draft.name} onChange={e=>set('name',e.target.value)}/></label>
          <label>标签<input key={entry?.version} defaultValue={draft.tags.join('，')} placeholder="多个标签用逗号分隔"
            onChange={e=>{const tags=[...new Set(e.currentTarget.value.split(/[,，\n]/u).map(value=>value.trim()).filter(Boolean))];set('tags',tags)}}/></label>
        </div>
        <label>给主脑的简介<textarea required aria-invalid={showRequired&&!draft.brief.trim()||undefined} maxLength={240} rows={4} value={draft.brief} placeholder="描述擅长的任务，帮助主脑自动分派" onChange={e=>set('brief',e.target.value.replace(/[\r\n]+/gu,' '))}/></label>
        {showRequired&&(!draft.name.trim()||!draft.brief.trim())&&<p role="alert">请填写角色名称和给主脑的简介。</p>}
        <small>主脑根据名称、简介和任务内容自动分派。没有匹配的角色时，使用默认智能体。</small>
        {!entry&&<label className="role-checkbox"><input type="checkbox" checked={draft.enabled} onChange={e=>set('enabled',e.target.checked)}/> 创建后接收新任务</label>}
      </section>
      <section className="role-section" {...panel('folder')}>
        <label>适用项目<select value={restricted?'selected':'all'} onChange={e=>{
          const selected=e.currentTarget.value==='selected'
          setRestricted(selected)
          if(!selected)set('projects',[])
          else if(project&&!draft.projects.length)set('projects',[project])
        }}>
          <option value="all" disabled={entry?.partial_membership}>不限项目</option>
          <option value="selected">仅指定项目</option>
        </select></label>
        <small>{restricted?'选择此角色可以接收任务的项目。':'主脑可以在所有已授权项目中分派此角色。'}</small>
        {restricted&&<RoleChoicePicker label="项目" values={draft.projects} options={projects}
          onChange={chooseMembership} limit={64} empty="当前没有可管理的项目。"/>}
        {entry?.needs_repair&&Object.keys(draft.overrides).length>0&&<div className="role-actions">
          {projects.filter(p=>Object.hasOwn(draft.overrides,p.id)).map(p=><button type="button" key={p.id}
            onClick={()=>{const next={...draft.overrides};delete next[p.id];set('overrides',next)}}>{p.label} · 改用全局设置</button>)}
        </div>}
        {entry?.partial_membership && <small>部分适用项目当前不可见。此处只编辑可见项目。</small>}
        <p className="role-help">在工作说明、能力、执行与交付分区，可用「当前配置」为某个项目单独设置。</p>
      </section>
      <section className="role-section role-instructions" {...panel('edit')}>
        <div className="role-section-head"><small>写清职责、工作步骤和例外处理。</small>
          <button type="button" aria-pressed={wide} onClick={()=>resizeEditor(!wide)}>{wide?'退出放大':'放大编辑'}</button>
        </div>
        <label><span className="role-visually-hidden">工作说明</span><textarea ref={editor} value={settings.instructions}
          maxLength={6000} rows={10} placeholder="例如：逐条检查来源，标记存疑内容，最后给出可核对的结论。"
          onChange={e=>setting('instructions',e.target.value)}/></label>
        <div className="role-editor-meta">{inherit('instructions')}<small>{settings.instructions.length} / 6000</small></div>
      </section>
      <section className="role-section" {...panel('tools')}>
        <div className="role-section-head"><small>按来源选择角色需要的工具与技能。</small>
          <button type="button" onClick={reloadOptions}>刷新能力目录</button></div>
        {optionsError&&<p className="role-options-error" role="status">{optionsError}</p>}
        {matchingOptions?.project_catalog_error&&<p className="role-help" role="status">{matchingOptions.project_catalog_error}。仍可选择本机能力。</p>}
        <div className="role-kind-switch" role="group" aria-label="能力分类">
          {ROLE_CAPABILITY_FIELDS.map(key=><button key={key} type="button" aria-pressed={capability===key}
            onClick={()=>setCapability(key)}>{roleCapabilityLabels[key]}<span>{settings[key].length}</span></button>)}
        </div>
        <div className="role-capabilities-grid">
          <RoleChoicePicker key={project+'-'+capability} label={roleCapabilityLabels[capability]} values={settings[capability]}
            options={matchingOptions?roleCapabilityChoices(matchingOptions,capability,project,draft.projects,settings.endpoint):[]}
            fallback={capability==='tools'?roleToolChoice:undefined} inline
            loading={!matchingOptions&&!optionsError} unavailable={!!optionsError}
            empty={capability==='skills'&&!project?'当前范围没有可选技能。项目里的技能可在该项目的配置中选择。':'当前范围没有可选项。'}
            onChange={values=>setting(capability,values)}/>
          <small>{capabilityHint[capability]}</small>{inherit(capability)}
          {optionalField && selectable.length>0 && <fieldset className="role-optional-tools">
            <legend>缺少哪些工具时，仍可开工？</legend>
            <small>勾选后仅在已授权且可用时使用。流程固定命令仍须具备。</small>
            {selectable.map(name=>{
              const checked=optional.includes(name)
              const was=previous.includes(name)
              return <label key={name} style={{display:'flex',alignItems:'center',gap:8,overflowWrap:'anywhere'}}>
                <input type="checkbox" aria-label={name+' 设为可选'} checked={checked} onChange={()=>{
                  const next=checked?optional.filter(id=>id!==name):[...optional,name]
                  setting(optionalField,next)
                }}/>
                <span>{name} · {was!==checked?(checked?'必需 → 可选':'可选 → 必需'):checked?'可选':'必需'}</span>
              </label>
            })}
            {inherit(optionalField)}
            {entry && <small>保存为新版本，历史任务仍按原版本执行。</small>}
          </fieldset>}
        </div>
      </section>
    <section className="role-section" {...panel('device')}>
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
    <section className="role-section" {...panel('result')}>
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
  </div>
}
