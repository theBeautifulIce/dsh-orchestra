import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { sha256Hex } from '../../src/core/canonical.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { bindDevelopmentProposal, createDevelopmentHost, developmentPlanningGuide } from '../../src/service/development-host.ts'
import { createTaskPlanningHost, evaluateTaskPlanQuality, deliveryCapabilityIssues, type TaskPlanProposal, type TaskPlanView } from '../../src/service/task-planning.ts'
import type { ProjectContextSource } from '../../src/service/project-shared-context.ts'
import { openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { bumpEpoch } from '../../src/infra/db/open.ts'
import { ToolRegistry } from '../../src/executor/tools.ts'
import { WorkflowCatalog } from '../../src/service/workflows.ts'
import { createWorkflow, publishDraft } from '../../src/service/commands/workflows.ts'
import { localProfileAuthority, localProfileLedgerName, claimLocalProfileLedgerStartup } from '../../src/service/local-profile-authority.ts'
import { deriveLedgerSecret, ledgerIdentity } from '../../src/service/local-task-ownership.ts'
import { registerLocalExecutionSource } from '../../src/service/local-task-authority.ts'
import { mutateRole } from '../../src/service/fixed-roles.ts'
import { freshLedger, seed, TEST_SECRET } from '../fixtures/ledger.ts'
const paths: string[]=[]
afterEach(()=>{vi.unstubAllEnvs();for(const dir of paths.splice(0))rmSync(dir,{recursive:true,force:true})})
function fixture(){
  const root=mkdtempSync(join(tmpdir(),'orchestra-dev-contract-'));paths.push(root)
  const repo=join(root,'repo'),jobs=join(root,'jobs'),file=join(root,'profile.json');mkdirSync(repo);mkdirSync(jobs)
  const workflow_id='orchestra_dev_fixture', workflow_hash='a'.repeat(64)
  const env={DSH_ORCHESTRA_TEST_LAB:root,DSH_HOME:join(root,'dsh-home'),APPDATA:join(root,'appdata'),LOCALAPPDATA:join(root,'localappdata')}; for(const [key,value] of Object.entries(env)){if(key!=='DSH_ORCHESTRA_TEST_LAB')mkdirSync(value);vi.stubEnv(key,value)}
  const node=realpathSync(process.execPath)
  const profile={version:2,allow_execute_candidate_code:true,execution_environment:'trusted-local-test',accept_same_user_risk:true,max_repair_rounds:0,repair_files:[],lab:root,dsh_home:env.DSH_HOME,repo,jobs,git:node,base:'c'.repeat(40),workflow_id,workflow_version:'1',workflow_hash,editor:{edit:['src/a.ts']},verifier:'verify',author_name:'Fixture',author_email:'fixture@example.invalid',checks:[{id:'check',bin:node,bin_sha256:sha256Hex(readFileSync(node)),args:['test.js'],cwd:'.',timeout_ms:10_000}]}
  writeFileSync(file,JSON.stringify(profile));vi.stubEnv('DSH_ORCHESTRA_DEVELOPMENT_PROFILE',file)
  const source:ProjectContextSource={workspaceRoot:repo,isAuthorized:()=>true,read:async()=>({text:'',eof:true})}
  const brief:TaskPlanView['brief']={goal:'修改文件',requirements:[],workflow_id,workflow_version:'1',requirements_contract:{version:1,start_policy:'immediate',sources:[{message_id:'m1',text:'修改文件'}],constraints:[]}}
  const proposal:TaskPlanProposal={title:'研发',workflow_id,workflow_version:'1',steps:[{node_id:'edit',description:'编辑',goal_ids:['goal'],depends_on:[],tools:[],complexity:'standard',model_reason:'简单编辑'},{node_id:'verify',description:'验证',goal_ids:['goal'],depends_on:['edit'],tools:[],complexity:'standard',model_reason:'验证'}],deliverables:[{title:'说明',node_id:'edit',goal_ids:['goal'],acceptance:{kind:'chat/text_result'}}],risks:[]}
  const workflow={nodes:[{id:'edit',type:'agent',sideEffectPolicy:'pure',declaredTools:[]},{id:'verify',type:'agent',sideEffectPolicy:'pure',declaredTools:[]}]}
  return {source,brief,proposal,workflow,workflow_hash,file,profile}
}
describe('development contract on the production planning/host boundary',()=>{
  it('only the host binds the exact edit/check obligations; launch detects any profile change',()=>{const f=fixture(),bound=bindDevelopmentProposal(f.source,f.brief,f.proposal,f.workflow_hash,false,f.workflow);expect(bound.deliverables).toHaveLength(2);expect(bound.risks.some(r=>r.description.includes('已替换'))).toBe(true);expect(bound.deliverables.filter(d=>d.acceptance.kind==='artifact').map(d=>d.node_id)).toEqual(['edit','verify']);expect(bindDevelopmentProposal(f.source,f.brief,bound,f.workflow_hash,true,f.workflow)).toEqual(bound);expect(()=>bindDevelopmentProposal(f.source,f.brief,bound,f.workflow_hash,false,f.workflow)).toThrow();writeFileSync(f.file,JSON.stringify({...f.profile,checks:[{...f.profile.checks[0],args:['other.js']}]}));expect(()=>bindDevelopmentProposal(f.source,f.brief,bound,f.workflow_hash,true,f.workflow)).toThrow()})
  it('keeps only approved exact extra files and never rewrites previously approved ordinary obligations',()=>{
    const f=fixture();writeFileSync(f.file,JSON.stringify({...f.profile,extra_artifacts:{verify:['review.md']}}))
    const extra={title:'独立设计说明',node_id:'verify',goal_ids:['goal'],acceptance:{kind:'artifact' as const,file_name:'review.md',minimum_bytes:1}}
    const p={...f.proposal,deliverables:[...f.proposal.deliverables,extra,{...extra,title:'重复验证报告',acceptance:{...extra.acceptance,file_name:'verify-report.md'}}]}
    const bound=bindDevelopmentProposal(f.source,f.brief,p,f.workflow_hash,false,f.workflow)
    expect(bound.deliverables).toHaveLength(3);expect(bound.deliverables[0]).toEqual(extra)
    expect(bindDevelopmentProposal(f.source,f.brief,bound,f.workflow_hash,true,f.workflow)).toEqual(bound)
    expect(()=>bindDevelopmentProposal(f.source,f.brief,{...p,deliverables:[...p.deliverables,extra]},f.workflow_hash,false,f.workflow)).toThrow()
    const old={...bound,deliverables:[f.proposal.deliverables[0]!,...bound.deliverables]}
    expect(bindDevelopmentProposal(f.source,f.brief,old,f.workflow_hash,true,f.workflow)).toEqual(old)
  })
  it('rejects implicit selection, changed workflow, missing dependencies and unauthorized source',()=>{const f=fixture();expect(()=>bindDevelopmentProposal(f.source,{...f.brief,workflow_id:undefined},f.proposal,f.workflow_hash,false,f.workflow)).toThrow();expect(()=>bindDevelopmentProposal(f.source,f.brief,f.proposal,'0'.repeat(64),false,f.workflow)).toThrow();expect(()=>bindDevelopmentProposal(f.source,f.brief,{...f.proposal,steps:f.proposal.steps.map(s=>({...s,depends_on:[]}))},f.workflow_hash,false,f.workflow)).toThrow();expect(()=>bindDevelopmentProposal({...f.source,isAuthorized:()=>false},f.brief,f.proposal,f.workflow_hash,false,f.workflow)).toThrow()})
  it('admits the cited protection of original workspace and fixed test scripts, rejects blanket write bans and overlap',()=>{
    const f=fixture(),quote='不要修改测试脚本或原工作区',contract=f.brief.requirements_contract!
    const brief={...f.brief,requirements_contract:{...contract,sources:[{message_id:'m1',text:quote}],constraints:[{id:'c1',source_message_id:'m1',kind:'preserve_input' as const,target:'测试脚本或原工作区',quote}]}}
    expect(bindDevelopmentProposal(f.source,brief,f.proposal,f.workflow_hash,false,f.workflow).deliverables).toHaveLength(2)
    expect(()=>bindDevelopmentProposal(f.source,{...brief,requirements_contract:{...brief.requirements_contract,constraints:[{id:'c2',source_message_id:'m1',kind:'no_workspace_files' as const,quote:'禁止写工作区'}]}},f.proposal,f.workflow_hash,false,f.workflow)).toThrow()
    writeFileSync(f.file,JSON.stringify({...f.profile,editor:{edit:['test.js']}}))
    expect(()=>bindDevelopmentProposal(f.source,brief,f.proposal,f.workflow_hash,false,f.workflow)).toThrow()
  })
  it('ordinary nodes do not gain the development port, even with a locally configured profile',async()=>{fixture();const {db,dir}=freshLedger();paths.push(dir);try{seed(db);const host=createDevelopmentHost(db,TEST_SECRET,undefined);expect(host.role('nr1')).toBeUndefined();await expect(host.call({node_run_id:'nr1',attempt:1,action_generation:1,executor_session_id:'s'},{action:'write',path:'src/a.ts',expected_sha256:null,text:'x'},new AbortController().signal,()=>{})).rejects.toThrow()}finally{db.raw.close()}})
})

it('受控研发计划纠正普通角色分派，确认后以宿主批准的编辑和验证身份派发',async()=>{
  const f=fixture(), workflowId=f.proposal.workflow_id, root=dirname(f.source.workspaceRoot)
  const actor='local-dsh:operator', now=new Date().toISOString(), roleId=uuidv7()
  const workspace={id:'development-fixture',path:f.source.workspaceRoot}
  const sourceScope=ledgerIdentity(workspace,'draft-session',actor)
  const authority=localProfileAuthority(join(root,'profile'),actor)
  const secret=deriveLedgerSecret('a'.repeat(64),authority.identity), file=join(root,localProfileLedgerName(authority))
  bumpEpoch(file,tx=>claimLocalProfileLedgerStartup(tx,authority,secret))
  const db=openDb(file)
  try {
    applySteps(db,loadSteps(defaultMigrationsDir()))
    const registry=new ToolRegistry(), catalog=new WorkflowCatalog('S6',db,()=>true,registry)
    const published=withTx(db,tx=>{
      registerLocalExecutionSource(tx,{workspaceId:workspace.id,workspacePath:workspace.path,sessionId:'draft-session',identity:sourceScope})
      mutateRole(tx,{action:'save',role_id:roleId,base:0,definition:{...defaultRole,name:'代码审查员',brief:'阅读候选修改'}},new Set(),new Set([sourceScope]))
      createWorkflow(tx,{workflowId,name:'受控研发',actor,now,localSourceScope:sourceScope,definition:{
        name:'受控研发',
        nodes:[
          {node_id:'start',type:'trigger',title:'开始',position:{x:0,y:0}},
          {node_id:'edit',type:'agent',title:'编辑',position:{x:100,y:0},config:{side_effect_policy:'pure'}},
          {node_id:'verify',type:'agent',title:'验证',position:{x:200,y:0},config:{side_effect_policy:'pure'}},
        ],
        edges:[{from:'start',to:'edit'},{from:'edit',to:'verify'}],
      }})
      return publishDraft(tx,{workflowId,revision:1,baseVersion:0,note:'固定版本',actor,now,localSourceScope:sourceScope},
        {registeredNodeTypes:new Set(['agent']),publishedVersions:()=>false})
    })
    catalog.adopt(published.definition,published.definition_hash)
    writeFileSync(f.file,JSON.stringify({...f.profile,workflow_hash:published.definition_hash}))
    let calls=0
    const host=createTaskPlanningHost(db,catalog,registry,{
      localSourceScope:()=>sourceScope,
      developmentPlanningGuide:brief=>developmentPlanningGuide(f.source,brief),
      bindDevelopment:(...args)=>bindDevelopmentProposal(f.source,...args),
      async propose(offered){
        expect(offered.fixed_roles).toBeUndefined()
        expect(offered.development_roles).toMatchObject({editor:['edit'],verifier:'verify'})
        calls++
        if(calls===2)expect(offered.planner_correction?.fields).toEqual(['fixed_role_id','fixed_role_version'])
        return {
          title:f.proposal.title, workflow_id:workflowId, workflow_version:'1', open_conditions:[],
          deliverables:f.proposal.deliverables,
          steps:f.proposal.steps.map(({description:_,depends_on:__,...step})=>({
            ...step, source_fragment_ids:offered.source_fragments!.map(source=>source.id),
            ...(calls===1&&step.node_id==='edit'&&{fixed_role_id:roleId,fixed_role_version:1,fixed_role_reason:'熟悉候选修改'}),
          })),
        }
      },
    })
    const {view}=await host.propose({...f.brief,requirements:[]},actor,now)
    expect(calls).toBe(2)
    expect(view.quality.ready).toBe(true)
    expect(view.proposal.steps.every(step=>!step.role_binding&&!step.fixed_role_id)).toBe(true)
    const run=host.confirm({plan_id:view.plan_id,content_hash:view.content_hash,confirmed:true},actor,now)
    const development=createDevelopmentHost(db,secret,f.source)
    const rows=db.raw.prepare('SELECT node_id,node_run_id FROM node_runs WHERE run_id=? ORDER BY node_id').all(run.run_id)
    expect(rows.map(row=>[row.node_id,development.role(String(row.node_run_id))])).toEqual([['edit','edit'],['verify','verify']])
  } finally { db.raw.close() }
})

// Exercise the real planner quality function after the host adds its immutable obligations.
it('binds host facts separately from free-form risk, without changing legacy approved hashes',()=>{
 const f=fixture(), workflow={workflowId:f.brief.workflow_id!,version:'1',title:'研发',nodes:f.workflow.nodes.map(n=>({...n,toolAllow:[],dependsOn:n.id==='verify'?['edit']:[]}))}
 const risks:TaskPlanProposal['risks']=[{severity:'high',description:'首次验证失败时直接保留证据',mitigation:'零修复预算，失败即收口',node_id:'verify',runtime_guard:'development_stop_on_failure'}]
 const bound=bindDevelopmentProposal(f.source,f.brief,{...f.proposal,risks},f.workflow_hash,false,workflow)
 expect(evaluateTaskPlanQuality(f.brief,bound,workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,bound,workflow,true).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,{...bound,risks:[]},workflow).ready).toBe(true)
 const {risk_policy: _policy,...legacy}=bound
 expect(evaluateTaskPlanQuality(f.brief,legacy,workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,legacy,workflow,true).ready).toBe(true)
 expect(evaluateTaskPlanQuality(f.brief,{...bound,risks:[{...risks[0]!,runtime_guard:'development_repair_gate'}]},workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,{...bound,risks:[{...risks[0]!,severity:'low',precondition_unmet:true}]},workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,{...bound,risks:[{...risks[0]!,runtime_guard:undefined}]},workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(f.brief,{...bound,risks:[{...risks[0]!,node_id:'edit'}]},workflow).ready).toBe(false)
 // Approval rebind still detects changed profile, independent of risk classification.
 writeFileSync(f.file,JSON.stringify({...f.profile,max_repair_rounds:1,repair_files:['src/a.ts']}))
 expect(()=>bindDevelopmentProposal(f.source,f.brief,bound,f.workflow_hash,true,workflow)).toThrow()
})
it('the eight ordinary file allowance excludes an exact host-bound receipt, not ordinary artifacts',()=>{
 const f=fixture(),bound=bindDevelopmentProposal(f.source,f.brief,f.proposal,f.workflow_hash,false,f.workflow)
 const receipt=bound.deliverables.find(d=>d.node_id==='verify')!
 const ordinary=Array.from({length:8},(_,i)=>({node_id:'verify',acceptance:{kind:'artifact',file_name:`extra-${i}.md`,minimum_bytes:1}}))
 expect(deliveryCapabilityIssues([...ordinary,receipt])).toEqual([])
 expect(deliveryCapabilityIssues([...ordinary,{node_id:'verify',acceptance:{kind:'artifact',file_name:'extra-9.md',minimum_bytes:1}},receipt])).toHaveLength(1)
})

// Exercise the actual host profile guide, binding and quality gate together.
it('trusted preservation facts do not waive free-form risks or a missing unrelated material',()=>{
 const f=fixture(),quote='不得改动检查脚本和原工作区',contract=f.brief.requirements_contract!
 const brief={...f.brief,requirements_contract:{...contract,sources:[{message_id:'m1',text:quote}],constraints:[{id:'c1',source_message_id:'m1',kind:'preserve_input' as const,target:'检查脚本和原工作区',quote}]}}
 const workflow={workflowId:f.brief.workflow_id!,version:'1',title:'研发',nodes:f.workflow.nodes.map(n=>({...n,toolAllow:[],dependsOn:n.id==='verify'?['edit']:[]}))}
 const risks:TaskPlanProposal['risks']=[{severity:'high',description:'改动检查脚本或原工作区使验收失效',mitigation:'保留原件与固定检查',node_id:'verify'}]
 const guide=developmentPlanningGuide(f.source,brief)
 expect(guide.preservation_constraints).toEqual([{id:'c1',quote,target:'检查脚本和原工作区'}])
 const original=bindDevelopmentProposal(f.source,brief,{...f.proposal,risks},f.workflow_hash,false,workflow)
 expect(evaluateTaskPlanQuality(brief,original,workflow).ready).toBe(false)
 const reviewed:TaskPlanProposal['risks']=risks.map(r=>({...r,runtime_guard:'development_preserve_inputs',guard_constraint_id:'c1'}))
 const bound=bindDevelopmentProposal(f.source,brief,{...f.proposal,risks:reviewed},f.workflow_hash,false,workflow)
 expect(evaluateTaskPlanQuality(brief,bound,workflow).ready).toBe(false)
 expect(evaluateTaskPlanQuality(brief,{...bound,risks:[]},workflow).ready).toBe(true)
 for(const severity of ['low','medium','high'] as const)expect(evaluateTaskPlanQuality(brief,{...bound,risks:[{...reviewed[0]!,severity,description:'保持原件不变，但缺少纸质色卡编号'}]},workflow).ready).toBe(false)
 expect(bound.deliverables).toEqual(original.deliverables)
 expect(bound.risks[0]?.severity).toBe('high')
 expect(bindDevelopmentProposal(f.source,brief,bound,f.workflow_hash,true,workflow)).toEqual(bound)
 writeFileSync(f.file,JSON.stringify({...f.profile,editor:{edit:['test.js']}}))
 expect(developmentPlanningGuide(f.source,brief).preservation_constraints).toEqual([])
 expect(()=>bindDevelopmentProposal(f.source,brief,bound,f.workflow_hash,true,workflow)).toThrow()
})

it('the requested zero repair budget must match the trusted profile',()=>{
 const f=fixture(),quote='本轮已批准的修复预算为零；实际首次验证失败即保留失败证据并收口，不得再修改或请求追加权限。'
 const contract=f.brief.requirements_contract!
 const brief={...f.brief,requirements_contract:{...contract,sources:[{message_id:'m1',text:quote}],constraints:[{id:'c1',source_message_id:'m1',kind:'development_repair_budget' as const,max_repair_rounds:0,quote}]}}
 const bound=bindDevelopmentProposal(f.source,brief,f.proposal,f.workflow_hash,false,f.workflow)
 expect(bound.risk_policy).toBe('host-facts-v1')
 expect(()=>bindDevelopmentProposal(f.source,{...brief,workflow_id:'ordinary'},{...f.proposal,workflow_id:'ordinary'},f.workflow_hash,false,f.workflow)).toThrow()
 writeFileSync(f.file,JSON.stringify({...f.profile,max_repair_rounds:1,repair_files:['src/a.ts']}))
 expect(()=>bindDevelopmentProposal(f.source,brief,bound,f.workflow_hash,true,f.workflow)).toThrow()
})
