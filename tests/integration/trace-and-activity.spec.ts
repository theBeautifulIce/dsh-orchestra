import { openDecision } from '../../src/service/commands/decision-store.ts'
import { resolveDecision } from '../../src/service/commands/decisions.ts'
import type { FollowList } from '../../src/core/handoff-supervision.ts'
import { supervise, supervisionInput } from '../../src/service/handoff-supervision.ts'
import type { ReviewSnapshot } from '../../src/core/handoff-supervision.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { callDshRework } from '../../src/service/dsh-rework.ts'
import { createReworkHost } from '../../src/service/rework-coordinator.ts'
import { rmSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { sha256Hex } from '../../src/core/canonical.ts'
import { appendEvent, appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { openDb, withTx, type Db } from '../../src/infra/sqlite/driver.ts'
import { localTaskRead } from '../../src/service/local-task-reads.ts'
import { localProfileAuthority, profileAuthorityRecord, PROFILE_AUTHORITY_KEY } from '../../src/service/local-profile-authority.ts'
import { readRunTrace, traceParams } from '../../src/service/queries/run-trace.ts'
import { listEventHistory } from '../../src/service/queries/list_events.ts'
import { snapshotArtifactInputs } from '../../src/service/rework-runtime.ts'
import { freshLedger, seed, TEST_SECRET } from '../fixtures/ledger.ts'

const now = '2026-12-17T08:00:00.000Z'
function sample(fn: (db: Db) => void) {
  const { db, dir } = freshLedger()
  try { seed(db); fn(db) } finally { db.raw.close(); rmSync(dir, { recursive: true, force: true }) }
}
function steps(db: Db, count: number) {
  withTx(db, tx => {
    tx.run("UPDATE node_runs SET status='done',side_effect_policy='pure' WHERE node_run_id='nr1'")
    for (let i = 2; i <= count; i++) tx.run(`INSERT INTO node_runs
      (node_run_id,run_id,node_id,seq,node_type,attempt,status,side_effect_policy,created_at,updated_at)
      VALUES (?,'r1',?,?,'agent',1,?,'pure',?,?)`, ['nr'+i,'n'+i,i,i===987?'started':'done',now,now])
  })
}
const address = (q: string) => new URL('http://localhost/v1/run-trace?run_id=r1' + q)

it('finds step 987 in a bounded window and keeps actual consumers separate from dependencies', () => sample(db => {
  steps(db,1120)
  withTx(db, tx => {
    const edges = [{ from: 'n12', to: 'n15' },{ from: 'n15', to: 'n16' },{ from: 'n12', to: 'n17' }]
    tx.run("UPDATE runs SET workflow_id='w',workflow_version='1' WHERE run_id='r1'")
    tx.run('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at) VALUES(?,?,?,?,?)',
      ['w','1','legacy',JSON.stringify({ edges }),now])
    for (const n of [12,15]) {
      const id = 'v'+n
      tx.run("INSERT INTO artifacts(artifact_id,run_id,uri,sha256,created_at) VALUES(?,'r1',?,?,?)",[id,id,sha256Hex(id),now])
      tx.run('INSERT INTO artifact_contents VALUES(?,?,?,?)',[id,id+'.txt','nr'+n,Buffer.from(id)])
    }
    snapshotArtifactInputs(tx,'nr15',['nr12'],now)
    snapshotArtifactInputs(tx,'nr16',['nr15'],now)
  })
  expect(readRunTrace(db,{run_id:'r1'}).data.map).toBeUndefined()
  const graph = readRunTrace(db,traceParams(address('&map=full'))).data.map!
  expect(graph.steps).toHaveLength(1120)
  expect(graph.steps[986]!.id).toBe('nr987')
  expect(graph.steps[986]!.agent).toBe(true)
  expect(graph.edges).toEqual([[12,15],[15,16],[12,17]])
  const query = (q: string) => readRunTrace(db, traceParams(address(q))).data
  const head = query('')
  expect(head).toMatchObject({ selected: 'nr987', start: 981, total: 1120, completed: 1119 })
  expect(head.items).toHaveLength(10)
  expect(query('&step=1120').selected).toBe('nr1120')
  const inputs = query('&node_run_id=nr15&section=inputs')
  expect(inputs.links).toMatchObject([{ id: 'nr12', evidence: 'input', file: { file_name: 'v12.txt', sha256: sha256Hex('v12') } }])
  const impact = query('&step=12&section=impact')
  expect(impact.links.map(r=>[r.id,r.evidence])).toEqual([['nr15','consumed'],['nr16','indirect'],['nr17','unknown']])
  expect(query('&step=12&section=downstream').links.map(r=>r.id)).toEqual(['nr15','nr17'])
  expect(query('&step=12&section=outputs').links[0]?.file?.artifact_id).toBe('v12')
  expect(query('&query=n987').selected).toBe('nr987')
  expect(localTaskRead(db,address('&step=12&section=impact'),'test',TEST_SECRET)).toMatchObject({ data: impact })
  expect(() => query('&step=0')).toThrow()
  expect(() => query('&node_run_id=nr12&step=1')).toThrow()
  expect(() => query('&section=constructor')).toThrow()
  expect(() => query('&step=1121')).toThrow()
}))

it('fails closed on mismatched input versions and never returns an unrelated run', () => sample(db => {
  steps(db,3)
  withTx(db,tx=>{
    tx.run("INSERT INTO artifacts(artifact_id,run_id,uri,sha256,created_at) VALUES('v','r1','v','good',?)",[now])
    tx.run("INSERT INTO artifact_contents VALUES('v','private.txt','nr1',?)",[Buffer.from('private')])
    tx.run("INSERT INTO input_snapshots VALUES('nr2',1,?)",[now])
    tx.run("INSERT INTO artifact_consumptions VALUES('nr2','nr1','v','other',1,?)",[now])
    tx.run("INSERT INTO runs(run_id,task_id,status,created_at,updated_at) VALUES('other','t1','running',?,?)",[now,now])
    tx.run("UPDATE node_runs SET run_id='other' WHERE node_run_id='nr3'")
  })
  const { data } = readRunTrace(db, { run_id: 'r1', node_run_id: 'nr2', section: 'inputs' })
  expect(data).toMatchObject({ incomplete: true, links: [] })
  expect(JSON.stringify(data)).not.toContain('private.txt')
  expect(() => localTaskRead(db,address('&node_run_id=nr3'),'test',TEST_SECRET)).toThrow()
}))

it('locates a sparse event, keeps a stable 1,013-event snapshot and filters counts by authorized task', () => sample(db => {
  const a='a'.repeat(64), b='b'.repeat(64)
  const authority = localProfileAuthority(process.cwd(),'test-owner')
  withTx(db,tx=>{
    tx.run('INSERT INTO local_execution_sources VALUES(?,?,?,?)',[a,'wa','/work/a','sa'])
    tx.run('INSERT INTO local_execution_sources VALUES(?,?,?,?)',[b,'wb','/work/b','sb'])
    tx.run('INSERT INTO local_task_sources VALUES(?,?)',['t1',a])
    tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[PROFILE_AUTHORITY_KEY,profileAuthorityRecord(authority,'f'.repeat(64)),now])
    for(let i=2;i<=1013;i++) appendEvent(tx,{ runId:'r1', type: i===987?'approval.native_review':i%45===0?'rework.proposed':'run.created',
      payload:{ actor:'brain',decision:'ask',arguments:'private-needle' } })
  })
  const opts={localSourceScope:a,page:1,limit:10}
  const first = listEventHistory(db,opts)
  expect(first.page_info).toMatchObject({ count:1013, pages:102, counts:{ brain:1, attention:1, rework:22 } })
  expect(listEventHistory(db,{...opts,category:'rework'}).page_info?.count).toBe(22)
  expect(listEventHistory(db,{...opts,query:'样本任务'}).page_info?.count).toBe(1013)
  expect(listEventHistory(db,{...opts,query:'private-needle'}).items).toHaveLength(0)
  const target=listEventHistory(db,{...opts,query:'E987'})
  expect(target.items).toMatchObject([{seq:987,task_id:'t1',task_title:'样本任务',attention:true}])
  expect(JSON.stringify(target)).not.toContain('private-needle')
  const through=first.page_info!.through
  withTx(db,tx=>{appendEvent(tx,{runId:'r1',type:'run.closed'})})
  const second=listEventHistory(db,{...opts,page:2,through})
  expect(second.items[0]?.seq).toBe(first.items.at(-1)!.seq-1)
  expect(listEventHistory(db,{...opts,locate:987,through}).page_info).toMatchObject({page:3,located:true})
  expect(listEventHistory(db,{...opts,localSourceScope:b,query:'样本任务',locate:987}).page_info).toMatchObject({count:0,located:false,counts:{brain:0}})
  expect(listEventHistory(db,{...opts,localSourceScope:b,mode:'issues'}).page_info?.groups).toEqual({})
  expect(listEventHistory(db,{...opts,localSourceScope:b,related:987}).items).toEqual([])
  expect(() => listEventHistory(db,{page:1})).toThrow()
  expect(() => localTaskRead(db,address('&node_run_id=nr1'),'test',TEST_SECRET,b)).toThrow()
  expect(localTaskRead(db,address('&node_run_id=nr1'),'test',TEST_SECRET,a)).toMatchObject({data:{selected:'nr1'}})
}))

const identity={secret:TEST_SECRET,actor:'user',source:'session1'}
function handoff(db:Db){
  steps(db,2)
  const text='机密原件'.repeat(4200)
  const hash=sha256Hex(text)
  withTx(db,tx=>{
    tx.run("INSERT INTO artifacts(artifact_id,run_id,uri,sha256,created_at) VALUES('v','r1','v',?,?)",[hash,now])
    tx.run("INSERT INTO artifact_contents VALUES('v','交接.txt','nr1',?)",[Buffer.from(text)])
    tx.run("UPDATE node_runs SET status='started',lease_id='lease',lease_expires_at='2026-12-17T08:05:00.000Z',action_generation=2 WHERE node_run_id='nr2'")
    appendNodeRunEvent(tx,TEST_SECRET,'nr2','started',{attempt:1,action_generation:2})
    snapshotArtifactInputs(tx,'nr2',['nr1'],now)
  })
  const host=createReworkHost(db,TEST_SECRET)
  const binding={node_run_id:'nr2',attempt:1,action_generation:2}
  const get=(offset:number,time=now,attempt=1)=>callDshRework(db,host,{...binding,attempt},{action:'read',artifact_id:'v',artifact_hash:hash,offset},time,TEST_SECRET)
  const trace=(secret=TEST_SECRET)=>readRunTrace(db,{run_id:'r1',step:2,section:'inputs'},undefined,{...identity,secret}).data
  return {get,trace,text}
}

it('retains bounded signed handoff evidence without text and never fills a gap or mixes generations',()=>sample(db=>{
  const {get,trace,text}=handoff(db)
  expect(trace().links[0]?.delivery).toBe('unknown')
  expect(get(text.length)).toMatchObject({text:''})
  expect(trace().links[0]?.delivery).toBe('unknown')
  get(16384);get(0);get(0)
  expect(trace().links[0]?.delivery).toBe('partial')
  expect(trace('wrong').links[0]?.delivery).toBe('unverified')
  get(8192)
  expect(trace().links[0]?.delivery).toBe('complete')
  expect(readRunTrace(db,{run_id:'r1',step:1,section:'impact'},undefined,identity).data.links[0]?.delivery).toBe('complete')
  const facts=db.raw.prepare("SELECT payload FROM node_run_events WHERE type='artifact.input_served'").all()
  expect(facts).toHaveLength(3)
  expect(JSON.stringify(facts)).not.toContain('机密原件')
  expect(db.raw.prepare("SELECT seq FROM events WHERE type='artifact.input_served'").all()).toHaveLength(1)
  withTx(db,tx=>tx.run("UPDATE node_runs SET action_generation=3 WHERE node_run_id='nr2'"))
  expect(trace().links[0]?.delivery).toBe('unknown')
  expect(()=>get(0)).toThrow()
}))

it('rejects expired, cancelled, paused and mismatched handoffs without a receipt',()=>sample(db=>{
  const {get}=handoff(db)
  expect(()=>get(0,'2026-12-17T08:05:00.000Z')).toThrow()
  withTx(db,tx=>tx.run("UPDATE node_runs SET cancel_requested_at=? WHERE node_run_id='nr2'",[now]))
  expect(()=>get(0)).toThrow()
  withTx(db,tx=>{
    tx.run("UPDATE node_runs SET cancel_requested_at=NULL WHERE node_run_id='nr2'")
    tx.run("UPDATE runs SET status='paused'")
  })
  expect(()=>get(0)).toThrow()
  withTx(db,tx=>{
    tx.run("UPDATE runs SET status='running'")
    tx.run("UPDATE node_runs SET attempt=2 WHERE node_run_id='nr2'")
  })
  expect(()=>get(0,now,2)).toThrow(/输入范围/)
  expect(db.raw.prepare("SELECT 1 FROM node_run_events WHERE type='artifact.input_served'").get()).toBeUndefined()
}))

it('limits the digest to the authorized run and rejects foreign or changed bookmarks',()=>sample(db=>{
  steps(db,3)
  const digest=(since?:string,ctx=identity)=>readRunTrace(db,{run_id:'r1',since},undefined,ctx).data.digest!
  const saved=digest()
  expect(saved.state).toBe('first')
  expect(digest(saved.cursor).state).toBe('current')
  withTx(db,tx=>{
    for(const type of ['decision.created','artifact.registered','rework.proposed','decision.resolved'])
      appendEvent(tx,{runId:'r1',nodeRunId:'nr3',type,payload:{text:'private'}})
    appendEvent(tx,{type:'task.created'})
  })
  const latest=digest(saved.cursor)
  expect(latest).toMatchObject({state:'changed',total:4,rework:1,reviews:2,outputs:1})
  expect(latest.recent).toHaveLength(3)
  expect(latest.recent[0]).toMatchObject({id:'nr3',step:3})
  expect(JSON.stringify(latest)).not.toContain('private')
  for(const ctx of [{...identity,source:'session2'},{...identity,actor:'another'},{...identity,secret:'another'}]){
    const other=digest(latest.cursor,ctx)
    expect(other.scope).not.toBe(latest.scope)
    expect(other.state).toBe('reset')
  }
  expect(digest(latest.cursor+'0').state).toBe('reset')
}))

it('refuses new, repeated and EOF reads if the signed consumer history is broken',()=>sample(db=>{
  const {get,text,trace}=handoff(db)
  get(0)
  withTx(db,tx=>appendNodeRunEvent(tx,'bad signature','nr2','status_changed',{attempt:1}))
  for(const offset of [0,8192,text.length]) expect(()=>get(offset)).toThrow(/签名/)
  expect(trace().links[0]?.delivery).toBe('unverified')
  expect(db.raw.prepare("SELECT 1 FROM node_run_events WHERE type='artifact.input_served'").all()).toHaveLength(1)
}))

it('keeps 1,120 steps bounded and separates actual queue signals, role holds, pending dependencies and dispatch',()=>sample(db=>{
  steps(db,1120)
  withTx(db,tx=>{
    tx.run("UPDATE node_runs SET status='queued' WHERE seq BETWEEN 2 AND 980")
    tx.run("UPDATE node_runs SET status='leased' WHERE seq=9")
    tx.run("UPDATE node_runs SET cancel_requested_at=? WHERE seq=10",[now])
    tx.run("INSERT INTO fixed_role_waits VALUES('nr8',1,'worker busy',?)",[now])
    tx.run("INSERT INTO fixed_role_waits VALUES('nr7',2,'stale attempt',?)",[now])
  })
  const q=traceParams(address('&lane=pending&work_page=9999'))
  const waiting=(id:string)=>id==='nr3'
  const live=readRunTrace(db,q,waiting).data.work!
  expect(live).toMatchObject({lane:'pending',live:true,counts:{running:1,starting:1,capacity:1,role:1,pending:975},page:163,pages:163})
  expect(live.items).toHaveLength(3)
  const offline=readRunTrace(db,q).data.work!
  expect(offline).toMatchObject({live:false,counts:{capacity:0,pending:976}})
  const row=readRunTrace(db,{...q,lane:'capacity'},waiting).data.work!
  expect(row.items).toMatchObject([{id:'nr3',step:3}])
  expect(readRunTrace(db,{...q,lane:'role'},waiting).data.work?.items).toMatchObject([{id:'nr8',step:8}])
  for(const bad of ['&lane=constructor','&lane=pending&work_page=-1','&work_page=2'])
    expect(()=>traceParams(address(bad))).toThrow()
  withTx(db,tx=>tx.run("UPDATE runs SET cancel_requested_at=? WHERE run_id='r1'",[now]))
  expect(readRunTrace(db,q,waiting).data.work).toBeUndefined()
}))

it('requires a matching signed transfer for the approval path and never substitutes workflow approvals',()=>sample(db=>{
  steps(db,2)
  const trace=(step:number,secret=TEST_SECRET)=>readRunTrace(db,{run_id:'r1',step},undefined,{...identity,secret}).data
  const review={attempt:1,action_generation:2,executor_session_id:'private-session',call_id:'ask1',arguments_hash:'private-args',
    tool:'read',policy_hash:'private-policy',actor:'brain',decision:'ask',reason_code:'brain_review_uncertain',model:{completed:true}}
  expect(trace(1).transfer).toBeUndefined()
  withTx(db,tx=>{
    tx.run("UPDATE node_runs SET node_type='approval' WHERE node_run_id='nr2'")
    appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.native_review',review)
    appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.role_human',{...review,actor:'human',decision:'deny',action_generation:1})
  })
  expect(trace(2).transfer).toEqual({kind:'workflow'})
  const diagram = (secret: string) => readRunTrace(db,traceParams(address('&map=full')),undefined,{...identity,secret}).data.map!
  expect(diagram(TEST_SECRET).steps[1]).toMatchObject({actor:'用户'})
  expect(diagram(TEST_SECRET).steps[1]!.transfer).toBeUndefined()
  expect(diagram(TEST_SECRET).steps[0]!.transfer).toMatchObject({kind:'tool',via:'brain'})
  expect(diagram('wrong').steps[0]!.transfer).toEqual({kind:'unverified'})
  expect(()=>traceParams(address('&map=other'))).toThrow()
  expect(trace(1).transfer).toMatchObject({kind:'tool',resolution:undefined})
  expect(trace(1,'wrong').transfer).toEqual({kind:'unverified'})
  withTx(db,tx=>appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.role_human',{...review,actor:'human',decision:'allow'}))
  expect(trace(1).transfer).toMatchObject({kind:'tool',resolution:'approved'})
  expect(JSON.stringify(trace(1).transfer)).not.toContain('private-')
  for(const actor of ['host','policy']){
    const next={...review,call_id:actor,actor,model:undefined,reason_code:actor==='host'?'host_requires_human':'brain_unavailable'}
    withTx(db,tx=>appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.native_review',next))
    expect(trace(1).transfer).toMatchObject({kind:'tool',via:actor,resolution:undefined})
    withTx(db,tx=>appendNodeRunEvent(tx,TEST_SECRET,'nr1','approval.role_human',{...next,actor:'human',decision:'deny'}))
    expect(trace(1).transfer).toMatchObject({kind:'tool',via:actor,resolution:'rejected'})
  }
  withTx(db,tx=>tx.run("UPDATE node_runs SET attempt=2 WHERE node_run_id='nr1'"))
  expect(trace(1).transfer).toBeUndefined()
}))

it('follows only the original artifact and actual recipients, with a complete signed record per recipient',()=>sample(db=>{
  const {get,text}=handoff(db)
  withTx(db,tx=>{
    const edges=[{from:'n1',to:'n2'}]
    tx.run("UPDATE runs SET workflow_id='w',workflow_version='1' WHERE run_id='r1'")
    tx.run('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at) VALUES(?,?,?,?,?)',
      ['w','1','legacy',JSON.stringify({edges}),now])
  })
  const check=(who=identity)=>readRunTrace(db,{run_id:'r1',step:1},undefined,who).data.delivery
  const saved=check()!.stamp
  expect(check()).toMatchObject({state:'waiting',can_follow:true,files:1,consumers:[{step:2,confirmed:0}]})
  withTx(db,tx=>tx.run("UPDATE node_runs SET cancel_requested_at=? WHERE node_run_id='nr2'",[now]))
  expect(check()).toMatchObject({state:'uncertain',can_follow:false})
  withTx(db,tx=>tx.run("UPDATE node_runs SET cancel_requested_at=NULL WHERE node_run_id='nr2'"))
  expect(check({...identity,actor:'different'})?.stamp).not.toBe(saved)
  expect(check({...identity,source:'elsewhere'})?.stamp).not.toBe(saved)
  get(0);get(16384)
  expect(check()).toMatchObject({state:'waiting',stamp:saved})
  get(8192)
  expect(check()).toMatchObject({state:'complete',stamp:saved,can_follow:false,consumers:[{confirmed:1}]})
  expect(check({...identity,secret:'wrong'})).toMatchObject({state:'uncertain',can_follow:false})
  expect(JSON.stringify(check())).not.toContain(text.slice(0,12))
  withTx(db,tx=>tx.run("UPDATE artifacts SET retain_until='2000-01-01T00:00:00Z' WHERE artifact_id='v'"))
  expect(check()).toMatchObject({state:'uncertain',can_follow:false})
  withTx(db,tx=>tx.run("UPDATE node_runs SET attempt=2 WHERE node_run_id='nr2'"))
  expect(check()?.stamp).not.toBe(saved)
}))

it('groups the complete authorized snapshot before pagination and separates an event number from a step',()=>sample(db=>{
  steps(db,1000)
  withTx(db,tx=>{
    tx.run("UPDATE node_runs SET node_type='approval' WHERE node_run_id='nr987'")
    for(let i=0;i<1013;i++)appendEvent(tx,{runId:'r1',nodeRunId:'nr'+(i%9+1),type:'executor.model_selected',payload:{}})
    for(const nodeRunId of ['nr987','nr33','nr987'])appendEvent(tx,{runId:'r1',nodeRunId,type:'rework.proposed',payload:{request_id:'q1'}})
    appendEvent(tx,{runId:'r1',nodeRunId:'nr987',type:'rework.closed',payload:{request_id:'q2'}})
  })
  const opts={page:1,runId:'r1',mode:'issues' as const,limit:6}
  const result=listEventHistory(db,opts)
  expect(result.items).toHaveLength(6)
  const info=result.page_info!
  expect(info.pages).toBeGreaterThan(1)
  const second=listEventHistory(db,{...opts,page:2,through:info.through})
  expect(second.items.every(row=>!info.groups?.[row.seq])).toBe(true)
  const reviews=listEventHistory(db,{...opts,category:'rework'})
  expect(reviews.page_info?.count).toBe(2)
  const anchor=reviews.items[1]!.seq
  expect(reviews.page_info?.groups?.[anchor]).toMatchObject({kind:'rework',total:3,pending:0})
  const related=listEventHistory(db,{page:1,related:anchor,through:info.through})
  expect(related.items.map(i=>i.node_run_id)).toEqual(['nr987','nr33','nr987'])
  expect(listEventHistory(db,{page:1,related:anchor,taskId:'other'}).items).toEqual([])
  expect(listEventHistory(db,{page:1,related:anchor,through:anchor-1}).items).toEqual([])
  expect(listEventHistory(db,{page:1,query:'987'}).items).toHaveLength(3)
  expect(listEventHistory(db,{page:1,query:'987',step:1}).items).toEqual([])
  expect(listEventHistory(db,{page:1,step:987,actor:'用户'}).items).toHaveLength(3)
  expect(listEventHistory(db,{page:1,query:'E987'}).items[0]!.node_run_id).not.toBe('nr987')
  expect(listEventHistory(db,{...opts,until:'2000-01-01T00:00:00.000Z'}).items).toEqual([])
  expect(()=>listEventHistory(db,{...opts,step:0})).toThrow()
  expect(()=>listEventHistory(db,{...opts,related:anchor})).toThrow()
  expect(()=>listEventHistory(db,{...opts,since:'bad'})).toThrow()
  const url=new URL('http://localhost/v1/activity?page=1&mode=issues&step=987&actor=用户')
  expect(JSON.stringify(localTaskRead(db,url,'test',TEST_SECRET))).toContain('nr987')
}))

it('lists only the matching dispatch generation without promoting a proposal to actual usage',()=>sample(db=>{
  steps(db,2)
  withTx(db,tx=>{
    tx.run("UPDATE node_runs SET action_generation=2 WHERE node_run_id='nr2'")
    const payload={attempt:1,model_ref:'primary',state:'selected',complexity:'routine',reason:'private-context'}
    appendNodeRunEvent(tx,TEST_SECRET,'nr2','executor.model_selected',{...payload,action_generation:2})
    appendNodeRunEvent(tx,TEST_SECRET,'nr2','executor.model_selected',{...payload,action_generation:1,model_ref:'obsolete'})
  })
  const result=readRunTrace(db,traceParams(address('&map=models'))).data.map!
  expect(result.steps[1]?.model).toBe('拟用模型 · primary')
  expect(JSON.stringify(result)).not.toMatch(/obsolete|private-context/)
  expect(readRunTrace(db,traceParams(address('&map=full'))).data.map?.steps[1]?.model).toBeUndefined()
}))

function supervision(db:Db,gate=false,pair=false){
  const {get}=handoff(db)
  const target={task:'t1',run:'r1',source:'a'.repeat(64)},scope='b'.repeat(64)
  const a={secret:TEST_SECRET,actor:'user',sources:()=>new Map([[target.source,scope]]),guard:()=>{}}
  withTx(db,tx=>{
    tx.run("INSERT INTO local_execution_sources VALUES(?,'w','/w','s')",[scope])
    tx.run("INSERT INTO local_task_sources VALUES('t1',?)",[scope])
    tx.run("UPDATE tasks SET current_run_id='r1'")
    tx.run("UPDATE runs SET workflow_id='w',workflow_version='1' WHERE run_id='r1'")
    tx.run('INSERT INTO workflow_versions(workflow_id,version,content_hash,definition_json,created_at) VALUES(?,?,?,?,?)',
      ['w','1','legacy',JSON.stringify({edges:[{from:'n1',to:'n2'},...(gate?[{from:'n1',to:'approve'},{from:'approve',to:'n2'}]:[]),...(pair?[{from:'n1',to:'n4'},{from:'approve',to:'n4'}]:[])]}),now])
  })
  const send=(fields:object)=>supervise(db,a,supervisionInput.parse({operation_id:uuidv7(),confirm:true,target,...fields}))
  const read=(fields:object={})=>supervise(db,a,supervisionInput.parse({action:'read',target,node:'nr1',...fields})) as ReviewSnapshot
  const grant=(mode:string)=>send({action:'policy',mode,version:read().version,days:1})
  const open=(snapshot=read())=>send({action:'open',node:'nr1',proof:snapshot.proof!.fingerprint,version:snapshot.version})
  return {send,read,open,grant,a,target,complete:()=>{get(0);get(8192);get(16384)}}
}
it('binds supplementary delegation to new verified requests and never writes a workflow decision',()=>sample(db=>{
  const {read,send,target,grant,open,complete}=supervision(db)
  const base=read({target:undefined,node:undefined})
  expect(base.policy.mode).toBe('manual')
  const command={target:undefined,action:'policy',mode:'delegate',days:1,version:base.version,operation_id:uuidv7()}
  expect(send(command)).toMatchObject({replayed:false})
  expect(send(command)).toMatchObject({replayed:true})
  expect(()=>send({...command,operation_id:uuidv7()})).toThrow()
  expect(read().effective.mode).toBe('delegate')
  expect(()=>read({target:{...target,source:'c'.repeat(64)}})).toThrow()
  expect(()=>send({action:'approve',node:'nr1'})).toThrow()
  const original=read()
  expect(open(original)).toMatchObject({result:{state:'pending'}})
  expect(()=>open(original)).toThrow()
  const before=read().cases[0]!
  expect(before.reported).toBe(true)
  grant('manual')
  expect(read().cases[0]!.grant.mode).toBe('delegate')
  const resolve={action:'resolve',case_id:before.id,result:'approved'}
  expect(()=>send(resolve)).toThrow()
  complete()
  expect(()=>send({...resolve,result:'returned'})).toThrow()
  send({...resolve,result:'withdrawn'})
  grant('inherit')
  expect(open()).toMatchObject({result:{state:'approved'}})
  expect(read({filter:'brain'}).cases[0]).toMatchObject({handler:'brain',inherited:true,proof:{step:1}})
  expect(read({filter:'pending'}).cases).toHaveLength(0)
  expect(read({filter:'user'}).cases).toHaveLength(0)
  expect(db.raw.prepare('SELECT * FROM decisions').all()).toHaveLength(0)
  expect(db.raw.prepare("SELECT status FROM runs WHERE run_id='r1'").get()).toMatchObject({status:'running'})
}))
it('rejects stale generations, expired grants, duplicate resolution and modified case evidence',()=>sample(db=>{
  const {read,send,grant,open,complete}=supervision(db)
  complete()
  const original=read()
  grant('escalate')
  expect(()=>open(original)).toThrow()
  const delegated=read()
  const clock=vi.spyOn(Date,'now').mockReturnValue(delegated.effective.until+1)
  try{
    expect(read().effective.mode).toBe('manual')
    expect(()=>open(delegated)).toThrow()
    open()
    const pending=read().cases[0]!
    const resolve={action:'resolve',case_id:pending.id,result:'approved'}
    clock.mockReturnValue(pending.until)
    expect(()=>send(resolve)).toThrow()
    clock.mockReturnValue(pending.opened+1)
    expect(send(resolve)).toMatchObject({result:{state:'approved'}})
    expect(()=>send(resolve)).toThrow()
    expect(read({filter:'user'}).cases).toHaveLength(1)
    withTx(db,tx=>tx.run("UPDATE service_meta SET value=json_set(value,'$.body.handler','brain') WHERE key GLOB 'orchestra.handoff.v1.case.*'"))
    expect(()=>read()).toThrow()
  }finally{clock.mockRestore()}
}))
it('rejects cancelled and superseded evidence and any cross-generation preview',()=>sample(db=>{
  const {read,open}=supervision(db)
  const snap=read()
  withTx(db,tx=>tx.run("UPDATE node_runs SET action_generation=action_generation+1 WHERE node_run_id='nr2'"))
  expect(()=>open(snap)).toThrow()
  withTx(db,tx=>tx.run("UPDATE runs SET cancel_requested_at=?",[now]))
  expect(()=>open(snap)).toThrow()
}))

it('reopens only the explicitly withdrawn edition and preserves its original decision',()=>sample(db=>{
  const {read,send,open,complete}=supervision(db)
  complete()
  const original=read()
  open(original)
  const first=read().existing!
  send({action:'resolve',case_id:first.id,result:'withdrawn'})
  expect(()=>open(original)).toThrow()
  const retry={action:'open',node:'nr1',version:original.version,proof:first.proof.fingerprint,previous:first.id}
  send(retry)
  expect(()=>send(retry)).toThrow()
  const next=read().existing!
  expect(next.previous).toBe(first.id)
  expect(next.id).not.toBe(first.id)
  send({action:'resolve',case_id:next.id,result:'approved'})
  expect(read().cases.map(item=>item.state).sort()).toEqual(['approved','withdrawn'])
}))

function watchFixture(db:Db,pair=false){
  const {send,read,complete,target,a}=supervision(db,true,pair)
  withTx(db,tx=>{
    tx.run(`INSERT INTO node_runs (node_run_id,run_id,node_id,seq,node_type,attempt,status,side_effect_policy,created_at,updated_at)
      VALUES('gate','r1','approve',3,'approval',1,'blocked_pre','pure',?,?)`,[now,now])
    openDecision(tx,{runId:'r1',decisionId:'approve1',nodeRunId:'gate',kind:'pre_execution',createdAt:now,contentHash:sha256Hex('locked'),expiresAt:new Date(Date.now()+86400000).toISOString()})
    tx.run("UPDATE node_runs SET blocked_decision_id='approve1' WHERE node_run_id='gate'")
  })
  const list=(actor=a.actor,global=false)=>supervise(db,{...a,actor},supervisionInput.parse({action:'watches',page:1,...(!global&&{target})})) as FollowList
  const approve=(actor='user',resolution:'approved'|'rejected'='approved')=>withTx(db,tx=>resolveDecision(tx,TEST_SECRET,{
    decisionId:'approve1',contentHash:sha256Hex('locked'),revision:1,resolution,actor:{kind:'human',id:actor},now:new Date().toISOString()}))
  const schedule=()=>({operation_id:uuidv7(),action:'watch',token:read().gates![0]!.token,node:'nr1',hours:1})
  const revoke=(id:string)=>send({action:'revoke',id,gate:'approve1'})
  if(pair)withTx(db,tx=>{
    tx.run(`INSERT INTO node_runs (node_run_id,run_id,node_id,seq,node_type,attempt,status,lease_id,lease_expires_at,side_effect_policy,created_at,updated_at)
      VALUES('nr4','r1','n4',4,'agent',1,'started','lease4','2026-12-17T08:05:00.000Z','pure',?,?)`,[now,now])
    appendNodeRunEvent(tx,TEST_SECRET,'nr4','started',{attempt:1,action_generation:0})
    snapshotArtifactInputs(tx,'nr4',['nr1'],now)
  })
  return {read,send,list,approve,schedule,complete,revoke,a}
}
it('watches exactly one human gate, resumes on the signed receipt window and never acts for a different owner',()=>sample(db=>{
  const w=watchFixture(db)
  const command=w.schedule()
  expect(w.send(command)).toMatchObject({replayed:false})
  expect(w.send(command)).toMatchObject({replayed:true})
  expect(()=>w.send({...command,operation_id:uuidv7()})).toThrow()
  expect(w.list('other',true).items).toHaveLength(0)
  expect(w.list().items[0]?.state).toBe('scheduled')
  w.approve()
  expect(w.read().gates).toEqual([])
  const item=w.list(undefined,true).items[0]!
  expect(item.state).toBe('waiting')
  expect(item.until-item.started!).toBe(3600000)
  w.complete()
  expect(w.list().items[0]?.state).toBe('complete')
  expect(()=>w.revoke(item.id)).toThrow()
  withTx(db,tx=>tx.run("UPDATE node_runs SET attempt=2 WHERE node_run_id='nr2'"))
  expect(w.list().items[0]?.state).toBe('invalid')
}))
it('preserves a withdrawn watch, rejects old previews and never attaches earlier reads to a later human decision',()=>sample(db=>{
  const w=watchFixture(db)
  const command=w.schedule()
  w.send(command)
  const id=w.list().items[0]!.id
  w.revoke(id)
  expect(()=>w.send({...command,operation_id:uuidv7()})).toThrow()
  w.send(w.schedule())
  expect(()=>w.revoke(id)).toThrow()
  w.complete()
  w.approve()
  expect(w.list().items.map(c=>c.state).sort()).toEqual(['invalid','withdrawn'])
}))
it('keeps late receipts, held approvals and rejections out of the confirmed count',()=>sample(db=>{
  const w=watchFixture(db)
  w.send(w.schedule())
  w.approve()
  const time=w.list().items[0]!.until
  const clock=vi.spyOn(Date,'now').mockReturnValue(time+1)
  try{
    w.complete()
    expect(w.list().items[0]).toMatchObject({state:'expired',consumers:[{confirmed:0}]})
    expect(w.read().proof?.status).toBe('complete')
  }finally{clock.mockRestore()}
}))
it.each([['other','approved'],['user','rejected']] as const)('does not arm on %s %s',(actor,resolution)=>sample(db=>{
  const w=watchFixture(db)
  w.send(w.schedule())
  w.approve(actor,resolution)
  w.complete()
  expect(w.list().items[0]?.state).toBe('invalid')
}))

it('recovers two independent recipients after reopening the ledger without a running browser',()=>{
  const {db,dir,file}=freshLedger()
  let reopened:Db|undefined
  try {
    seed(db)
    const w=watchFixture(db,true)
    w.send(w.schedule())
    w.approve()
    w.complete()
    expect(w.list().items[0]?.consumers.map(c=>c.confirmed)).toEqual([1,0])
    db.raw.close()
    const live=reopened=openDb(file)
    const list=()=>supervise(live,w.a,supervisionInput.parse({action:'watches',page:1})) as FollowList
    expect(list().items[0]?.state).toBe('waiting')
    const host=createReworkHost(live,TEST_SECRET)
    for(const offset of [0,8192,16384])callDshRework(live,host,{node_run_id:'nr4',attempt:1,action_generation:0},
      {action:'read',artifact_id:'v',artifact_hash:sha256Hex('机密原件'.repeat(4200)),offset},now,TEST_SECRET)
    expect(list().items[0]?.state).toBe('complete')
    expect(list().items[0]?.consumers.map(c=>c.confirmed)).toEqual([1,1])
    withTx(live,tx=>openDecision(tx,{runId:'r1',decisionId:'later',nodeRunId:'gate',kind:'pre_execution'}))
    expect(list().items[0]?.state).toBe('invalid')
  }finally{
    if(db.raw.isOpen)db.raw.close()
    reopened?.raw.close()
    rmSync(dir,{recursive:true,force:true})
  }
})

it('uses the earlier approval expiry for unarmed watches and cannot be revived after expiry',()=>sample(db=>{
  const w=watchFixture(db)
  w.send(w.schedule())
  const first=w.list().items[0]!
  expect(first.until).toBe(first.gate.expires)
  expect(first.until-first.opened).toBeLessThanOrEqual(86400000)
  const clock=vi.spyOn(Date,'now').mockReturnValue(first.until)
  try{
    expect(w.list().items[0]?.state).toBe('expired')
    expect(w.read().gates).toEqual([])
    expect(()=>w.revoke(first.id)).toThrow()
  }finally{clock.mockRestore()}
}))
