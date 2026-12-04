import { expect,it } from 'vitest'
import { freshLedger,seed,TEST_SECRET } from '../fixtures/ledger.ts'
import { withTx } from '../../src/infra/sqlite/driver.ts'
import { appendEvent,appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { listEventHistory } from '../../src/service/queries/list_events.ts'
import { listSourceRecords,readOperatorPage } from '../../src/service/queries/operator-records.ts'
import { withReadTx } from '../../src/service/queries/read-tx.ts'
import { openDecision,resolveDecision } from '../../src/service/commands/decisions.ts'

it('ties a public model receipt to its own attempt and keeps ambiguous older rows unknown',()=>{
  const {db}=freshLedger()
  try{
    seed(db)
    const type='executor.model_selected'
    const signed=(model:string)=>withTx(db,tx=>appendNodeRunEvent(tx,TEST_SECRET,'nr1',type,{model,provider:'p',private_prompt:'sentinel'}))
    const publicEvent=(position?:number)=>withTx(db,tx=>appendEvent(tx,{type,runId:'r1',nodeRunId:'nr1',payload:{state:'selected',node_event_seq:position}}))
    const read=()=>listEventHistory(db,{runId:'r1'}).items.filter(e=>e.type===type)
    const first=signed('first');publicEvent()
    expect(read()[0]?.details).toContainEqual({label:'选定模型',value:'first'})
    signed('second');publicEvent(first.seq);publicEvent(999)
    expect(read().map(row=>row.details.filter(d=>d.label==='选定模型').map(d=>d.value))).toEqual([[],['first'],[]])
    expect(JSON.stringify(read())).not.toContain('sentinel')
  }finally{db.raw.close()}
})

it('keeps real human resolutions, brain decisions, host decisions and effective tools separately traceable',()=>{
  const {db}=freshLedger()
  try{
    seed(db)
    for(const actor of ['agent','human'] as const)withTx(db,tx=>{
      const id='review-'+actor
      openDecision(tx,{decisionId:id,runId:'r1',nodeRunId:null,kind:'audit_result',approver:'either'})
      resolveDecision(tx,TEST_SECRET,{decisionId:id,revision:1,now:'2026-12-04T00:00:00.000Z',resolution:'approved',actor:{kind:actor,id},confirm:true})
    })
    const scope='a'.repeat(64),other='b'.repeat(64)
    withTx(db,tx=>{
      tx.run('INSERT INTO local_execution_sources VALUES(?,?,?,?)',[scope,'wa','/work/a','sa'])
      tx.run('INSERT INTO local_execution_sources VALUES(?,?,?,?)',[other,'wb','/work/b','sb'])
      tx.run('INSERT INTO local_task_sources VALUES(?,?)',['t1',scope])
      for(const actor of ['brain','host','policy'])appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.native_review',
        {actor,tool:'read',decision:actor==='brain'?'allow':'ask',arguments:{hidden:'sentinel'}})
      appendNodeRunEvent(tx,TEST_SECRET,'nr1','executor.tool_scope',{mode:'brain',tools:['read'],tool_count:1})
    })
    const page=(kind:Parameters<typeof readOperatorPage>[1],source=scope)=>withReadTx(db,ctx=>
      readOperatorPage(ctx,kind,{sources:new Map([[source,'ledger']])},'',20).map(e=>e.record))
    expect(page('human').map(r=>r.id)).toEqual(['review-human'])
    expect(page('brain')).toHaveLength(1)
    expect(page('host')).toHaveLength(2)
    expect(page('tools')[0]?.details).toContainEqual({label:'可用工具',value:'read'})
    expect(JSON.stringify(page('brain'))).not.toContain('sentinel')
    expect(page('tools',other)).toEqual([])
    const first=listSourceRecords(db,{kind:'host',limit:1})
    expect(first.next_cursor).toBeTruthy()
    const second=listSourceRecords(db,{kind:'host',limit:1,cursor:first.next_cursor!})
    expect(first.items[0]?.id).not.toBe(second.items[0]?.id)
    expect(()=>listSourceRecords(db,{kind:'brain',limit:1,cursor:first.next_cursor!})).toThrow()
  }finally{db.raw.close()}
})
