import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generatedApprovalLabels,completeApprovalBindings} from '../../src/core/approval-binding-closure.ts'
import {safePlanningTimeout,planningTimeoutText} from '../../src/core/diagnostic-fields.ts'
import {diagnosticText} from '../../src/service/chat-error-display.ts'
const required={id:'c1',kind:'approval_before',scope:'steps',gate_name:'T04-B-Review',reviewer:{kind:'operator'}}
const contract={constraints:[required]}
const gate={id:'review_gate',type:'approval',approvalPrompt:'预算核对审阅',dependsOn:[]}
const graph=[gate,{id:'compute_summary',type:'agent',dependsOn:['review_gate']}]
const map=(c=contract,g=graph)=>[...generatedApprovalLabels(c,g)]
test('R12n original wrong generated gate label canonicalized without graph or input mutation',()=>{
 const before=JSON.stringify(graph);assert.deepEqual(map(),[['review_gate','T04-B-Review']]);assert.equal(JSON.stringify(graph),before)
 assert.deepEqual(map(contract,[{...gate,approvalPrompt:'T04-B-Review'},graph[1]]),[['review_gate','T04-B-Review']])
})
test('no invented gate, action authority, reviewer or missing approval is inferred',()=>{
 for(const c of [undefined,{constraints:[]},{constraints:[{...required,gate_name:undefined}]},{constraints:[{...required,scope:'task'}]},{constraints:[{...required,reviewer:{kind:'named',name:'财务'}}]},{constraints:[required,required]}])assert.deepEqual([...generatedApprovalLabels(c,graph)],[])
 for(const g of [[graph[1]],[gate],graph.map(n=>n.id==='compute_summary'?{...n,dependsOn:[]}:n),[...graph,{id:'foreign',type:'agent',dependsOn:[]}],graph.map(n=>n.id==='review_gate'?{...n,dependsOn:['compute_summary']}:n),[gate,{...graph[1],dependsOn:['missing']}],graph.map(n=>({...n,conditionalFanout:true})),[gate,{id:'child',type:'subworkflow',dependsOn:['review_gate']}],[gate,gate,graph[1]]])assert.deepEqual(map(contract,g),[])
})
test('multiple gates use exact matches then only one uniquely determined remaining pair',()=>{
 const second={...required,id:'c2',gate_name:'第二道审批'},g2={id:'gate2',type:'approval',approvalPrompt:'第二道审批',dependsOn:['review_gate']},g=[gate,g2,{...graph[1],dependsOn:['gate2']}];const c={constraints:[required,second]}
 assert.deepEqual(map(c,g),[['gate2','第二道审批'],['review_gate','T04-B-Review']]);assert.deepEqual(map(c,[gate,{...g2,approvalPrompt:'另一个名称'},g[2]]),[])
 assert.deepEqual(map(c,[{...gate,approvalPrompt:'第二道审批'},g2,g[2]]),[])
 assert.deepEqual(map({constraints:[required,{...second,gate_name:required.gate_name}]},g),[])
})
test('existing binding compiler still rejects mismatched fixed approval labels',()=>{
 const extended=[...graph,{id:'summary',type:'agent',dependsOn:['compute_summary']}];const b=[{constraint_id:'c1',approval_node_id:'review_gate',protected_node_ids:['compute_summary']}]
 assert.deepEqual(completeApprovalBindings(contract,b,extended),b)
 assert.deepEqual(completeApprovalBindings(contract,b,[{...gate,approvalPrompt:required.gate_name},...extended.slice(1)])[0].protected_node_ids,['compute_summary','summary'])
})
test('timeout diagnostics keep only known actual boundary and stage, request deadline is not guessed',()=>{
 assert.deepEqual(safePlanningTimeout({boundary:'inactivity',planning_stage:'workflow_generation',message:'private'}),{boundary:'inactivity',stage:'workflow_generation'})
 assert.deepEqual(safePlanningTimeout({boundary:'maximum',planning_stage:'plan_generation'}),{boundary:'maximum',stage:'plan_generation'})
 assert.deepEqual(safePlanningTimeout({boundary:'request',planning_stage:'workflow_generation'}),{boundary:'request'})
 assert.deepEqual(safePlanningTimeout({boundary:'maximum',planning_stage:'secret'}),{boundary:'maximum'})
 for(const x of [null,{},'private',{boundary:'private'}])assert.equal(safePlanningTimeout(x),undefined)
 const t=safePlanningTimeout({boundary:'inactivity',planning_stage:'workflow_generation'});assert.equal(planningTimeoutText(t),'流程生成 · 等待有效输出超时')
 assert.ok(diagnosticText({code:'OPERATION_TIMEOUT',planning_timeout:t}).includes('超时边界：流程生成 · 等待有效输出超时'))
})
