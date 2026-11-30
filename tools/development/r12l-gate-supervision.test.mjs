import {test} from 'node:test'
import assert from 'node:assert/strict'
import {completeFixedControlSteps,bindSourceSteps,planningSourceFragments,openConditionRisks,sourceBoundStepIssues} from '../../src/core/source-bound-planning.ts'
import {engineV2ConditionIssues,compileEngineV2Contract,assertEngineV2Contract} from '../../src/core/engine-v2-contract.ts'
import {decideNativeReview,NATIVE_REVIEW_EVENT,NATIVE_REVIEW_TIMEOUT_MS} from '../../src/core/execution-permissions.ts'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,defaultMigrationsDir,loadSteps} from '../../src/infra/db/migrate.ts'
import {appendNodeRunEvent,chainIsIntact,readChain,readChainHead} from '../../src/infra/db/ledger.ts'
import {recordNativeReview} from '../../src/service/native-review-receipt.ts'
const nodes=[{id:'approve',type:'approval',dependsOn:[],declaredTools:[],runtime_risk_guard:'workflow_approval_timeout'},
 {id:'wait',type:'wait',dependsOn:['approve'],declaredTools:[],runtime_risk_guard:'workflow_wait_timeout'},
 {id:'worker',type:'agent',dependsOn:['wait'],declaredTools:[]}]
const src=[{message_id:'m',text:'先审批，再等待信号，处理资料。'}]
const provided=[{node_id:'worker',source_fragment_ids:['s1.1'],goal_ids:['g']}]
const create=n=>({node_id:n.id,source_fragment_ids:[],goal_ids:[]})
const fill=(s=provided,n=nodes)=>completeFixedControlSteps(s,n,create)
const bind=(s=provided,n=nodes)=>bindSourceSteps(fill(s,n),n,planningSourceFragments(src))
test('fixed control compilation completes the published approval and wait, leaves original agent and exact graph intact',()=>{
 const plan=bind();assert.deepEqual(plan.map(x=>x.node_id),['approve','wait','worker']);assert.deepEqual(plan.map(x=>x.depends_on),[[],['approve'],['wait']]);assert.deepEqual(plan[2].goal_ids,['g']);assert.deepEqual(sourceBoundStepIssues(plan,nodes,src),[]);assert.equal(provided.length,1);assert.deepEqual(fill(fill()),fill())
})
test('missing executable step, unproven guard, foreign/duplicate step, conditional or tool-bearing control still fail strict compilation',()=>{
 for(const [s,n] of [[[],nodes],[provided,nodes.map(x=>x.id==='approve'?{...x,runtime_risk_guard:undefined}:x)],[provided,nodes.map(x=>x.id==='wait'?{...x,conditionalFanout:true}:x)],[provided,nodes.map(x=>x.id==='wait'?{...x,declaredTools:['read']}:x)],[[...provided,...provided],nodes],[[...provided,{node_id:'foreign',source_fragment_ids:[]}],nodes],[provided,[...nodes,{id:'tool',type:'tool',dependsOn:[],declaredTools:['read']}]]])assert.throws(()=>bind(s,n),e=>e?.code==='WORKFLOW_DEFINITION_INVALID')
})
test('runtime control completion cannot erase independent missing conditions or tamper with binding',()=>{
 const p={workflow_id:'w',workflow_version:'1',steps:bind(),deliverables:[],risks:openConditionRisks([{description:'权限缺失',required_resolution:'授权'}])};const brief={sources:src};const h='a'.repeat(64);const b={...p,engine_contract:compileEngineV2Contract(brief,p,h,h)};assert.equal(engineV2ConditionIssues(b.risks).length,1);assert.throws(()=>assertEngineV2Contract(brief,b,h,h),e=>e?.code==='VERDICT_POLICY_UNMET');assert.throws(()=>assertEngineV2Contract(brief,{...b,risks:[]},h,h),e=>e?.code==='CONFIRMATION_MISMATCH');assert.equal(engineV2ConditionIssues([{severity:'low',description:'untrusted',mitigation:'x',runtime_guard:'workflow_approval_timeout'}]).length,1)
})
test('one reviewer policy never treats a model effect classification as a host grant',()=>{
 for(const host of ['read','workspace_write','external_write','unknown'])for(const effect of ['read','workspace_write','external_write','unknown'])for(const decision of ['allow','deny','ask_user']){const r=decideNativeReview(host,{decision,effect,reason:'x'});assert.equal(r.decision,decision==='deny'?'deny':decision==='allow'&&host==='read'&&effect==='read'?'allow':'ask')};assert.equal(NATIVE_REVIEW_TIMEOUT_MS,30000)
})
const now='2026-11-30T00:00:00.000Z',secret='test secret for native review';const h='a'.repeat(64)
function ledger(t){const db=openDb(':memory:');t.after(()=>db.raw.close());applySteps(db,loadSteps(defaultMigrationsDir()));withTx(db,tx=>{
 tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('t','t','running',?,?)",[now,now]);tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('r','t','running',?,?)",[now,now]);
 tx.run("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,attempt,action_generation,owner_epoch,lease_id,lease_expires_at,executor_session_id,executor_agent_id,created_at,updated_at) VALUES('n','r','worker',1,'agent','started',1,2,?,'lease','2026-11-30T01:00:00.000Z','s','s',?,?)",[db.epoch,now,now]);appendNodeRunEvent(tx,secret,'n','executor.model_confirmed',{state:'confirmed',attempt:1,action_generation:2})
 });return db}
const receipt={node_run_id:'n',attempt:1,action_generation:2,executor_session_id:'s',call_id:'call',tool:'read',arguments_hash:h,policy_hash:h,declared_effect:'read',decision:'allow',actor:'brain',reason_code:'brain_read_confirmed',model:{provider:'p',model:'m',reasoning_effort:null,completed:true},model_reason_hash:h}
const count=db=>db.raw.prepare('SELECT count(*) AS n FROM events WHERE type=?').get(NATIVE_REVIEW_EVENT).n
test('review is atomic signed evidence in existing node/event ledgers, never a workflow decision; duplicate rejected',t=>{const db=ledger(t);recordNativeReview(db,secret,receipt,now);assert.equal(count(db),1);assert.equal(db.raw.prepare('SELECT count(*) AS n FROM decisions').get().n,0);const row=db.raw.prepare('SELECT payload_redacted FROM events WHERE type=?').get(NATIVE_REVIEW_EVENT);assert.equal(JSON.parse(row.payload_redacted).decision,'allow');withTx(db,tx=>assert.ok(chainIsIntact(secret,readChain(tx,'n'),readChainHead(tx,'n'),true)));assert.throws(()=>recordNativeReview(db,secret,receipt,now),e=>e?.code==='OPERATION_ID_CONFLICT');assert.equal(count(db),1)})
test('wrong session, attempt, generation, expired lease, cancellation and wrong secret cannot register grant',t=>{const db=ledger(t);for(const r of [{...receipt,executor_session_id:'other'},{...receipt,attempt:2},{...receipt,action_generation:1}])assert.throws(()=>recordNativeReview(db,secret,r,now),e=>e?.code==='STALE_GENERATION');assert.throws(()=>recordNativeReview(db,secret,receipt,'2026-11-30T02:00:00.000Z'),e=>e?.code==='STALE_GENERATION');assert.throws(()=>recordNativeReview(db,'wrong',receipt,now),e=>e?.code==='FORBIDDEN');withTx(db,tx=>tx.run('UPDATE node_runs SET cancel_requested_at=? WHERE node_run_id=?',[now,'n']));assert.throws(()=>recordNativeReview(db,secret,receipt,now),e=>e?.code==='STALE_GENERATION');assert.equal(count(db),0)})
test('no forged host or unconfirmed model allow; ask is evidence only and leaves the node started',t=>{const db=ledger(t);for(const r of [{...receipt,actor:'host'},{...receipt,declared_effect:'unknown'},{...receipt,model:{...receipt.model,completed:false}}])assert.throws(()=>recordNativeReview(db,secret,r,now),e=>e?.code==='FORBIDDEN');recordNativeReview(db,secret,{...receipt,decision:'ask',actor:'host',reason_code:'host_requires_human',model:undefined},now);assert.equal(count(db),1);assert.equal(db.raw.prepare("SELECT status FROM node_runs WHERE node_run_id='n'").get().status,'started');assert.equal(db.raw.prepare('SELECT count(*) AS n FROM decisions').get().n,0)})
