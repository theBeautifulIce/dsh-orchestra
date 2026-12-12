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
import { mutateRole } from '../../src/service/fixed-roles.ts'

const now='2026-11-28T00:00:00.000Z', actor='local-dsh:operator'
const text='计算 10000−7600，只在聊天中交付结果。'
const contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text}],constraints:[]})
const input={goal:'计算余额',requirements:[],workflow_id:'review',workflow_version:'1',requirements_contract:contract}
const ir={title:'余额核验',workflow_id:'review',workflow_version:'1',steps:[{node_id:'calc',source_fragment_ids:['s1.1'],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'}],deliverables:[{title:'计算结果',node_id:'calc',goal_ids:['goal'],acceptance:{kind:'chat/text_result'}}],open_conditions:[]}
async function fixture(propose:TaskPlanningOptions['propose'], run:(f:{host:ReturnType<typeof createTaskPlanningHost>;registry:ToolRegistry;db:ReturnType<typeof openDb>;catalog:WorkflowCatalog;sourceScope:string})=>Promise<void>, definition?:WorkflowDoc){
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
      const host=createTaskPlanningHost(db,catalog,registry,{propose,localSourceScope:()=>origin.identity,timeoutMs:30000})
      await run({host,db,catalog,registry,sourceScope:origin.identity})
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
it('保留步骤的固定命令，纠正缺少该命令授权的角色分派', async () => {
  const workflowId = 'review-fixed-command'
  const command = 'read_registered_sample'
  const localRole = uuidv7(), remoteRole = uuidv7()
  let calls = 0
  await fixture(async offered => {
    expect(offered.fixed_roles).toMatchObject([{ role_id: localRole, version: 1, tools: [] }])
    expect(offered.workflows[0]?.nodes[0]).toMatchObject({ id:'calc', allowsIndependentRole:false, toolAllow:[command] })
    calls++
    if (calls === 2) {
      expect(offered.planner_correction?.fields).toEqual(['fixed_role_id', 'fixed_role_version'])
    }
    return {
      ...ir, workflow_id: workflowId,
      steps: [{ ...ir.steps[0], tools: [command], ...(calls===1 && {
        fixed_role_id: localRole, fixed_role_version: 1, fixed_role_reason: '熟悉余额核验',
      }) }],
    }
  }, async ({ host, db, catalog, registry, sourceScope }) => {
    registry.register({ name:command, capability:'read_only', command:{ bin:process.execPath, args:[] } })
    const published = withTx(db, tx => {
      for (const [id, endpoint] of [[localRole, 'local'], [remoteRole, 'independent']] as const) {
        mutateRole(tx, { action:'save', role_id:id, base:0,
          definition:{ ...defaultRole, name:endpoint, brief:'熟悉余额核验', endpoint, tools:endpoint==='independent'?[command]:[] },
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
    expect(view.proposal.steps[0]).not.toHaveProperty('role_binding')
    const launched=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    expect(resolveApprovedPlanNodeSpecs(db,catalog,registry,{...launched,workflow_id:workflowId,workflow_version:'1'})?.calc?.tools)
      .toMatchObject([{command}])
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
