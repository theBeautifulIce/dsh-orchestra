import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planningSourceFragments,bindSourceSteps,sourceBoundStepIssues,openConditionRisks,mayCorrectPlanningShape,maskPlanningOperands} from '../../src/core/source-bound-planning.ts'
import {compileEngineV2Contract,assertEngineV2Contract,engineV2ConditionIssues} from '../../src/core/engine-v2-contract.ts'
import {buildPlanApprovalReview} from '../../src/core/plan-approval-review.ts'
const sources=[{message_id:'msg',text:'先人工审批。A 计算 10000−7600。B 计算 7600/10000。禁止外部工具；失败后保留证据。'}]
const fragments=planningSourceFragments(sources)
const nodes=[{id:'gate',type:'approval',dependsOn:[]},{id:'a',type:'agent',dependsOn:['gate']},{id:'b',type:'agent',dependsOn:['gate']}]
const refs=[{node_id:'gate',source_fragment_ids:['s1.1']},{node_id:'a',source_fragment_ids:['s1.2']},{node_id:'b',source_fragment_ids:['s1.3']}]
const bind=(steps=refs)=>bindSourceSteps(steps,nodes,fragments)
const scope='a'.repeat(64),hash='b'.repeat(64)
const brief={goal:'审批后计算',requirements:[],requirements_contract:{sources,start_policy:'immediate',constraints:[]}}
const proposal=(steps=bind(),risks=[])=>({title:'审批计算',planning_protocol:'source-bound-v1',workflow_id:'review',workflow_version:'1',steps:steps.map(s=>({...s,tools:[]})),deliverables:[],risks})
const bound=p=>({...p,engine_contract:compileEngineV2Contract(brief,p,hash,scope)})
test('source references preserve distinct arithmetic and gate dependencies verbatim',()=>{const s=bind();assert.equal(s[1].description,'A 计算 10000−7600。');assert.equal(s[2].description,'B 计算 7600/10000。');assert.deepEqual(s[1].depends_on,['gate']);assert.deepEqual(sourceBoundStepIssues(s,nodes,sources),[]);assert.deepEqual(bindSourceSteps([{...refs[0],source_fragment_ids:[]},refs[1],refs[2]],nodes,fragments)[0].depends_on,[]);assert.equal(bindSourceSteps([refs[0],{...refs[1],source_fragment_ids:['s1.4','s1.2']},refs[2]],nodes,fragments)[1].description,'A 计算 10000−7600。\n禁止外部工具；')})
test('unknown reference, duplicate reference, missing or foreign step and empty agent reference fail closed',()=>{for(const steps of [[refs[0],{...refs[1],source_fragment_ids:['s9.1']},refs[2]],[refs[0],{...refs[1],source_fragment_ids:['s1.2','s1.2']},refs[2]],[refs[0],refs[1]],[refs[0],refs[1],{...refs[2],node_id:'x'}],[refs[0],refs[1],{...refs[2],source_fragment_ids:[]}],[refs[0],refs[1],refs[1]]])assert.throws(()=>bind(steps),e=>e?.code==='WORKFLOW_DEFINITION_INVALID')})
test('description, original request, references and dependencies cannot be silently rewritten after binding',()=>{const steps=bind(),p=bound(proposal(steps));assert.doesNotThrow(()=>assertEngineV2Contract(brief,p,hash,scope));for(const alteration of [{description:'A 计算 10000×7600。'},{source_fragment_ids:['s1.3']},{depends_on:[]}]){const next=steps.map(s=>s.node_id==='a'?{...s,...alteration}:s);assert.equal(sourceBoundStepIssues(next,nodes,sources).length,1);assert.throws(()=>assertEngineV2Contract(brief,{...p,steps:next},hash,scope),e=>e?.code==='CONFIRMATION_MISMATCH')}assert.equal(sourceBoundStepIssues(steps,nodes,[{message_id:'msg',text:sources[0].text.replace('10000−7600','10000×7600')}]).length,1)})
test('actual open conditions remain blockers, including an asserted zero budget prerequisite; no wording exception',()=>{const conditions=[{description:'缺少实际批准的检查入口',required_resolution:'由操作人配置',node_id:'a'},{description:'零预算不能保证通过',required_resolution:'确认是否为真实独立前提'}];const risks=openConditionRisks(conditions);assert.equal(engineV2ConditionIssues(risks).length,2);assert.throws(()=>assertEngineV2Contract(brief,bound(proposal(bind(),risks)),hash,scope),e=>e?.code==='VERDICT_POLICY_UNMET');assert.doesNotThrow(()=>assertEngineV2Contract(brief,bound(proposal()),hash,scope))})
test('only malformed structural response with no asserted conditions may get one correction',()=>{for(const raw of [{steps:[]},{open_conditions:[]},{risks:[]}])assert.equal(mayCorrectPlanningShape(raw),true);for(const raw of [null,[],{conditions:['unknown prerequisite']},{open_conditions:[{}]},{open_conditions:null},{risks:[{}]},{risks:'bad'},{engine_contract:{}},{risk_policy:'host-facts-v1'},{planning_protocol:'source-bound-v1'}])assert.equal(mayCorrectPlanningShape(raw),false)})
test('approval presents exact original request and host-bound step text instead of paraphrased brief',()=>{const p=proposal();const view=buildPlanApprovalReview({plan_id:'p',content_hash:hash,brief:{...brief,goal:'错误的乘法',requirements:[{text:'错误的乘法'}]},proposal:p});const section=view.find(s=>s.title==='原始交办与实际步骤');assert.ok(section);assert.equal(section.fields[0].value,sources[0].text);assert.ok(section.fields.some(f=>f.value.includes('10000−7600')));assert.ok(!JSON.stringify(view).includes('错误的乘法'))})

test('pre-approval operand projection keeps the original arithmetic symbols and structural counts',()=>{assert.equal(maskPlanningOperands('A 计算 10000−7600。B 计算 7600/10000。两个任务、2 个代理。'),'A 计算 〔输入值〕−〔输入值〕。B 计算 〔输入值〕/〔输入值〕。两个任务、2 个代理。');assert.equal(maskPlanningOperands('10000+7600，10000-7600，10000×7600'),'〔输入值〕+〔输入值〕，〔输入值〕-〔输入值〕，〔输入值〕×〔输入值〕')})

// R12i: completion is a graph proof over a fixed reviewed workflow, never a permission grant.
import {completeApprovalBindings} from '../../src/core/approval-binding-closure.ts'
import {safePlanningLabel} from '../../src/core/source-bound-planning.ts'
const gateContract={constraints:[{id:'c1',kind:'approval_before',scope:'steps',gate_name:'T04-A-Review',reviewer:{kind:'operator'}}]}
const gatedGraph=[{id:'review',type:'approval',approvalPrompt:'T04-A-Review',dependsOn:[]},{id:'calc_a',type:'agent',dependsOn:['review']},{id:'calc_b',type:'agent',dependsOn:['review']},{id:'report',type:'agent',dependsOn:['calc_a','calc_b']}]
const incomplete=[{constraint_id:'c1',approval_node_id:'review',protected_node_ids:['calc_a','calc_b']}]
const complete=(graph=gatedGraph,binding=incomplete,c=gateContract)=>completeApprovalBindings(c,binding,graph)
test('R12i actual U04a shape adds only proven downstream report without mutating model input',()=>{
  const result=complete();assert.deepEqual(result,[{...incomplete[0],protected_node_ids:['calc_a','calc_b','report']}]);assert.deepEqual(incomplete[0].protected_node_ids,['calc_a','calc_b']);assert.deepEqual(complete(gatedGraph,result),result)
  const p={...proposal(),constraint_bindings:result};const signed=bound(p);assert.doesNotThrow(()=>assertEngineV2Contract(brief,signed,hash,scope));assert.throws(()=>assertEngineV2Contract(brief,{...signed,constraint_bindings:incomplete},hash,scope),e=>e?.code==='CONFIRMATION_MISMATCH')
})
test('R12i no independent sibling, bypass, upstream or unrelated branch is inferred',()=>{
  for(const graph of [gatedGraph.map(n=>n.id==='report'?{...n,dependsOn:['review']}:n),gatedGraph.map(n=>n.id==='calc_b'?{...n,dependsOn:[]}:n),[...gatedGraph,{id:'other',type:'agent',dependsOn:['review']}],gatedGraph.map(n=>n.id==='review'?{...n,dependsOn:['report']}:n)])assert.deepEqual(complete(graph),incomplete)
})
test('R12i unknown/cyclic/conditional/parallel/subflow control cannot establish approval coverage',()=>{
  for(const node of [{id:'branch',type:'branch',dependsOn:['review']},{id:'branch',type:'parallel',dependsOn:['review']},{id:'branch',type:'agent',conditionalFanout:true,dependsOn:['review']},{id:'branch',type:'subworkflow',dependsOn:['review']},{id:'branch',type:'agent',dependsOn:['branch']}]){
    const graph=[...gatedGraph.map(n=>n.id==='report'?{...n,dependsOn:['calc_a','branch']}:n),node];assert.deepEqual(complete(graph),incomplete)
  }
  assert.deepEqual(complete(gatedGraph.map(n=>n.id==='report'?{...n,dependsOn:['calc_a','missing']}:n)),incomplete)
})
test('R12i invalid named gate, reviewer, scope, seed and duplicate bindings remain uncorrected',()=>{
  for(const c of [{...gateContract.constraints[0],gate_name:'wrong'},{...gateContract.constraints[0],scope:'task'},{...gateContract.constraints[0],reviewer:{kind:'named',name:'other'}}])assert.deepEqual(complete(gatedGraph,incomplete,{constraints:[c]}),incomplete)
  for(const bindings of [[{...incomplete[0],approval_node_id:'calc_a'}],[{...incomplete[0],protected_node_ids:['calc_a','unknown']}],[{...incomplete[0],protected_node_ids:['calc_a','calc_a']}],[...incomplete,...incomplete],[]])assert.deepEqual(complete(gatedGraph,bindings),bindings)
  assert.equal(completeApprovalBindings(gateContract,undefined,gatedGraph),undefined)
})
test('R12i masked generated labels use neutral fallback; ordinary labels and operand protection stay unchanged',()=>{
  assert.equal(safePlanningLabel('T〔输入值〕-B 预算核对','新任务'),'新任务');assert.equal(safePlanningLabel('〔任务输入已保留，批准后提供〕','任务专属流程'),'任务专属流程');assert.equal(safePlanningLabel('T04-B 预算核对','新任务'),'T04-B 预算核对');assert.equal(maskPlanningOperands('计算 10000−7600'),'计算 〔输入值〕−〔输入值〕')
})
