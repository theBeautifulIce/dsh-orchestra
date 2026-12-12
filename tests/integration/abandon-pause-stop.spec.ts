
import {acquireLease,loadNodeRun} from '../../src/service/commands/lease.ts'
import {transitionNode} from '../../src/service/commands/node-state.ts'
import {openDb,withTx,makeTx} from '../../src/infra/sqlite/driver.ts'
import {applySteps,loadSteps,defaultMigrationsDir} from '../../src/infra/db/migrate.ts'
import {ScriptedClock} from '../../src/core/clock.ts'
import {sweep} from '../../src/service/sweep.ts'
import {appendNodeRunEvent} from '../../src/infra/db/ledger.ts'
import {openDecision,resolveDecision} from '../../src/service/commands/decisions.ts'
import {expireOrdinaryAbandon,recordOrdinaryHostStop,hasUnfinishedOrdinaryAbandon} from '../../src/service/decision/ordinary-recovery.ts'
import {requestOperatorRunStop} from '../../src/service/operator-run-stop.ts'
import {propagateRunCancellation} from '../../src/service/commands/subworkflow.ts'
import {closeRun} from '../../src/service/commands/run-close.ts'
import {expect,it} from 'vitest'
const at='2026-12-12T05:00:00.000Z', secret='memory-only', actor={kind:'human' as const,id:'fixture:operator'}
let clock=new ScriptedClock('boot-a',{wallClockMs:Date.parse(at),monotonicNs:0})
const setup=()=>{
 const db=openDb(':memory:');applySteps(db,loadSteps(defaultMigrationsDir()))
 const sweepDb=(now:string)=>sweep(db,secret,{now,clock,ordinaryRecovery:true})
 type Decision={decision_id:string;revision:number;expires_at:string}
 const card=(kind:string)=>db.raw.prepare("SELECT * FROM decisions WHERE kind=? AND status<>'resolved'").get(kind) as unknown as Decision
 const vote=(c:Decision,resolution:'approved'|'abandon',now:string)=>withTx(db,tx=>resolveDecision(tx,secret,{decisionId:c.decision_id,revision:c.revision,resolution,actor,confirm:true,now}))
 const cancel:Parameters<typeof requestOperatorRunStop>[3]=p=>withTx(db,tx=>{
   if(p.cancelResult!=='unknown')throw Error('unexpected stop result')
   const out=propagateRunCancellation(tx,secret,{...p,cancelResult:p.cancelResult,clock})
   const terminalStatus=out.runStatus==='already_stopped'?null:closeRun(tx,secret,p.runId,p.now)
   return {...out,terminalStatus,outcome:null}
 })
 const stop=(now:string)=>requestOperatorRunStop(db,'task','run',cancel,now)
 const state=()=>db.raw.prepare('SELECT status,revision,cancel_requested_at FROM runs').get()
 return {db,sweepDb,card,vote,cancel,stop,state}
}

it.each(['noCancel','cancelBeforeExpiry','cancelAfterExpiry','otherPause','missingStop','legacyStopped','legacyNoProof'])('only releases the acknowledgement pause with independent stop proof: %s',mode=>{
clock=new ScriptedClock('boot-a',{wallClockMs:Date.parse(at),monotonicNs:0})
const advance=(ms:number)=>{clock.advanceMs(ms);clock.setWallClockMs(clock.sample().wallClockMs+ms);return new Date(clock.sample().wallClockMs).toISOString()}
const {db,sweepDb,card,vote,stop,state}=setup()
withTx(db,tx=>{
 tx.run("INSERT INTO tasks (task_id,title,status,current_run_id,created_at,updated_at) VALUES ('task','audit','running',NULL,?,?)",[at,at])
 tx.run("INSERT INTO runs (run_id,task_id,status,created_at,updated_at) VALUES ('run','task','running',?,?)",[at,at])
 tx.run("UPDATE tasks SET current_run_id='run'")

 tx.run("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,attempt,side_effect_policy,created_at,updated_at) VALUES ('n','run','audit',1,'agent','queued',1,'pure',?,?)",[at,at])
 acquireLease(tx,secret,{nodeRunId:'n',ownerEpoch:db.epoch,leaseTtlMs:30000,now:at})
 const n=loadNodeRun(tx,'n')
 transitionNode(tx,secret,{nodeRunId:'n',from:'dispatched',to:'started',attempt:1,revision:n.revision,now:at,reason:'executor_started'})
 tx.run("UPDATE node_runs SET executor_session_id='s', executor_agent_id='agent', started_at=? WHERE node_run_id='n'",[at])
})
sweepDb(advance(31000))
const tickTime=advance(121000)
sweepDb(tickTime)

if(mode!=='missingStop'&&mode!=='legacyNoProof')withTx(db,tx=>recordOrdinaryHostStop(tx,secret,{nodeRunId:'n',attempt:1,generation:1,agentId:'agent',stoppedAt:tickTime}))
vote(card('verify_human'),'abandon',tickTime)
const expiry=card('abandon_ack').expires_at
if(mode==='cancelBeforeExpiry')stop(tickTime)
if(mode.startsWith('legacy')){
  const now=advance(86400000)
  withTx(db,tx=>{
    const old=tx.get<import('../../src/service/decision/ordinary-recovery.ts').OrdinaryRecoveryCard>("SELECT * FROM decisions WHERE kind='abandon_ack' AND status='pending'")!
    expect(expireOrdinaryAbandon(tx,secret,old,now)).toBe(true)
    const affected=JSON.parse(old.payload_json).affected
    openDecision(tx,{decisionId:'old-renewal',kind:'abandon_ack',nodeRunId:null,runId:'run',approver:'human',createdAt:now,payload:{affected,previous_ack:old.decision_id}})
    appendNodeRunEvent(tx,secret,'n','decision.abandon_ack_reissued',{...affected[0],abandon_ack_id:'old-renewal',previous_ack:old.decision_id,pause_revision:1})
    tx.run("UPDATE runs SET revision=revision+1,cancel_requested_at=?,updated_at=?,cancel_result='unknown' WHERE run_id='run'",[now,now])
  })
}else sweepDb(advance(86400000))
const c=card('abandon_ack')
expect(state()?.status).toBe('paused')
if(mode==='otherPause') withTx(db,tx=>tx.run("UPDATE runs SET revision=revision+1 WHERE run_id='run'"))
if(['cancelAfterExpiry','otherPause','missingStop'].includes(mode)){stop(expiry);stop(expiry)}
if(mode==='otherPause'){
  expect(()=>vote(c,'approved',expiry)).toThrow('暂停原因已变化')
  expect(card('abandon_ack').decision_id).toBe(c.decision_id)
} else vote(c,'approved',expiry)
for(let i=0;i<4;i++)sweepDb(advance(10000))
const blocked=mode==='missingStop'||mode==='otherPause'||mode==='legacyNoProof'
expect(hasUnfinishedOrdinaryAbandon(makeTx(db.raw),secret,'run')).toBe(blocked)
expect(db.raw.prepare("SELECT COUNT(*) n FROM events WHERE type='run.terminal'").get()?.n).toBe(blocked?0:1)
if(!blocked) expect(state()?.status).toBe(mode==='noCancel'?'succeeded':'cancelled')
if(mode==='otherPause'||mode==='legacyNoProof')expect(state()?.status).toBe('paused')
db.raw.close()
})
