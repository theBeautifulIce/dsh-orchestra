import { rmSync } from 'node:fs'
import { expect, it } from 'vitest'
import { appendNodeRunEvent } from '../../src/infra/db/ledger.ts'
import { withTx, type Db } from '../../src/infra/sqlite/driver.ts'
import { readDshCallMetering } from '../../src/executor/dsh-call-metering.ts'
import { localTaskRead } from '../../src/service/local-task-reads.ts'
import { executionReads } from '../../src/service/execution-reads.ts'
import { readRunUsage, usageParams } from '../../src/service/queries/run-usage.ts'
import { applyCancel } from '../../src/service/commands/cancel.ts'
import { persistBranchSelection } from '../../src/service/branch-routing.ts'
import { TEST_CLOCK } from '../fixtures/clock.ts'
import { freshLedger, seed, TEST_SECRET } from '../fixtures/ledger.ts'

function sample(fn: (db: Db) => void) {
  const { db, dir } = freshLedger()
  try { seed(db); fn(db) } finally { db.raw.close(); rmSync(dir, { recursive: true, force: true }) }
}
const query = (search = '') => new URL('http://localhost/v1/run-usage?run_id=r1' + search)

function receipt(attempt: number, start: number, end: number, tokens: number) {
  const usage = { inputTokens: tokens, outputTokens: 0, totalTokens: tokens, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
  const event = (seq: number, type: string, data: unknown, time: number) => ({ seq, type, data, time })
  const details = readDshCallMetering([
    event(0, 'turn/start', { turn: 1 }, start), event(1, 'step/start', { turn: 1, step: 1 }, start),
    event(2, 'request/header', { header: { config: { provider: 'test', model: 'test' } } }, start),
    event(3, 'assistant/message', { turn: 1, step: 1, usage }, end), event(4, 'turn/end', { turn: 1 }, end),
  ])
  return { attempt, action_generation: 1, usage: { provider: 'test', model: 'test', observed_request_headers: 1,
    metering: { tokens: {}, context_compactions: null, details } } }
}

function extend(db: Db, count: number) {
  withTx(db, tx => {
    tx.run("UPDATE node_runs SET attempt=2,status='done' WHERE node_run_id='nr1'")
    for (let i = 2; i <= count; i++) {
      tx.run(`INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, revision, created_at, updated_at)
        VALUES (?, 'r1', ?, ?, 'agent', 1, ?, 1, '2026-11-13T00:00:00.000Z', '2026-11-13T00:00:00.000Z')`, ['nr'+i, 'n'+i, i, i <= 4 ? 'done' : 'queued'])
    }
    appendNodeRunEvent(tx, TEST_SECRET, 'nr1', 'executor.model_used', receipt(1, 1000, 2000, 11))
    appendNodeRunEvent(tx, TEST_SECRET, 'nr1', 'executor.model_used', receipt(1, 1000, 2000, 11))
    appendNodeRunEvent(tx, TEST_SECRET, 'nr1', 'executor.model_used', receipt(2, 2500, 3000, 12))
    appendNodeRunEvent(tx, TEST_SECRET, 'nr2', 'executor.model_used', receipt(1, 1500, 4000, 10))
    appendNodeRunEvent(tx, TEST_SECRET, 'nr4', 'executor.model_used', receipt(1, 2000, 2000, 0))
  })
}

it('reconciles distinct attempts, true zeros, missing receipts and parallel time in both authenticated reads', () => sample(db => {
  extend(db, 8)
  const api = executionReads(db, TEST_SECRET)
  const { data } = api.runUsage(query())
  expect(data.items.map(r => r.sequence)).toEqual([1,2,3,4,5])
  expect(data.total).toMatchObject({ tokens: 33, calls: 4, attempts: 5, token_partial: true, elapsed: 3000, elapsed_partial: true })
  expect(data.items[0]).toMatchObject({ tokens: 23, elapsed: 1500, attempts: 2 })
  expect(data.items[2]).toMatchObject({ tokens: null, elapsed: null, state: 'unreported' })
  expect(data.items[3]).toMatchObject({ tokens: 0, elapsed: 0, state: 'measured' })
  expect(data.items[4]).toMatchObject({ tokens: null, state: 'queued' })
  expect(data.highlights).toMatchObject({ elapsed: { title: 'n2', value: 2500, page: 1, index: 1 }, calls: { title: 'n1', value: 2 } })
  expect(data.detail).toBeUndefined()
  expect(localTaskRead(db, query(), 'test', TEST_SECRET)).toMatchObject({ data })
  const detail = api.runUsage(query('&detail=nr1&attempt=1')).data.detail
  expect(detail?.attempt.calls).toHaveLength(1)
  expect(detail?.attempt.tokens.total_tokens).toBe(11)
  expect(detail?.attempts?.map(v=>v.attempt)).toEqual([1,2])
  expect(api.runUsage(query('&detail=nr1&attempt=1&operation=tools')).data.detail?.attempt.calls).toHaveLength(0)
  expect(api.runUsage(query('&detail=nr1&attempt=1&operation=execution')).data.detail?.indices).toEqual([0])
  expect(()=>usageParams(query('&operation=execution'))).toThrow()
  expect(()=>usageParams(query('&detail=nr1&operation=invalid'))).toThrow()
  expect(api.runUsage(query('&detail=nr6')).data.detail).toBeUndefined()
  expect(api.runUsage(query('&order=elapsed')).data.items.map(r => r.sequence)).toEqual([2,1,4,3,5])
  expect(api.runUsage(query('&order=tokens_asc')).data.items.map(r => r.sequence)).toEqual([4,2,1,3,5])
  const roles = api.runUsage(query('&group=roles')).data
  expect(roles.items[0]).toMatchObject({ step_count: 8, elapsed: 3000, tokens: 33 })
  expect(api.runUsage(query('&role=nr1')).data.items.map(r => r.sequence)).toEqual([1,2,3,4,5])
}))

it('bounds the last page and omits raw calls even across 1,120 steps', () => sample(db => {
  extend(db,1120)
  for(const size of [4,8,12]){
    const snapshot=readRunUsage(db,TEST_SECRET,usageParams(query('&size='+size+'&page=9999'))).data
    expect(snapshot.items.at(-1)?.sequence).toBe(1120)
    expect(snapshot.items.length).toBeLessThanOrEqual(size)
    expect(snapshot.overview).toBeUndefined()
  }
  expect(()=>usageParams(query('&size=200'))).toThrow()
  const data = readRunUsage(db, TEST_SECRET, usageParams(query('&page=224'))).data
  expect(data.count).toBe(1120)
  expect(data.items.map(r => r.sequence)).toEqual([1116,1117,1118,1119,1120])
  expect(JSON.stringify(data).length).toBeLessThan(4096)
}))

it('rejects a mismatched secret, unauthorized source, broken signed chain and unknown sort or scope', () => sample(db => {
  extend(db,5)
  expect(() => localTaskRead(db, query(), 'test', TEST_SECRET, 'foreign')).toThrow()
  expect(() => readRunUsage(db, 'invalid', usageParams(query()))).toThrow(/签名/)
  for (const search of ['&group=x', '&order=constructor', '&page=-1', '&group=roles&detail=nr1', '&attempt=1']) {
    expect(() => usageParams(query(search))).toThrow()
  }
  db.raw.exec('DROP TRIGGER trg_node_run_events_no_update')
  withTx(db, tx => { tx.run("UPDATE node_run_events SET payload='{}' WHERE node_run_id='nr2'") })
  expect(() => readRunUsage(db, TEST_SECRET, usageParams(query()))).toThrow(/签名/)
}))

it('keeps a rework successor and its predecessor on one step without inventing an extra attempt', () => sample(db => {
  withTx(db, tx => {
    tx.run("UPDATE node_runs SET status='done',attempt=1 WHERE node_run_id='nr1'")
    tx.run(`INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, origin_node_run_id, revision, created_at, updated_at)
      VALUES ('nr2','r1','n1',1,'agent',2,'done','nr1',1,'2026-11-13T00:00:00.000Z','2026-11-13T00:00:00.000Z')`)
    tx.run("UPDATE node_runs SET replacement_node_run_id='nr2' WHERE node_run_id='nr1'")
    appendNodeRunEvent(tx, TEST_SECRET, 'nr1', 'executor.model_used', receipt(1, 1000, 2000, 7))
    appendNodeRunEvent(tx, TEST_SECRET, 'nr2', 'executor.model_used', receipt(2, 2100, 3500, 5))
  })
  const api = executionReads(db, TEST_SECRET)
  const data = api.runUsage(query('&detail=nr1')).data
  expect(data.items).toHaveLength(1)
  expect(data.total).toMatchObject({ attempts: 2, calls: 2, tokens: 12, token_partial: false, elapsed: 2400 })
  expect(data.detail).toMatchObject({ id: 'nr1', previous: 1, attempt: { node_run_id: 'nr2', attempt: 2 } })
  expect(api.runUsage(query('&detail=nr1&attempt=1')).data.detail).toMatchObject({ next: 2, attempt: { node_run_id: 'nr1' } })
}))

it('separates verified branch skips and pre-dispatch cancellations from missing measurements', () => sample(db => {
  const now = '2026-11-13T00:01:00.000Z'
  withTx(db, tx => {
    tx.run("UPDATE node_runs SET node_type='branch',status='done' WHERE node_run_id='nr1'")
    for (let i = 2; i <= 4; i++) tx.run(`INSERT INTO node_runs (node_run_id, run_id, node_id, seq, node_type, attempt, status, revision, created_at, updated_at)
      VALUES (?, 'r1', ?, ?, 'agent', 1, 'queued', 1, ?, ?)`, ['nr'+i,'n'+i,i,now,now])
    persistBranchSelection(tx, TEST_SECRET, {
      workflow_version: '1', nodes: [{ node_id: 'n1', type: 'branch' }, { node_id: 'n2', type: 'agent' }, { node_id: 'n3', type: 'agent' }],
      edges: [{ from: 'n1', to: 'n2' }, { from: 'n1', to: 'n3' }],
    }, { runId: 'r1', nodeRunId: 'nr1', branchId: 'n1', targetId: 'n2', now })
    applyCancel(tx, TEST_SECRET, { clock: TEST_CLOCK, nodeRunId: 'nr4', attempt: 1, revision: 1, cancelResult: 'unknown', graceMs: 30000, now })
    tx.run("UPDATE node_runs SET status='done' WHERE node_run_id='nr2'")
    appendNodeRunEvent(tx, TEST_SECRET, 'nr2', 'executor.model_used', receipt(1, 1000, 2000, 80))
  })
  const data = executionReads(db, TEST_SECRET).runUsage(query()).data
  expect(data.items.map(r => r.state)).toEqual(['system','measured','skipped','cancelled'])
  expect(data.total).toMatchObject({ attempts: 1, calls: 1, tokens: 80, elapsed: 1000, token_partial: false, elapsed_partial: false })
  expect(localTaskRead(db, query(), 'test', TEST_SECRET)).toMatchObject({ data })
}))

it('projects only reviewed actions from the signed chain, pairs user decisions and pages apart from step usage',()=>sample(db=>{
  extend(db,8)
  withTx(db,tx=>{
    const append=(type:string,payload:object)=>appendNodeRunEvent(tx,TEST_SECRET,'nr1',type,{attempt:2,action_generation:2,...payload})
    const call={executor_session_id:'source-hidden',call_id:'first',arguments_hash:'private-hash',tool:'read',
      policy_hash:'scope',actor:'brain',decision:'ask',reason_code:'brain_review_uncertain',
      model:{provider:'p',model:'核对模型',completed:true,meter:{tokens:41,elapsed:900,partial:false}}}
    append('approval.native_review',call)
    append('approval.native_review',call)
    append('approval.role_human',{...call,decision:'deny',action_generation:1})
    append('approval.role_human',{...call,decision:'allow',actor:'human'})
    append('approval.native_review',{...call,actor:'host',call_id:'not-brain'})
    append('executor.progress_review',{waiting_approval:true,decision:'unavailable'})
    append('executor.progress_review',{decision:'unavailable',model:'核对模型',meter:{tokens:51,elapsed:100,partial:true}})
    for(let i=0;i<4;i++)append('executor.progress_review',{decision:'continue',model:'核对模型',outcome:'extended',round:i+1,
      meter:{tokens:10,elapsed:200,partial:false}})
  })
  const api=executionReads(db,TEST_SECRET)
  const data=api.runUsage(query()).data
  expect(data.brain).toMatchObject({count:6,tokens:132,elapsed:1800,partial:true,planned:false})
  expect(data.brain?.items).toHaveLength(4)
  expect(data.total.tokens).toBe(33)
  const next=api.runUsage(query('&brain_page=2')).data.brain
  expect(next?.items).toMatchObject([{kind:'progress',summary:'未取得有效结论',tokens:51},{kind:'tool',usage_id:'nr1',attempt:2,resolution:'approved',escalation:true}])
  expect(JSON.stringify(next)).not.toMatch(/source-hidden|private-hash|not-brain/)
  expect(()=>api.runUsage(query('&brain_page=-2'))).toThrow()
}))
