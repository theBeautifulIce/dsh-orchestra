import {test} from 'node:test'
import assert from 'node:assert/strict'
import {flowLayers,flowFocus,flowFocusTargets,flowShowsBlockReason,flowGraphLayout,flowLinearWindow,flowDevelopmentFact,flowNodeFact} from '../../src/core/task-flow-summary.ts'
const s=(node_id,depends_on,execution_state='done')=>({node_id,depends_on,execution_state,status:execution_state})
test('parallel DAG respects dependencies rather than record order',()=>{
  const nodes=[s('join',['a','b']),s('b',['start'],'started'),s('start',[]),s('a',['start'],'started')]
  const result=flowLayers(nodes)
  assert.equal(result.known,true)
  assert.deepEqual(result.layers.map(l=>l.map(n=>n.node_id)),[['start'],['b','a'],['join']])
  assert.equal(flowFocus(nodes[1]),'active')
})
test('missing dependency, missing topology and cycles cannot fabricate serial edges',()=>{
  for(const nodes of [[s('a',['missing'])],[s('a',undefined)],[s('a',['b']),s('b',['a'])]]){
    assert.equal(flowLayers(nodes).known,false)
    assert.equal(flowLayers(nodes).layers.flat().length,nodes.length)
  }
  for(const state of ['blocked_pre','blocked_dependencies','failed','orphaned','queued_unknown'])assert.equal(flowFocus(s('x',[],state)),'attention')
  assert.equal(flowFocus(s('x',[],'waiting_capacity')),'waiting')
  assert.equal(flowFocus(s('x',[],'done')),null)
})


test('compact DAG draws only true edges including join and long dependencies',()=>{
 const nodes=[s('join',['a','b','start']),s('b',['start'],'started'),s('start',[]),s('a',['start'],'started')]
 const g=flowGraphLayout(nodes);assert.equal(g.nodes.length,4);assert.equal(g.edges.length,5)
 assert.deepEqual(g.edges.map(e=>[e.from,e.to]),[['start','b'],['start','a'],['a','join'],['b','join'],['start','join']]);assert.ok(g.height<=110)
 assert.equal(flowGraphLayout([s('a',['missing'])]).edges.length,0)
 assert.equal(flowFocus(s('x',[],'waiting_dependencies')),'waiting')
})
test('sealed check success is distinct from runtime cancellation and failed check with skipped check',()=>{
 const receipt={rule:{role:'verify',checks:[{id:'check_a',command_sha256:'a'},{id:'check_b',command_sha256:'b'}]},patch:{artifact_id:'p',sha256:'p'},logs:{artifact_id:'l',sha256:'l'},outcome:'passed',repair_rounds:1,checks:[{id:'check_a',command_sha256:'a',exit_code:0,signal:null,timed_out:false,truncated:false,unchanged:true},{id:'check_b',command_sha256:'b',exit_code:0,signal:null,timed_out:false,truncated:false,unchanged:true}]}
 const d=flowDevelopmentFact('development.receipt',JSON.stringify({receipt}));assert.equal(flowNodeFact({...s('x',[],'failed'),development:d}),'检查 2/2 通过 · 修复 1 轮')
 const f=flowDevelopmentFact('development.receipt',JSON.stringify({receipt:{...receipt,outcome:'failed',checks:[{id:'check_a',command_sha256:'a',exit_code:1,signal:null,timed_out:false,truncated:false,unchanged:true}]}}));assert.equal(flowNodeFact({...s('x',[],'failed'),development:f}),'check_a 失败 · 1 项未执行')
 const uncertain=flowDevelopmentFact('development.receipt',JSON.stringify({receipt:{...receipt,outcome:'failed',checks:[{id:'check_a',command_sha256:'a',exit_code:1,signal:null,timed_out:true,truncated:false,unchanged:true}]}}));assert.equal(flowNodeFact({...s('x',[],'failed'),development:uncertain}),'研发结果未确认')
})

test('fold only a proven long linear chain and retain failures, retries, unknown and approval steps',()=>{
 const nodes=Array.from({length:18},(_,i)=>({...s(String(i),i?[String(i-1)]:[],i<9?'done':'waiting_dependencies'),attempt:1,node_type:'agent'}))
 nodes[5].execution_state='unknown_state';nodes[7].execution_state='failed';nodes[8].attempt=2;nodes[9].execution_state='started';nodes[12].node_type='approval';nodes[13].development={state:'repair_required'}
 const window=flowLinearWindow(nodes);assert.ok(window)
 const visible=window.filter(i=>i.kind==='node').map(i=>i.step.node_id)
 for(const id of ['0','1','2','5','7','8','9','12','13','16','17'])assert.ok(visible.includes(id),id)
 assert.equal(window.flatMap(i=>i.kind==='node'?[i.step]:i.steps).length,18)
 assert.equal(flowLinearWindow(nodes.map((n,i)=>i===6?{...n,depends_on:['4']}:n)),null)
 assert.equal(flowLinearWindow(nodes.map((n,i)=>i===6?{...n,depends_on:['missing']}:n)),null)
})
test('launcher failure and timeout are not shown as definite check failure',()=>{
 for(const exit_code of [124,125,126,127]){
  const receipt={rule:{role:'verify',checks:[{id:'check_a',command_sha256:'a'}]},patch:{artifact_id:'p',sha256:'p'},logs:{artifact_id:'l',sha256:'l'},outcome:'failed',checks:[{id:'check_a',exit_code,signal:null,timed_out:false,truncated:false,unchanged:true}]}
  assert.equal(flowNodeFact({...s('x',[],'failed'),development:flowDevelopmentFact('development.receipt',JSON.stringify({receipt}))}),'研发结果未确认')
 }
})

test('current live nodes precede terminal exceptions; approvals remain focusable and old reasons disappear after recovery',()=>{
 const failed=s('failed',[],'failed'),active=s('active',[],'started'),approval={...s('approval',[],'waiting'),node_type:'approval'},done=s('done',[],'done'),queued=s('queued',[],'ready');
 assert.deepEqual(flowFocusTargets([failed,approval,done,queued,active]).map(n=>n.node_id),['active','failed','approval']);
 for(const n of [active,done,queued,{...done,execution_state:'skipped'}])assert.equal(flowShowsBlockReason(n),false)
 for(const n of [failed,approval,s('cancelled',[],'cancelled')])assert.equal(flowShowsBlockReason(n),true)
})
test('a verdict with missing evidence or a different command identity is not a confirmed verification result',()=>{
 const check={id:'a',command_sha256:'a',exit_code:0,signal:null,timed_out:false,truncated:false,unchanged:true},receipt={rule:{role:'verify',checks:[check]},patch:{artifact_id:'p',sha256:'p'},logs:{artifact_id:'l',sha256:'l'},outcome:'passed',checks:[check]};
 for(const r of [{...receipt,logs:undefined},{...receipt,checks:[{...check,command_sha256:'b'}]},{...receipt,checks:[{...check,exit_code:0,unchanged:false}]}])assert.equal(flowDevelopmentFact('development.receipt',JSON.stringify({receipt:r})).state,'unknown')
})
