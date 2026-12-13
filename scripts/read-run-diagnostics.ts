/** Offline operator view. Read the local diagnostics database only. */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { openDb, makeTx } from '../src/infra/sqlite/driver.ts'
import { diagnosticLabels, outcomeLabels, reasonLabels, type DiagnosticRow, type DiagnosticKind } from '../src/core/run-diagnostics.ts'

const [dir, key]=process.argv.slice(2)
const profile=dir || join(process.env.DSH_HOME||join(homedir(),'.dsh'),'profiles','desktop')
const digest=/^[0-9a-f]{16}$/
const times=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:null
const tag=(v:unknown)=>typeof v==='string'&&digest.test(v)?v:null
const known=(v:unknown,labels:Record<string,string>)=>typeof v==='string'&&Object.hasOwn(labels,v)?labels[v]:null
function read(){
  if(key && !digest.test(key) && !/^run_[A-Za-z0-9_-]{1,80}$/.test(key))throw Error()
  const db=openDb(join(profile,'orchestra','diagnostics-v1.sqlite'),{readonly:true,busyTimeoutMs:250})
  try{
    const tx=makeTx(db.raw)
    const pref=tx.get<{enabled:number;salt:string}>('SELECT enabled,salt FROM diagnostics_preferences WHERE id=1')!
    const now=Date.now(),params:(string|number)[]=[now-14*86400000,now]
    const condition=' FROM diagnostic_events WHERE at BETWEEN ? AND ?'+(key?' AND trace=?':'')
    if(key)params.push(digest.test(key)?key:createHmac('sha256',pref.salt).update(key).digest('hex').slice(0,16))
    const summary=tx.all<{kind:DiagnosticKind;total:number;problems:number;maxMs:number}>(
      "SELECT kind,sum(amount) total,count(*) FILTER(WHERE outcome IN ('failed','wait')) problems,max(ms) maxMs"+
      condition+' GROUP BY kind ORDER BY problems DESC,total DESC',params)
    const rows=tx.all<DiagnosticRow>('SELECT at,kind,outcome,reason,detail,ms,trace,step,subject,completed,failed,nextMs,amount'+
      condition+(key?'':" AND outcome IN ('failed','wait')")+' ORDER BY at DESC,id DESC LIMIT 200',params)
    console.log(JSON.stringify({
      enabled:pref.enabled===1,days:14,summary:summary.map(s=>({name:known(s.kind,diagnosticLabels),total:times(s.total),problems:times(s.problems),maxMs:times(s.maxMs)})),
      recent:key?'指定运行的最近 200 条':'最近 200 条异常与待处理',
      rows:rows.map(r=>({at:new Date(r.at).toISOString(),event:known(r.kind,diagnosticLabels),outcome:known(r.outcome,outcomeLabels),
        reason:known(r.reason,reasonLabels),detail:known(r.detail,reasonLabels),ms:times(r.ms),trace:tag(r.trace),step:tag(r.step),subject:tag(r.subject),
        completed:times(r.completed),failed:times(r.failed),nextMs:times(r.nextMs),count:times(r.amount)})),
    },null,2))
  }finally{db.raw.close()}
}
try{read()}catch{console.error('无法读取本机诊断，请确认桌面配置目录、运行编号和文件状态。');process.exitCode=1}
