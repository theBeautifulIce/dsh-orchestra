import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {fixedWorkflowRiskGuard,planRiskIssue} from '../../src/core/plan-risk.ts'
import {countNativePublications} from '../../src/service/native-publication-count.ts'
const id='orchestra_dev_parallel',base='a'.repeat(40),profile_sha256='b'.repeat(64)
function fixture(rounds=1){
 const brief={workflow_id:id,workflow_version:'1',requirements_contract:{}}
 const check={id:'check_a',bin:'node',bin_sha256:'c'.repeat(64),args:['check-a.mjs'],cwd:'.',timeout_ms:1000,command_sha256:'d'.repeat(64)}
 const rule={execution_environment:'trusted-local-test',base,profile_sha256,edit_nodes:['a','b']}
 const nodes=['a','b','verify'].map(id=>({id,type:'agent',sideEffectPolicy:'pure',declaredTools:[],dependsOn:id==='verify'?['a','b']:[]}))
 const workflow={workflowId:id,version:'1',nodes}
 const plan={workflow_id:id,workflow_version:'1',steps:nodes.map(n=>({node_id:n.id,depends_on:n.dependsOn,tools:[]})),deliverables:nodes.map(n=>{const role=n.id==='verify'?'verify':'edit';return {node_id:n.id,acceptance:{kind:'artifact',file_name:`orchestra-dev-${role}.json`,development:{...rule,role,files:role==='edit'?[n.id+'.mjs']:[],checks:role==='verify'?[check]:[],max_repair_rounds:role==='verify'?rounds:0,repair_files:role==='verify'&&rounds?['a.mjs']:[]}}}})}
 return {brief,plan,workflow}
}
const risk=(runtime_guard,node_id='verify',severity='high')=>({severity,description:'运行期条件',mitigation:'由固定宿主门控处理',runtime_guard,node_id})
const issue=(r,f=fixture(),cited=false)=>planRiskIssue(r,f.brief,f.plan,f.workflow,cited,true)
test('Already-launched legacy compatibility: actual bound verifier permits check result and conditional repair, with the original high severity',()=>{
 for(const guard of ['development_check_result','development_repair_gate'])assert.equal(issue(risk(guard)),undefined)
 assert.equal(issue(risk('development_stop_on_failure'),fixture(0)),undefined)
 assert.ok(issue(risk('development_repair_gate'),fixture(0)))
 assert.ok(issue(risk('development_stop_on_failure'),fixture(1)))
})
test('every explicit missing precondition blocks at all severity levels, including contradictory runtime or gap claims',()=>{
 for(const severity of ['low','medium','high']){
  assert.match(issue({...risk(undefined,'verify',severity),precondition_unmet:true}),/启动前置条件未满足/)
  assert.match(issue({...risk('development_check_result','verify',severity),precondition_unmet:true}),/启动前置条件未满足/)
 }
 assert.ok(issue(risk(undefined)))
 assert.ok(issue({...risk('development_check_result'),partial_result:{quote:'fake'}},fixture(),true))
 assert.ok(issue({...risk(undefined,'verify','low'),partial_result:{quote:'fake'}}))
 assert.equal(issue({...risk(undefined),partial_result:{}},fixture(),true),undefined)
})
test('wrong workflow, missing binding, mismatched editor, wrong role, wrong version and unauthorized tool fail closed',()=>{
 const mutations=[f=>{f.brief.workflow_id='other'},f=>{f.workflow.version='2'},f=>{f.plan.deliverables.pop()},f=>{f.plan.deliverables[0].acceptance.development.profile_sha256='0'.repeat(64)},f=>{f.plan.steps[0].tools=['other']},f=>{f.plan.steps[2].depends_on=['a']},f=>{f.workflow.nodes[2].dependsOn=['a']},f=>{f.workflow.nodes[0].sideEffectPolicy='irreversible'}]
 for(const m of mutations){const f=fixture();m(f);assert.ok(issue(risk('development_check_result'),f))}
 assert.ok(issue(risk('development_check_result','a')))
})
test('bounded waiting and real fail-closed approval are runtime controls, not pre-start approvals',()=>{
 const wait={type:'wait',wait:{wait_kind:'event',match:{type:'x'},max_wait_ms:1000}}
 const approval={type:'approval',approval:{prompt:'批准',on_timeout:'fail'}}
 assert.equal(fixedWorkflowRiskGuard(wait),'workflow_wait_timeout');assert.equal(fixedWorkflowRiskGuard(approval),'workflow_approval_timeout')
 assert.equal(fixedWorkflowRiskGuard({...wait,wait:{...wait.wait,max_wait_ms:0}}),undefined)
 assert.equal(fixedWorkflowRiskGuard({...approval,approval:{...approval.approval,on_timeout:'continue'}}),undefined)
 for(const n of [wait,approval]){
  const guard=fixedWorkflowRiskGuard(n),workflow={workflowId:'fixed',version:'1',nodes:[{id:'gate',type:n.type,declaredTools:[],dependsOn:[],runtime_risk_guard:guard}]}
  const plan={workflow_id:'fixed',workflow_version:'1',steps:[{node_id:'gate',depends_on:[],tools:[]}],deliverables:[]}
  assert.equal(planRiskIssue(risk(guard,'gate'),{},plan,workflow,false),undefined)
  assert.ok(planRiskIssue(risk(guard,'gate'),{},plan,{...workflow,nodes:[{...workflow.nodes[0],runtime_risk_guard:undefined}]},false))
  assert.ok(planRiskIssue({...risk(guard,'gate'),precondition_unmet:true},{},plan,workflow,false))
 }
})
test('real SQLite counts host evidence separately only on approved managed nodes; malformed or ordinary rows still count',()=>{
 const db=new DatabaseSync(':memory:');try{
  db.exec('CREATE TABLE artifacts(artifact_id TEXT,evidence_index TEXT); CREATE TABLE artifact_contents(artifact_id TEXT,node_run_id TEXT,file_name TEXT)')
  const add=(id,name,kind,node='n')=>{db.prepare('INSERT INTO artifacts VALUES (?,?)').run(id,kind===null?null:JSON.stringify({kind}));db.prepare('INSERT INTO artifact_contents VALUES (?,?,?)').run(id,node,name)}
  for(let i=0;i<7;i++)add('dev_'+i,'orchestra-dev-'+i+'.json','orchestra.development.v1')
  for(let i=0;i<8;i++)add('out_'+i,'extra-'+i+'.md',null)
  add('chat_x','正文.md','orchestra.chat-text.v1');add('dev_other','other.json','orchestra.development.v1','other')
  const tx={get:(sql,args)=>db.prepare(sql).get(...args)}
  assert.equal(countNativePublications(tx,'n',false,true),8)
  assert.equal(countNativePublications(tx,'n',false,false),15)
  assert.equal(countNativePublications(tx,'n',true,true),1)
  add('out_invalid','ordinary.json','orchestra.development.v1')
  assert.equal(countNativePublications(tx,'n',false,true),9)
 }finally{db.close()}
})
