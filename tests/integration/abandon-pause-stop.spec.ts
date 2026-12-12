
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

it.each(['noCancel','cancelBeforeExpiry','cancelAfterExpiry','otherPause','missingStop','legacyStopped','legacyNoProof','legacyJoined','legacyJoinedSigned','legacyJoinedNoProof','legacyBadMembership'])('only releases the acknowledgement pause with independent stop proof: %s',mode=>{
clock=new ScriptedClock('boot-a',{wallClockMs:Date.parse(at),monotonicNs:0})
const advance=(ms:number)=>{clock.advanceMs(ms);clock.setWallClockMs(clock.sample().wallClockMs+ms);return new Date(clock.sample().wallClockMs).toISOString()}
const {db,sweepDb,card,vote,stop,state}=setup()
const joined=mode.startsWith('legacyJoined')||mode==='legacyBadMembership'
withTx(db,tx=>{
 tx.run("INSERT INTO tasks (task_id,title,status,current_run_id,created_at,updated_at) VALUES ('task','audit','running',NULL,?,?)",[at,at])
 tx.run("INSERT INTO runs (run_id,task_id,status,created_at,updated_at) VALUES ('run','task','running',?,?)",[at,at])
 tx.run("UPDATE tasks SET current_run_id='run'")

 for(const id of joined?['n','b']:['n']){
  tx.run("INSERT INTO node_runs(node_run_id,run_id,node_id,seq,node_type,status,attempt,side_effect_policy,created_at,updated_at) VALUES (?,'run',?,?,'agent','queued',1,'pure',?,?)",[id,'audit'+id,id==='n'?1:2,at,at])
  acquireLease(tx,secret,{nodeRunId:id,ownerEpoch:db.epoch,leaseTtlMs:30000,now:at})
  const n=loadNodeRun(tx,id)
  transitionNode(tx,secret,{nodeRunId:id,from:'dispatched',to:'started',attempt:1,revision:n.revision,now:at,reason:'executor_started'})
  tx.run("UPDATE node_runs SET executor_session_id=?, executor_agent_id=?, started_at=? WHERE node_run_id=?",['s'+id,'agent'+id,at,id])
 }
})
sweepDb(advance(31000))
const tickTime=advance(121000)
sweepDb(tickTime)

for(const id of joined?['n','b']:['n'])if(mode!=='missingStop'&&mode!=='legacyNoProof'&&!(mode==='legacyJoinedNoProof'&&id==='b'))
 withTx(db,tx=>recordOrdinaryHostStop(tx,secret,{nodeRunId:id,attempt:1,generation:1,agentId:'agent'+id,stoppedAt:tickTime}))
const verify=(id:string)=>db.raw.prepare("SELECT * FROM decisions WHERE kind='verify_human' AND node_run_id=? AND status<>'resolved'").get(id) as unknown as ReturnType<typeof card>
vote(verify('n'),'abandon',tickTime)
const expiry=card('abandon_ack').expires_at
if(mode==='cancelBeforeExpiry')stop(tickTime)
if(mode.startsWith('legacy')){
  const now=advance(86400000)
  withTx(db,tx=>{
    const old=tx.get<import('../../src/service/decision/ordinary-recovery.ts').OrdinaryRecoveryCard>("SELECT * FROM decisions WHERE kind='abandon_ack' AND status='pending'")!
    expect(expireOrdinaryAbandon(tx,secret,old,now)).toBe(true)
    const affected=JSON.parse(old.payload_json).affected
    openDecision(tx,{decisionId:'old-renewal',kind:'abandon_ack',nodeRunId:null,runId:'run',approver:'human',createdAt:now,payload:{affected,previous_ack:old.decision_id}})
    appendNodeRunEvent(tx,secret,'n','decision.abandon_ack_reissued',{...affected[0],abandon_ack_id:'old-renewal',previous_ack:mode==='legacyBadMembership'?'wrong-card':old.decision_id,pause_revision:1})
  })
  if(joined)vote(verify('b'),'abandon',now)
  withTx(db,tx=>tx.run("UPDATE runs SET revision=revision+1,cancel_requested_at=?,updated_at=?,cancel_result='unknown' WHERE run_id='run'",[now,now]))
  if(mode==='legacyJoinedSigned'){
    const renewed=card('abandon_ack')
    withTx(db,tx=>{
      const targets=JSON.parse(tx.get<{payload_json:string}>("SELECT payload_json FROM decisions WHERE decision_id='old-renewal'")!.payload_json).affected
      expect(targets).toHaveLength(2)
      for(const target of targets) appendNodeRunEvent(tx,secret,target.node_run_id,'decision.abandon_signed',{
        ...target,decision_id:renewed.decision_id,decision_revision:renewed.revision+1,actor_id:actor.id,occurred_at:now,
      })
      tx.run("UPDATE decisions SET status='resolved',closed_reason='approved',revision=revision+1,decided_at=?,resolved_by=? WHERE decision_id='old-renewal'",[now,actor.id])
    })
  }
}else sweepDb(advance(86400000))
const c=card('abandon_ack')
expect(state()?.status).toBe('paused')
if(mode==='otherPause') withTx(db,tx=>tx.run("UPDATE runs SET revision=revision+1 WHERE run_id='run'"))
if(['cancelAfterExpiry','otherPause','missingStop'].includes(mode)){stop(expiry);stop(expiry)}
if(mode==='otherPause'||mode==='legacyBadMembership'){
  expect(()=>vote(c,'approved',expiry)).toThrow('暂停原因已变化')
  expect(card('abandon_ack').decision_id).toBe(c.decision_id)
} else if(mode!=='legacyJoinedSigned')vote(c,'approved',expiry)
for(let i=0;i<4;i++)sweepDb(advance(10000))
const blocked=['missingStop','otherPause','legacyNoProof','legacyJoinedNoProof','legacyBadMembership'].includes(mode)
expect(hasUnfinishedOrdinaryAbandon(makeTx(db.raw),secret,'run')).toBe(blocked)
expect(db.raw.prepare("SELECT COUNT(*) n FROM events WHERE type='run.terminal'").get()?.n).toBe(blocked?0:1)
if(!blocked) expect(state()?.status).toBe(mode==='noCancel'?'succeeded':'cancelled')
if(blocked&&mode!=='missingStop')expect(state()?.status).toBe('paused')
db.raw.close()
})
