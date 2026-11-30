import test from 'node:test'
import assert from 'node:assert/strict'
import { workflowAllowsMultipleSuccessors } from '../../src/core/workflow-limits.ts'
import { decisionRequiredEvidence } from '../../src/core/workflow-approval-evidence.ts'
import { isWorkflowApproval } from '../../src/core/decision-display.ts'
import { canManageGlobalDecision } from '../../src/core/local-task-center.ts'
import { orcIssueFields, safeOrcIssueCodes } from '../../src/core/command-handoff.ts'
const origin={ledger_id:'fixture',workspace_id:'workspace',session_id:'source',source_state:'available'}
const decision={origin,status:'pending',decision_id:'d',task_id:'t',run_id:'r'}
const legacy={node_type:'approval',target_summary:'批准预算',on_timeout:'fail'}
test('one rule permits ordinary approval DAG fanout without changing restricted controls',()=>{
 for(const t of ['trigger','agent','approval','branch','parallel'])assert.equal(workflowAllowsMultipleSuccessors(t),true,t)
 for(const t of ['tool','policy','wait','subworkflow','unknown'])assert.equal(workflowAllowsMultipleSuccessors(t),false,t)
})
test('old bound approval without extra evidence requirement projects empty, not missing',()=>{
 assert.deepEqual(decisionRequiredEvidence(legacy,true),[])
 assert.equal(Object.hasOwn(legacy,'required_evidence'),false)
 assert.equal(decisionRequiredEvidence(legacy,false),null)
 for(const v of [{...legacy,on_timeout:'approve'},{...legacy,target_summary:''},{...legacy,node_type:'agent'}])assert.equal(decisionRequiredEvidence(v,true),null)
})
test('explicit evidence preserves valid requirements and never hides malformed records',()=>{
 assert.deepEqual(decisionRequiredEvidence({required_evidence:[]},false),[])
 assert.deepEqual(decisionRequiredEvidence({...legacy,required_evidence:['original']},true),['original'])
 for(const invalid of [null,undefined,'',{},['a',42],[' ']])assert.equal(decisionRequiredEvidence({...legacy,required_evidence:invalid},true),null)
})
test('global approval navigation is limited to fresh available pending decisions',()=>{
 for(const status of ['pending','acknowledged','blocked_for_human'])assert.equal(canManageGlobalDecision({...decision,status},false),true)
 for(const status of ['resolved','expired','unknown'])assert.equal(canManageGlobalDecision({...decision,status},false),false)
 assert.equal(canManageGlobalDecision(decision,true),false)
 for(const o of [{...origin,read_only:true},{...origin,source_state:'archived'},{...origin,source_state:'unavailable'}])assert.equal(canManageGlobalDecision({...decision,origin:o},false),false)
})
test('schema paths and codes distinguish rejected shapes without raw field or provider secrets',()=>{
 assert.deepEqual(orcIssueFields([{path:['constraints',0],code:'invalid_union',discriminator:'kind'},{path:['constraints',5],code:'unrecognized_keys',keys:['secret']},{path:['constraints',6,'quote'],code:'custom'},{path:['provider-secret']}]),['constraints.0.kind','constraints.5.field','constraints.6.quote','field'])
 assert.deepEqual(safeOrcIssueCodes(['invalid_union','WORKFLOW_NODE_FANOUT_INVALID','WORKFLOW_fake_secret','provider_secret','invalid_union','custom',42]),['invalid_union','WORKFLOW_NODE_FANOUT_INVALID','custom'])
})

test('authoritative workflow_approval false overrides legacy unbound payload label',()=>{
 assert.equal(isWorkflowApproval({kind:'pre_execution',workflow_approval:false,payload:legacy}),false)
 assert.equal(isWorkflowApproval({kind:'pre_execution',workflow_approval:true,payload:legacy}),true)
 assert.equal(isWorkflowApproval({kind:'pre_execution',payload:legacy}),true)
 assert.equal(isWorkflowApproval({kind:'verify_human',workflow_approval:true,payload:legacy}),false)
})
