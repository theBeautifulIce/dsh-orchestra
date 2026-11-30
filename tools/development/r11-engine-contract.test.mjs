import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compileEngineV2Contract,assertEngineV2Contract,assertEngineV2Binding,engineV2ConditionIssues} from '../../src/core/engine-v2-contract.ts'
const a='a'.repeat(64),b='b'.repeat(64),w='c'.repeat(64)
const brief={goal:'保留原文件，零预算',requirements_contract:{constraints:[{kind:'development_repair_budget',max_rounds:0}],sources:[{text:'原始需求',message_id:'m'}]}}
const proposal={workflow_id:'w',workflow_version:'1',steps:[{node_id:'check',tools:[],description:'固定检查'}],deliverables:[{node_id:'check',acceptance:{kind:'artifact',file_name:'result',development:{max_repair_rounds:0}}}],risks:[]}
const bound=(p=proposal,r=brief)=>({...p,engine_contract:compileEngineV2Contract(r,p,w,a)})
const err=code=>e=>e?.code===code
const mismatch=err('CONFIRMATION_MISMATCH')
test('host contract is deterministic and covers exact requirements, scope, workflow, steps and acceptance',()=>{
 const x=bound();assert.doesNotThrow(()=>assertEngineV2Contract(brief,x,w,a));assert.deepEqual(compileEngineV2Contract(brief,proposal,w,a),x.engine_contract)
 assert.throws(()=>assertEngineV2Contract(brief,x,w,b),mismatch);assert.throws(()=>assertEngineV2Contract(brief,x,b,a),mismatch)
 assert.throws(()=>assertEngineV2Contract({...brief,goal:'另一目标'},x,w,a),mismatch)
 for(const p of [{...x,workflow_version:'2'},{...x,steps:[{...x.steps[0],tools:['foreign']}]},{...x,deliverables:[]},{...x,risks:[{severity:'low',description:'新的风险',mitigation:'待确认'}]},{...x,constraint_bindings:[{constraint_id:'foreign'}]}])assert.throws(()=>assertEngineV2Contract(brief,p,w,a),mismatch)
 assert.throws(()=>assertEngineV2Contract(brief,proposal,w,a),mismatch);assert.throws(()=>assertEngineV2Contract(brief,bound(),null,a),mismatch)
})
test('unmet conditions at every severity and model supplied risk references are blockers',()=>{
 for(const severity of ['low','medium','high']){
  const r={severity,description:'缺失材料',mitigation:'需要材料'}
  for(const extra of [{precondition_unmet:true},{runtime_guard:'workflow_approval_timeout'},{guard_constraint_id:'real-but-unrelated'},{partial_result:{source_message_id:'m',quote:'真实引用'}}]){
   const p=bound({...proposal,risks:[{...r,...extra}]});assert.equal(engineV2ConditionIssues(p.risks).length,1)
   assert.doesNotThrow(()=>assertEngineV2Binding(brief,p,w,a));assert.throws(()=>assertEngineV2Contract(brief,p,w,a),err('VERDICT_POLICY_UNMET'))
  }
 }
 assert.equal(engineV2ConditionIssues([{severity:'high',description:'未澄清条件',mitigation:'待确认'}]).length,1)
 assert.deepEqual(engineV2ConditionIssues([{severity:'low',description:'普通运行风险',mitigation:'按固定流程处理'}]),[])
})
test('explicitly revised materials need a new host binding; previous approval cannot cover the new draft',()=>{
 const old=bound();const revised={...brief,materials:[{id:'m1',digest:'d',nodes:['check']}]};assert.throws(()=>assertEngineV2Binding(revised,old,w,a),mismatch)
 const next=bound(proposal,revised);assert.notEqual(next.engine_contract.requirements_hash,old.engine_contract.requirements_hash);assert.doesNotThrow(()=>assertEngineV2Contract(revised,next,w,a));assert.throws(()=>assertEngineV2Contract(brief,next,w,a),mismatch)
})
test('invalid scope and unsigned or unknown workflow definition cannot be executable',()=>{
 assert.throws(()=>compileEngineV2Contract(brief,proposal,w,'browser-selected'),mismatch);assert.throws(()=>compileEngineV2Contract(brief,proposal,'bad',a),mismatch)
 const p={...proposal,engine_contract:compileEngineV2Contract(brief,proposal,null,a)};assert.throws(()=>assertEngineV2Contract(brief,p,null,a),mismatch)
})
