import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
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

const now='2026-11-28T00:00:00.000Z', actor='local-dsh:operator'
const text='计算 10000−7600，只在聊天中交付结果。'
const contract=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text}],constraints:[]})
const input={goal:'计算余额',requirements:[],workflow_id:'review',workflow_version:'1',requirements_contract:contract}
const ir={title:'余额核验',workflow_id:'review',workflow_version:'1',steps:[{node_id:'calc',source_fragment_ids:['s1.1'],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'}],deliverables:[{title:'计算结果',node_id:'calc',goal_ids:['goal'],acceptance:{kind:'chat/text_result'}}],open_conditions:[]}
async function fixture(propose:TaskPlanningOptions['propose'], run:(f:{host:ReturnType<typeof createTaskPlanningHost>;registry:ToolRegistry;db:ReturnType<typeof openDb>;catalog:WorkflowCatalog})=>Promise<void>, definition?:WorkflowDoc){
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
      await run({host,db,catalog,registry})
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
it('planner with malformed reported conditions gets no correction that might erase the condition',async()=>{
  let calls=0
  await fixture(async()=>{calls++;return {...ir,open_conditions:[{description:'缺少材料'}]}},async({host,db})=>{
    await expect(host.propose(input,actor,now)).rejects.toMatchObject({code:'WORKFLOW_DEFINITION_INVALID'})
    expect(calls).toBe(1);expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
  })
})

it('R12i profile compilation completes a missing join binding before hashing; rejects an omitted independent branch',async()=>{
  const raw='设置名为「预算审核」的审批。只有我批准后才能计算。A 计算 25×16。B 计算 48×12。汇总两个结果。'
  const req=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text:raw}],constraints:[{id:'c1',kind:'approval_before',scope:'steps',gate_name:'预算审核',action:'计算',reviewer:{kind:'operator'},source_message_id:'m',quote:'只有我批准后才能计算'}]})
  const ids=['a','b','report']
  const definition:WorkflowDoc={name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},{node_id:'gate',type:'approval',title:'预算审核',position:{x:100,y:0},config:{prompt:'预算审核',on_timeout:'fail'}},...ids.map((node_id,i)=>({node_id,type:'agent',title:node_id,position:{x:200+i*100,y:0},config:{side_effect_policy:'pure'}}))],edges:[{from:'start',to:'gate'},{from:'gate',to:'a'},{from:'gate',to:'b'},{from:'a',to:'report'},{from:'b',to:'report'}]}
  await fixture(async()=>({...ir,steps:['gate',...ids].map(node_id=>({node_id,source_fragment_ids:node_id==='gate'?[]:['s1.3'],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'})),deliverables:ids.map(node_id=>({node_id,title:node_id,goal_ids:['goal'],acceptance:{kind:'chat/text_result'}})),constraint_bindings:[{constraint_id:'c1',approval_node_id:'gate',protected_node_ids:ids}]}),async({host,db})=>{
    await expect(host.propose({...input,requirements_contract:req},actor,now)).rejects.toMatchObject({code:'WORKFLOW_DEFINITION_INVALID'})
    expect(db.raw.prepare('SELECT COUNT(*) AS n FROM runs').get()).toMatchObject({n:0})
  },definition)
  for(const seed of [['a','b'],['a']])await fixture(async()=>({...ir,steps:['gate',...ids].map(node_id=>({node_id,source_fragment_ids:node_id==='gate'?[]:[`s1.${3+ids.indexOf(node_id)}`],goal_ids:['goal'],tools:[],complexity:'routine',model_reason:'简单算术'})),deliverables:ids.map(node_id=>({node_id,title:node_id,goal_ids:['goal'],acceptance:{kind:'chat/text_result'}})),constraint_bindings:[{constraint_id:'c1',approval_node_id:'gate',protected_node_ids:seed}]}),async({host,db,catalog,registry})=>{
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


it('R12l compiler restores an omitted fixed approval control before hashing, without inventing authorization',async()=>{
  const req=requirementsContractSchema.parse({version:1,start_policy:'plan_only',sources:[{message_id:'m',text}],constraints:[]})
  const definition:WorkflowDoc={name:'核验',nodes:[{node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},{node_id:'gate',type:'approval',title:'核对',position:{x:100,y:0},config:{prompt:'核对',on_timeout:'fail'}},{node_id:'calc',type:'agent',title:'计算',position:{x:200,y:0},config:{side_effect_policy:'pure'}}],edges:[{from:'start',to:'gate'},{from:'gate',to:'calc'}]}
  for(const conditions of [[],[{description:'独立材料缺口',required_resolution:'补齐材料',node_id:'calc'}]])await fixture(async()=>({...ir,open_conditions:conditions}),async({host,db})=>{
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
