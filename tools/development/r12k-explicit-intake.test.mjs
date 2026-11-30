import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createExplicitFormPreparation,formPreparationSources,assertLegacyFormSources} from '../../src/core/explicit-form-intake.ts'
import {prepareCitedEvidenceCorrection,assertEvidenceCorrection} from '../../src/core/handoff-evidence-correction.ts'
import {safeOrcFields,safeOrcIssueCodes} from '../../src/core/diagnostic-fields.ts'
import {buildPlanApprovalReview} from '../../src/core/plan-approval-review.ts'
import {auditProduction,retirementViolation} from '../../scripts/check-explicit-task-intake.mjs'
import {fileURLToPath} from 'node:url'
const input={goal:'整理材料',requirements:['不得联网']},revises={plan_id:'p',content_hash:'a'.repeat(64)}
const prior={goal:'保留原始需求',requirements:[{id:'R1',text:'原文件不改'}],workflow_id:'report',workflow_version:'3'}
const contract={version:1,start_policy:'plan_only',sources:[{message_id:'old',text:'不联网'}],constraints:[{id:'c1',kind:'no_network',source_message_id:'old',quote:'不联网'}]}
test('entry mode is determined by explicit form and trusted identity, never wording',()=>{
 for(const goal of ['你好','继续','取消','重新开始','执行一项任务']){
  const wire=createExplicitFormPreparation({...input,goal});assert.equal(wire.mode,'new');assert.equal(wire.protocol,'orc-form-preparation-v1');assert.equal(wire.current.text,goal+'\n不得联网');assert.equal(wire.previous,undefined)
 }
})
test('unmatched revision or original context fails closed',()=>{
 assert.throws(()=>createExplicitFormPreparation({...input,revises}),e=>e.code==='CONFIRMATION_MISMATCH')
 assert.throws(()=>createExplicitFormPreparation(input,prior),e=>e.code==='CONFIRMATION_MISMATCH')
})
test('typed revision retains server context and cites only newly submitted text',()=>{
 const before=structuredClone(prior);const wire=createExplicitFormPreparation({...input,revises},{...prior,requirements_contract:contract});assert.equal(wire.mode,'revise');assert.deepEqual(wire.previous.constraints,contract.constraints);assert.equal(wire.previous.workflow_version,'3');assert.deepEqual(formPreparationSources(wire),[wire.current]);assert.deepEqual(prior,before)
})
test('legacy migration requires exact separate original source, current source and confirmation',()=>{
 const wire=createExplicitFormPreparation({...input,revises},prior);assert.equal(wire.mode,'migrate_legacy');const sources=formPreparationSources(wire);assert.equal(sources[0].text,'保留原始需求\n原文件不改');assert.notEqual(sources[0].message_id,sources[1].message_id);assert.deepEqual(wire,createExplicitFormPreparation({...input,revises},prior));
 assert.doesNotThrow(()=>assertLegacyFormSources(wire,{sources,start_policy:'plan_only'}));for(const bad of [{sources:[sources[1]],start_policy:'plan_only'},{sources,start_policy:'immediate'},{sources:[{...sources[0],text:'伪造'},sources[1]],start_policy:'plan_only'}])assert.throws(()=>assertLegacyFormSources(wire,bad),e=>e.code==='CONFIRMATION_REQUIRED')
})
test('same source repair is bounded, unknown provenance cannot be repaired into authority',()=>{
 const wire=createExplicitFormPreparation(input),s=wire.current,byId=new Map([[s.message_id,s.text]]),raw={constraints:[{id:'a',kind:'no_network',source_message_id:s.message_id,quote:'不存在'}],open_conditions:[]};const fix=prepareCitedEvidenceCorrection(byId,raw,['constraints.0.quote']);assert.ok(fix);const repaired=structuredClone(raw);repaired.constraints[0].quote='不得联网';assert.doesNotThrow(()=>assertEvidenceCorrection(repaired,fix));for(const bad of [{...repaired,constraints:[]},{...repaired,constraints:[{...repaired.constraints[0],kind:'read_only'}]},{...repaired,open_conditions:['缺少材料']}])assert.throws(()=>assertEvidenceCorrection(bad,fix));assert.equal(prepareCitedEvidenceCorrection(byId,raw,['constraints.0.source_message_id']),undefined)
})
test('retired imports, symbols, and test-only adapters fail the production gate',()=>{
 for(const source of ["import {createDshSemanticInterpreter as prep} from './old.ts'","import('./semantic-admission.ts')","import './semantic-draft-checkpoints.ts'","import '../../tests/fixtures/legacy-admission/semantic-interpreter.ts'","const x = isOrdinaryChat(body)","const x = SemanticInput","import './chat-routing-settings.tsx'"])assert.equal(retirementViolation(source),true,source)
 for(const source of ['const reason="semantic_unavailable"','const mode="migrate_legacy"','const value=resolveSemanticWorkflow(db,pin)','const note=explicitNotesRequest(text)'])assert.equal(retirementViolation(source),false,source)
 assert.deepEqual(auditProduction(fileURLToPath(new URL('../../',import.meta.url))),[])
})
test('panel diagnostic projection keeps allowed field names and excludes arbitrary model data',()=>{
 assert.deepEqual(safeOrcFields(['constraints.0.quote','some-secret-token','workflow.name']),['constraints.0.quote','field','workflow.name']);assert.deepEqual(safeOrcIssueCodes(['invalid_type','custom','secret-value']),['invalid_type','custom'])
})
test('legacy original requirement is visible in actual approval projection, with no new authorization',()=>{
 const p={plan_id:'p',content_hash:'a'.repeat(64),brief:{goal:'修订',requirements:[],requirements_contract:{start_policy:'plan_only',constraints:[],sources:[{message_id:'legacy-form-123',text:'原文件不得改动'}]}},proposal:{title:'任务',workflow_id:'r',workflow_version:'1',steps:[],deliverables:[],risks:[]}};const r=buildPlanApprovalReview(p);assert.equal(r[0].title,'历史草稿原始需求（请核对约束）');assert.equal(r[0].fields[0].value,'原文件不得改动');assert.ok(r.some(x=>x.fields.some(f=>f.value.includes('执行须另行确认'))))
})
