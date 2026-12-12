// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act } from 'react'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { TaskFlowOverview } from '../../src/client/panel/task-flow-overview.tsx'
import { TaskListScreen } from '../../src/client/panel/tasks-screen.tsx'
import type { FlowStep, TaskFlowSummary } from '../../src/core/task-flow-summary.ts'
import { createFakeService, renderPanel, taskSummary, runSummary, nodeRunView, page, deferred, type FakeReply } from './harness.ts'
const now = '2026-11-26T03:00:00.000Z'
function step(run: string, id: string, title: string, state: string, depends_on: string[] = []): FlowStep {
  return { node_run_id: `${run}-${id}`, run_id: run, node_id: id, title, node_type: 'agent', attempt: 1,
    status: state, status_label: state, execution_state: state, depends_on, started_at: now, heartbeat_at: now, updated_at: now, parent_node_run_id: null }
}
function flow(run_id: string, steps: FlowStep[]): TaskFlowSummary {
  return { run_id, steps, total: steps.length, omitted: 0, as_of_seq: 9, captured_at: now }
}
const a = taskSummary({ task_id:'a',title:'研发甲',current_run_id:'ra',lane:'running',flow:flow('ra',[
  step('ra','start','需求分析','done'),step('ra','x','单元测试','started',['start']),step('ra','y','联调检查','started',['start']),
]) })
const b = taskSummary({ task_id:'b',title:'研发乙',current_run_id:'rb',lane:'attention',flow:flow('rb',[step('rb','z','构建失败','failed')]) })

it('shows only bound step durations and uses the snapshot time for active work', async () => {
  const service = createFakeService(() => { throw new Error('unexpected detail fetch') })
  const api = createResourcesApi(createApiClient('http://localhost', service.fetcher))
  const stepFlow = {
    ...flow('timing', [
      { ...step('timing', 'done', '已计时步骤', 'done'),
        observed_timing: { started_at: now, ended_at: '2026-11-26T03:00:01.500Z' } },
      { ...step('timing', 'active', '活动步骤', 'started'), observed_timing: { started_at: now },
        last_review:{outcome:'permission_wait' as const,at:now,next_ms:30000,waiting_ms:30000} },
      { ...step('timing', 'legacy', '历史步骤', 'done'), ended_at: '2026-11-26T03:00:09.000Z' },
      { ...step('timing', 'future', '快照倒退', 'started'),
        observed_timing: { started_at: '2026-11-26T03:00:03.000Z' } },
    ]),
    captured_at: '2026-11-26T03:00:02.000Z',
  }
  const task = taskSummary({ current_run_id: 'timing', lane: 'running', flow: stepFlow })
  const view = await renderPanel(<TaskFlowOverview api={api} onOpenTask={vi.fn()} reloadVersion={0}
    tasks={[task]} refreshing={false} failed={false} hasMore={false} />)
  try {
    const node = (id: string) => view.container.querySelector(`[data-flow-node="timing-${id}"]`)
    expect(node('done')?.textContent).toContain('1.5s')
    expect(node('active')?.textContent).toContain('2.0s')
    expect(node('active')?.textContent).toContain('等待 DSH 权限确认 · 已等 30 秒 · 28 秒后复查')
    expect(node('legacy')?.textContent).toContain('用时未记录')
    expect(node('legacy')?.getAttribute('title')).not.toContain('03:00:09')
    expect(node('future')?.textContent).toContain('用时未记录')
    expect(service.calls).toHaveLength(0)
  } finally {
    view.unmount()
  }
})

it('all active runs and parallel steps are present without detail queries; stale and changed-run snapshots are explicit', async () => {
  const service = createFakeService(() => { throw new Error('unexpected detail fetch') })
  const api = createResourcesApi(createApiClient('http://localhost',service.fetcher))
  const onOpenTask = vi.fn()
  const props = { api, onOpenTask, reloadVersion:0, refreshing:false, failed:false, hasMore:false }
  const view = await renderPanel(<TaskFlowOverview {...props} tasks={[a,b]}/>)
  try {
    expect(view.findAll('[data-flow-task]')).toHaveLength(2)
    expect(view.findAll('[data-flow-node]')).toHaveLength(4)
    expect(view.text()).toContain('单元测试'); expect(view.text()).toContain('联调检查'); expect(view.text()).toContain('构建失败')
    expect(service.calls).toHaveLength(0)
    await view.click(view.container.querySelector('[data-flow-node="rb-z"]')!)
    expect(onOpenTask.mock.calls[0]?.[0]).toBe('b'); expect(onOpenTask.mock.calls[0]?.[2]).toBe('rb')
    await view.rerender(<TaskFlowOverview {...props} tasks={[a,{...b,current_run_id:'new'}]} failed/>)
    expect(view.text()).toContain('刷新失败'); expect(view.text()).not.toContain('构建失败')
    expect(view.text()).toContain('摘要暂不可用')
  } finally { view.unmount() }
})
it('production task screen requests flow projection rather than N run detail requests', async () => {
  const service = createFakeService(({path,params}) => {
    if(path === '/v1/tasks') return {ok:true,data:{items:params.get('flow')==='1'?[a,b]:[{...a,flow:undefined},{...b,flow:undefined}],next_cursor:null,lane_counts:{running:1,attention:1}}}
    throw new Error(`unexpected ${path}`)
  })
  const api = createResourcesApi(createApiClient('http://localhost',service.fetcher))
  const view = await renderPanel(<TaskListScreen api={api} onSelectTask={vi.fn()}/>)
  try {
    await view.flush()
    const toggle = view.findAll('.task-view-group button').find(button => button.textContent?.includes('流程'))!
    await view.click(toggle); await view.flush()
    expect(service.calls.some(call => call.path==='/v1/tasks' && call.params.get('flow')==='1')).toBe(true)
    expect(view.findAll('[data-flow-task]')).toHaveLength(2)
    expect(service.calls.every(call => call.path==='/v1/tasks')).toBe(true)
  } finally { view.unmount() }
})


it('terminal runs retain real edges and distinguish sealed checks from incomplete runtime closeout', async () => {
  const api=createResourcesApi(createApiClient('http://localhost',createFakeService(()=>{throw new Error('unexpected read')}).fetcher))
  const task=taskSummary({task_id:'cancelled',current_run_id:'rc',lane:'finished',status:'cancelled',flow:flow('rc',[
    step('rc','edit','编辑','done'),{...step('rc','verify','验证','failed',['edit']),block_reason:'execution_report_invalid',development:{state:'passed',role:'verify',rounds:1,passed:2,total:2,skipped:0}},
  ])})
  const view=await renderPanel(<TaskFlowOverview api={api} onOpenTask={vi.fn()} reloadVersion={0} tasks={[task]} refreshing={false} failed={false} hasMore={false}/>)
  try{expect(view.findAll('[data-flow-edge]')).toHaveLength(1);expect(view.text()).toContain('检查 2/2 通过');expect(view.text()).toContain('收口未完成');expect(view.findAll('[data-flow-node][data-tone="blocked"]')).toHaveLength(1)}finally{view.unmount()}
})

it('shows the pinned workflow and folds only a true long chain, retaining the active node', async () => {
 const api=createResourcesApi(createApiClient('http://localhost',createFakeService(()=>{throw new Error('unexpected detail read')}).fetcher))
 const steps=Array.from({length:16},(_,i)=>step('r-long','n'+i,'步骤 '+i,i===7?'started':i<7?'done':'waiting_dependencies',i?['n'+(i-1)]:[]))
 const task=taskSummary({task_id:'long',title:'长流程',current_run_id:'r-long',lane:'running',current_run_status:'running',flow:{...flow('r-long',steps),workflow_id:'wf-fixed',workflow_version:'2',workflow_name:'固定工作流',started_at:now}})
 const view=await renderPanel(<TaskFlowOverview api={api} onOpenTask={vi.fn()} reloadVersion={0} tasks={[task]} refreshing={false} failed={false} hasMore={false}/> )
 try{
  expect(view.container.querySelector('[aria-label="固定流程 固定工作流 v2"]')).not.toBeNull();expect(view.text()).not.toContain('固定工作流');expect(view.text()).toContain('v2');expect(view.findAll('[data-flow-node]')).toHaveLength(6);expect(view.text()).toContain('省略');expect(view.findAll('[data-flow-node="r-long-n7"]')).toHaveLength(1)
  await view.click(view.findAll('button').find(b=>b.textContent?.includes('展开全部 16 个节点'))!)
  expect(view.findAll('[data-flow-node]')).toHaveLength(16);expect(view.findAll('[data-flow-edge]')).toHaveLength(15)
 }finally{view.unmount()}
})

it('compact summary hides technical IDs and duplicate terminal text until expanded; node facts stay visible',async()=>{
 const api=createResourcesApi(createApiClient('http://localhost',createFakeService(()=>{throw new Error('unexpected read')}).fetcher))
 const task=taskSummary({task_id:'private-task-id',title:'并行研发任务',current_run_id:'private-run-id',lane:'finished',status:'succeeded',delivery_acceptance:'passed',flow:{...flow('private-run-id',[{...step('private-run-id','v','验证','done'),development:{state:'passed',role:'verify',rounds:0,passed:2,total:2,skipped:0}}]),workflow_id:'technical-workflow-id',workflow_name:'固定研发流程',workflow_version:'1',started_at:now}})
 const view=await renderPanel(<TaskFlowOverview api={api} onOpenTask={vi.fn()} reloadVersion={0} tasks={[task]} refreshing={false} failed={false} hasMore={false}/> )
 try{expect(view.container.querySelector('[aria-label="固定流程 固定研发流程 v1"]')).not.toBeNull();expect(view.text()).not.toContain('固定研发流程');expect(view.text()).toContain('检查 2/2 通过');expect(view.text()).not.toContain('private-task-id');expect(view.text()).not.toContain('private-run-id');expect(view.text()).not.toContain('快照时间');expect(view.text()).not.toContain('technical-workflow-id');expect(view.text().match(/交付已验收/g)).toHaveLength(1)}finally{view.unmount()}
})

it('keeps live work above historical exceptions and labels attention as exception or pending rather than approval count',async()=>{
 const api=createResourcesApi(createApiClient('http://localhost',createFakeService(()=>{throw new Error('unexpected detail read')}).fetcher))
 const view=await renderPanel(<TaskFlowOverview api={api} onOpenTask={vi.fn()} reloadVersion={0} tasks={[b,a]} scopeLabel="当前连接" refreshing={false} failed={false} hasMore={false}/>)
 try{expect(view.findAll('[data-flow-task]')[0]?.getAttribute('data-flow-task')).toBe('a');expect(view.text()).toContain('异常 / 待处理');expect(view.text()).toContain('其他已结束');expect(view.text()).toContain('当前连接')}finally{view.unmount()}
})


// R9 independent audit: run_id is not the task's expansion identity.
it('keeps the real overview expanded on A → B and pins H while current changes B → C',async()=>{
 let current='A'
 const record=(id:string)=>runSummary({task_id:'stable',run_id:id})
 const service=createFakeService(({path,params})=>{
  if(path==='/v1/runs')return {ok:true,data:page([record(current),...(current==='A'?[]:[record('A')]),record('H')])}
  const id=params.get('run_id')!
  if(path==='/v1/runs/get')return {ok:true,data:record(id)}
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({run_id:id,node_run_id:'node-'+id,title:'步骤证据 '+id})])}
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const props={api,onOpenTask:vi.fn(),refreshing:false,failed:false,hasMore:false}
 const make=(version:number)=><TaskFlowOverview {...props} reloadVersion={version} tasks={[taskSummary({task_id:'stable',current_run_id:current,run_count:version+2})]}/>
 const view=await renderPanel(make(0))
 try{
  await view.click(view.container.querySelector('.flow-monitor-detail-link')!);await view.flush()
  const expanded=()=>view.container.querySelector('.flow-monitor-detail-link')?.getAttribute('aria-expanded')
  const selector=()=>view.container.querySelector<HTMLSelectElement>('select[aria-label="选择运行"]')!
  expect(expanded()).toBe('true');expect(view.text()).toContain('步骤证据 A')
  current='B';await view.rerender(make(1));await view.flush()
  expect(expanded()).toBe('true');expect(selector().value).toBe('B');expect(view.text()).toContain('步骤证据 B');expect(view.text()).not.toContain('步骤证据 A')
  await act(async()=>{selector().value='H';selector().dispatchEvent(new Event('change',{bubbles:true}))});await view.flush()
  expect(view.text()).toContain('步骤证据 H')
  const historyReads=service.calls.filter(c=>c.path==='/v1/runs').length
  await view.rerender(make(1));await view.flush();expect(selector().value).toBe('H');expect(service.calls.filter(c=>c.path==='/v1/runs').length).toBe(historyReads)
  current='C';await view.rerender(make(2));await view.flush()
  expect(expanded()).toBe('true');expect(selector().value).toBe('H');expect(view.text()).toContain('步骤证据 H');expect(view.text()).not.toContain('步骤证据 C')
  await view.click(view.findAll('button').find(b=>b.textContent==='跟随当前运行')!);await view.flush()
  expect(selector().value).toBe('C');expect(view.text()).toContain('步骤证据 C')
 }finally{view.unmount()}
})

it('rejects late old-run data while retaining the expanded global row across polling',async()=>{
 const slow=deferred<FakeReply>()
 const service=createFakeService(({path,params})=>{
  if(path==='/v1/runs')return {ok:true,data:page(['A','B'].map(run_id=>runSummary({task_id:'stable',run_id})))}
  const id=params.get('run_id')!
  if(path==='/v1/runs/get')return {ok:true,data:runSummary({task_id:'stable',run_id:id})}
  if(path==='/v1/node-runs'&&id==='A')return slow.promise
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({run_id:id,title:'新运行证据'})])}
  throw Error(path)
 })
 const api=createResourcesApi(createApiClient('http://panel.test',service.fetcher))
 const props={api,onOpenTask:vi.fn(),refreshing:false,failed:false,hasMore:false,keyForTask:(t:ReturnType<typeof taskSummary>)=>JSON.stringify(['ledger',t.task_id])}
 const make=(run:string,version:number)=><TaskFlowOverview {...props} reloadVersion={version} tasks={[taskSummary({task_id:'stable',current_run_id:run,run_count:version+1})]}/>
 const view=await renderPanel(make('A',0))
 try{
  await view.click(view.container.querySelector('.flow-monitor-detail-link')!);await view.flush()
  expect(service.calls.some(c=>c.path==='/v1/node-runs'&&c.params.get('run_id')==='A')).toBe(true)
  await view.rerender(make('B',1));await view.flush();expect(view.text()).toContain('新运行证据')
  await act(async()=>slow.resolve({ok:true,data:page([nodeRunView({run_id:'A',title:'迟到旧证据'})])}));await view.flush()
  expect(view.text()).toContain('新运行证据');expect(view.text()).not.toContain('迟到旧证据');expect(view.container.querySelector('.flow-monitor-detail-link')?.getAttribute('aria-expanded')).toBe('true')
 }finally{view.unmount()}
})

it('global task identity remains ledger-scoped even when task and run IDs collide',async()=>{
 const build=(title:string)=>createResourcesApi(createApiClient('http://panel.test',createFakeService(({path})=>{
  if(path==='/v1/runs')return {ok:true,data:page([runSummary()])}
  if(path==='/v1/runs/get')return {ok:true,data:runSummary()}
  if(path==='/v1/node-runs')return {ok:true,data:page([nodeRunView({title})])}
  throw Error(path)
 }).fetcher))
 const apis=[build('账本 A 证据'),build('账本 B 证据')],a=taskSummary({title:'账本 A'}),b=taskSummary({title:'账本 B'})
 const props={api:apis[0]!,onOpenTask:vi.fn(),refreshing:false,failed:false,hasMore:false,keyForTask:(t:ReturnType<typeof taskSummary>)=>JSON.stringify([t.title,t.task_id]),apiForTask:(t:ReturnType<typeof taskSummary>)=>t.title==='账本 A'?apis[0]!:apis[1]!}
 const view=await renderPanel(<TaskFlowOverview {...props} reloadVersion={0} tasks={[a,b]}/>)
 try{
  await view.click(view.findAll('.flow-monitor-detail-link')[0]!);await view.flush();expect(view.text()).toContain('账本 A 证据');expect(view.text()).not.toContain('账本 B 证据')
  await view.rerender(<TaskFlowOverview {...props} reloadVersion={1} tasks={[b,a]}/>);await view.flush()
  expect(view.text()).toContain('账本 A 证据');expect(view.text()).not.toContain('账本 B 证据')
  await view.click(view.findAll('.flow-monitor-detail-link')[0]!);await view.flush();expect(view.text()).toContain('账本 B 证据');expect(view.text()).not.toContain('账本 A 证据')
 }finally{view.unmount()}
})
