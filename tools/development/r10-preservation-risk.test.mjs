import test from 'node:test'
import assert from 'node:assert/strict'
import {planRiskIssue} from '../../src/core/plan-risk.ts'
import {citedDevelopmentPreservations} from '../../src/core/development-access.ts'
const id='orchestra_dev_parallel',base='a'.repeat(40),profile_sha256='b'.repeat(64)
const quote='不得改动检查脚本和原工作区'
const risk={severity:'high',description:'改动检查脚本或原工作区会使故障注入验收失效。',mitigation:'仅由宿主在隔离工作区生成允许文件内的补丁与回执，保持检查脚本和原工作区不变。',node_id:'verify'}
const guard={...risk,runtime_guard:'development_preserve_inputs',guard_constraint_id:'c1'}
const guide={verifier:'verify',runtime_risk_guards:['development_check_result','development_stop_on_failure','development_preserve_inputs'],preservation_constraints:[{id:'c1',quote,target:'检查脚本和原工作区'}]}
function fixture(){
 const brief={workflow_id:id,workflow_version:'1',requirements_contract:{sources:[{message_id:'source',text:'在隔离工作区运行。'+quote+'。'}],constraints:[{id:'c1',kind:'preserve_input',source_message_id:'source',quote,target:'检查脚本和原工作区'}]}}
 const check={id:'check_a',bin:'D:\\NodeJs\\node.exe',bin_sha256:'c'.repeat(64),args:['check-slow.mjs'],cwd:'.',timeout_ms:35000,command_sha256:'d'.repeat(64)}
 const rule={execution_environment:'trusted-local-test',base,profile_sha256,edit_nodes:['edit_a','edit_b']}
 const nodes=['edit_a','edit_b','verify'].map(id=>({id,type:'agent',sideEffectPolicy:'pure',declaredTools:[],dependsOn:id==='verify'?['edit_a','edit_b']:[]}))
 const workflow={workflowId:id,version:'1',nodes}
 const plan={workflow_id:id,workflow_version:'1',steps:nodes.map(n=>({node_id:n.id,depends_on:n.dependsOn,tools:[]})),deliverables:nodes.map(n=>{const role=n.id==='verify'?'verify':'edit';return {node_id:n.id,acceptance:{kind:'artifact',file_name:`orchestra-dev-${role}.json`,development:{...rule,role,files:role==='edit'?[n.id==='edit_a'?'a.mjs':'b.mjs']:[],checks:role==='verify'?[check,{...check,id:'check_b',args:['check-b.mjs']}]:[],max_repair_rounds:0,repair_files:[]}}}})}
 return {brief,plan,workflow}
}
const issue=(r,f=fixture(),legacy=false)=>planRiskIssue(r,f.brief,f.plan,f.workflow,false,legacy)
test('new development plans never use a risk reference to waive an independent prerequisite',()=>{
 for(const severity of ['low','medium','high']){
  for(const description of [risk.description,'必须先取得纸质色卡编号，当前缺少编号','保持检查脚本不变，但必须先取得纸质色卡编号，当前缺少编号']){
   for(const runtime_guard of ['development_preserve_inputs','development_check_result','development_stop_on_failure','development_repair_gate'])assert.ok(issue({...guard,severity,description,runtime_guard}))
  }
  assert.ok(issue({...risk,severity,precondition_unmet:true}));assert.ok(issue({...risk,severity,partial_result:{}}))
 }
 assert.ok(issue(risk));assert.equal(issue({...risk,severity:'low'}),undefined)
 // Only hash-bound already-launched legacy plans retain their original rule.
 assert.equal(issue(guard,fixture(),true),undefined)
 assert.ok(issue({...guard,precondition_unmet:true},fixture(),true))
})
test('protection must be cited and the exact entry paths outside approved edit and repair scopes',()=>{
 const mutations=[f=>{f.brief.requirements_contract.sources[0].text='other'},f=>{f.brief.requirements_contract.constraints[0].quote='不得改动所有文件'},f=>{f.plan.deliverables[0].acceptance.development.files=['check-slow.mjs']},f=>{const v=f.plan.deliverables[2].acceptance.development;v.max_repair_rounds=1;v.repair_files=['check-b.mjs']},f=>{f.plan.deliverables[2].acceptance.development.checks[0].args=['-e','anything']},f=>{f.plan.deliverables[1].acceptance.development.profile_sha256='0'.repeat(64)},f=>{f.workflow.nodes[0].declaredTools=['unknown']},f=>{f.plan.steps[0].tools=['unknown']}]
 for(const mutate of mutations){const f=fixture();mutate(f);assert.ok(issue(guard,f,true))}
 assert.equal(citedDevelopmentPreservations(fixture().brief.requirements_contract,{editor:{a:['a.mjs']},repair_files:[],checks:fixture().plan.deliverables[2].acceptance.development.checks})[0]?.id,'c1')
})
