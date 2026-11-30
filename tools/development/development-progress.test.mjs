import {test} from 'node:test'
import assert from 'node:assert/strict'
import {classifyDevelopmentCheck,repairableCheckFailure} from '../../src/core/development-contract.ts'
import {developmentPhase,developmentActions,developmentCheckStatuses} from '../../src/core/development-progress.ts'
test('phase actions never grant initial verifier or sealed/blocked writes',()=>{
 const s={sealed:false,repair:false,blocked:false};assert.equal(developmentPhase('verify',s),'ready_verify');assert.deepEqual(developmentActions('ready_verify','verify',false),['info','list','verify']);assert.ok(developmentActions('repair_required','verify',true).includes('write'));assert.equal(developmentPhase('verify',{...s,repair:true,blocked:true}),'blocked');assert.deepEqual(developmentActions('blocked','verify',true),['info','read_evidence']);assert.deepEqual(developmentActions('sealed','edit',true),['info','seal','read_evidence']);assert.ok(!developmentActions('ready_analysis','analysis',false).includes('write'))
})
test('only actual bound checks can pass; fail-fast distinguishes skipped, pending and unknown',()=>{
 const expected=[{id:'a',command_sha256:'a'},{id:'b',command_sha256:'b'}],a={id:'a',command_sha256:'a',exit_code:1,signal:null,timed_out:false,truncated:false,unchanged:true};
 const states=(actual,terminal=true)=>developmentCheckStatuses(expected,actual,terminal).map(x=>x.status)
 assert.deepEqual(states([],false),['pending','pending']);assert.deepEqual(states([],true),['unknown','unknown']);assert.deepEqual(states([a]),['failed','skipped']);
 for(const c of [{...a,unchanged:false},{...a,timed_out:true},{...a,truncated:true},{...a,signal:'SIGTERM'},{...a,exit_code:null},{...a,exit_code:124},{...a,exit_code:125},{...a,exit_code:126},{...a,exit_code:127},{...a,timed_out:undefined}]){
  assert.equal(classifyDevelopmentCheck(c),'unknown');assert.equal(repairableCheckFailure([c]),false);assert.deepEqual(states([c]),['unknown','unknown'])
 }
 assert.deepEqual(states([{...a,command_sha256:'wrong'}]),['unknown','unknown']);assert.deepEqual(states([{...a,exit_code:0}]),['passed','unknown']);
 assert.deepEqual(states([{...a,exit_code:0},{...a,id:'b',command_sha256:'b',exit_code:0}]),['passed','passed']);
 assert.equal(repairableCheckFailure([{...a,exit_code:0},a]),true);assert.equal(repairableCheckFailure([a,a]),false)
})
