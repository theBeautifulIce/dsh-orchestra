// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { createTaskCommands } from '../../src/client/api/task-commands.ts'
import { PanelShell } from '../../src/client/panel/shell.tsx'
import { TaskPlanForm } from '../../src/client/panel/task-plan-form.tsx'
import { createFakeService, page, renderPanel } from './harness.ts'
import { engineV2ConditionIssues } from '../../src/core/engine-v2-contract.ts'

function draft(id: string, title: string) {
  return { plan_id: id, content_hash: id + '-hash', brief: { goal: title, requirements: [], workflow_id: 'wf1', workflow_version: '2' },
    proposal: { title, workflow_id: 'wf1', workflow_version: '2', steps: [], deliverables: [], risks: [] },
    quality: { ready: true, checks: [] }, launch: null, created_at: '2026-11-24T01:00:00.000Z' }
}

it('shows a recovered draft’s unverified condition without exposing internal details in quality or risk sections', async () => {
  const base = draft('blocked', '待核对的计划')
  const risks = [{ severity: 'high' as const, precondition_unmet: true as const,
    description: '核对文件工具 {"token":"fixture-private"}', mitigation: '核对 --policy fixture-internal' },
  { severity: 'low' as const, precondition_unmet: true as const,
    description: '核对报表是否包含上月补录金额', mitigation: '请财务确认补录日期' }]
  const capability = '当前宿主不能写出「proof.txt」。'
  const copy = '主脑提出了一项待核对的启动条件，尚未证实有缺失。'
  const saved = {
    ...base,
    proposal: { ...base.proposal, planning_protocol: 'source-bound-v2', risks },
    quality: { ready: false, checks: [
      { check: 'deliverables', passed: false, issues: [capability] },
      { check: 'risks', passed: false, issues: [...engineV2ConditionIssues(risks), '未知问题 token=other-private'] },
    ] },
  }
  const service = createFakeService(({ path }) => {
    if (path === '/v1/task-plans/capability') return { ok: true, data: { enabled: true } }
    if (path === '/v1/task-plans/drafts') return { ok: true, data: page([saved]) }
    throw new Error(path)
  })
  const client = createApiClient('http://panel.test', service.fetcher)
  const view = await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={() => {}}>
    <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)} />
  </PanelShell>)
  try {
    await view.click(view.container.querySelector('summary')!)
    await view.flush()
    await view.click(view.findAll('button').find(button => button.textContent === saved.proposal.title)!)
    expect(view.text()).toContain(capability)
    expect(view.findAll('li').filter(item => item.textContent?.includes(copy))).toHaveLength(2)
    const review = view.container.querySelector('[aria-label="风险与处理方式"]')?.textContent
    expect(review).toContain(copy)
    expect(review).toContain('核对报表是否包含上月补录金额')
    expect(review).toContain('请财务确认补录日期')
    expect(view.text()).toContain('现有记录未能说明具体原因。')
    expect(view.text()).not.toMatch(/fixture-private|fixture-internal|other-private/)
    expect(view.findAll('button').some(button => button.textContent === '确认后启动任务')).toBe(false)
  } finally { view.unmount() }
})

it('loads older drafts, revises the selected version and persists discard through the command API', async () => {
  const current = draft('recent', '最近的计划')
  const older = draft('older', '更早的计划')
  const revised = draft('revised', '修订后的计划')
  const writes: { path: string; body: Record<string, unknown> }[] = []
  let stage: 'initial' | 'revised' | 'discarded' = 'initial'
  const service = createFakeService(({ path, params }) => {
    if (path === '/v1/task-plans/capability') return { ok: true, data: { enabled: true } }
    if (path === '/v1/task-plans/drafts') return { ok: true, data: stage === 'initial'
      ? params.get('cursor') === 'page-2' ? page([older]) : page([current], 'page-2')
      : page(stage === 'revised' ? [current, revised] : [current]) }
    if (path === '/v1/task-plans') { stage = 'revised'; return { ok: true, data: revised } }
    if (path === '/v1/task-plans/discard') { stage = 'discarded'; return { ok: true, data: { discarded: true } } }
    throw new Error(path)
  })
  const client = createApiClient('http://panel.test', async (url, init) => {
    if (init?.method === 'POST') writes.push({ path: new URL(String(url)).pathname, body: JSON.parse(String(init.body)) })
    return service.fetcher(url, init)
  })
  const view = await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={() => {}}><TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)} /></PanelShell>)
  const button = (label: string) => view.findAll('button').find(item => item.textContent === label)!
  try {
    await view.click(view.container.querySelector('summary')!)
    await view.flush()
    expect(button('更早的计划')).toBeUndefined()
    await view.click(button('加载更早的计划'))
    await view.flush()
    expect(button('最近的计划')).toBeUndefined()
    await view.click(button('上一页'));await view.flush()
    expect(button('最近的计划')).toBeDefined()
    await view.click(button('加载更早的计划'));await view.flush()
    await view.click(button('更早的计划'))
    await view.click(button('调整目标并重新规划'))
    const goal = view.container.querySelector('textarea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(goal, '补齐报告的附录')
      goal.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await view.click(button('生成计划'))
    await view.flush()
    expect(writes, view.text()).toHaveLength(1)
    expect(writes[0]).toEqual({ path: '/v1/task-plans', body: {
      goal: '补齐报告的附录', requirements: [], workflow_id: 'wf1', workflow_version: '2',
      revises: { plan_id: older.plan_id, content_hash: older.content_hash },
    } })
    expect(view.container.querySelector('[aria-label="计划复核"] h2')?.textContent).toBe('修订后的计划')
    expect(button('更早的计划')).toBeUndefined()
    await view.click(view.findAll('button').filter(b=>b.textContent==='放弃这份计划').at(-1)!)
    expect(writes).toHaveLength(1)
    await view.click(button('确认放弃'))
    await view.flush()
    expect(writes[1]).toEqual({ path: '/v1/task-plans/discard', body: {
      plan_id: revised.plan_id, content_hash: revised.content_hash,
    } })
    expect(view.container.querySelector('[aria-label="计划复核"]')).toBeNull()
    expect(button('修订后的计划')).toBeUndefined()
    expect(button('最近的计划')).toBeDefined()
  } finally { view.unmount() }
})

it('shows persisted execution constraints and original wording before a saved draft can be started', async () => {
  const saved = {
    ...draft('constrained', '只规划复核任务'), contract_version: 2,
    brief: { goal: '只规划复核任务', requirements: [], requirements_contract: {
      version: 1, start_policy: 'plan_only', sources: [{ message_id: 'source', text: '只给计划；不修改原表；结果发在聊天里。不读写工作区文件。' }],
      constraints: [
        { id: 'read', kind: 'no_workspace_read', source_message_id: 'source', quote: '不读写工作区文件' },
        { id: 'write', kind: 'no_workspace_files', source_message_id: 'source', quote: '不读写工作区文件' },
        { id: 'input', kind: 'preserve_input', source_message_id: 'source', quote: '不修改原表', target: '原表' },
        { id: 'chat', kind: 'chat_only', source_message_id: 'source', quote: '结果发在聊天里' },
      ],
    } },
  }
  const service = createFakeService(({ path }) => {
    if (path === '/v1/task-plans/capability') return { ok: true, data: { enabled: true } }
    if (path === '/v1/task-plans/drafts') return { ok: true, data: page([saved]) }
    throw new Error(path)
  })
  const client = createApiClient('http://panel.test', service.fetcher)
  const view = await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={() => {}}>
    <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)} />
  </PanelShell>)
  try {
    await view.click(view.container.querySelector('summary')!)
    await view.flush()
    await view.click(view.findAll('button').find(button => button.textContent === '只规划复核任务')!)
    const constraints = view.container.querySelector('[aria-label="执行约束"]')!
    expect(constraints.textContent).toContain('本次只生成计划，后续执行需另行确认。')
    expect(constraints.textContent).toContain('保持输入材料不变：原表')
    expect(constraints.textContent).toContain('原始要求：不修改原表')
    expect(constraints.textContent?.split('原始要求：不读写工作区文件')).toHaveLength(2)
    expect(constraints.textContent).toContain('不读取工作区文件')
    expect(constraints.textContent).toContain('不创建或修改工作区文件')
    expect(view.text()).toContain('不读取工作区文件，包括 ORCHESTRA.md')
    expect(constraints.textContent).toContain('在本次聊天中交付正文')
    const start = view.findAll('button').find(button => button.textContent === '确认后启动任务')!
    expect(start).toHaveProperty('disabled', true)
    expect(view.text()).toContain('我已核对目标、执行约束、交付物、风险和固定流程版本。')
  } finally { view.unmount() }
})

it('guides old team drafts to replan and guards unsaved edits through navigation',async()=>{
  const { TeamPlanContext } = await import('../../src/client/panel/team-plan-context.ts')
  const guard:{current:((go:()=>void)=>void)|undefined}={current:undefined}
  const old=draft('old','旧计划')
  const service=createFakeService(({path})=>path.endsWith('capability')?{ok:true,data:{enabled:true}}:
    {ok:true,data:page([{...old,proposal:{...old.proposal,planning_protocol:'source-bound-v1'}}])})
  const client=createApiClient('https://panel.test',service.fetcher)
  const view=await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={()=>{}}>
    <TeamPlanContext.Provider value={{id:'t',name:'交付团队',revision:1,leaveGuard:guard}}>
      <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)}/>
    </TeamPlanContext.Provider>
  </PanelShell>)
  const button=(s:string)=>view.findAll('button').find(b=>b.textContent===s)!
  try {
    await view.flush()
    const goal = view.findAll('textarea')[0]!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(goal,'新发布包')
      goal.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await view.click(button('旧计划'))
    expect(view.text()).toContain('改为打开「旧计划」')
    await view.click(button('继续编辑'))
    expect((goal as HTMLTextAreaElement).value).toBe('新发布包')
    await view.click(button('旧计划'))
    await view.click(button('放弃输入并打开'))
    expect(view.text()).toContain('旧版计划需重新规划')
    expect(view.text()).not.toContain('选择团队与分工')
    expect(button('确认后启动任务')).toBeUndefined()
    await view.click(button('调整目标并重新规划'))
    let left=false
    await act(async()=>guard.current!(()=>{left=true}))
    await view.click(button('继续编辑'))
    expect(left).toBe(false)
    expect((view.findAll('textarea')[0] as HTMLTextAreaElement).value).toBe('旧计划')
    await act(async()=>guard.current!(()=>{left=true}))
    await view.click(button('放弃并离开'))
    expect(left).toBe(true)
  } finally {view.unmount()}
})

it('keeps team launch gated through editing, preview and a retried apply, then requires an independent launch', async () => {
  const { TeamPlanContext } = await import('../../src/client/panel/team-plan-context.ts')
  const team={id:'team',name:'开发交付团队',revision:2}
  const proposed=draft('base','交付计划')
  const steps=Array.from({length:7},(_,n)=>({node_id:'n'+n,description:'步骤 '+n,depends_on:[],tools:[],complexity:'routine',model_reason:'复核'}))
  const current={...proposed,proposal:{...proposed.proposal,planning_protocol:'source-bound-v2',steps}}
  const next={...current,brief:{...current.brief,assignment_stamp:{version:1,team}},plan_id:'next',content_hash:'new'}
  const actions: Record<string,unknown>[]=[]
  const reply={plan_id:current.plan_id,content_hash:current.content_hash}
  let applied=false, failed=false
  const service=createFakeService(({path})=>{
    if(path==='/v1/task-plans/capability')return {ok:true,data:{enabled:true}}
    if(path==='/v1/task-plans/drafts')return {ok:true,data:page(applied?[next]:[current])}
    if(path==='/v1/task-plans/assignment'){
      const cmd=actions.at(-1)
      if(cmd?.action==='options')return {ok:true,data:{...reply,kind:'options',
        teams:[{...team,definition:{name:team.name,members:[{kind:'existing',role_id:'r',name:'主编',duty:'复核发布包'}]}}],
        roles:[{id:'r',name:'主编',version:1}],steps:steps.map((s,i)=>({id:s.node_id,ordinal:i+1,title:s.description,current:'默认执行者',eligible:['r'],dependencies:[],models:{base:'primary',alternatives:['backup']}}))}}
      if(cmd?.action==='preview')return {ok:true,data:{...reply,kind:'preview',preview_hash:'new',team,changes:[{title:'复核',before:'默认执行者',after:'主编'}]}}
      if(!failed){failed=true;throw Error('lost response')}
      applied=true
      return {ok:true,data:{kind:'applied',plan:next}}
    }
    if(path==='/v1/task-plans/confirm')return {ok:true,data:{task_id:'task1',run_id:'run1'}}
    return {ok:true,data:page([])}
  })
  const client=createApiClient('https://panel.test',async(url,init)=>{
    if(init?.method==='POST')actions.push(JSON.parse(String(init.body)))
    return service.fetcher(url,init)
  })
  const view=await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={()=>{}}><TeamPlanContext.Provider value={team}>
    <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)}/>
  </TeamPlanContext.Provider></PanelShell>)
  const btn=(name:string)=>view.findAll('button').find(b=>b.textContent===name) as HTMLButtonElement
  const launch=()=>btn('确认后启动任务')
  try {
    await view.flush()
    await view.click(btn('交付计划'))
    expect(launch().disabled).toBe(true)
    await view.click(btn('选择团队与分工'))
    await view.flush()
    expect((view.findAll('.pa-tools select')[0] as HTMLSelectElement).value).toBe('team')
    await view.click(btn('下一页'))
    const pick=view.findAll('select[aria-label="第 7 步执行角色"]')[0] as HTMLSelectElement
    await act(async()=>{pick.value='r';pick.dispatchEvent(new Event('change',{bubbles:true}))})
    const model=view.findAll('select[aria-label="第 7 步备选模型"]')[0] as HTMLSelectElement
    await act(async()=>{model.value='backup';model.dispatchEvent(new Event('change',{bubbles:true}))})
    await view.click(btn('预览变更'))
    await view.flush()
    expect(actions[1]).toMatchObject({action:'preview',models:[{node_id:'n6',ref:'backup'}],assignments:[{node_id:'n6',role_id:'r',version:1}]})
    expect(launch().disabled).toBe(true)
    await view.click(btn('继续编辑'))
    expect((view.findAll('select[aria-label="第 7 步执行角色"]')[0] as HTMLSelectElement).value).toBe('r')
    await view.click(btn('预览变更'))
    await view.click(btn('应用到草稿'))
    await view.flush()
    expect(launch().disabled).toBe(true)
    await view.click(btn('应用到草稿'))
    await view.flush()
    expect(actions[3]).toEqual(actions[4])
    expect(view.text()).toContain('已保存为新草稿')
    expect(launch().disabled).toBe(true)
    await view.click(view.findAll('label').find(l=>l.textContent?.includes('我已核对目标'))!.querySelector('input')!)
    expect(launch().disabled).toBe(false)
    await view.click(launch())
    await view.flush()
    expect(actions.at(-1)).toMatchObject({plan_id:'next',content_hash:'new',confirmed:true})
    expect(view.text()).toContain('已建立受监督的任务运行')
  } finally {view.unmount()}
})

it('opens the requested draft, carries the first suggestion across pages and undoes only the second',async()=>{
  const { TeamPlanContext }=await import('../../src/client/panel/team-plan-context.ts')
  const d=draft('v1','原始草稿')
  const plan={...d,proposal:{...d.proposal,planning_protocol:'source-bound-v2'}}
  const ref={plan_id:plan.plan_id,content_hash:plan.content_hash,advice_hash:'a'}
  const calls:Record<string,unknown>[]=[]
  const service=createFakeService(({path})=>{
    if(path.endsWith('/capability'))return {ok:true,data:{enabled:true}}
    if(path.endsWith('/drafts'))return {ok:true,data:page([plan])}
    if(path.endsWith('/assignment')){
      const cmd=calls.at(-1)!
      if(cmd.action==='options')return {ok:true,data:{...ref,kind:'options',teams:[],roles:[{id:'r',version:1,name:'主编'}],
        steps:Array.from({length:7},(_,i)=>({id:'n'+i,title:'校对',ordinal:i+1,eligible:['r'],current:'默认执行者',dependencies:[]}))}}
      if(cmd.action==='preview')return {ok:true,data:{...ref,kind:'preview',changes:[{title:'校对',before:'默认执行者',after:'主编'}],preview_hash:'b'}}
      if(cmd.action==='suggest')return {ok:true,data:{...ref,kind:'suggestion',request_id:cmd.request_id,
        assignments:[{node_id:calls.length===2?'n1':'n6',role_id:'r',version:1}],meter:{tokens:31,elapsed:260}}}
    }
    return {ok:true,data:page([])}
  })
  const client=createApiClient('https://panel.test',async(url,init)=>{
    if(init?.method==='POST')calls.push(JSON.parse(String(init.body)))
    return service.fetcher(url,init)
  })
  const view=await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={()=>{}}>
    <TeamPlanContext.Provider value={{mode:'mind-drafts'}}>
      <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)}/>
    </TeamPlanContext.Provider></PanelShell>)
  const button=(label:string)=>view.findAll('button').find(b=>b.textContent===label)!
  const enter=async(text:string)=>{
    const target=view.container.querySelector('.pa-advice textarea')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(target,text)
      target.dispatchEvent(new Event('input',{bubbles:true}))
    })
  }
  const ask=async(text:string)=>{
    await enter(text)
    await view.click(button('生成分工建议'));await view.flush()
  }
  try{
    await view.flush()
    await view.click(button('原始草稿'))
    await view.click(button('选择团队与分工'));await view.flush()
    await ask('第 2 步交给主编')
    await ask('第 7 步也交给主编')
    expect(calls[2]).toMatchObject({action:'suggest',assignments:[{node_id:'n1',role_id:'r',version:1}]})
    expect(view.text()).toContain('31 Token')
    const value=(n:number)=>(view.container.querySelector('[aria-label="第 '+n+' 步执行角色"]') as HTMLSelectElement).value
    expect(value(7)).toBe('r')
    await enter('接下来只调整正文')
    await view.click(button('预览变更'));await view.flush()
    await view.click(button('继续编辑'))
    expect((view.container.querySelector('.pa-advice textarea') as HTMLTextAreaElement).value).toBe('接下来只调整正文')
    expect(view.text()).toContain('31 Token')
    await view.click(button('撤销本次建议'))
    expect(value(7)).toBe('')
    await view.click(button('上一页'))
    expect(value(2)).toBe('r')
    await view.click(button('取消调整'))
    expect(calls.map(c=>c.action)).toEqual(['options','suggest','suggest','preview'])
  }finally{view.unmount()}
})

it('解除关联先预填同版合格人选，换版角色须重选，预览和取消不修改草稿',async()=>{
  const {TeamPlanContext}=await import('../../src/client/panel/team-plan-context.ts')
  const original=draft('base','分工核对')
  const team={id:'team',name:'审校组',revision:2,nodes:['first','second']}
  const steps=['first','second'].map((node_id,i)=>({
    node_id,description:i?'核对':'撰写',role_binding:{role_id:'r'+i,name:i?'主编':'编辑',version:1},
    depends_on:[],tools:[],complexity:'routine',model_reason:'核对',
  }))
  const current={...original,brief:{...original.brief,assignment_stamp:{version:1,team}},
    proposal:{...original.proposal,planning_protocol:'source-bound-v2',steps}}
  const actions:Record<string,unknown>[]=[]
  const ref={plan_id:current.plan_id,content_hash:current.content_hash}
  const service=createFakeService(({path})=>{
    if(path==='/v1/task-plans/capability')return {ok:true,data:{enabled:true}}
    if(path==='/v1/task-plans/drafts')return {ok:true,data:page([current])}
    if(path==='/v1/task-plans/assignment'){
      if(actions.at(-1)?.action==='apply')return {ok:true,data:{kind:'applied',plan:{
        ...current,plan_id:'independent',content_hash:'next',brief:original.brief,
      }}}
      if(actions.at(-1)?.action==='options')return {ok:true,data:{...ref,kind:'options',teams:[],
        roles:steps.map((s,i)=>({id:'r'+i,name:s.role_binding.name,version:1+i})),
        steps:steps.map((s,i)=>({id:s.node_id,ordinal:i+1,fromTeam:true,title:s.description,current:s.role_binding.name,
          current_role_id:'r'+i,eligible:['r'+i],dependencies:[]}))}}
      return {ok:true,data:{...ref,kind:'preview',preview_hash:'next',changes:[{title:'执行团队',before:'审校组',after:'项目角色'}]}}
    }
    return {ok:true,data:page([])}
  })
  const client=createApiClient('https://panel.test',async(url,init)=>{
    if(init?.method==='POST')actions.push(JSON.parse(String(init.body)))
    return service.fetcher(url,init)
  })
  const view=await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={()=>{}}>
    <TeamPlanContext.Provider value={{...team,mode:'team-drafts'}}>
    <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)}/>
    </TeamPlanContext.Provider>
  </PanelShell>)
  const btn=(name:string)=>view.findAll('button').find(b=>b.textContent===name) as HTMLButtonElement
  try{
    await view.flush()
    await view.click(btn('分工核对'))
    await view.click(btn('选择团队与分工'))
    await view.flush()
    await view.click(btn('解除关联并沿用人选'))
    const pick=(n:number)=>view.findAll('select[aria-label="第 '+n+' 步执行角色"]')[0] as HTMLSelectElement
    expect(pick(1).value).toBe('r0')
    expect(pick(2).value).toBe('')
    expect(btn('预览变更').disabled).toBe(true)
    await act(async()=>{pick(2).value='r1';pick(2).dispatchEvent(new Event('change',{bubbles:true}))})
    await view.click(btn('预览变更'))
    await view.flush()
    expect(actions[1]).toEqual({...ref,action:'preview',assignments:[
      {node_id:'first',role_id:'r0',version:1},{node_id:'second',role_id:'r1',version:2}],restrict:[]})
    await view.click(btn('取消调整'))
    expect(view.text()).toContain('审校组')
    expect(actions).toHaveLength(2)
    await view.click(btn('选择团队与分工'))
    await view.flush()
    await view.click(btn('解除关联并沿用人选'))
    await act(async()=>{pick(2).value='r1';pick(2).dispatchEvent(new Event('change',{bubbles:true}))})
    await view.click(btn('预览变更'))
    await view.flush()
    await view.click(btn('应用到草稿'))
    await view.flush()
    expect(actions.map(a=>a.action)).toEqual(['options','preview','options','preview','apply'])
    expect(actions[4]).toMatchObject({...actions[1],action:'apply',confirmed:true,preview_hash:'next'})
    expect(actions[4]).not.toHaveProperty('team')
    expect(view.text()).toContain('分工已保存为新草稿')
    expect(btn('确认后启动任务').disabled).toBe(true)
  }finally{view.unmount()}
})

it('finds exact assigned steps in the current source by role, without selecting a team or starting the plan',async()=>{
  const {TeamPlanContext}=await import('../../src/client/panel/team-plan-context.ts')
  const plan={...draft('bound','核对发布清单'),team_notice:'执行角色已变更'}
  const steps=['a','b','a'].map((role_id,i)=>({node_id:String(i),description:'检查',depends_on:[],tools:[],complexity:'routine',model_reason:'核对',role_binding:{role_id,version:1,name:'主编'}}))
  const service=createFakeService(({path})=>{
    if(path.endsWith('/capability'))return {ok:true,data:{enabled:true}}
    if(path.endsWith('/drafts'))return {ok:true,data:page([{...plan,proposal:{...plan.proposal,planning_protocol:'source-bound-v2',steps}}])}
    return {ok:true,data:page([])}
  })
  const methods:string[]=[]
  const client=createApiClient('https://panel.test',async(url,init)=>{
    methods.push(init?.method??'GET')
    return service.fetcher(url,init)
  })
  const view=await renderPanel(<PanelShell activeRoute="tasks" serviceConnected onNavigate={()=>{}}>
    <TeamPlanContext.Provider value={{mode:'role-drafts',id:'a',name:'主编'}}>
      <TaskPlanForm api={createResourcesApi(client)} commands={createTaskCommands(client)}/>
    </TeamPlanContext.Provider>
  </PanelShell>)
  try{
    await view.flush()
    const query=service.calls.find(c=>c.path.endsWith('/drafts'))!.params
    expect(query.get('role')).toBe('a')
    expect(query.has('team')).toBe(false)
    expect(view.text()).toContain('负责步骤　1、3')
    await view.click(view.findAll('button').find(b=>b.textContent==='核对发布清单')!)
    expect(view.text()).toContain('选择团队与分工')
    expect(view.text()).toContain('更新分工并核对后才能启动')
    expect(view.text()).not.toContain('本次分工已更新')
    expect(new Set(methods)).toEqual(new Set(['GET']))
  }finally{await view.unmount()}
})
