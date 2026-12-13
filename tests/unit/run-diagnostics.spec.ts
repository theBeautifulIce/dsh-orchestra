import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { makeTx, openDb } from '../../src/infra/sqlite/driver.ts'
import { createRunDiagnostics, pageKind } from '../../src/service/run-diagnostics.ts'
import { recordLocalSample } from '../../src/service/diagnostic-collector.ts'
import { createTaskSupervisor } from '../../src/service/task-supervisor.ts'

const query={action:'query',query:{days:14}}
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'orc-monitor-'))
  const source=openDb(join(dir,'source.sqlite'))
  const tx=makeTx(source.raw)
  tx.exec([
    'CREATE TABLE events(seq INTEGER PRIMARY KEY,type,occurred_at,run_id,node_run_id,payload_redacted,decision_id)',
    'CREATE TABLE node_run_events(id INTEGER PRIMARY KEY,type,created_at,node_run_id,payload)',
    'CREATE TABLE runs(run_id,started_at)','CREATE TABLE node_runs(node_run_id,started_at,run_id)',
    'CREATE TABLE decisions(decision_id,run_id,node_run_id)',
    'CREATE TABLE start_run_operations(operation_id,run_id)','CREATE TABLE task_plans(launch_operation_id,plan_id)',
    'CREATE TABLE chat_task_receipts(plan_id,request_key)',
  ].join(';'))
  let now=Date.now(),allowed=true
  const open=()=>createRunDiagnostics(dir,()=>allowed,()=>now)
  const log=open()
  return {dir,source,tx,open,log,clock:()=>now,step:(n:number)=>{now+=n},allow:(value:boolean)=>{allowed=value},
    close(){log.close();source.raw.close();rmSync(dir,{recursive:true,force:true})}}
}

it('tracks new committed facts only and links a pre-run request, mailbox, supervisor checks, tools and receipt without copying user data',()=>{
  const f=fixture()
  const {log,tx,source}=f
  try{
    const run='run_private124',node='node_Secret124',secret='秘密正文#private922'
    const put=(type:string,data:object={},id:string|null=run)=>{
      tx.run('INSERT INTO events VALUES(NULL,?,?,?,?,?,NULL)',[type,new Date(f.clock()).toISOString(),id,null,JSON.stringify(data)])
    }
    const step=(type:string,p:object)=>tx.run('INSERT INTO node_run_events VALUES(NULL,?,?,?,?)',
      [type,new Date(f.clock()).toISOString(),node,JSON.stringify(p)])
    put('task.created')
    tx.run('INSERT INTO runs VALUES(?,?)',[run,new Date(f.clock()).toISOString()])
    tx.run('INSERT INTO node_runs VALUES(?,?,?)',[node,new Date(f.clock()).toISOString(),run])
    tx.run("INSERT INTO start_run_operations VALUES('op',?)",[run])
    tx.run("INSERT INTO task_plans VALUES('op','plan')")
    tx.run("INSERT INTO chat_task_receipts VALUES('plan',?)",[secret])
    log.watch(source)
    log.record({kind:'command',subject:secret})
    put('chat.planning_observation',{event:'call_settled',phase:'workflow_generation',elapsed_ms:187,outcome:'returned',request_key:secret},null)
    expect(log.request(query).rows.some(r=>r.kind==='workflow'&&r.ms===187)).toBe(true)
    put('run.created');put('run.coordination',{state:'pending',id:secret})
    put('run.coordination',{state:'answered',id:secret})
    put('run.coordination',{state:'expired',id:secret})
    put('run.note_created',{body:secret});put('run.note_evicted')
    step('executor.tool_scope',{assigned_role:secret})
    step('executor.model_used',{model:'deepseek-flash'})
    step('bridge.tool.start',{payload:{tool:'bili_search',call_id:secret}})
    f.step(31)
    step('bridge.tool.result',{payload:{tool:'bili_search',succeeded:true,call_id:secret}})
    step('executor.progress_review',{decision:'continue',reason:'tool_progress',outcome:'extended',window_ms:5000,completed:2,failed:1,next_ms:5000})
    step('executor.progress_review',{decision:'stalled',reason:'no_progress',outcome:'observe'})
    put('run.terminal',{status:'succeeded'})
    log.record({kind:'receipt',run,subject:secret,reason:'confirmed'})
    recordLocalSample(source,{kind:'memory_hit',run,node})
    recordLocalSample(source,{kind:'upstream',run,node})
    log.record({kind:'tool',run,node,subject:secret,reason:secret as 'other'})
    const report=log.request({action:'query',query:{trace:run}})
    expect(report.counts).toEqual({success:1,runs:1,problems:3,slow:0,memory:1,reused:1})
    expect(report.rows.map(x=>x.kind)).toEqual(expect.arrayContaining(['command','workflow','run','inbox_send','inbox_reply','inbox_expired','note','note_evicted','role','flash','receipt','end']))
    expect(report.rows.some(x=>x.kind==='task')).toBe(false)
    expect(report.rows.find(x=>x.kind==='progress'&&x.detail==='extended')).toMatchObject({completed:2,failed:1,nextMs:5000})
    expect(report.rows.find(x=>x.kind==='search')).toMatchObject({outcome:'ok',ms:31})
    const alias=report.rows[0]!.trace!
    expect(alias).toMatch(/^[a-f0-9]{16}$/)
    expect(log.request({action:'query',query:{trace:alias,group:'inbox',trouble:true}}).rows.map(x=>x.kind)).toEqual(['inbox_expired'])
    expect(log.request(query).rows.length).toBe(report.rows.length+1)
    for(const v of [secret,run,node]) {
      expect(JSON.stringify(report)).not.toContain(v)
      expect(readFileSync(join(f.dir,'diagnostics-v1.sqlite')).includes(Buffer.from(v))).toBe(false)
    }
  }finally{f.close()}
})

it('disable, clear, host restart and expiration do not backfill ignored activity or alter the source ledger',()=>{
  const f=fixture(),{log,dir,tx}=f
  try {
    const journal=join(dir,'orc-command-failures.jsonl')
    writeFileSync(journal,JSON.stringify({at:new Date().toISOString()})+'\n')
    log.watch(f.source)
    log.record({kind:'step',run:'run_item'})
    const id=log.request(query).rows[0]!.trace
    expect(log.request({action:'set',enabled:false,revision:0}).enabled).toBe(false)
    expect(log.listening()).toBe(false)
    expect(()=>log.request({action:'clear',revision:0})).toThrow()
    expect(()=>log.request({action:'clear',revision:1,extra:1})).toThrow()
    log.record({kind:'inbox_read'})
    tx.run("INSERT INTO events(type,occurred_at) VALUES('task.created',?)",[new Date(f.clock()).toISOString()])
    expect(log.request({action:'clear',revision:1}).retained).toBe(0)
    expect(readFileSync(journal,'utf8')).toBe('')
    log.close()
    const next=f.open()
    try {
      next.watch(f.source)
      expect(next.request(query)).toMatchObject({enabled:false,retained:0})
      next.request({action:'set',enabled:true,revision:2})
      next.record({kind:'step',run:'run_item'})
      const result=next.request(query)
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0]!.trace).not.toBe(id)
      f.step(14*86400000+1)
      expect(next.request(query).retained).toBe(0)
      expect(tx.get('SELECT count(*) c FROM events')).toEqual({c:1})
    }finally{next.close()}
  }finally{f.close()}
})

it('bounds writes, orders by occurrence, groups only normal probes and isolates loss of authority and storage faults',()=>{
  const f=fixture()
  try{
    const {log}=f
    for(let i=0;i<39;++i){
      log.record({kind:'sup_dispatch',outcome:'ok',ms:i})
      log.record({kind:'sup_runtime',outcome:'failed',ms:i,at:f.clock()-i*20})
    }
    log.record({kind:'task_page',outcome:'ok',reason:'read',ms:2301})
    const view=log.request(query)
    expect(view.counts).toMatchObject({problems:39,slow:1})
    expect(view.rows.find(r=>r.kind==='sup_dispatch')).toMatchObject({amount:39,ms:38})
    expect(view.more).toBe(true)
    const older=log.request({action:'query',query:{before:view.rows.at(-1)!.id}})
    expect(older.more).toBe(false)
    expect(older.rows.length+view.rows.length).toBe(42)
    expect(older.rows[0]!.at).toBeLessThan(view.rows.at(-1)!.at)
    f.allow(false)
    log.record({kind:'plan'})
    expect(()=>log.request(query)).toThrow()
    f.allow(true)
    expect(log.request(query).retained).toBe(42)
    for(let i=0;i<1050;i++)log.record({kind:'plan'})
    expect(log.request(query).dropped).toBe(26)
    const busy=createRunDiagnostics(join(f.dir,'source.sqlite'),()=>true)
    expect(busy.listening()).toBe(false)
    expect(()=>busy.record({kind:'task'})).not.toThrow()
    busy.close()
  }finally{f.close()}
})

it('observes live supervisor wakes, timers and scan failures without changing dispatch behavior',async()=>{
  const f=fixture()
  vi.useFakeTimers({toFake:['setInterval','setTimeout','clearInterval','clearTimeout']})
  const run=vi.fn()
  const job=createTaskSupervisor(f.source,{eventJobs:[{name:'dispatch',run}],
    periodicJobs:[{name:'coordination',run(){throw new Error('private text')}}],intervalMs:120,onError(){throw new Error('failed handler')}})
  try{
    f.log.watch(f.source)
    job.start()
    await vi.advanceTimersByTimeAsync(250)
    job.close()
    expect(run).toHaveBeenCalledTimes(3)
    const view=f.log.request({action:'query',query:{group:'supervision'}})
    expect(view.groups.find(g=>g.kind==='sup_dispatch')?.total).toBe(3)
    expect(view.rows.filter(x=>x.kind==='sup_coordination'&&x.outcome==='failed')).toHaveLength(2)
    expect(view.rows.filter(x=>x.kind==='sup_dispatch').map(x=>x.reason).sort()).toEqual(['timer','wake'])
    expect(JSON.stringify(view)).not.toContain('private text')
    expect(pageKind('/v1/local-roles?query=memory')).toBe('role_page')
    expect(pageKind('/v1/run-coordination')).toBe('task_inbox')
  }finally{job.close();vi.useRealTimers();f.close()}
})
