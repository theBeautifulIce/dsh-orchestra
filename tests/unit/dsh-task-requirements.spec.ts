import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { mergeRequirementsContracts } from '../../src/core/task-requirements.ts'
import { createDshCommandHandoff, createDshTaskRequirements, handoffHostContext } from '../../src/executor/dsh-task-requirements.ts'
import { createDshSemanticInterpreter } from '../fixtures/legacy-admission/semantic-interpreter.ts'
import type { FormPreparation } from '../../src/core/explicit-form-intake.ts'
import type { SemanticInput } from '../fixtures/legacy-admission/semantic-admission.ts'

type Options = Parameters<typeof createDshTaskRequirements>[0]
type Parent = NonNullable<ReturnType<Options['parent']>>
const route = { provider: 'fixture', model: 'planner' }
const signal = () => new AbortController().signal

function setup(reply: (request: FormPreparation) => unknown) {
  const parent = { session: { id: 'parent' } } as Parent
  let current: Parent | undefined = parent
  let authorized = true
  const stream = vi.fn(async function* (options: { sessionId?: string; system: string; tools: unknown[]; messages: { content: { text: string }[] }[] }) {
    expect(options.tools).toEqual([])
    expect(options.sessionId).toBeUndefined()
    expect([1,2]).toContain(options.messages.length)
    const input = JSON.parse(options.messages[0]!.content[0]!.text) as FormPreparation
    yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(reply(input)) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const context = { llm: { async prepareCall(config: unknown) { return { config, stream } } },
    agents: { get: () => current } } as unknown as Context
  const model = vi.fn(() => route)
  const read = createDshTaskRequirements({ context, parent: () => current, model,
    isAuthorized: () => authorized })
  return { read, model, stream, context, parent, revoke: () => { authorized = false },
    replace: () => { current = { session: { id: 'next' } } as Parent } }
}
const task = (_input: FormPreparation) => ({ constraints: [], open_conditions: [] })

it('native handoff keeps dates and public sources separate from worker tools, permissions and user citations',async()=>{
  const clock=handoffHostContext(new Date('2026-12-02T17:00:00Z'),'Asia/Shanghai')
  expect(clock).not.toHaveProperty('registered_read_tools')
  expect(clock).toMatchObject({local_date:'2026-12-03',time_zone:'Asia/Shanghai',
    known_public_sources:[{name:'AI HOT',origin:'https://aihot.news'}]})
  expect(handoffHostContext(new Date(clock.observed_at),'America/Los_Angeles').local_date).toBe('2026-12-02')
  const current={message_id:'source',role:'user' as const,text:'从aihot和B站汇总今天的ai热点'}
  let open_conditions:string[]=[]
  const stream=vi.fn(async function* (options:{tools:unknown[];system:string;messages:{content:{text:string}[]}[]}) {
    expect(options.tools).toEqual([])
    for(const field of ['observed_at','time_zone','local_date','https://aihot.news'])expect(options.system).toContain(field)
    for(const forbidden of ['bili_search','private plugin text','remote_send_message','unknown_tool'])expect(options.system).not.toContain(forbidden)
    const request=JSON.parse(options.messages[0]!.content[0]!.text)
    expect(request.current).toEqual(current)
    expect(request).not.toHaveProperty('host_context')
    yield {type:'block-end',block:{type:'text',text:JSON.stringify({proposed_brief:current.text,source_message_ids:['source'],constraints:[],open_conditions})}}
    yield {type:'finish',reason:{kind:'stop'}}
  })
  const llm={async prepareCall(config:unknown){return {config,stream}}} as unknown as Context['llm']
  const handoff=createDshCommandHandoff(llm)!
  const snapshot={protocol:'orc-handoff-v1' as const,current,context:[],omitted:0,nonText:0,plan_only:false,snapshot_sha256:'a'.repeat(64)}
  expect(await handoff(route,snapshot,signal(),()=>{})).toMatchObject({
    kind:'ready',request:{requirements_contract:{sources:[{message_id:'source',text:current.text}]}}})
  const instructions = stream.mock.calls[0]![0].system
  expect(instructions).not.toContain('registered_read_tools')
  expect(instructions).toContain('Do not ask the operator to confirm the assignment again')
  expect(instructions).toContain('Tool availability is verified by the assigned worker')
  expect(instructions).toContain('This grants no additional access')
  expect(instructions).toContain('Preserve unresolved permissions and other genuine blockers in open_conditions')
  open_conditions=['需要有权读取的私有频道']
  expect(await handoff(route,snapshot,signal(),()=>{})).toMatchObject({kind:'clarify',fields:['open_conditions'],
    message:expect.stringContaining(open_conditions[0]!)})
  expect(stream).toHaveBeenCalledTimes(2)
})

it('interprets the original form once, carries cited plan-only restrictions and keeps the form wording', async () => {
  const f = setup(input => ({ ...task(input), constraints: [{ id: 'a', kind: 'chat_only',
    source_message_id: input.current.message_id, quote: '只在会话里交付' }] }))
  const input = { goal: '先生成方案，等我确认再开始', requirements: ['只在会话里交付'] }
  const get = vi.fn(() => { throw new Error('tool discovery unavailable') })
  Object.assign(f.parent, { ctx: { get } })
  const value = await f.read(input, signal())
  expect(get).not.toHaveBeenCalled()
  const instructions = f.stream.mock.calls[0]![0].system
  expect(instructions).toContain('draft requiring explicit confirmation')
  expect(instructions).not.toContain('confirm the assignment again')
  expect(instructions).not.toContain('registered_read_tools')
  expect(value.goal).toBe(input.goal)
  expect(value.requirements).toEqual(input.requirements)
  expect(value.requirements_contract).toMatchObject({ version: 1, start_policy: 'plan_only', constraints: [{ kind: 'chat_only' }],
    sources: [{ text: input.goal + '\n只在会话里交付' }] })
  expect(f.model).toHaveBeenCalledTimes(1)
  expect(f.stream).toHaveBeenCalledTimes(1)
  await expect(f.read(value, signal())).resolves.toEqual(value)
  expect(f.stream).toHaveBeenCalledTimes(1)
})

it('accepts the existing form limit including all twelve separate requirements', async () => {
  const f = setup(task)
  const input = { goal: '核对材料'.repeat(400), requirements: Array.from({ length: 12 }, (_, i) => String(i) + '要求'.repeat(140)) }
  const result = await f.read(input, signal())
  expect(result.goal).toBe(input.goal)
  expect(result.requirements).toEqual(input.requirements)
  expect(result.requirements_contract?.sources[0]?.text.length).toBeGreaterThan(2000)
})

it('a claimed constraint must cite the original form and ambiguity produces no workflow lookup', async () => {
  const f = setup(input => ({ ...task(input), constraints: [{ id: 'a', kind: 'read_only',
    source_message_id: input.current.message_id, quote: 'invented authorization' }] }))
  await expect(f.read({ goal: '整理报告', requirements: [] }, signal())).rejects.toMatchObject({ code: 'PAYLOAD_SCHEMA_INVALID' })
  const held = setup(input => ({ ...task(input), open_conditions: ['暂不规划'] }))
  await expect(held.read({ goal: '先别启动这项任务', requirements: [] }, signal())).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' })
})

it('rejects two consecutive bad interpretations without looking up a workflow or trying a third model call', async () => {
  let attempts = 0
  const f = setup(input => {
    attempts++
    return { ...task(input),
      constraints: [{ id: 'x', kind: 'read_only', source_message_id: input.current.message_id, quote: attempts === 1 ? '不存在的授权' : '另一个不存在的授权' }],
      workflow: { name: '月报', quote: '用月报流程', source_message_id: input.current.message_id },
    }
  })
  await expect(f.read({ goal: '用月报流程整理报告', requirements: [] }, signal()))
    .rejects.toMatchObject({ code: 'PAYLOAD_SCHEMA_INVALID' })
  expect(f.stream).toHaveBeenCalledTimes(2)
  expect(f.model).toHaveBeenCalledOnce()
})

it('R12r never converts a textual reference to a fixed selection; preserves the explicit typed fields', async () => {
  const f = setup(input => ({ ...task(input), workflow: { name: '月报', quote: '用月报流程', source_message_id: input.current.message_id } }))
  const automatic = await f.read({ goal: '用月报流程整理数据', requirements: [] }, signal())
  expect(automatic.workflow_id).toBeUndefined()
  expect(automatic.workflow_version).toBeUndefined()
  expect(automatic.requirements_contract).toMatchObject({start_policy:'plan_only',workflow_references:[{name:'月报',quote:'用月报流程'}]})
  const selected = await f.read({ goal: '用月报流程整理数据', requirements: [], workflow_id: 'wf-report', workflow_version: '2' }, signal())
  expect(selected).toMatchObject({ workflow_id: 'wf-report', workflow_version: '2' })
  const version = setup(input => ({ ...task(input), workflow: { name: '月报', version: '3', quote: '月报第3版', source_message_id: input.current.message_id } }))
  const conflicting = await version.read({ goal: '使用月报第3版整理数据', requirements: [], workflow_id: 'wf-report', workflow_version: '2' }, signal())
  expect(conflicting).toMatchObject({workflow_id:'wf-report',workflow_version:'2',requirements_contract:{start_policy:'plan_only',workflow_references:[{name:'月报',version:'3'}]}})
})

it('checks the trusted workspace and parent around the completion and has no regexp fallback', async () => {
  const f = setup(task)
  f.revoke()
  await expect(f.read({ goal: '生成报告', requirements: [] }, signal())).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(f.stream).not.toHaveBeenCalled()
  const changed = setup(input => { changed.replace(); return task(input) })
  await expect(changed.read({ goal: '生成报告', requirements: [] }, signal())).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
  const missing = createDshTaskRequirements({ context: { llm: {} } as Context,
    parent: () => undefined, model: route })
  await expect(missing({ goal: '生成报告', requirements: [] }, signal())).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
})

it('restores a one-character source id after shortening it on the model wire', async () => {
  let wireId = ''
  const stream = vi.fn(async function* ({ messages }: { messages: { content: { text: string }[] }[] }) {
    const input = JSON.parse(messages[0]!.content[0]!.text) as SemanticInput
    wireId = input.current.message_id
    yield { type: 'block-end', block: { type: 'text', text: JSON.stringify({ kind: 'task', relation: 'new',
      timing: 'immediate', quote: '按原样交付结果', constraints: [{ id: 'keep', kind: 'chat_only',
        source_message_id: wireId, quote: '只在会话里交付' }], missing: [] }) } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const llm = { async prepareCall(config: unknown) { return { config, stream } } } as unknown as Context['llm']
  const interpret = createDshSemanticInterpreter(llm)!
  const input: SemanticInput = { current: { message_id: 'x', text: '按原样交付结果，只在会话里交付' }, explicit: true }
  const result = await interpret(route, input, signal(), () => {}) as { constraints: { source_message_id: string }[] }
  expect(wireId).toBe('m1')
  expect(result.constraints[0]!.source_message_id).toBe('x')
  expect(stream).toHaveBeenCalledOnce()
})

it('uses exactly one correction for a non-contiguous quote', async () => {
  let attempts = 0
  const f = setup(input => {
    attempts++
    const bad = { source_message_id: input.current.message_id, quote: '不得联网且只在会话交付' }
    const citation = attempts === 1 ? bad : { source_message_id: input.current.message_id, quote: '不得联网' }
    return { ...task(input), constraints: [{ id: 'offline', kind: 'no_network', ...citation }] }
  })
  const result = await f.read({ goal: '整理材料，不得联网，且只在会话交付', requirements: [] }, signal())
  expect(result.requirements_contract?.constraints).toMatchObject([{ kind: 'no_network', quote: '不得联网' }])
  expect(f.stream).toHaveBeenCalledTimes(2)
})

it('accepts a genuine clarification without spending the single correction attempt', async () => {
  const f = setup(() => ({ constraints: [], open_conditions: ['请补充结果要求'] }))
  await expect(f.read({ goal: '整理资料', requirements: [] }, signal())).rejects.toMatchObject({
    code: 'CONFIRMATION_REQUIRED', details: { reason: 'handoff_open_conditions' },
  })
  expect(f.stream).toHaveBeenCalledOnce()
})

const originalForm = { goal: '红苹果 2 个、黄梨 1 个、蓝铅笔 3 支。只生成计划。', requirements: [],
  requirements_contract: { version: 1 as const, start_policy: 'plan_only' as const,
    sources: [{message_id:'old-form',text:'不联网，不读写工作区文件。'}],
    constraints: [{id:'c1',kind:'no_network' as const,source_message_id:'old-form',quote:'不联网'},
      {id:'c2',kind:'no_workspace_read' as const,source_message_id:'old-form',quote:'不读写工作区文件'},
      {id:'c3',kind:'no_workspace_files' as const,source_message_id:'old-form',quote:'不读写工作区文件'}] },
  workflow_id:'wf-report',workflow_version:'2' }
const revisionForm={goal:'请在原有计划基础上补充“虚构示例（非实测）”。不调用外部工具或服务。只生成新的待确认计划草稿。',requirements:[],
  revises:{plan_id:'01900000-0000-7000-8000-000000000001',content_hash:'a'.repeat(64)}}
it('uses the explicit revision protocol and exact current citations; service merges old restrictions',async()=>{
  const f=setup(input=>{
    expect(input).toMatchObject({previous:{goal:originalForm.goal,start_policy:'plan_only',workflow_version:'2',constraints:originalForm.requirements_contract.constraints}})
    return {constraints:[{id:'new',kind:'no_external_tools',source_message_id:input.current.message_id,quote:'不调用外部工具或服务'}],open_conditions:[]}
  })
  const edited=await f.read(revisionForm,signal(),originalForm)
  expect(edited.goal).toBe(revisionForm.goal)
  expect(edited.revises).toEqual(revisionForm.revises)
  const merged=mergeRequirementsContracts(originalForm.requirements_contract,edited.requirements_contract!)
  expect(merged.start_policy).toBe('plan_only')
  expect(merged.constraints.map(c=>c.kind)).toEqual(['no_network','no_workspace_read','no_workspace_files','no_external_tools'])
  expect(merged.sources.map(s=>s.text)).toEqual([originalForm.requirements_contract.sources[0]!.text,revisionForm.goal])
  expect(f.stream).toHaveBeenCalledOnce()
})
it.each(['old source','invented quote','legacy relation','new grant'])('rejects revision %s without workflow lookup or changing the original contract',async(defect)=>{
  const f=setup(input=>({constraints:[{id:'new',kind:'no_external_tools',source_message_id:defect==='old source'?'old-form':input.current.message_id,quote:defect==='invented quote'?'不存在':'不调用外部工具或服务'}],open_conditions:[],
    ...(defect==='legacy relation'?{relation:'continue'}:defect==='new grant'?{permissions:['all']}: {})}))
  const before=structuredClone(originalForm)
  await expect(f.read(revisionForm,signal(),originalForm)).rejects.toMatchObject({code:'PAYLOAD_SCHEMA_INVALID'})
  expect(originalForm).toEqual(before)
})
it('R12r leaves revision selection to the host; retains cited references in the merged review contract',async()=>{
  const f=setup(input=>({constraints:[],open_conditions:[],workflow:{name:'月报',source_message_id:input.current.message_id,quote:'继续用月报流程'}}))
  const edited=await f.read({...revisionForm,goal:'继续用月报流程，仅修订标题。'},signal(),originalForm)
  expect(edited.workflow_id).toBeUndefined()
  expect(edited.workflow_version).toBeUndefined()
  const merged=mergeRequirementsContracts(originalForm.requirements_contract,edited.requirements_contract!)
  expect(merged).toMatchObject({start_policy:'plan_only',workflow_references:[{name:'月报',quote:'继续用月报流程'}]})
  expect(mergeRequirementsContracts(merged,edited.requirements_contract!).workflow_references).toEqual(merged.workflow_references)
})


it('rejects an unknown source without spending a correction on invented provenance', async()=>{
  const f=setup(()=>({constraints:[{id:'c',kind:'no_network',source_message_id:'unknown',quote:'不得联网'}],open_conditions:[]}))
  await expect(f.read({goal:'整理资料，不得联网',requirements:[]},signal())).rejects.toMatchObject({code:'PAYLOAD_SCHEMA_INVALID'})
  expect(f.stream).toHaveBeenCalledOnce()
})
it.each(['new','revise','migrate_legacy'])('rejects legacy classifier reply in %s preparation',async(mode)=>{
  const f=setup(()=>({kind:'task',relation:'new',timing:'immediate',constraints:[],open_conditions:[]}))
  const legacy={goal:'保留原文件，不得联网',requirements:[],workflow_id:'wf-report',workflow_version:'2'}
  const input=mode==='new'?{goal:'整理资料',requirements:[]}:revisionForm
  const previous=mode==='new'?undefined:mode==='revise'?originalForm:legacy
  await expect(f.read(input,signal(),previous)).rejects.toMatchObject({code:'PAYLOAD_SCHEMA_INVALID'})
})
it('migrates an untyped historical form using both exact sources, never starts immediately',async()=>{
  const legacy={goal:'保留原文件，不得联网',requirements:[{id:'R1',text:'不读写工作区文件'}],workflow_id:'wf-report',workflow_version:'2'}
  const f=setup(input=>{
    expect(input.mode).toBe('migrate_legacy')
    const original=input.previous!.legacy_source!
    expect(original.text).toBe(legacy.goal+'\n'+legacy.requirements[0]!.text)
    return {constraints:[{id:'old',kind:'no_network',source_message_id:original.message_id,quote:'不得联网'},{id:'oldfiles',kind:'no_workspace_files',source_message_id:original.message_id,quote:'不读写工作区文件'}],open_conditions:[]}
  })
  const result=await f.read(revisionForm,signal(),legacy)
  expect(result.requirements_contract).toMatchObject({start_policy:'plan_only',sources:[{text:legacy.goal+'\n'+legacy.requirements[0]!.text},{text:revisionForm.goal}],constraints:[{kind:'no_network'},{kind:'no_workspace_files'}]})
  expect(result.revises).toEqual(revisionForm.revises)
})
