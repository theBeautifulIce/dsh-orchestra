import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, openSync, readSync, closeSync, writeFileSync, renameSync, lstatSync, unlinkSync } from 'node:fs'
import { z } from 'zod'
import { diagnosticGroup, diagnosticLabels, outcomeLabels, reasonLabels, type DiagnosticKind,
  type DiagnosticReport, type DiagnosticRow, type DiagnosticQuery, type Reason } from '../core/run-diagnostics.ts'
import { makeTx, openDb, onLedgerCommit, withTx, type Db } from '../infra/sqlite/driver.ts'
import { ledgerTail, listenSamples, type Sample } from './diagnostic-collector.ts'
import { OrchError } from '../core/errors.ts'

const DAY = 86400000
const KEEP = DAY * 14
const MAX_ROWS = 50000
const MAX_PENDING = 1024
const SLOW = 1000
const digest = /^[0-9a-f]{16}$/
const scope = z.strictObject({
  days:z.union([z.literal(1),z.literal(7),z.literal(14)]).default(1),
  trouble:z.boolean().default(false), group:z.enum(['inbox','supervision','execution','management']).optional(),
  trace:z.string().regex(/^(?:[a-f0-9]{16}|run_[a-zA-Z0-9_-]{1,80})$/).optional(),
  before:z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
})
export const diagnosticRequest = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('query'),query:scope}),
  z.strictObject({action:z.literal('set'),enabled:z.boolean(),revision:z.number().int().nonnegative()}),
  z.strictObject({action:z.literal('clear'),revision:z.number().int().nonnegative()}),
])

function metric(value: unknown, max=Number.MAX_SAFE_INTEGER) {
  return typeof value==='number' && Number.isFinite(value) && value>=0 ? Math.min(Math.round(value),max) : null
}
const reason = (s:unknown):Reason|null => typeof s==='string' && Object.hasOwn(reasonLabels,s) ? s as Reason : null

export function pageKind(input:string):DiagnosticKind {
  const path=input.split('?',1)[0] ?? ''
  if (path.includes('legacy-archive'))return 'archive'
  if (/overview|health/.test(path))return 'overview'
  if (path.includes('routing'))return 'routing'
  if (path.includes('operation'))return 'operation_page'
  if (path.includes('plugin-update')) return 'install_update'
  if (/decision|approval|effect|attestation/.test(path)) return 'approval_page'
  if (/role/.test(path)) return 'role_page'
  if (/memory/.test(path)) return 'memory_page'
  if (/workflow/.test(path)) return 'workflow_page'
  if (/artifact|result|evidence/.test(path)) return 'results_page'
  if (/setting|model-escalation/.test(path)) return 'settings_page'
  if (/coordination|note|collaboration/.test(path)) return 'task_inbox'
  if (/execution-history|event|ledger|activity|management-record/.test(path)) return 'logs'
  if (/trigger/.test(path)) return 'trigger'
  if (/rework|recover/.test(path)) return 'recovery'
  if (/task-library/.test(path)) return 'library'
  if (/task|node-run|runs/.test(path)) return 'task_page'
  return 'panel'
}

type StoreRow=Omit<DiagnosticRow,'id'>
type Settings={ enabled:number; revision:number; salt:string }
const initial:DiagnosticQuery = {days:1,trouble:false}
const problems="outcome IN ('failed','wait')"
const columns='at,kind,outcome,trace,step,subject,ms,amount,reason,detail,completed,failed,nextMs'
const schema = [
  'CREATE TABLE IF NOT EXISTS diagnostics_preferences (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL, revision INTEGER NOT NULL, salt TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS diagnostic_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, outcome TEXT NOT NULL, trace TEXT, step TEXT, subject TEXT, ms INTEGER, amount INTEGER NOT NULL, reason TEXT, detail TEXT, completed INTEGER, failed INTEGER, nextMs INTEGER, category TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS diagnostic_time ON diagnostic_events(at)',
  'CREATE INDEX IF NOT EXISTS diagnostic_trace ON diagnostic_events(trace,id)',
  'CREATE INDEX IF NOT EXISTS diagnostic_subject ON diagnostic_events(subject) WHERE trace IS NULL',
]
const freshSalt=()=>randomBytes(32).toString('hex')
const offline=()=>new OrchError('SERVICE_UNAVAILABLE','本机运行诊断暂时不可用，任务照常执行。')

/** Independent bounded log. The only writer touches its own file, never the
 * business database. Everything from untrusted sources is reduced to enums,
 * bounded numbers and keyed aliases before entering the in-memory queue. */
export function createRunDiagnostics(directory:string|undefined, authorized:()=>boolean, clock=Date.now) {
  let db:Db|undefined
  let pref:Settings|undefined
  let closed=false, dropped=0, nextPurge=0, nextJournal=0
  let ledger:Db|undefined, tail:ReturnType<typeof ledgerTail>|undefined
  let release:(()=>void)|undefined
  let timer:ReturnType<typeof setTimeout>|undefined
  const queue:StoreRow[]=[]
  const aggregates=new Map<string,StoreRow>()
  const journal=directory && join(directory,'orc-command-failures.jsonl')
  function allowed() {
    try { return !closed && authorized() } catch { return false }
  }
  function alias(value:unknown) {
    return pref && typeof value==='string' && value.length>0 && value.length<=512
      ? createHmac('sha256',pref.salt).update(value).digest('hex').slice(0,16) : null
  }
  function listening(){ return Boolean(pref?.enabled && db && allowed()) }
  function refreshPreferences(){
    if(!db||!pref||!allowed())return false
    const state=makeTx(db.raw).get<Settings>('SELECT * FROM diagnostics_preferences WHERE id=1')
    if(!state)return false
    if(state.revision!==pref.revision||state.salt!==pref.salt){
      pref=state;queue.length=0;aggregates.clear();resetTail()
    }
    return true
  }
  function missed() { dropped=Math.min(1_000_000_000,dropped+1) }
  function record(s:Sample) {
    try {
      if (!listening()) return
      if (typeof s.kind!=='string' || !Object.hasOwn(diagnosticLabels,s.kind)) return missed()
      const now=clock()
      const at=metric(s.at) ?? now
      if (at<now-KEEP) return
      const kind=s.kind
      const row:StoreRow={
        at:Math.min(at,now),kind,outcome:typeof s.outcome==='string' && Object.hasOwn(outcomeLabels,s.outcome)?s.outcome:'info',
        trace:alias(s.run),step:alias(s.node),subject:alias(s.subject),
        ms:metric(s.ms,KEEP),amount:1,reason:reason(s.reason),detail:reason(s.detail),
        completed:metric(s.completed),failed:metric(s.failed),nextMs:metric(s.nextMs,KEEP),
      }
      // Successful high-rate probes get one row per bucket, preserving counts
      // and the slowest duration. Errors, slow calls and mutations stay separate.
      const compact= (!row.trace && !row.step && row.outcome==='ok' && (row.ms??0)<SLOW &&
        (kind.startsWith('sup_') || row.reason==='read')) || kind==='mailbox_inflight'
      if (compact) {
        const key=[kind,row.reason,row.detail,row.subject,Math.floor(now/3600000)].join('/')
        const last=aggregates.get(key)
        if(last){last.amount++;last.ms=Math.max(last.ms??0,row.ms??0);last.at=row.at;return}
        if(aggregates.size>=128) return missed()
        aggregates.set(key,row)
      } else {
        if(queue.length>=MAX_PENDING)return missed()
        queue.push(row)
      }
    } catch { missed() }
  }

  // Preserve the existing short command-failure receipt format for support.
  // The user controls retention and clearing of this file together with the log.
  function trimJournal(clear=false) {
    if (!journal || !existsSync(journal)) return
    const file=lstatSync(journal)
    if (!file.isFile() || file.nlink!==1) throw offline()
    // A legacy journal can be arbitrarily large. Read only the newest 2 MiB,
    // discard the partial first line and replace atomically after validation.
    const start=Math.max(0,file.size-2*1024*1024)
    let text=''
    if(!clear&&file.size){
      const bytes=Buffer.alloc(file.size-start)
      const fd=openSync(journal,'r')
      try {
        if(readSync(fd,bytes,0,bytes.length,start)!==bytes.length)throw offline()
      } finally {closeSync(fd)}
      const first=bytes.indexOf(10)
      text=start&&first<0?'':bytes.toString('utf8',start?first+1:0)
    }
    const kept=text.split('\n').slice(-2001).filter(l=>{
      if(!l||l.length>16384)return false
      try {const at=Date.parse(JSON.parse(l).at);return at>=clock()-KEEP&&at<=clock()}catch{return false}
    })
    const next=kept.length?kept.join('\n')+'\n':''
    if (!clear && !start && next===text) return
    const temp=journal+'.'+randomBytes(8).toString('hex')+'.tmp'
    try {
      writeFileSync(temp,next,{flag:'wx',mode:0o600})
      renameSync(temp,journal)
    } finally { try { unlinkSync(temp) }catch{} }
  }
  function flush(force=false) {
    if (!db || !pref || !allowed()) return
    const now=clock(), due=now>=nextPurge
    const payload=[...queue]
    const ready=[...aggregates.entries()].filter(([,r])=>force||Math.floor(r.at/3600000)<Math.floor(now/3600000))
    for(const [,r] of ready) payload.push(r)
    if(!payload.length&&!due)return
    const state=pref
    withTx(db,tx=>{
      const current=tx.get<Settings>('SELECT * FROM diagnostics_preferences WHERE id=1')!
      if(current.revision!==state.revision||current.salt!==state.salt){pref=current;queue.length=0;aggregates.clear();resetTail();return}
      if(due)tx.run('DELETE FROM diagnostic_events WHERE at<? OR at>?',[now-KEEP,now])
      if(current.enabled&&payload.length) {
        const insert=tx.raw.prepare('INSERT INTO diagnostic_events('+columns+',category) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        for(const r of payload)if(r.at>=now-KEEP && r.at<=now)
          insert.run(r.at,r.kind,r.outcome,r.trace,r.step,r.subject,r.ms,r.amount,r.reason,r.detail,r.completed,r.failed,r.nextMs,diagnosticGroup(r.kind))
        for(const r of payload)if(r.kind==='run' && r.subject && r.trace) {
          tx.run("UPDATE diagnostic_events SET trace=? WHERE subject=? AND trace IS NULL AND kind IN "+
            "('command','command_failure','plan_wait','plan_declined','plan_confirm','intake','handoff','workflow','plan','plan_failed')",[r.trace,r.subject])
        }
        tx.run('DELETE FROM diagnostic_events WHERE id <= (SELECT max(id)-? FROM diagnostic_events)',[MAX_ROWS])
      }
    })
    queue.length=0
    for(const [key] of ready)aggregates.delete(key)
    if (due) {
      nextPurge=now+60_000
      if(now>=nextJournal){nextJournal=now+3600000;try{trimJournal()}catch{missed()}}
    }
  }
  function collect(){
    try {return tail?.(record)}catch{missed();return false}
  }
  function drain(){
    if(!listening())return
    for(let i=0;i<8;i++){if(!collect())return;flush()}
    missed()
  }
  function pulse() {
    timer=undefined
    if(closed||!db)return
    try {
      if (!allowed()) { queue.length=0;aggregates.clear();tail=undefined;return }
      if(pref?.enabled&&ledger&&!tail)resetTail()
      const more=collect()
      flush()
      if(more) schedule(100)
    } catch {missed()}
  }
  function schedule(delay=650) {
    if(closed||timer||!db)return
    timer=setTimeout(pulse,delay)
    timer.unref?.()
  }
  function resetTail(){
    tail=undefined
    try{ if(ledger && listening())tail=ledgerTail(ledger) }catch{missed()}
  }
  function watch(next:Db){
    if (!db || closed) return ()=>{}
    try{release?.()}catch{missed()}
    ledger=next
    resetTail()
    const detach=listenSamples(next,record)
    const off=onLedgerCommit(next,()=>{if(pref?.enabled)schedule()})
    const dispose=()=>{
      if(release!==dispose)return
      try{ drain();flush(true) }catch{missed()}
      off();detach();tail=undefined;ledger=undefined;release=undefined
    }
    release=dispose
    return dispose
  }
  function query(q:DiagnosticQuery=initial):DiagnosticReport {
    if(!db||!pref||!allowed()) throw offline()
    if(listening()&&collect())schedule(80)
    flush(true)
    const tx=makeTx(db.raw)
    const terms=['at>=?','at<=?']
    const args:(string|number)[]=[clock()-q.days*DAY,clock()]
    if(q.group){terms.push('category=?');args.push(q.group)}
    if(q.trace){terms.push('trace=?');args.push(digest.test(q.trace)?q.trace:alias(q.trace)!)}
    const where=' FROM diagnostic_events WHERE '+terms.join(' AND ')
    const counts=tx.get<DiagnosticReport['counts']>('SELECT count(*) FILTER (WHERE kind=\'end\') runs,'+
      " count(*) FILTER (WHERE kind='end' AND outcome='ok') success,"+
      ' count(*) FILTER (WHERE '+problems+') problems, count(*) FILTER (WHERE ms>=1000 AND reason IN (\'read\',\'write\')) slow,'+
      " count(*) FILTER (WHERE kind='memory_hit') memory, count(*) FILTER (WHERE kind='upstream') reused"+where,args)!
    const groups=tx.all<DiagnosticReport['groups'][number]>('SELECT kind,sum(amount) total,count(*) FILTER (WHERE '+problems+') problems,max(ms) maxMs'+where+
      ' GROUP BY kind ORDER BY problems DESC, total DESC',args).filter(g=>Object.hasOwn(diagnosticLabels,g.kind))
    const list=tx.all<DiagnosticRow>('SELECT id,'+columns+where+(q.trouble?' AND '+problems:'')+
      (q.before?' AND (at,id)<(SELECT at,id FROM diagnostic_events WHERE id=?)':'')+' ORDER BY at DESC,id DESC LIMIT 33',q.before?[...args,q.before]:args)
    const rows=list.slice(0,32).filter(r=>Object.hasOwn(diagnosticLabels,r.kind)&&Object.hasOwn(outcomeLabels,r.outcome)&&
      [r.trace,r.subject,r.step].every(x=>x===null||digest.test(x))).map(r=>({...r,reason:reason(r.reason),detail:reason(r.detail)}))
    return {enabled:Boolean(pref.enabled),revision:pref.revision,dropped,counts,groups,rows,more:list.length>32,
      retained:tx.get<{n:number}>('SELECT count(*) n FROM diagnostic_events')!.n}
  }
  function request(raw:unknown) {
    if(!pref||!db||!refreshPreferences())throw offline()
    const parsed=diagnosticRequest.safeParse(raw)
    if(!parsed.success)throw new OrchError('PAYLOAD_SCHEMA_INVALID','请检查诊断筛选条件或操作编号。')
    const input=parsed.data
    if(input.action==='query')return query(input.query)
    if(input.revision!==pref.revision)throw new OrchError('STALE_GENERATION','诊断设置已变化，请刷新后再试。')
    if(input.action!=='clear'){drain();flush(true)}
    const current=withTx(db,tx=>{
      const p=tx.get<Settings>('SELECT * FROM diagnostics_preferences WHERE id=1')!
      if(p.revision!==input.revision)throw new OrchError('STALE_GENERATION','诊断设置已变化，请刷新后再试。')
      if(input.action==='clear'){trimJournal(true);tx.run('DELETE FROM diagnostic_events')}
      const updated={revision:p.revision+1,enabled:input.action==='set'?Number(input.enabled):p.enabled,salt:input.action==='clear'?freshSalt():p.salt}
      tx.run('UPDATE diagnostics_preferences SET enabled=?,revision=?,salt=? WHERE id=1',[updated.enabled,updated.revision,updated.salt])
      return updated
    })
    pref=current;queue.length=0;aggregates.clear();resetTail()
    if(input.action==='clear')dropped=0
    return query()
  }
  let tick:ReturnType<typeof setInterval>|undefined
  if (directory && allowed()) {
    try {
      const file=join(directory,'diagnostics-v1.sqlite')
      if(existsSync(file)){const prior=lstatSync(file);if(!prior.isFile()||prior.nlink!==1)throw offline()}
      db=openDb(file,{busyTimeoutMs:0})
      db.raw.exec('PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; PRAGMA synchronous=NORMAL')
      for(const s of schema)db.raw.exec(s)
      const tx=makeTx(db.raw)
      tx.run('INSERT OR IGNORE INTO diagnostics_preferences VALUES(1,1,0,?)',[freshSalt()])
      pref=tx.get<Settings>('SELECT * FROM diagnostics_preferences WHERE id=1')
      record({kind:'host_start',outcome:'ok'})
      flush()
      tick=setInterval(()=>schedule(0),5000)
      tick.unref?.()
    }catch{
      try{db?.raw.close()}catch{}
      db=undefined;pref=undefined
    }
  }
  function close(){
    if(closed)return
    clearTimeout(timer);clearInterval(tick)
    try{ record({kind:'host_stop'});release?.();flush(true) }catch{}
    closed=true
    try{ db?.raw.close() }catch{}
  }
  return {watch,record,request,close,listening:()=>{try{return refreshPreferences()&&listening()}catch{return false}}}
}
export type RunDiagnostics=ReturnType<typeof createRunDiagnostics>
