import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planningSourceFragments,planningSourceCatalog,bindSourceSteps,assertIndependentSourceScopes,sourceBoundStepIssues,CURRENT_SOURCE_BOUND_PLANNING,SOURCE_BOUND_PLANNING} from '../../src/core/source-bound-planning.ts'
import {bindPlanningQuotes,withQuotedSourceRanges} from '../../src/core/planning-source-quotes.ts'
import {exactTextExpression,checkExactTextResult} from '../../src/core/exact-text-result.ts'
import {nodeCancellationResult,runCancellationResult} from '../../src/service/commands/cancel-before-dispatch.ts'
import {openDb,withTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,defaultMigrationsDir,loadSteps} from '../../src/infra/db/migrate.ts'
import {readBoundText,textTarget} from '../../src/service/text-result.ts'
import {sha256Hex,canonicalJson} from '../../src/core/canonical.ts'
const sources=[{message_id:'m',text:'门通过后，再由两个彼此独立的步骤分别计算25×16 和 48×12，最后在本会话中给出一份简短结果报告。只使用确定性算术，不读写文件，不调用外部工具或服务，不做外部副作用。'}]
const old=planningSourceFragments(sources),cat=planningSourceCatalog(old)
const nodes=[{id:'gate',type:'approval',dependsOn:[]},{id:'a',type:'agent',dependsOn:['gate']},{id:'b',type:'agent',dependsOn:['gate']},{id:'report',type:'agent',dependsOn:['a','b']}]
const ref=(id,text)=>({node_id:id,source_fragment_ids:[cat.find(f=>f.text===text).id],tools:[]})
const a=ref('a','25×16'),b=ref('b','48×12'),report=ref('report','最后在本会话中给出一份简短结果报告。'),gate={node_id:'gate',source_fragment_ids:[],tools:[]}
const valid=[gate,a,b,report],bind=steps=>bindSourceSteps(steps,nodes,cat)
const plan=(steps,protocol=CURRENT_SOURCE_BOUND_PLANNING)=>({planning_protocol:protocol,steps,deliverables:['a','b','report'].map(node_id=>({node_id,acceptance:{kind:'chat/text_result'}}))})
test('verbatim duties compare actual source ranges, including containment, adjacent ranges, repeated text and historic reconstruction',()=>{
  const sources=[{message_id:'m',text:'汇总东港西港南港的记录'}]
  const fragments=planningSourceCatalog(planningSourceFragments(sources))
  const workers=[{id:'first',type:'agent',dependsOn:[]},{id:'second',type:'agent',dependsOn:[]}]
  function compile(...quotes){
    const steps=quotes.map((list,i)=>({node_id:workers[i].id,source_fragment_ids:[],
      source_quotes:list.map(quote=>({fragment_id:'s1.1',quote}))}))
    const cited=bindPlanningQuotes(steps,fragments,fragments)
    const catalog=withQuotedSourceRanges(fragments,cited.flatMap(s=>s.source_fragment_ids))
    const bound=bindSourceSteps(cited,workers,catalog)
    assertIndependentSourceScopes(bound,workers,catalog)
    return bound
  }
  const good=compile(['东港'],['西港'])
  assert.deepEqual(sourceBoundStepIssues(good,workers,sources,CURRENT_SOURCE_BOUND_PLANNING),[])
  assert.ok(sourceBoundStepIssues(good,workers,sources,SOURCE_BOUND_PLANNING).length)
  assert.ok(sourceBoundStepIssues(good,workers,[{message_id:'m',text:'汇总东城西港南港的记录'}],CURRENT_SOURCE_BOUND_PLANNING).length)
  for(const assignment of [[['东港'],['东港西港']],[['东港','西港'],['东港西港']],[['东港','东港西港'],['南港']],[['港'],['南港']],[['北港'],['南港']]])assert.throws(()=>compile(...assignment))
  assert.throws(()=>bindPlanningQuotes([{source_fragment_ids:['s1.1.q2-4']}],fragments,fragments))
  assert.throws(()=>withQuotedSourceRanges(fragments,['s1.1.q2-999']))
  const english=[{id:'s1.1',text:'compare scope and telescope'}]
  const bindEnglish=quote=>bindPlanningQuotes([{source_fragment_ids:[],source_quotes:[{fragment_id:'s1.1',quote}]}],english,english)
  assert.throws(()=>bindEnglish('scope'))
  assert.throws(()=>bindEnglish('tele'))
  assert.doesNotThrow(()=>bindEnglish('telescope'))
})
test('actual U04a whole-clause duplicate assignment blocked; corrected fine scopes accepted with original gate and join',()=>{
 const duplicate=bind([gate,{...a,source_fragment_ids:['s1.1','s1.2']},{...b,source_fragment_ids:['s1.1','s1.2']},report]);
 assert.throws(()=>assertIndependentSourceScopes(duplicate,nodes,cat),e=>e.code==='WORKFLOW_DEFINITION_INVALID');
 const bound=bind(valid);assert.doesNotThrow(()=>assertIndependentSourceScopes(bound,nodes,cat));assert.deepEqual(sourceBoundStepIssues(bound,nodes,sources,CURRENT_SOURCE_BOUND_PLANNING),[]);assert.deepEqual(bound[3].depends_on,['a','b']);assert.equal(bound[1].description,'25×16');assert.equal(bound[2].description,'48×12');
})
test('identical normalized parent and child scopes, mixed parent and child, fake references and tamper refused; dependent reviewer permitted',()=>{
 assert.throws(()=>assertIndependentSourceScopes(bind([gate,{...a,source_fragment_ids:['s1.1']},b,report]),nodes,cat));
 assert.throws(()=>bind([gate,{...a,source_fragment_ids:['s1.1',...a.source_fragment_ids]},b,report]));assert.throws(()=>bind([gate,{...a,source_fragment_ids:['s1.999.p1']},b,report]));
 const bound=bind([gate,a,b,{...report,source_fragment_ids:a.source_fragment_ids}]);assert.doesNotThrow(()=>assertIndependentSourceScopes(bound,nodes,cat));assert.equal(sourceBoundStepIssues(bound.map(x=>x.node_id==='b'?{...x,description:'400'}:x),nodes,sources,CURRENT_SOURCE_BOUND_PLANNING).length,1)
})
test('historical v1 scope remains readable with original descriptions; cannot mix v2 ranges into v1',()=>{
 const historic=bindSourceSteps([gate,...['a','b','report'].map(node_id=>({node_id,source_fragment_ids:['s1.1']}))],nodes,old);assert.deepEqual(sourceBoundStepIssues(historic,nodes,sources,SOURCE_BOUND_PLANNING),[]);assert.equal(sourceBoundStepIssues(bind(valid),nodes,sources,SOURCE_BOUND_PLANNING).length,1)
})
test('exact verifier binds both operands/operator and integer answer; equal answers on distinct assignments not treated as duplicates',()=>{
 const p=plan(bind(valid));assert.equal(exactTextExpression(p,'a'),'25×16');assert.equal(exactTextExpression(p,'b'),'48×12');assert.equal(exactTextExpression(p,'report'),undefined);
 assert.equal(checkExactTextResult('48×12','48*12 = 576'),true);for(const wrong of ['25×16=400','48×12=400','48×12=576\n25×16=400','576','48×12=576.0'])assert.equal(checkExactTextResult('48×12',wrong),false);
 assert.equal(checkExactTextResult('5+5','5+5=10'),true);assert.equal(checkExactTextResult('2×5','2×5=10'),true);assert.equal(checkExactTextResult('1−2','1-2=-1'),true);assert.equal(checkExactTextResult('5/2','5/2=2'),false);assert.equal(checkExactTextResult('5/0','5/0=0'),false);assert.equal(checkExactTextResult('999999999999×999999999999','999999999999*999999999999=999999999998000000000001'),true)
 assert.equal(exactTextExpression({...p,planning_protocol:SOURCE_BOUND_PLANNING},'a'),undefined);assert.equal(exactTextExpression({...p,steps:p.steps.map(s=>s.node_id==='a'?{...s,tools:['read']}:s)},'a'),undefined)
})
const now='2026-11-30T00:00:00.000Z';function ledger(t){const db=openDb(':memory:');t.after(()=>db.raw.close());applySteps(db,loadSteps(defaultMigrationsDir()));withTx(db,tx=>{tx.run("INSERT INTO tasks(task_id,title,status,created_at,updated_at) VALUES('t','t','running',?,?)",[now,now]);tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('r','t','running',?,?)",[now,now]);for(const [id,status,type,seq] of [['n','blocked_pre','approval',1],['b','queued','agent',2]])tx.run('INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,created_at,updated_at) VALUES (?,\'r\',?,?,?,?,?,?)',[id,id,seq,type,status,now,now])});return db}
test('real migrated ledger: first attempt approval/queued run never dispatched can resolve unknown, without changing any row',t=>{const db=ledger(t);withTx(db,tx=>{assert.equal(nodeCancellationResult(tx,'n','unknown'),'already_stopped');assert.equal(nodeCancellationResult(tx,'b','unknown'),'already_stopped');assert.equal(runCancellationResult(tx,'r','unknown'),'already_stopped');assert.equal(runCancellationResult(tx,'r','not_interruptible'),'not_interruptible');assert.equal(runCancellationResult(tx,'missing','unknown'),'unknown');assert.equal(tx.get("SELECT cancel_result FROM runs WHERE run_id='r'").cancel_result,null)})})
test('real migrated ledger: active/old attempt/generation/session or evidence never converts uncertainty',t=>{const db=ledger(t);withTx(db,tx=>{for(const change of ["status='started'","attempt=2","action_generation=1","executor_session_id='session'","tool_start_at='2026-11-30'","origin_node_run_id='old'"]){tx.run(`UPDATE node_runs SET ${change} WHERE node_run_id='b'`);assert.equal(nodeCancellationResult(tx,'b','unknown'),'unknown');assert.equal(runCancellationResult(tx,'r','unknown'),'unknown');tx.run("UPDATE node_runs SET status='queued',attempt=1,action_generation=0,executor_session_id=NULL,tool_start_at=NULL,origin_node_run_id=NULL WHERE node_run_id='b'")};tx.run("INSERT INTO tool_executions(node_run_id,attempt,tool,exit_code) VALUES('b',1,'read',0)");assert.equal(runCancellationResult(tx,'r','unknown'),'unknown')})})
test('actual bound bytes and hash do not imply content correctness; exact rule independently verifies original bytes',t=>{const db=ledger(t);withTx(db,tx=>{const hash='a'.repeat(64),target=textTarget('p',hash,0,{node_run_id:'b',attempt:1,action_generation:0});const bytes=Buffer.from('25×16=400');tx.run('INSERT INTO artifacts(artifact_id,run_id,uri,sha256,evidence_index,created_at) VALUES (?,\'r\',?,?,?,?)',[target.artifactId,'test',sha256Hex(bytes),canonicalJson(target.evidenceIndex),now]);tx.run('INSERT INTO artifact_contents(artifact_id,node_run_id,file_name,bytes) VALUES(?,?,?,?)',[target.artifactId,'b',target.fileName,bytes]);const read=()=>readBoundText(tx,'r','b','p',hash,0,now,text=>checkExactTextResult('48×12',text));assert.equal(read()?.content_verified,false);assert.equal(readBoundText(tx,'r','b','p',hash,0,now)?.content_verified,undefined);assert.equal(read()?.sha256,sha256Hex(bytes));const next=Buffer.from('48×12=576');tx.run('UPDATE artifact_contents SET bytes=? WHERE artifact_id=?',[next,target.artifactId]);assert.equal(read(),null);tx.run('UPDATE artifacts SET sha256=? WHERE artifact_id=?',[sha256Hex(next),target.artifactId]);assert.equal(read()?.content_verified,true)})})
