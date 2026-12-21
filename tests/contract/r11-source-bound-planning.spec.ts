import { readRunTrace } from '../../src/service/queries/run-trace.ts'
import { createModelEscalationHost } from '../../src/service/model-escalation.ts'
import { resolveModelAssignment } from '../../src/executor/run-node.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { applySteps, loadSteps, defaultMigrationsDir } from '../../src/infra/db/migrate.ts'
import { localProfileAuthority, localProfileLedgerName, claimLocalProfileLedgerStartup } from '../../src/service/local-profile-authority.ts'
import { ledgerIdentity, deriveLedgerSecret } from '../../src/service/local-task-ownership.ts'
import { registerLocalExecutionSource } from '../../src/service/local-task-authority.ts'
import { createTriggerDispatchPump } from '../../src/service/task-trigger-dispatch.ts'
import { createWorkflow, publishDraft } from '../../src/service/commands/workflows.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { ToolRegistry } from '../../src/executor/tools.ts'
import { createTaskPlanningHost, resolveApprovedPlanNodeSpecs, evaluateTaskPlanQuality, type TaskPlanningOptions } from '../../src/service/task-planning.ts'
import type { WorkflowDoc } from '../../src/core/workflow-doc.ts'
import { requirementsContractSchema } from '../../src/core/task-requirements.ts'
import { nativeHandoffMaterials,readHandoffMaterials } from '../../src/core/handoff-materials.ts'
import { sha256Hex } from '../../src/core/canonical.ts'
import { materialGrant,readMaterial } from '../../src/service/plan-materials.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { executionFeedbackContext } from '../../src/service/rework-execution.ts'
import { createNodeRun } from '../../src/service/commands/nodes.ts'
import { transitionNode } from '../../src/service/commands/node-state.ts'
import { acquireNodeRunInTx } from '../../src/service/commands/runtime.ts'
import { acquireLease, releaseLease, loadNodeRun } from '../../src/service/commands/lease.ts'
import { appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { closeRun } from '../../src/service/commands/run-close.ts'
import { applyReport } from '../../src/service/commands/apply-report.ts'
import { registerRunArtifactInTx } from '../../src/service/artifact-store.ts'
import { recordArtifactPublication } from '../../src/service/artifact-completion.ts'
import { readBoundText, textTarget } from '../../src/service/text-result.ts'
import { readApprovedTaskPlanForRun } from '../../src/service/task-planning.ts'
import { controlTask, type TaskControlInput } from '../../src/service/commands/task-control.ts'
import { withLocalProfileOperation } from '../../src/service/local-profile-operations.ts'
import { ScriptedClock } from '../../src/core/clock.ts'
import { mutateRole, roleEditScope } from '../../src/service/fixed-roles.ts'

const now='2026-11-28T00:00:00.000Z', actor='local-dsh:operator'
const text='计算 10000−7600，只在聊天中交付结果。'
const contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text}],constraints:[]})
const input={goal:'计算余额',requirements:[],workflow_id:'review',workflow_version:'1',requirements_contract:contract}
const ir={title:'余额核验',workflow_id:'review',workflow_version:'1',steps:[{node_id:'calc',source_fragment_ids:['s1.1'],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'}],deliverables:[{title:'计算结果',node_id:'calc',goal_ids:['goal'],acceptance:{kind:'chat/text_result'}}],open_conditions:[]}
async function fixture(propose:TaskPlanningOptions['propose'], run:(f:FixtureContext)=>Promise<void>, definition?:WorkflowDoc, embeddedRoleSkills?:TaskPlanningOptions['embeddedRoleSkills']){
  const dir=mkdtempSync(join(tmpdir(),'orch-source-bound-'))
  const authority=localProfileAuthority(join(dir,'profile'),actor), secret=deriveLedgerSecret('a'.repeat(64),authority.identity), file=join(dir,localProfileLedgerName(authority))
  try {
    bumpEpoch(file,tx=>claimLocalProfileLedgerStartup(tx,authority,secret))
    const db=openDb(file)
    try {
      applySteps(db,loadSteps(defaultMigrationsDir()))
      const origin={workspaceId:'w',workspacePath:dir,sessionId:'s',identity:ledgerIdentity({id:'w',path:dir},'s',actor)}
      const registry=new ToolRegistry(), catalog=new WorkflowCatalog('S6',db,()=>true,registry)
      const published=withTx(db,tx=>{
        registerLocalExecutionSource(tx,origin)
        createWorkflow(tx,{workflowId:'review',name:'核验',actor,now,localSourceScope:origin.identity,definition:definition??{name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},{node_id:'calc',type:'agent',title:'计算',position:{x:100,y:0},config:{side_effect_policy:'pure'}}],edges:[{from:'start',to:'calc'}]}})
        return publishDraft(tx,{workflowId:'review',revision:1,baseVersion:0,note:'固定版本',actor,now,localSourceScope:origin.identity},{registeredNodeTypes:new Set(['agent','approval']),publishedVersions:()=>false})
      })
      catalog.adopt(published.definition,published.definition_hash)
      const host=createTaskPlanningHost(db,catalog,registry,{propose,localSourceScope:()=>origin.identity,timeoutMs:30000,embeddedRoleSkills})
      await run({host,db,catalog,registry,sourceScope:origin.identity,secret})
    } finally {db.raw.close()}
  } finally {rmSync(dir,{recursive:true,force:true})}
}
it('profile planner compiles real source references into approved execution specs and rejects a stale hash',async()=>{
  let calls=0
  await fixture(async offered=>{
    expect(offered.source_fragments).toEqual([{id:'s1.1',text}])
    calls++
    if(calls===1)return {...ir,steps:[{...ir.steps[0],source_fragment_ids:['invalid']}]}
    expect(offered.planner_correction?.fields).toContain('steps.source_fragment_ids')
    return ir
  },async({host,db,catalog,registry})=>{
    const {view}=await host.propose(input,actor,now)
    expect(calls).toBe(2);expect(view.quality.ready).toBe(true)
    expect(view.proposal.steps[0]?.description).toBe(text)
    expect(()=>host.confirm({plan_id:view.plan_id,content_hash:'0'.repeat(64),confirmed:true},actor,now)).toThrow()
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const specs=resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})
    expect(specs?.calc?.input).toMatchObject({step:text,task_goal:text,source_bound_execution:true,source_fragment_ids:['s1.1']})
    expect(host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now).replayed).toBe(true)
  })
})
it('profile plan with a real open condition persists as blocked and never starts',async()=>{
  await fixture(async()=>({...ir,open_conditions:[{description:'缺少独立条件',required_resolution:'提供材料',node_id:'calc'}]}),async({host,db})=>{
    const {view}=await host.propose(input,actor,now);expect(view.quality.ready).toBe(false)
    expect(()=>host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)).toThrow()
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
  })
})
it.each([true, false])('流程授权和执行会话校验相同的固定命令，步骤显式选用命令 %s', async (selected) => {
  const workflowId = 'review-fixed-command'
  const command = 'read_registered_sample'
  const localRole = uuidv7(), remoteRole = uuidv7(), capableRole = uuidv7()
  let calls = 0
  await fixture(async offered => {
    expect(offered.fixed_roles).toMatchObject([{ role_id: capableRole, version: 1, tools: [command] }])
    expect(offered.workflows[0]?.nodes[0]).toMatchObject({ id:'calc', allowsIndependentRole:false, toolAllow:[command] })
    calls++
    if (calls === 2) {
      expect(offered.planner_correction?.fields).toEqual(['fixed_role_id', 'fixed_role_version'])
    }
    return {
      ...ir, workflow_id: workflowId,
      steps: [{ ...ir.steps[0], tools: selected ? [command] : [], ...((calls===1 || !selected) && {
        fixed_role_id: calls===1 ? localRole : capableRole, fixed_role_version: 1, fixed_role_reason: '熟悉余额核验',
      }) }],
    }
  }, async ({ host, db, catalog, registry, sourceScope }) => {
    registry.register({ name:command, capability:'read_only', command:{ bin:process.execPath, args:[] } })
    const published = withTx(db, tx => {
      for (const [id, endpoint] of [[localRole, 'local'], [remoteRole, 'independent'], [capableRole, 'local']] as const) {
        mutateRole(tx, { action:'save', role_id:id, base:0,
          definition:{ ...defaultRole, name:endpoint, brief:'熟悉余额核验', endpoint, tools:id===localRole?[]:[command] },
        }, new Set(), new Set([sourceScope]))
      }
      createWorkflow(tx, { workflowId, name:'登记数据核验', actor, now, localSourceScope:sourceScope, definition:{
        name:'登记数据核验',
        nodes:[
          {node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
          {node_id:'calc',type:'agent',title:'计算',position:{x:100,y:0},config:{side_effect_policy:'compensable',tools:{allow:[command]}}},
        ],
        edges:[{from:'start',to:'calc'}],
      } })
      return publishDraft(tx, { workflowId, revision:1, baseVersion:0, note:'固定版本', actor, now, localSourceScope:sourceScope },
        { registeredNodeTypes:new Set(['agent']), publishedVersions:()=>false })
    })
    catalog.adopt(published.definition,published.definition_hash)
    const { view } = await host.propose({ ...input, workflow_id:workflowId }, actor, now)
    expect(calls).toBe(2)
    expect(view.quality.ready).toBe(true)
    if (selected) expect(view.proposal.steps[0]).not.toHaveProperty('role_binding')
    else expect(view.proposal.steps[0]?.role_binding?.role_id).toBe(capableRole)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:workflowId,workflow_version:'1'})?.calc?.tools)
      .toEqual(selected ? [expect.objectContaining({command})] : [])
  })
})
it('同一句双来源交办可纠正并行职责，确认后两个来源和汇总依赖各自可复核',async()=>{
  const goal='从aihot和B站汇总今天的ai热点'
  const definition:WorkflowDoc={name:'核验',
    nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
      ...['collect_a','collect_b','merge'].map((node_id,i)=>({
        node_id,type:'agent' as const,title:node_id,position:{x:100+i*100,y:0},config:{side_effect_policy:'pure' as const},
      }))],
    edges:[{from:'start',to:'collect_a'},{from:'start',to:'collect_b'},{from:'collect_a',to:'merge'},{from:'collect_b',to:'merge'}]}
  let calls=0
  await fixture(async offered=>{
    calls++
    expect(offered.source_fragments).toEqual([{id:'s1.1',text:goal}])
    expect(offered.source_spans).toEqual([])
    if(calls===2)expect(offered.planner_correction).toEqual({fields:['steps.source_fragment_ids'],reason:'plan_source_scope_overlap',conflicting_nodes:['collect_a','collect_b']})
    const steps=['collect_a','collect_b','merge'].map((node_id,i)=>({...ir.steps[0],node_id,
      ...(i<2&&calls===2?{source_fragment_ids:[],source_quotes:[{fragment_id:'s1.1',quote:i===0?'aihot':'B站'}]}:{source_fragment_ids:['s1.1']})}))
    return {...ir,steps,deliverables:steps.map(({node_id})=>({...ir.deliverables[0],node_id}))}
  },async({host,db,catalog,registry})=>{
    const sources=[{message_id:'m',text:goal}]
    const {view}=await host.propose({...input,goal,requirements_contract:{...contract,sources}},actor,now)
    expect(calls).toBe(2)
    expect(view.quality.ready).toBe(true)
    expect(view.proposal.steps.map(s=>s.description)).toEqual(['aihot','B站',goal])
    expect(view.proposal.steps[0]).not.toHaveProperty('source_quotes')
    expect(()=>host.confirm({plan_id:view.plan_id,content_hash:'0'.repeat(64),confirmed:true},actor,now)).toThrow()
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const specs=resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})
    expect(specs?.collect_a?.input).toMatchObject({step:'aihot',task_goal:goal})
    expect(specs?.collect_b?.input).toMatchObject({step:'B站',task_goal:goal})
    expect(view.proposal.steps[2]?.depends_on.toSorted()).toEqual(['collect_a','collect_b'])
    expect(host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now).replayed).toBe(true)
  },definition)
})

it('审批前已隐藏的子片段不能由模型猜出一段引文',async()=>{
  const goal='材料：机密样本。先批准再执行。比较北岸项目和南岸项目，汇总发现。'
  const gated=requirementsContractSchema.parse({version:1,start_policy:'immediate',sources:[{message_id:'m',text:goal}],constraints:[
    {id:'c1',kind:'approval_before',scope:'steps',reviewer:{kind:'operator'},source_message_id:'m',quote:'先批准再执行。',action:'执行'}]})
  let attempts=0
  await fixture(async offered=>{
    attempts++
    const parent=offered.source_spans!.find(s=>s.text.includes('北岸项目'))!
    return {...ir,steps:[{...ir.steps[0],source_fragment_ids:[],source_quotes:[{fragment_id:parent.id,quote:'北岸项目'}]}]}
  },async({host,db})=>{
    await expect(host.propose({...input,goal,requirements_contract:gated},actor,now)).rejects.toMatchObject({
      code:'WORKFLOW_DEFINITION_INVALID',details:{fields:['steps.source_quotes'],reason:'plan_source_quote_invalid'}})
    expect(attempts).toBe(2)
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
  })
})
it('planner with malformed reported conditions gets no correction that might erase the condition',async()=>{
  let calls=0
  await fixture(async()=>{calls++;return {...ir,open_conditions:[{description:'缺少材料'}]}},async({host,db})=>{
    await expect(host.propose(input,actor,now)).rejects.toMatchObject({code:'WORKFLOW_DEFINITION_INVALID'})
    expect(calls).toBe(1);expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
  })
})

describe('R12i profile compilation',()=>{
  const raw='设置名为「预算审核」的审批。只有我批准后才能计算。A 计算 25×16。B 计算 48×12。汇总两个结果。'
  const req=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text:raw}],constraints:[{id:'c1',kind:'approval_before',scope:'steps',gate_name:'预算审核',action:'计算',reviewer:{kind:'operator'},source_message_id:'m',quote:'只有我批准后才能计算'}]})
  const ids=['a','b','report']
  const definition:WorkflowDoc={name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},{node_id:'gate',type:'approval',title:'预算审核',position:{x:100,y:0},config:{prompt:'预算审核',on_timeout:'fail'}},...ids.map((node_id,i)=>({node_id,type:'agent',title:node_id,position:{x:200+i*100,y:0},config:{side_effect_policy:'pure'}}))],edges:[{from:'start',to:'gate'},{from:'gate',to:'a'},{from:'gate',to:'b'},{from:'a',to:'report'},{from:'b',to:'report'}]}
  // Each independent contract gets its own real ledger and the unchanged test
  // deadline; setup for three ledgers must not share one 5-second test budget.
  it('rejects independent steps that reuse the same source fragment',async()=>{
    await fixture(async()=>({...ir,steps:['gate',...ids].map(node_id=>({node_id,source_fragment_ids:node_id==='gate'?[]:['s1.3'],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'})),deliverables:ids.map(node_id=>({node_id,title:node_id,goal_ids:['goal'],acceptance:{kind:'chat/text_result'}})),constraint_bindings:[{constraint_id:'c1',approval_node_id:'gate',protected_node_ids:ids}]}),async({host,db})=>{
    await expect(host.propose({...input,requirements_contract:req},actor,now)).rejects.toMatchObject({code:'WORKFLOW_DEFINITION_INVALID'})
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
    },definition)
  })
  it.each([
    {label:'completes a missing join binding before hashing',seed:['a','b']},
    {label:'rejects an omitted independent branch',seed:['a']},
  ])('$label',async({seed})=>{
    await fixture(async()=>({...ir,steps:['gate',...ids].map(node_id=>({node_id,source_fragment_ids:node_id==='gate'?[]:[`s1.${3+ids.indexOf(node_id)}`],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'})),deliverables:ids.map(node_id=>({node_id,title:node_id,goal_ids:['goal'],acceptance:{kind:'chat/text_result'}})),constraint_bindings:[{constraint_id:'c1',approval_node_id:'gate',protected_node_ids:seed}]}),async({host,db,catalog,registry})=>{
    const {view}=await host.propose({...input,requirements_contract:req},actor,now)
    if(seed.length===2){
      expect(view.proposal.constraint_bindings?.[0]?.protected_node_ids).toEqual(ids)
      expect(view.quality.ready).toBe(true)
      expect(()=>host.confirm({plan_id:view.plan_id,content_hash:'0'.repeat(64),confirmed:true},actor,now)).toThrow()
      const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
      expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})?.report?.input).toMatchObject({source_bound_execution:true,source_fragment_ids:['s1.5']})
    }else{
      expect(view.proposal.constraint_bindings?.[0]?.protected_node_ids).toEqual(seed)
      expect(view.quality.ready).toBe(false)
      expect(()=>host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)).toThrow()
      expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
    }
    },definition)
  })
})


describe('R12l compiler restores an omitted fixed approval control before hashing',()=>{
  const req=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text}],constraints:[]})
  const definition:WorkflowDoc={name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},{node_id:'gate',type:'approval',title:'核对',position:{x:100,y:0},config:{prompt:'核对',on_timeout:'fail'}},{node_id:'calc',type:'agent',title:'计算',position:{x:200,y:0},config:{side_effect_policy:'pure'}}],edges:[{from:'start',to:'gate'},{from:'gate',to:'calc'}]}
  it.each([
    {label:'restores the fixed control when independent conditions are satisfied',conditions:[]},
    {label:'keeps an independent material condition blocked',conditions:[{description:'独立材料缺口',required_resolution:'补齐材料',node_id:'calc'}]},
  ])('$label',async({conditions})=>{
    await fixture(async()=>({...ir,open_conditions:conditions}),async({host,db})=>{
    const {view}=await host.propose({...input,requirements_contract:req},actor,now)
    expect(view.proposal.steps.map(s=>[s.node_id,s.depends_on])).toEqual([['gate',[]],['calc',['gate']]])
    expect(view.proposal.steps[0]?.tools).toEqual([])
    expect(view.quality.ready).toBe(!conditions.length)
    const {engine_contract: _removed, ...unsigned}=view.proposal
    expect(evaluateTaskPlanQuality(view.brief,unsigned,undefined).checks.find(c=>c.check==='risks')?.passed).toBe(false)
    if(conditions.length)expect(()=>host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)).toThrow()
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
    },definition)
  })
})

it('会话原件经过真实profile编译、确认和节点绑定，撤回及过期后不可再读取',async()=>{
  const body='材料核验值,2400\n',bytes=Buffer.from(body)
  const ref=nativeHandoffMaterials({id:'m',role:'user',source:{kind:'user',rpcId:'r'},content:[{type:'file',attachment:{name:'source.csv',bytes:bytes.length,attachmentId:'sha256:'+sha256Hex(bytes)}}]}).refs[0]!
  const signal=new AbortController().signal
  const materials=await readHandoffMaterials([ref],async function*(){yield bytes},signal,()=>{})
  await fixture(async offered=>{
    expect(offered.planning_materials).toMatchObject([{id:ref.id,body,digest:sha256Hex(body)}])
    return {...ir,steps:[{...ir.steps[0],material_refs:[ref.id]}]}
  },async({host,db,catalog,registry,sourceScope})=>{
    const stamp=new Date().toISOString()
    const origin={sourceScope,messageKey:'material-source',requestKey:'material-request',inputHash:'c'.repeat(64),signal,assertCurrent(){},materials}
    const {view}=await host.proposeFromChat(input,actor,stamp,origin)
    expect(view.quality.ready).toBe(true)
    expect(view.proposal.steps[0]).not.toHaveProperty('material_refs')
    expect(view.proposal.engine_contract).toBeDefined()
    const pin=view.brief.materials![0]!
    expect(pin.digest).toBe(sha256Hex(body))
    expect(db.raw.prepare('SELECT count(*) n FROM runs').get()?.n).toBe(0)
    expect(()=>withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),'not-started','calc',pin,Date.now()))).toThrow()
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,stamp)
    const specs=resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})
    expect(specs?.calc?.input).toMatchObject({materials:[{id:pin.id,digest:pin.digest}]})
    expect(withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),launched.run_id,'calc',pin,Date.now()))).toBe(body)
    expect(()=>withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),launched.run_id,'other',pin,Date.now()))).toThrow()
    expect(()=>withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),launched.run_id,'calc',pin,pin.expires_ms))).toThrow()
    host.revokeMaterial({plan_id:view.plan_id,content_hash:view.content_hash,material_id:pin.id},actor)
    expect(()=>withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),launched.run_id,'calc',pin,Date.now()))).toThrow()
  })
})

it('旧手工材料修订仅给规划器元数据，仍只保留原接收节点',async()=>{
  let revisions=0
  const secret='只能交给执行节点的手工原文'
  await fixture(async offered=>{
    if(revisions++){
      expect(JSON.stringify(offered)).not.toContain(secret)
      expect(offered.planning_materials?.[0]?.body).toContain('修订不得扩大授权')
    }
    return ir
  },async({host})=>{
    const {uuidv7}=await import('../../src/core/ids.ts')
    const stamp=new Date().toISOString()
    const {view}=await host.propose(input,actor,stamp)
    const granted=host.grantMaterials({operation_id:uuidv7(),plan_id:view.plan_id,content_hash:view.content_hash,nodes:['calc'],items:[{name:'manual.txt',body:secret}]},actor,stamp)
    const revised=(await host.propose({...input,revises:{plan_id:granted.plan_id,content_hash:granted.content_hash}},actor,stamp)).view
    expect(revised.brief.materials?.[0]?.nodes).toEqual(['calc'])
    expect(revised.brief.materials?.[0]?.digest).toBe(sha256Hex(secret))
    expect(revised.proposal.steps[0]).not.toHaveProperty('material_refs')
    expect(()=>host.confirm({plan_id:granted.plan_id,content_hash:granted.content_hash,confirmed:true},actor,stamp)).toThrow()
  })
})

it('含审批要求的新会话材料只向主脑提供元数据，确认后才绑定节点读取',async()=>{
  const body='审批前不可发送给规划器的原始金额 89765',bytes=Buffer.from(body)
  const ref=nativeHandoffMaterials({id:'m',role:'user',source:{kind:'user',rpcId:'r'},content:[{type:'file',attachment:{name:'source.txt',bytes:bytes.length,attachmentId:'sha256:'+sha256Hex(bytes)}}]}).refs[0]!
  const signal=new AbortController().signal
  const materials=await readHandoffMaterials([ref],async function*(){yield bytes},signal,()=>{})
  const goal='请先让我确认计划，再计算材料中的差额，只在聊天中交付结果。'
  const gated=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text:goal}],constraints:[{
    id:'c1',kind:'approval_before',scope:'task',reviewer:{kind:'operator'},source_message_id:'m',quote:'请先让我确认计划',
  }]})
  await fixture(async offered=>{
    expect(JSON.stringify(offered)).not.toContain(body)
    expect(offered.planning_materials).toMatchObject([{id:ref.id,digest:sha256Hex(body),body:'〔批准后由获准执行步骤读取〕'}])
    return {...ir,steps:[{...ir.steps[0],material_refs:[ref.id]}]}
  },async({host,db,sourceScope})=>{
    const stamp=new Date().toISOString(),origin={sourceScope,messageKey:'gated-source',requestKey:'gated-request',inputHash:'a'.repeat(64),signal,assertCurrent(){},materials}
    const {view}=await host.proposeFromChat({...input,goal,requirements_contract:gated},actor,stamp,origin)
    expect(view.quality.ready).toBe(true)
    expect(db.raw.prepare('SELECT count(*) n FROM runs').get()?.n).toBe(0)
    expect(db.raw.prepare('SELECT body,run_id FROM plan_materials').get()).toMatchObject({body,run_id:null})
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,stamp)
    const pin=view.brief.materials![0]!
    expect(withTx(db,tx=>readMaterial(tx,materialGrant(actor,pin.draft),launched.run_id,'calc',pin,Date.now()))).toBe(body)
  })
})

type FixtureContext = {host:ReturnType<typeof createTaskPlanningHost>;registry:ToolRegistry;db:ReturnType<typeof openDb>;catalog:WorkflowCatalog;sourceScope:string;secret:string}
import { startServer, type NodeCommands, type ServerQueries } from '../../src/service/server.ts'
import { previewRecovery } from '../../src/service/commands/task-restart.ts'
import { withReadTx as restartSnapshot } from '../../src/service/queries/read-tx.ts'
function recoveryFor(f:FixtureContext) {
  const {db,secret,catalog,registry}=f
  const runtime={db,secret,catalog,phase:'S6' as const,clock:new ScriptedClock('restart',{wallClockMs:Date.parse(now)})}
  const recovery={runtime,registryForRun:()=>registry}
  const run=(input:TaskControlInput,by=actor)=>withLocalProfileOperation(db,f.sourceScope,input.operation_id,
    ()=>controlTask(db,input,by,now,recovery))
  return {runtime,recovery,run}
}
function failRemaining(f:FixtureContext,launch:{task_id:string;run_id:string},action:'retry_failed'|'restart'):TaskControlInput {
  const {db,secret}=f
  withTx(db,tx=>{
    for(const {node_run_id} of tx.all<{node_run_id:string}>("SELECT node_run_id FROM node_runs WHERE run_id=? AND status='queued'",[launch.run_id])){
      appendNodeRunEvent(tx,secret,node_run_id,'dispatch.failed',{reason:'upstream failure',error_code:'RESOLUTION_NOT_AVAILABLE'})
      tx.run("UPDATE node_runs SET status='failed' WHERE node_run_id=?",[node_run_id])
    }
    expect(closeRun(tx,secret,launch.run_id,now)).toBe('failed')
  })
  return {task_id:launch.task_id,expected_revision:0,expected_run_id:launch.run_id,expected_archived_at:null,operation_id:uuidv7(),action}
}
it.each([
  ['no_workspace_read','不要读取工作区文件',false],
  ['no_external_tools','不调用外部工具',false],
  ['no_network','不联网',true],
] as const)('技能依赖匹配原文范围 %s，有冲突时由主脑使用默认智能体',async(kind,quote,available)=>{
  const role=uuidv7(),raw=text+quote+'。'
  const requirements_contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',
    sources:[{message_id:'m',text:raw}],constraints:[{id:'c1',kind,source_message_id:'m',quote}]})
  await fixture(async offered=>{
    expect(offered.fixed_roles?.map(r=>r.role_id)??[]).toEqual(available?[role]:[])
    return available ? {...ir,steps:[{...ir.steps[0],fixed_role_id:role,fixed_role_version:1,fixed_role_reason:'可核算余额'}]} : ir
  },async({host,db,sourceScope,catalog,registry})=>{
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id:role,base:0,
      definition:{...defaultRole,name:'核算员',brief:'计算余额',skills:['calculator']}},new Set(),new Set([sourceScope])))
    const {view}=await host.propose({...input,requirements_contract},actor,now)
    expect(!!view.proposal.steps[0]?.role_binding).toBe(available)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})?.calc).toBeDefined()
  })
})

it('内嵌技能按原项目核验，确认和恢复不会沿用已撤销的读取权限',async()=>{
  const role=uuidv7(),quote='不要读取工作区文件'
  const requirements_contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',
    sources:[{message_id:'m',text:text+quote+'。'}],constraints:[{id:'c1',kind:'no_workspace_read',source_message_id:'m',quote}]})
  let available=true
  const projects=new Set<string>()
  const embeddedRoleSkills=(project:string)=>{projects.add(project);return available?['calculator']:[]}
  await fixture(async offered=>{
    expect(offered.fixed_roles?.map(r=>r.role_id)).toEqual([role])
    return {...ir,steps:[{...ir.steps[0],fixed_role_id:role,fixed_role_version:1,fixed_role_reason:'使用项目核算规则'}]}
  },async f=>{
    const {db,host,catalog,registry,sourceScope}=f
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id:role,base:0,
      definition:{...defaultRole,name:'核算员',brief:'计算余额',skills:['calculator']}},new Set(),new Set([sourceScope])))
    const {view}=await host.propose({...input,requirements_contract},actor,now)
    const confirm=()=>host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    available=false
    expect(confirm).toThrow(/角色无法执行/)
    available=true
    const launched=confirm()
    const specs=()=>resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})
    expect(specs()?.calc).toBeDefined()
    available=false
    // Resolving a run is independent of the live authorization of an individual step.
    expect(specs()?.calc).toBeDefined()
    const request=failRemaining(f,launched,'restart')
    const recovery={...recoveryFor(f).recovery,embeddedRoleSkills}
    const preview=()=>restartSnapshot(db,({tx})=>previewRecovery(tx,recovery,
      {task_id:launched.task_id,run_id:launched.run_id,action:'restart',revision:0},actor,sourceScope,now))
    expect(preview).toThrow(/角色无法执行/)
    available=true
    expect(preview().allowed).toBe(true)
    available=false
    expect(()=>withLocalProfileOperation(db,sourceScope,request.operation_id,
      ()=>controlTask(db,request,actor,now,recovery))).toThrow(/角色无法执行/)
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:1})
    expect([...projects]).toEqual([view.proposal.steps[0]?.role_binding?.project])
  },undefined,embeddedRoleSkills)
})

it('完成角色步骤后撤权不阻挡使用默认智能体的后继步骤',async()=>{
  const role=uuidv7(),quote='不得读取工作区文件',raw='核算剩余的金额。根据结果写总结。'+quote+'。'
  const requirements_contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',
    sources:[{message_id:'m',text:raw}],constraints:[{id:'c1',kind:'no_workspace_read',source_message_id:'m',quote}]})
  const ids=['calc','finish']
  const definition:WorkflowDoc={name:'核验',
    nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
      ...ids.map((node_id,i)=>({node_id,type:'agent' as const,title:node_id,position:{x:100+i*100,y:0},config:{side_effect_policy:'pure' as const}}))],
    edges:[{from:'start',to:'calc'},{from:'calc',to:'finish'}]}
  const steps=ids.map((node_id,i)=>({...ir.steps[0],node_id,source_fragment_ids:['s1.'+(i+1)],
    ...(i===0 && {fixed_role_id:role,fixed_role_version:1,fixed_role_reason:'使用项目核算规范'})}))
  let available=true
  await fixture(async()=>({...ir,steps,deliverables:ids.map(node_id=>({...ir.deliverables[0],node_id}))}),async f=>{
    const {db,host,catalog,registry,sourceScope,secret}=f
    const {runtime}=recoveryFor(f)
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id:role,base:0,
      definition:{...defaultRole,name:'核算员',brief:'计算余额',skills:['calculator']}},new Set(),new Set([sourceScope])))
    const {view}=await host.propose({...input,requirements_contract},actor,now)
    const launch=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    withTx(db,tx=>{
      const nodeRunId=tx.get<{node_run_id:string}>("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id='calc'",[launch.run_id])!.node_run_id
      const lease=acquireNodeRunInTx(tx,runtime,{nodeRunId,ownerEpoch:db.epoch,leaseTtlMs:30000,now})
      const row=loadNodeRun(tx,nodeRunId)
      const args={nodeRunId,attempt:1,now,reason:'test'}
      transitionNode(tx,secret,{...args,from:'dispatched',to:'started',revision:row.revision})
      const target=textTarget(view.plan_id,view.content_hash,0,row)
      const file=registerRunArtifactInTx(tx,{...target,runId:launch.run_id,nodeRunId,bytes:Buffer.from('核算余额为 2400')},now)
      recordArtifactPublication(tx,secret,row,row,target.fileName,file)
      transitionNode(tx,secret,{...args,from:'started',to:'verifying',revision:loadNodeRun(tx,nodeRunId).revision,verifyAnchor:runtime.clock.sample()})
      expect(applyReport(tx,secret,{nodeRunId,attempt:1,generation:lease.action_generation,expectedStatus:'verifying',now,
        report:{report_id:uuidv7(),node_run_id:nodeRunId,attempt:1,status:'done',output:{completion:{outcome:'completed'},
          delivery:{status:'完成',summary:'已算出余额',results:[{text:'剩余 2400',evidence:file.artifact_id}]}}}},catalog,true)).toMatchObject({accepted:true})
      releaseLease(tx,{nodeRunId,now})
    })
    available=false
    const dispatched:string[]=[],errors:unknown[]=[]
    const pump=createTriggerDispatchPump(db,undefined,async(run,specs)=>{
      const ready=db.raw.prepare("SELECT node_id FROM node_runs WHERE run_id=? AND status='queued'").all(run.run_id)
      for(const item of ready)if(specs[String(item.node_id)])dispatched.push(String(item.node_id))
    },err=>errors.push(err),run=>resolveApprovedPlanNodeSpecs(db,catalog,registry,run),{secret,now:()=>now})
    try{
      pump.tick()
      await expect.poll(()=>errors.length+dispatched.length).toBe(1)
      expect(errors).toEqual([])
      expect(dispatched).toEqual(['finish'])
    }finally{await pump.close()}
  },definition,()=>available?['calculator']:[])
})

it.each(['chat','explicit','file'] as const)('附件必须由该步骤实际交付，不能用正文冒充 %s',async kind=>{
  const role=uuidv7(),file=kind==='file',quote='只在聊天中交付结果'
  const requirements_contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',
    sources:[{message_id:'m',text:file?'计算余额，交付 result.txt。':text}],
    constraints:kind==='explicit'?[{id:'c1',kind:'chat_only',source_message_id:'m',quote}]:[]})
  let calls=0
  await fixture(async offered=>{
    calls++
    if(kind==='explicit'){expect(offered.fixed_roles).toBeUndefined();return ir}
    expect(offered.fixed_roles?.[0]?.template.require_attachment).toBe(true)
    if(calls===2){expect(offered.planner_correction?.fields).toContain('fixed_role_id');return ir}
    return {...ir,steps:[{...ir.steps[0],fixed_role_id:role,fixed_role_version:1,fixed_role_reason:'核算并交付正式文件'}],
      ...(file&&{deliverables:[{...ir.deliverables[0],acceptance:{kind:'artifact',file_name:'result.txt',minimum_bytes:1}}]})}
  },async({db,host,sourceScope,catalog,registry})=>{
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id:role,base:0,definition:{...defaultRole,name:'报告员',brief:'核算并交付文件',
      template:{...defaultRole.template,require_attachment:true}}},new Set(),new Set([sourceScope])))
    const {view}=await host.propose({...input,requirements_contract},actor,now)
    expect(calls).toBe(kind==='chat'?2:1)
    expect(!!view.proposal.steps[0]?.role_binding).toBe(file)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:'review',workflow_version:'1'})?.calc).toBeDefined()
  })
})

it('从头重跑保留原记录，只认当前项目和原创建者，重试请求不多开运行',async()=>{
  await fixture(async()=>ir,async f=>{
    const {host,db,catalog,registry}=f
    const {view}=await host.propose(input,actor,now)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const request=failRemaining(f,launched,'restart')
    const {run,recovery}=recoveryFor(f)
    const inspect = (scope=f.sourceScope, owner=actor, revision=0) => restartSnapshot(db,({tx})=>previewRecovery(tx,recovery,
      {task_id:launched.task_id,run_id:launched.run_id,action:'restart',revision},owner,scope,now))
    expect(()=>inspect('other')).toThrow()
    expect(()=>inspect(f.sourceScope,'other')).toThrow()
    expect(()=>inspect(f.sourceScope,actor,1)).toThrow()
    expect(inspect()).toMatchObject({allowed:true,steps:[{status:'rerun'}]})
    const commands: Pick<NodeCommands,'previewRecovery'> = {
      previewRecovery:(q,by,scope,at)=>restartSnapshot(db,({tx,as_of_seq})=>({
        preview:previewRecovery(tx,recovery,q,by,scope,at),as_of_seq,
      })),
    }
    const server=await startServer({
      secret:f.secret,phase:'S6',epoch:db.epoch,now:()=>now,asOfSeq:()=>0,listTasks:()=>[],listEvents:()=>[],
      resolveHttpHuman:()=>({id:actor,sourceScope:f.sourceScope}),localProfileHttp:{db,assertCurrent:scope=>expect(scope).toBe(f.sourceScope)},
      planningForSource:()=>host,queries:{} as ServerQueries,commands:commands as NodeCommands,
      appendLedgerEvent:()=>{throw Error('preview may not write')},
    })
    try {
      const url=new URL('/v1/tasks/recovery-preview',server.endpoint)
      url.search=new URLSearchParams({task_id:launched.task_id,run_id:launched.run_id,action:'restart',revision:'0'}).toString()
      const headers={'x-orchestra-secret':f.secret}
      expect((await fetch(url)).ok).toBe(false)
      const preview=await fetch(url,{headers})
      expect(await preview.json()).toMatchObject({ok:true,data:inspect()})
      url.searchParams.append('revision','0')
      expect((await fetch(url,{headers})).ok).toBe(false)
      url.searchParams.set('revision','0')
      url.searchParams.set('run_id','unrelated')
      expect((await fetch(url,{headers})).ok).toBe(false)
    } finally {await server.close()}
    expect(()=>controlTask(db,request,actor,now,recovery)).toThrow()
    expect(()=>run(request,'other')).toThrow()
    expect(()=>run({...request,expected_revision:1})).toThrow()
    const result=run(request)
    expect(result).toMatchObject({task_id:launched.task_id,action:'restart',revision:1,reused:0})
    expect(run(request)).toEqual(result)
    expect(()=>run({...request,operation_id:uuidv7()})).toThrow()
    const rows=db.raw.prepare('SELECT run_id,status FROM runs WHERE task_id=? ORDER BY rowid').all(launched.task_id)
    expect(rows).toEqual([{run_id:launched.run_id,status:'failed'},{run_id:expect.any(String),status:'running'}])
    const next=rows[1] as {run_id:string}
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,...next,workflow_id:'review',workflow_version:'1'})?.calc?.input)
      .toMatchObject({step:text,source_bound_execution:true})
    expect(host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now).run_id).toBe(launched.run_id)
  })
})
it.each(['unsigned','side_effect','unknown_stop'])('重跑拒绝不安全的旧记录 %s',async kind=>{
  await fixture(async()=>ir,async f=>{
    const {db,host,secret}=f
    const {view}=await host.propose(input,actor,now)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const request=failRemaining(f,launched,'restart')
    withTx(db,tx=>{
      const id=tx.get<{node_run_id:string}>('SELECT node_run_id FROM node_runs WHERE run_id=?',[launched.run_id])!.node_run_id
      if(kind==='unsigned')appendNodeRunEvent(tx,'untrusted signer',id,'dispatch.failed',{reason:'broken proof'})
      if(kind==='side_effect')appendNodeRunEvent(tx,secret,id,'bridge.tool.start',{payload:{tool:'send_message'}})
      if(kind==='unknown_stop')tx.run("UPDATE node_runs SET executor_agent_id='unconfirmed' WHERE node_run_id=?",[id])
    })
    expect(()=>recoveryFor(f).run(request)).toThrow()
    expect(db.raw.prepare('SELECT count(*) AS n FROM runs').get()).toEqual({n:1})
  })
})
it.each(['valid','expired','restart'])('完整重验已完成的并行步骤并保持后续依赖 %s',async mode=>{
  const goal='从aihot和B站汇总今天的ai热点'
  const ids=['collect_a','collect_b','merge']
  const definition:WorkflowDoc={name:'核验',
    nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
      ...ids.map((node_id,i)=>({node_id,type:'agent' as const,title:node_id,position:{x:100+i*100,y:0},config:{side_effect_policy:'pure' as const}}))],
    edges:[{from:'start',to:'collect_a'},{from:'start',to:'collect_b'},{from:'collect_a',to:'merge'},{from:'collect_b',to:'merge'}]}
  const steps=ids.map((node_id,i)=>({...ir.steps[0],node_id,...(i<2&&{source_fragment_ids:[],source_quotes:[{fragment_id:'s1.1',quote:i===0?'aihot':'B站'}]})}))
  await fixture(async()=>({...ir,steps,deliverables:steps.map(({node_id})=>({...ir.deliverables[0],node_id}))}),async f=>{
    const {host,db,secret,catalog}=f
    const {run,runtime}=recoveryFor(f)
    const {view}=await host.propose({...input,goal,requirements_contract:{...contract,sources:[{message_id:'m',text:goal}]}},actor,now)
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const publish=(runId:string,planId:string,nodeId:string,index:number)=>withTx(db,tx=>{
      const nodeRunId=tx.get<{node_run_id:string}>("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id=?",[runId,nodeId])!.node_run_id
      const lease=acquireNodeRunInTx(tx,runtime,{nodeRunId,ownerEpoch:db.epoch,leaseTtlMs:30000,now})
      const row=loadNodeRun(tx,nodeRunId)
      const args={nodeRunId,attempt:1,now,reason:'test'}
      transitionNode(tx,secret,{...args,from:'dispatched',to:'started',revision:row.revision})
      const target=textTarget(planId,view.content_hash,index,row)
      const file=registerRunArtifactInTx(tx,{...target,runId,nodeRunId,bytes:Buffer.from(index===0?'已核验的热点条目':'后续步骤的结果'),
        retainUntil:new Date(Date.parse(now)+60000).toISOString()},now)
      recordArtifactPublication(tx,secret,row,row,target.fileName,file)
      transitionNode(tx,secret,{...args,from:'started',to:'verifying',revision:loadNodeRun(tx,nodeRunId).revision,verifyAnchor:runtime.clock.sample()})
      expect(applyReport(tx,secret,{nodeRunId,attempt:1,generation:lease.action_generation,expectedStatus:'verifying',now,
        report:{report_id:uuidv7(),node_run_id:nodeRunId,attempt:1,status:'done',output:{summary:'热点',completion:{outcome:'completed'}}}},catalog,true)).toMatchObject({accepted:true})
      releaseLease(tx,{nodeRunId,now})
      return file.artifact_id
    })
    const targetId=publish(launched.run_id,view.plan_id,'collect_a',0)
    const request=failRemaining(f,launched,mode==='restart'?'restart':'retry_failed')
    const inspect = () => restartSnapshot(db,({tx})=>previewRecovery(tx,recoveryFor(f).recovery,
      {task_id:launched.task_id,run_id:launched.run_id,action:mode==='restart'?'restart':'retry_failed',revision:0},actor,f.sourceScope,now))
    const before = db.raw.prepare('SELECT total_changes() n').get()
    const preview = inspect()
    expect(preview.allowed).toBe(true)
    expect(preview.steps.map(s=>s.status)).toEqual([mode==='restart'?'rerun':'reuse','rerun','rerun'])
    expect(preview.steps.at(-1)?.depends_on.sort()).toEqual(['collect_a','collect_b'])
    expect(db.raw.prepare('SELECT total_changes() n').get()).toEqual(before)
    if(mode==='expired'){
      db.raw.prepare('UPDATE artifacts SET retain_until=? WHERE artifact_id=?').run(now,targetId)
      const blocked = inspect()
      expect(blocked.allowed).toBe(false)
      expect(blocked.steps.map(s=>s.status)).toEqual(['blocked','rerun','blocked'])
      expect(()=>run(request)).toThrow('无法重新核验')
      expect(db.raw.prepare('SELECT count(*) AS n FROM runs').get()).toEqual({n:1})
      expect(db.raw.prepare('SELECT count(*) AS n FROM task_plans').get()).toEqual({n:1})
      expect(db.raw.prepare('SELECT status,current_run_id,control_revision FROM tasks').get()).toMatchObject({status:'failed',current_run_id:launched.run_id,control_revision:0})
      return
    }
    const result=run(request) as {run_id:string;reused:number}
    expect(result.reused).toBe(mode==='valid'?1:0)
    const state=db.raw.prepare('SELECT node_id,status FROM node_runs WHERE run_id=? ORDER BY node_id').all(result.run_id)
    expect(state).toEqual(ids.map((node_id,i)=>({node_id,status:i===0&&mode==='valid'?'done':'queued'})))
    const plan=withTx(db,tx=>readApprovedTaskPlanForRun(tx,result.run_id))!
    expect(plan.plan_id).not.toBe(view.plan_id)
    expect(plan.content_hash).toBe(view.content_hash)
    expect(host.getForTask(launched.task_id,actor).item?.plan_id).toBe(plan.plan_id)
    expect(host.getForTask(launched.task_id,actor,launched.run_id).item?.plan_id).toBe(view.plan_id)
    expect(host.getForTask(launched.task_id,actor,result.run_id).item?.plan_id).toBe(plan.plan_id)
    expect(host.getForTask(launched.task_id,actor,'unrelated').item).toBeNull()
    expect(host.getForTask(launched.task_id,'other',result.run_id).item).toBeNull()
    if(mode==='valid'){
      const node=(id:string)=>(db.raw.prepare('SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id=?').get(result.run_id,id) as {node_run_id:string}).node_run_id
      const inputs=()=>executionFeedbackContext(db,catalog,node('merge'),now,undefined,secret).inputs
      expect(inputs).toThrow()
      const other=publish(result.run_id,plan.plan_id,'collect_b',1)
      const feedback=inputs()
      expect(feedback).toHaveLength(2)
      expect(feedback.map(i=>i.artifact_id)).toContain(other)
      expect(feedback.map(i=>i.artifact_id)).not.toContain(targetId)
      expect(feedback.find(i=>i.upstream_node_run_id===node('collect_a'))?.artifact_hash).toBe(sha256Hex('已核验的热点条目'))
      publish(result.run_id,plan.plan_id,'merge',2)
      expect(withTx(db,tx=>closeRun(tx,secret,result.run_id,now))).toBe('succeeded')
      expect(db.raw.prepare("SELECT count(*) AS n FROM run_acceptance_results WHERE run_id=? AND outcome='passed'").get(result.run_id)).toMatchObject({n:3})
      expect(db.raw.prepare("SELECT status FROM runs WHERE run_id=?").get(launched.run_id)).toMatchObject({status:'failed'})
      expect(withTx(db,tx=>readBoundText(tx,result.run_id,'collect_a',plan.plan_id,plan.content_hash,0,now))).toMatchObject({sha256:sha256Hex('已核验的热点条目')})
      expect(withTx(db,tx=>readBoundText(tx,result.run_id,'collect_a',plan.plan_id,plan.content_hash,0,new Date(Date.parse(now)+60001).toISOString()))).toBeNull()
    }
    expect(withTx(db,tx=>readBoundText(tx,launched.run_id,'collect_a',view.plan_id,view.content_hash,0,now))?.artifact_id).toBe(targetId)
  },definition)
})

async function assignmentFixture(f:FixtureContext, planInput=input, independent=false) {
  const { host,db,sourceScope }=f
  const {teamDirectory, saveTeam}=await import('../../src/service/role-teams.ts')
  const {localWorkflowWorkspace}=await import('../../src/service/local-workflow-directory.ts')
  const role_id=uuidv7(), name='交付校验员'
  const members=[{kind:'existing' as const,role_id,version:1,name,duty:'核验计算结果',independent}]
  const team=withTx(db,tx=>{
    const ws=localWorkflowWorkspace(tx,sourceScope)!
    const projects=[{id:ws.workspace_id,path:ws.workspace_path}]
    mutateRole(tx,{action:'save',role_id,base:0,definition:{...defaultRole,name,brief:'核验计算结果'}},new Set(),new Set([sourceScope]))
    const scope=teamDirectory(tx,projects).scope
    return saveTeam(tx,projects,{action:'team-save',scope,confirmed:true,request_id:uuidv7(),target:null,
      definition:{name:'开发交付团队',enabled:true,goal:'验证计算结果',members}},()=> 'manual')
  })
  const {view}=await host.propose(planInput, actor, now)
  const base={plan_id:view.plan_id,content_hash:view.content_hash}
  const intent={...base,team:{id:team.team_id,revision:1},assignments:[{node_id:'calc',role_id,version:1}],restrict:[]}
  const preview=host.assignment({...intent,action:'preview'},actor,now)
  if(preview.kind!=='preview')throw Error('missing preview')
  const apply={...intent,action:'apply' as const,operation_id:uuidv7(),confirmed:true as const,preview_hash:preview.preview_hash}
  return {base,view,preview,intent,apply,role_id,team}
}

it('edits project assignments without a planner roundtrip and launches only the confirmed successor',async()=>{
  let calls=0
  await fixture(async()=>{calls++;return ir},async f=>{
    const {host,db,catalog,registry}=f
    const {base,view,preview,apply,role_id}=await assignmentFixture(f)
    expect(host.assignment({...base,action:'options'},actor,now)).toMatchObject({kind:'options',steps:[{id:'calc',eligible:[role_id]}]})
    expect(preview.changes).toMatchObject([{title:'计算',before:'默认执行者',after:'交付校验员 v1'}])
    expect(db.raw.prepare('SELECT COUNT(*) n FROM task_plans').get()).toMatchObject({n:1})
    expect(()=>host.assignment({...apply,preview_hash:'f'.repeat(64)},actor,now)).toThrow()
    expect(()=>host.assignment(apply,'another',now)).toThrow()
    expect(()=>host.assignment({...apply,role_binding:{}} as typeof apply,actor,now)).toThrow()
    const reply=host.assignment(apply,actor,now)
    if(reply.kind!=='applied')throw Error('missing successor')
    const next=reply.plan
    expect(next.launch).toBeNull()
    expect(next.brief.requirements_contract).toEqual(view.brief.requirements_contract)
    expect(next.brief.assignment_stamp?.team?.name).toBe('开发交付团队')
    expect(next.proposal.steps[0]?.role_binding?.role_id).toBe(role_id)
    expect(next.proposal.steps[0]?.description).toBe(text)
    expect(next.proposal.engine_contract?.execution_hash).not.toBe(view.proposal.engine_contract?.execution_hash)
    expect(host.assignment(apply,actor,now)).toEqual(reply)
    expect(db.raw.prepare('SELECT COUNT(*) n FROM runs').get()).toMatchObject({n:0})
    expect(()=>host.confirm({...base,confirmed:true},actor,now)).toThrow()
    expect(()=>host.assignment({...apply,operation_id:uuidv7()},actor,now)).toThrow()
    const confirmed={plan_id:next.plan_id,content_hash:next.content_hash,confirmed:true as const}
    const run=host.confirm(confirmed,actor,now)
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...run,workflow_id:'review',workflow_version:'1'})?.calc?.input).toMatchObject({step:text})
    expect(host.confirm(confirmed,actor,now).replayed).toBe(true)
    expect(calls).toBe(1)
    expect(()=>host.assignment({plan_id:confirmed.plan_id,content_hash:confirmed.content_hash,action:'options'},actor,now)).toThrow()
  })
})

it('rejects stale teams, control IDs, unmanaged materials and concurrent role edits without spending the draft',async()=>{
  await fixture(async()=>ir,async f=>{
    const {host,db,sourceScope}=f
    const {base,intent,apply,role_id,team}=await assignmentFixture(f)
    const preview={...intent,action:'preview' as const}
    expect(()=>host.assignment({...preview,team:{id:team.team_id,revision:2}},actor,now)).toThrow()
    expect(()=>host.assignment({...preview,assignments:[{node_id:'start',role_id,version:1}]},actor,now)).toThrow()
    expect(()=>host.assignment({...preview,restrict:[{id:'foreign',nodes:['calc']}]},actor,now)).toThrow()
    expect(()=>host.assignment({...preview,assignments:[...intent.assignments,...intent.assignments]},actor,now)).toThrow()
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id,base:1,edit_scope:roleEditScope([]),definition:{...defaultRole,name:'新校验员',brief:'更新'}},new Set(),new Set([sourceScope])))
    expect(()=>host.assignment(apply,actor,now)).toThrow()
    expect(host.get(base.plan_id,actor).view.content_hash).toBe(base.content_hash)
    expect(db.raw.prepare('SELECT COUNT(*) n FROM task_plan_draft_end').get()).toMatchObject({n:0})
  })
})

it('checks live role versions once more before the first launch of an edited plan',async()=>{
  await fixture(async()=>ir,async f=>{
    const {host,db,sourceScope}=f
    const {apply,role_id}=await assignmentFixture(f)
    const reply=host.assignment(apply,actor,now)
    if(reply.kind!=='applied')throw Error('missing successor')
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id,base:1,edit_scope:roleEditScope([]),definition:{...defaultRole,name:'新校验员',brief:'更新'}},new Set(),new Set([sourceScope])))
    expect(()=>host.confirm({plan_id:reply.plan.plan_id,content_hash:reply.plan.content_hash,confirmed:true},actor,now)).toThrow(/角色版本/)
    expect(db.raw.prepare('SELECT COUNT(*) n FROM runs').get()).toMatchObject({n:0})
  })
})

it('keeps local materials out of independent steps regardless of the order of assignment and grant', async()=>{
  await fixture(async()=>ir,async({host,db,sourceScope})=>{
    const role_id=uuidv7()
    withTx(db,tx=>mutateRole(tx,{action:'save',role_id,base:0,
      definition:{...defaultRole,name:'远程校验员',brief:'核对',endpoint:'independent'}},new Set(),new Set([sourceScope])))
    const {view}=await host.propose(input,actor,now)
    const intent=(p:typeof view)=>({plan_id:p.plan_id,content_hash:p.content_hash,
      assignments:[{node_id:'calc',role_id,version:1}],restrict:[]})
    const grant=(p:typeof view)=>host.grantMaterials({operation_id:uuidv7(),plan_id:p.plan_id,content_hash:p.content_hash,
      nodes:['calc'],items:[{name:'授权说明.txt',body:'本地授权'}]},actor,now)
    const preview=host.assignment({...intent(view),action:'preview'},actor,now)
    if(preview.kind!=='preview')throw Error('missing preview')
    const changed=host.assignment({...intent(view),action:'apply',operation_id:uuidv7(),confirmed:true,preview_hash:preview.preview_hash},actor,now)
    if(changed.kind!=='applied')throw Error('missing successor')
    expect(changed.plan.material_recipients).toEqual([])
    expect(()=>grant(changed.plan)).toThrow('独立执行端')
    expect(db.raw.prepare('SELECT count(*) AS n FROM plan_materials').get()).toEqual({n:0})
    const local=grant((await host.propose(input,actor,now)).view)
    expect(()=>host.assignment({...intent(local),action:'preview'},actor,now)).toThrow()
  })
})

it.each(['manual','removed','pinned','independent'])('narrows only material recipients and protects existing team assignments (%s)',async mode=>{
  const {authorizeLocalProfileHttp}=await import('../../src/service/local-profile-http.ts')
  const ids=['calc','finish']
  const requirements_contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',
    sources:[{message_id:'m',text:'核算剩余的金额。根据结果写总结。'}],constraints:[]})
  const definition:WorkflowDoc={name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
    ...ids.map((node_id,i)=>({node_id,type:'agent' as const,title:node_id,position:{x:100+i*100,y:0},config:{side_effect_policy:'pure' as const}}))],
    edges:[{from:'start',to:'calc'},{from:'calc',to:'finish'}]}
  const steps=ids.map((node_id,i)=>({...ir.steps[0],node_id,source_fragment_ids:['s1.'+(i+1)]}))
  await fixture(async()=>({...ir,steps,deliverables:ids.map(node_id=>({...ir.deliverables[0],node_id}))}),async f=>{
    const {host,db,sourceScope}=f
    const setup=await assignmentFixture(f,{...input,requirements_contract},mode==='independent')
    if(mode==='independent'){
      let changes=[{step:1,role:1},{step:2,role:1}]
      let context:unknown
      const proposing=createTaskPlanningHost(db,f.catalog,f.registry,{localSourceScope:()=>sourceScope,propose:async()=>ir,
        advise:async data=>{context=data;return {changes}}})
      function ask(ref:typeof setup.base,assignments:typeof setup.intent.assignments){
        const o=proposing.assignment({...ref,action:'options'},actor,now)
        if(o.kind!=='options'||!o.advice_hash)throw Error('missing advice')
        return proposing.suggestAssignment({...ref,action:'suggest',advice_hash:o.advice_hash,request_id:uuidv7(),
          team:setup.intent.team,assignments,instruction:'两步都交给同一位复核员'},actor,new AbortController().signal)
      }
      await expect(ask(setup.base,[])).rejects.toThrow('独立复核岗位')
      changes=[{step:2,role:1}]
      await expect(ask(setup.base,setup.intent.assignments)).rejects.toThrow('独立复核岗位')
      expect(context).toMatchObject({roles:[{max_steps:1,assigned:[1]}]})
      const saved=host.assignment(setup.apply,actor,now)
      if(saved.kind!=='applied')throw Error('missing draft')
      const {plan_id,content_hash}=saved.plan
      await expect(ask({plan_id,content_hash},[])).rejects.toThrow('独立复核岗位')
      expect(host.listDrafts(actor).items.map(p=>p.plan_id)).toEqual([plan_id])
      return
    }
    const change=mode==='manual'?null:host.assignment(setup.apply,actor,now)
    const view=change?.kind==='applied'?change.plan:setup.view
    const granted=host.grantMaterials({operation_id:uuidv7(),plan_id:view.plan_id,content_hash:view.content_hash,
      nodes:ids,items:[{name:'金额说明.txt',body:'材料正文仅供校验'}]},actor,now)
    const material=granted.brief.materials![0]!
    const command={plan_id:granted.plan_id,content_hash:granted.content_hash,assignments:[],restrict:[{id:material.id,nodes:['calc']}]}
    const path=new URL('http://localhost/v1/task-plans/assignment')
    const gateway={db,assertCurrent:()=>{}}
    const preview={...command,action:'preview' as const}
    expect(authorizeLocalProfileHttp(gateway,sourceScope,'POST',path,preview)).toBe(sourceScope)
    expect(()=>authorizeLocalProfileHttp(gateway,'f'.repeat(64),'POST',path,preview)).toThrow()
    expect(()=>host.assignment({...preview,restrict:[{id:material.id,nodes:['start']}]},actor,now)).toThrow()
    if(mode==='removed'){
      const {localWorkflowWorkspace}=await import('../../src/service/local-workflow-directory.ts')
      const {saveTeam,teamDirectory}=await import('../../src/service/role-teams.ts')
      withTx(db,tx=>{
        const ws=localWorkflowWorkspace(tx,sourceScope)!
        const projects=[{id:ws.workspace_id,path:ws.workspace_path}]
        expect(()=>saveTeam(tx,projects,{action:'team-remove',scope:teamDirectory(tx,projects).scope,request_id:uuidv7(),
          confirmed:true,team_id:setup.team.team_id,base:1},()=> 'manual')).toThrow('关联草稿')
        // A historic profile could already have lost this team before the reference guard shipped.
        tx.run('UPDATE role_teams SET deleted_at=?,name_key=NULL WHERE team_id=?',[now,setup.team.team_id])
      })
      expect(()=>host.assignment(preview,actor,now)).toThrow('团队')
      expect(()=>host.assignment({...preview,assignments:[{...setup.intent.assignments[0]!,node_id:'finish'}]},actor,now)).toThrow('原团队')
      const detached=host.assignment({...preview,assignments:setup.intent.assignments},actor,now)
      expect(detached).toMatchObject({kind:'preview',changes:[{title:'本次执行团队'}, {}, {}]})
      expect(()=>host.confirm({plan_id:granted.plan_id,content_hash:granted.content_hash,confirmed:true},actor,now)).toThrow('团队')
      return
    }
    const result=host.assignment(preview,actor,now)
    expect(JSON.stringify(result)).not.toContain('材料正文仅供校验')
    if(result.kind!=='preview')throw Error('missing preview')
    const applied=host.assignment({...command,action:'apply',operation_id:uuidv7(),preview_hash:result.preview_hash,confirmed:true},actor,now)
    if(applied.kind!=='applied')throw Error('missing successor')
    const saved=applied.plan
    if(mode==='pinned')expect(saved.brief.assignment_stamp?.team).toMatchObject({id:setup.team.team_id,nodes:['calc']})
    expect(saved.proposal.steps).toEqual(granted.proposal.steps)
    expect(saved.brief.materials).toEqual([{...material,nodes:['calc']}])
    const launched=host.confirm({plan_id:saved.plan_id,content_hash:saved.content_hash,confirmed:true},actor,now)
    expect(db.raw.prepare('SELECT node_id FROM plan_material_nodes WHERE run_id=?').all(launched.run_id)).toEqual([{node_id:'calc'}])
  },definition)
})

it('attributes observed model usage to the originating plan through manual assignment and material grants exactly once',async()=>{
  const {beginPlanningEvidence}=await import('../../src/core/planning-evidence.ts')
  const {readRunUsage}=await import('../../src/service/queries/run-usage.ts')
  await fixture(async()=>{
    const signal=new AbortController().signal
    const direct=beginPlanningEvidence('direct_model','initial',signal)
    direct?.finish('returned',{usage:{totalTokens:33}})
    direct?.finish('returned',{usage:{totalTokens:99}})
    const child=beginPlanningEvidence('planner_child','plan',signal)
    child?.note('child_snapshot',{records:[
      {seq:1,type:'assistant/attempt',usage:{totalTokens:17}},
      {seq:2,type:'assistant/message',usage:{totalTokens:17}},
    ]})
    child?.finish('returned')
    return ir
  },async f=>{
    const {host,db,secret}=f
    const {apply}=await assignmentFixture(f)
    const changed=host.assignment(apply,actor,now)
    if(changed.kind!=='applied')throw Error('no assignment receipt')
    const plan=host.grantMaterials({plan_id:changed.plan.plan_id,content_hash:changed.plan.content_hash,
      nodes:['calc'],items:[{name:'说明.md',body:'only granted to the local step'}],operation_id:uuidv7()},actor,now)
    const confirm={plan_id:plan.plan_id,content_hash:plan.content_hash,confirmed:true as const}
    const {run_id}=host.confirm(confirm,actor,now)
    expect(host.confirm(confirm,actor,now).replayed).toBe(true)
    const {data}=readRunUsage(db,secret,{run_id,order:'sequence',page:1,group:'steps'})
    expect(data.brain).toMatchObject({count:1,planned:true,partial:true,tokens:50,items:[{kind:'plan'}]})
    expect(JSON.stringify(data.brain)).not.toContain('only granted')
  })
})

it('freezes only an approved peer model into the user draft, then selects once before the lease and rejects catalog drift',async()=>{
  await fixture(async()=>ir,async({db,secret,registry,catalog,sourceScope})=>{
    const profiles=['primary','backup','foreign','other-tier'].map(ref=>({
      ref,provider:ref==='foreign'?'elsewhere':'same',model:ref,capacity:ref==='other-tier'?'standard' as const:'routine' as const,
    }))
    let unavailable:string[]=[]
    const routing={profiles,recommend:()=>({complexity:'routine' as const,reason:'base'}),catalog:()=>({profiles,unavailable_providers:unavailable,session_execution_model_ref:'primary'})}
    const host=createTaskPlanningHost(db,catalog,registry,{propose:async()=>ir,localSourceScope:()=>sourceScope,executionModels:routing})
    const origin={sourceScope,messageKey:'model-proposal',requestKey:'model-origin',inputHash:'e'.repeat(64),
      signal:new AbortController().signal,assertCurrent(){},materials:[]}
    const {view}=await host.proposeFromChat(input,actor,now,origin)
    const base={plan_id:view.plan_id,content_hash:view.content_hash}
    expect(host.assignment({...base,action:'options'},actor,now)).toMatchObject({steps:[{models:{base:'primary',alternatives:['backup']}}]})
    const edit={...base,assignments:[],restrict:[],models:[{node_id:'calc',ref:'backup'}]}
    for(const ref of ['foreign','other-tier','absent'])expect(()=>host.assignment({...edit,action:'preview',models:[{node_id:'calc',ref}]},actor,now)).toThrow()
    const preview=host.assignment({...edit,action:'preview'},actor,now)
    if(preview.kind!=='preview')throw Error('no preview')
    const applied=host.assignment({...edit,action:'apply',operation_id:uuidv7(),confirmed:true,preview_hash:preview.preview_hash},actor,now)
    if(applied.kind!=='applied')throw Error('no plan')
    const plan=applied.plan
    expect(plan.brief.assignment_stamp?.models?.[0]?.alternative.ref).toBe('backup')
    expect(plan.proposal.engine_contract?.requirements_hash).not.toBe(view.proposal.engine_contract?.requirements_hash)
    const confirm={plan_id:plan.plan_id,content_hash:plan.content_hash,confirmed:true as const}
    profiles[1]!.model='changed'
    expect(()=>host.confirm(confirm,actor,now)).toThrow()
    profiles[1]!.model='backup'
    const run=host.confirm(confirm,actor,now)
    const id=String(db.raw.prepare("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id='calc'").get(run.run_id)?.node_run_id)
    const service=createModelEscalationHost(db,secret,profiles,undefined,undefined,undefined,true)
    const inspect=()=>{
      const value=service.get(run.run_id,id,actor).choice
      if(value?.state!=='available')throw Error(JSON.stringify(value)??'no choice')
      return value
    }
    const a=inspect()
    const change={action:'choose' as const,operation_id:uuidv7(),confirmed:true as const,...a.preview}
    expect(()=>service.choose(change,'human:other',now)).toThrow()
    expect(()=>service.choose({...change,ref:'foreign'},actor,now)).toThrow()
    const first=service.choose(change,actor,now)
    expect(first).toMatchObject({selected:'backup',revision:1})
    expect(service.choose(change,actor,now)).toEqual(first)
    expect(()=>service.choose({...change,operation_id:uuidv7()},actor,now)).toThrow()
    const b=inspect()
    expect(b).toMatchObject({current:'backup',next:'primary'})
    const revert=service.choose({...change,...b.preview,operation_id:uuidv7()},actor,now)
    expect(revert).toMatchObject({selected:'primary',revision:2})
    expect(()=>service.choose({...change,operation_id:uuidv7()},actor,now)).toThrow()
    expect(service.choose({...change,...inspect().preview,operation_id:uuidv7()},actor,now)).toMatchObject({revision:3})
    expect(db.raw.prepare("SELECT count(*) n FROM node_run_events WHERE type='executor.model_intent'").get()).toMatchObject({n:3})
    withTx(db,tx=>acquireLease(tx,secret,{nodeRunId:id,ownerEpoch:db.epoch,now,leaseTtlMs:60_000}))
    expect(()=>service.choose({...change,...b.preview,operation_id:uuidv7()},actor,now)).toThrow()
    const select=()=>withTx(db,tx=>{
      const row=loadNodeRun(tx,id)
      return resolveModelAssignment(tx,db,row,routing,(all,base)=>service.select(tx,row,all,base,now))
    })
    expect(select()).toMatchObject({model_ref:'backup',provider:'same',model:'backup',requires_usage_receipt:true})
    withTx(db,tx=>{
      const row=loadNodeRun(tx,id)
      transitionNode(tx,secret,{nodeRunId:id,from:'dispatched',to:'blocked_pre',attempt:1,revision:row.revision,now,
        reason:'model_assignment_unavailable',actionGeneration:1,verifyHuman:{reason:'model_assignment_unavailable',missing:[]}})
      releaseLease(tx,{nodeRunId:id,now})
    })
    const {recoverChatModelAssignment}=await import('../../src/service/chat-model-recovery.ts')
    const restore=()=>recoverChatModelAssignment(db,secret,routing,{actor,sourceScope,runId:run.run_id,signal:origin.signal,checked:new Map(),isCurrent:()=>true})
    unavailable=['same']
    expect((await restore()).resumed).toBe(0)
    unavailable=[]
    expect((await restore()).resumed).toBe(1)
    expect((await restore()).resumed).toBe(0)
    expect(inspect()).toMatchObject({current:'backup',preview:{expected_action_generation:1}})
    expect(db.raw.prepare("SELECT json_extract(payload,'$.model_ref') model FROM node_run_events WHERE type='model_assignment_requeued'").get()).toMatchObject({model:'backup'})
    expect(()=>service.choose({...change,...b.preview,operation_id:uuidv7()},actor,now)).toThrow()
    withTx(db,tx=>acquireLease(tx,secret,{nodeRunId:id,ownerEpoch:db.epoch,now,leaseTtlMs:60_000}))
    expect(select()).toMatchObject({model_ref:'backup',provider:'same',model:'backup'})
    unavailable=['same']
    expect(select).toThrow()
    unavailable=[]
    profiles[1]!.provider='changed'
    expect(select).toThrow()
    profiles[1]!.provider='same'
    db.raw.exec("DROP TRIGGER trg_node_run_chain_heads_no_delete;DELETE FROM node_run_chain_heads")
    expect(select).toThrow(/签名/)
  })
})

it.each(['restart','retry_failed'] as const)('enforces the approved pair before %s and when no user switch exists',async action=>{
  await fixture(async()=>ir,async f=>{
    const {db,catalog,secret,sourceScope,registry}=f
    const profiles=['primary','backup'].map(ref=>({ref,model:ref,provider:'local',capacity:'routine' as const}))
    const routing={profiles,recommend:()=>({complexity:'routine' as const,reason:'approved'})}
    const host=createTaskPlanningHost(db,catalog,registry,{propose:async()=>ir,localSourceScope:()=>sourceScope,executionModels:routing})
    const {view}=await host.propose(input,actor,now)
    const edit={plan_id:view.plan_id,content_hash:view.content_hash,assignments:[],restrict:[],models:[{node_id:'calc',ref:'backup'}]}
    const preview=host.assignment({...edit,action:'preview'},actor,now)
    if(preview.kind!=='preview')throw Error('no preview')
    const result=host.assignment({...edit,action:'apply',operation_id:uuidv7(),confirmed:true,preview_hash:preview.preview_hash},actor,now)
    if(result.kind!=='applied')throw Error('no plan')
    const run=host.confirm({plan_id:result.plan.plan_id,content_hash:result.plan.content_hash,confirmed:true},actor,now)
    const service=createModelEscalationHost(db,secret,profiles,undefined,undefined,undefined,true)
    const id=String(db.raw.prepare("SELECT node_run_id FROM node_runs WHERE run_id=? AND node_id='calc'").get(run.run_id)?.node_run_id)
    function check(expected:boolean){
      const rollback=new Error('test rollback')
      try{withTx(db,tx=>{
        acquireLease(tx,secret,{nodeRunId:id,ownerEpoch:db.epoch,now,leaseTtlMs:60_000})
        const row=loadNodeRun(tx,id)
        const acquire=()=>resolveModelAssignment(tx,db,row,routing,(all,base)=>service.select(tx,row,all,base,now))
        if(expected){
          expect(acquire()).toMatchObject({model_ref:'primary',provider:'local',model:'primary',requires_usage_receipt:true})
          releaseLease(tx,{nodeRunId:id,now})
          tx.run("UPDATE node_runs SET status='superseded' WHERE node_run_id=?",[id])
          const next=uuidv7()
          createNodeRun(tx,{newNodeRunId:next,runId:run.run_id,nodeId:row.node_id,seq:row.seq,nodeType:'agent',
            attempt:2,originNodeRunId:id,previousActionGeneration:row.action_generation,preserveOriginSideEffectPolicy:true,now})
          acquireLease(tx,secret,{nodeRunId:next,ownerEpoch:db.epoch,now,leaseTtlMs:60_000})
          const successor=loadNodeRun(tx,next)
          const routed=resolveModelAssignment(tx,db,successor,routing,(all,base)=>service.select(tx,successor,all,base,now))
          expect(routed).toMatchObject({model_ref:'primary',provider:'local',requires_usage_receipt:true})
        }else expect(acquire).toThrow()
        throw rollback
      })}catch(err){if(err!==rollback)throw err}
    }
    check(true)
    const frozen=profiles.splice(0,2,{ref:'other',provider:'changed',model:'other',capacity:'routine'})
    check(false)
    const command=failRemaining(f,run,action)
    const recovery={...recoveryFor(f).recovery,executionModels:routing}
    const inspect=()=>restartSnapshot(db,({tx})=>previewRecovery(tx,recovery,
      {task_id:run.task_id,run_id:run.run_id,revision:0,action},actor,sourceScope,now))
    const submit=()=>withLocalProfileOperation(db,sourceScope,command.operation_id,()=>controlTask(db,command,actor,now,recovery))
    expect(inspect).toThrow()
    expect(submit).toThrow()
    profiles.splice(0,1,...frozen)
    expect(inspect().allowed).toBe(true)
    expect(submit).not.toThrow()
  })
})

it('binds assignment advice to the original draft and directory, charges once and never applies a model answer',async()=>{
  const {beginPlanningEvidence}=await import('../../src/core/planning-evidence.ts')
  const {readRunUsage}=await import('../../src/service/queries/run-usage.ts')
  await fixture(async()=>ir,async f=>{
    const {db,registry,catalog,sourceScope,secret}=f
    const {base,intent,apply,role_id}=await assignmentFixture(f)
    const calls:unknown[]=[]
    let wrong=false
    const host=createTaskPlanningHost(db,catalog,registry,{propose:async()=>ir,localSourceScope:()=>sourceScope,
      advise:async(payload,signal,live)=>{
        live()
        calls.push(payload)
        const entry=beginPlanningEvidence('direct_model','assignment',signal)
        entry?.finish('returned',{usage:{totalTokens:31}})
        return wrong?{changes:[{step:1,role:1}],confirmed:true}:{changes:[{step:1,role:1}]}
      }})
    const o=host.assignment({...base,action:'options'},actor,now)
    if(o.kind!=='options'||!o.advice_hash)throw Error('missing options')
    const ask={...base,team:intent.team,action:'suggest' as const,request_id:uuidv7(),instruction:'换成交付校验员',
      assignments:[],advice_hash:o.advice_hash}
    const signal=new AbortController().signal
    await expect(host.suggestAssignment({...ask,advice_hash:'f'.repeat(64)},actor,signal)).rejects.toThrow()
    await expect(host.suggestAssignment({...ask,assignments:[{node_id:'start',role_id,version:1}]},actor,signal)).rejects.toThrow()
    await expect(host.suggestAssignment(ask,'other',signal)).rejects.toThrow()
    expect(calls).toHaveLength(0)
    const answer=await host.suggestAssignment(ask,actor,signal)
    expect(answer).toMatchObject({kind:'suggestion',assignments:intent.assignments,meter:{tokens:31}})
    expect(Object.keys(calls[0] as object).sort()).toEqual(['instruction','roles','steps'])
    for(const id of [role_id,sourceScope,base.plan_id,intent.team.id])expect(JSON.stringify(calls)).not.toContain(id)
    await expect(host.suggestAssignment(ask,actor,signal)).rejects.toThrow('重复调用')
    expect(calls).toHaveLength(1)
    wrong=true
    await expect(host.suggestAssignment({...ask,request_id:uuidv7()},actor,signal)).rejects.toThrow('未给出')
    expect(host.listDrafts(actor).items.map(p=>p.plan_id)).toEqual([base.plan_id])
    expect(db.raw.prepare('SELECT COUNT(*) n FROM runs').get()).toMatchObject({n:0})
    const saved=host.assignment(apply,actor,now)
    if(saved.kind!=='applied')throw Error('missing draft')
    await expect(host.suggestAssignment({...ask,request_id:uuidv7()},actor,signal)).rejects.toThrow()
    const plan=host.grantMaterials({plan_id:saved.plan.plan_id,content_hash:saved.plan.content_hash,
      nodes:['calc'],items:[{name:'说明.md',body:'本地限定'}],operation_id:uuidv7()},actor,now)
    const {run_id}=host.confirm({plan_id:plan.plan_id,content_hash:plan.content_hash,confirmed:true},actor,now)
    const {data}=readRunUsage(db,secret,{run_id,order:'sequence',page:1,group:'steps'})
    expect(data.brain).toMatchObject({count:2,tokens:62,items:[{kind:'advice'},{kind:'advice'}]})
    expect(JSON.stringify(data.brain)).not.toContain(ask.instruction)
  })
})

it('finds five drafts at a time and guards team deletion until the last active reference ends',async()=>{
  const {teamDirectory,saveTeam}=await import('../../src/service/role-teams.ts')
  const {localWorkflowWorkspace}=await import('../../src/service/local-workflow-directory.ts')
  await fixture(async()=>ir,async f=>{
    const {host,db,sourceScope}=f
    const {apply,team,role_id}=await assignmentFixture(f)
    const changed=host.assignment(apply,actor,now)
    if(changed.kind!=='applied')throw Error('missing draft')
    for(let i=0;i<5;i++)await host.propose(input,actor,now)
    const first=host.listDrafts(actor,undefined,{limit:5,query:'余额'})
    expect(first.items).toHaveLength(5)
    expect(first.total).toBe(6)
    const cursor=first.next_cursor!
    expect(host.listDrafts(actor,undefined,{limit:5,query:'余额',cursor}).items).toHaveLength(1)
    expect(()=>host.listDrafts(actor,undefined,{limit:5,query:'余额',team:team.team_id,cursor})).toThrow()
    expect(host.listDrafts(actor,undefined,{team:team.team_id,query:'开发交付'}).items.map(r=>r.plan_id)).toEqual([changed.plan.plan_id])
    expect(host.listDrafts('other',undefined,{team:team.team_id}).total).toBe(0)
    expect(host.listDrafts(actor,undefined,{role:role_id}).items.map(r=>r.plan_id)).toEqual([changed.plan.plan_id])
    expect(host.listDrafts(actor,undefined,{role:uuidv7()}).total).toBe(0)
    expect(host.listDrafts('other',undefined,{role:role_id}).total).toBe(0)
    expect(()=>host.listDrafts(actor,undefined,{limit:5,query:'余额',role:role_id,cursor})).toThrow('过滤条件变了')
    const remove=()=>withTx(db,tx=>{
      const ws=localWorkflowWorkspace(tx,sourceScope)!
      const projects=[{id:ws.workspace_id,path:ws.workspace_path}]
      return saveTeam(tx,projects,{action:'team-remove',scope:teamDirectory(tx,projects).scope,request_id:uuidv7(),
        confirmed:true,team_id:team.team_id,base:1},()=> 'manual')
    })
    expect(remove).toThrow('关联草稿')
    host.discard({plan_id:changed.plan.plan_id,content_hash:changed.plan.content_hash},actor,now)
    expect(remove()).toMatchObject({operation:'remove'})
    expect(host.listDrafts(actor,undefined,{role:role_id}).total).toBe(0)
    expect(host.listDrafts(actor).total).toBe(5)
  })
})

it('links a team only to its authorized approved run and preserves launch identities after rename',async()=>{
  const {teamDirectory, saveTeam, teamRuns}=await import('../../src/service/role-teams.ts')
  const {localWorkflowWorkspace}=await import('../../src/service/local-workflow-directory.ts')
  await fixture(async()=>ir,async f=>{
    const {host,db,sourceScope}=f
    const {team,apply}=await assignmentFixture(f)
    const reply=host.assignment(apply,actor,now)
    if(reply.kind!=='applied')throw Error('missing assignment')
    const ws=withTx(db,tx=>localWorkflowWorkspace(tx,sourceScope)!)
    const projects=[{id:ws.workspace_id,path:ws.workspace_path}]
    const origin={ledger_id:'ledger',workspace_id:ws.workspace_id,session_id:'s',source_state:'available' as const}
    const list=(base=1,scope=sourceScope)=>withTx(db,tx=>teamRuns(tx,projects,new Map([[scope,origin]]),
      {action:'team-runs',team_id:team.team_id,base,page:1}))
    expect(list()).toMatchObject({tasks:0,runs:0,items:[]})
    const run=host.confirm({plan_id:reply.plan.plan_id,content_hash:reply.plan.content_hash,confirmed:true},actor,now)
    expect(list(1,'outside')).toMatchObject({tasks:0,runs:0,items:[]})
    const expected={tasks:1,runs:1,more:false,items:[{origin,runId:run.run_id,taskId:run.task_id,
      revision:1,team:'开发交付团队',actors:['交付校验员 v1']}]}
    expect(list()).toMatchObject(expected)
    withTx(db,tx=>{
      const dir=teamDirectory(tx,projects)
      saveTeam(tx,projects,{action:'team-save',scope:dir.scope,confirmed:true,request_id:uuidv7(),
        target:{team_id:team.team_id,base:1},definition:{...dir.teams[0]!.definition,name:'新版团队',enabled:false}},()=> 'manual')
    })
    expect(()=>list()).toThrow('新版')
    expect(list(2)).toMatchObject(expected)
  })
})

it('releases two draft references individually without starting either task or changing the selected role',async()=>{
  const {teamDirectory,saveTeam}=await import('../../src/service/role-teams.ts')
  const {localWorkflowWorkspace}=await import('../../src/service/local-workflow-directory.ts')
  await fixture(async()=>ir,async f=>{
    const {host,db,sourceScope}=f
    const {apply,team,intent,role_id}=await assignmentFixture(f)
    const remove=()=>withTx(db,tx=>{
      const ws=localWorkflowWorkspace(tx,sourceScope)!
      const projects=[{id:ws.workspace_id,path:ws.workspace_path}]
      return saveTeam(tx,projects,{action:'team-remove',scope:teamDirectory(tx,projects).scope,request_id:uuidv7(),
        confirmed:true,team_id:team.team_id,base:1},()=> 'manual')
    })
    const edit=(plan:{plan_id:string;content_hash:string},bind:boolean)=>{
      const change={plan_id:plan.plan_id,content_hash:plan.content_hash,assignments:intent.assignments,
        ...(bind&&{team:intent.team}),restrict:[]}
      const preview=host.assignment({...change,action:'preview'},actor,now)
      if(preview.kind!=='preview')throw Error('missing preview')
      expect(remove).toThrow('关联草稿')
      const request={...change,action:'apply' as const,preview_hash:preview.preview_hash,confirmed:true as const,operation_id:uuidv7()}
      const saved=host.assignment(request,actor,now)
      if(saved.kind!=='applied')throw Error('missing successor')
      expect(host.assignment(request,actor,now)).toEqual(saved)
      expect(saved.plan.proposal.steps[0]?.role_binding).toMatchObject({role_id,version:1})
      expect(saved.plan.brief.assignment_stamp?.team?.id).toBe(bind?team.team_id:undefined)
      return saved.plan
    }
    const first=host.assignment(apply,actor,now)
    if(first.kind!=='applied')throw Error('missing first draft')
    const second=edit((await host.propose(input,actor,now)).view,true)
    const count=()=>host.listDrafts(actor,undefined,{team:team.team_id}).total
    expect(count()).toBe(2)
    const one=edit(first.plan,false)
    expect(count()).toBe(1)
    expect(remove).toThrow('关联草稿')
    const two=edit(second,false)
    expect(count()).toBe(0)
    expect(remove()).toMatchObject({operation:'remove'})
    expect(host.listDrafts(actor).items.map(d=>d.plan_id).sort()).toEqual([one.plan_id,two.plan_id].sort())
    const assigned=()=>host.listDrafts(actor,undefined,{role:role_id}).items
    expect(assigned().map(d=>d.team_notice)).toEqual([undefined,undefined])
    withTx(db,tx=>mutateRole(tx,{action:'set-enabled',role_id,base:1,enabled:false},new Set(),new Set([sourceScope])))
    expect(assigned().map(d=>d.team_notice)).toEqual(['执行角色已变更','执行角色已变更'])
    expect(()=>host.confirm({plan_id:one.plan_id,content_hash:one.content_hash,confirmed:true},actor,now)).toThrow(/角色版本/)
    withTx(db,tx=>mutateRole(tx,{action:'set-enabled',role_id,base:2,enabled:true},new Set(),new Set([sourceScope])))
    expect(assigned().map(d=>d.team_notice)).toEqual(['执行角色已变更','执行角色已变更'])
    expect(db.raw.prepare('SELECT COUNT(*) n FROM runs').get()).toMatchObject({n:0})
  })
})

it('orders two parallel workers in a private copy, leaving the published template and original approval unchanged',async()=>{
  const goal='从aihot和B站汇总今天的ai热点'
  const ids=['collect_a','collect_b','merge']
  const definition:WorkflowDoc={name:'核验',
    nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
      ...ids.map((node_id,i)=>({node_id,type:'agent' as const,title:node_id,position:{x:100+i*100,y:0},config:{side_effect_policy:'pure' as const}}))],
    edges:[{from:'start',to:'collect_a'},{from:'start',to:'collect_b'},{from:'collect_a',to:'merge'},{from:'collect_b',to:'merge'}]}
  const steps=ids.map((node_id,i)=>({...ir.steps[0],node_id,...(i<2&&{source_fragment_ids:[],source_quotes:[{fragment_id:'s1.1',quote:i===0?'aihot':'B站'}]})}))
  await fixture(async()=>({...ir,steps,deliverables:steps.map(({node_id})=>({...ir.deliverables[0],node_id}))}),async f=>{
    const {host,db,catalog}=f
    const {view}=await host.propose({goal,requirements:[],requirements_contract:{...contract,sources:[{message_id:'m',text:goal}]}},actor,now)
    const base={plan_id:view.plan_id,content_hash:view.content_hash}
    const intent={...base,order:[{before:'collect_a',after:'collect_b'}],assignments:[],restrict:[]}
    const opts=host.assignment({...base,action:'options'},actor,now)
    expect(opts).toMatchObject({kind:'options',order:{choices:expect.arrayContaining([[1,2]])}})
    const rows=()=>db.raw.prepare("SELECT count(*) AS n FROM workflows").get()
    const original=rows()
    const preview=host.assignment({...intent,action:'preview'},actor,now)
    if(preview.kind!=='preview')throw Error()
    expect(rows()).toEqual(original)
    expect(preview.changes[0]?.title).toContain('执行顺序')
    const apply={...intent,action:'apply' as const,preview_hash:preview.preview_hash,operation_id:uuidv7(),confirmed:true as const}
    expect(()=>host.assignment({...apply,order:[...intent.order,{before:'collect_b',after:'collect_a'}]},actor,now)).toThrow()
    expect(()=>host.assignment({...apply,order:[{before:'merge',after:'collect_a'}]},actor,now)).toThrow()
    expect(()=>host.assignment({...apply,preview_hash:'d'.repeat(64)},actor,now)).toThrow()
    expect(rows()).toEqual(original)
    const result=host.assignment(apply,actor,now)
    if(result.kind!=='applied')throw Error()
    const next=result.plan
    expect(next.proposal.workflow_id).not.toBe('review')
    expect(next.proposal.steps.find(s=>s.node_id==='collect_b')?.depends_on).toEqual(['collect_a'])
    expect(host.assignment(apply,actor,now)).toEqual(result)
    expect(rows()).toEqual({n:2})
    expect(catalog.get('review','1').edges).not.toContainEqual({from:'collect_a',to:'collect_b'})
    expect(()=>host.confirm({...base,confirmed:true},actor,now)).toThrow()
    expect(db.raw.prepare('SELECT * FROM runs').all()).toHaveLength(0)
    const launched=host.confirm({plan_id:next.plan_id,content_hash:next.content_hash,confirmed:true},actor,now)
    expect(db.raw.prepare('SELECT workflow_id FROM runs WHERE run_id=?').get(launched.run_id)).toMatchObject({workflow_id:next.proposal.workflow_id})
    const map=readRunTrace(db,{run_id:launched.run_id,map:'full'}).data.map
    expect(map?.edges).toContainEqual([1,2])
    expect(map?.edges).toHaveLength(3)
    expect(catalog.get(next.proposal.workflow_id,'1').edges).toContainEqual({from:'collect_a',to:'collect_b'})
    expect(()=>host.assignment({...apply,operation_id:uuidv7()},actor,now)).toThrow()
  },definition)
})
