import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { makeTx, openDb, type Db } from '../infra/sqlite/driver.ts'
import { assertLocalProfileLedgerReady,localProfileLedgerName,type LocalProfileAuthority } from './local-profile-authority.ts'
import { deriveLedgerSecret,sourceState,type LedgerOrigin,type LocalRegistry } from './local-task-ownership.ts'
import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import { readProfileActivation,requireProfileActivation } from './engine-v2-cutover.ts'
import { withReadTxOnReader,type ReadCtx } from './queries/read-tx.ts'

/** Opaque read-routing identity distinguishes old immutable history from new
 * tasks in the one profile ledger, even for the same original session. It
 * grants no access and is never used as an on-disk filename. */
export function profileSourceKey(authority:LocalProfileAuthority,scope:string):string {
  return sha256Hex(JSON.stringify(['engine-v2-source',authority.identity,scope]))
}
export function profilePublicOrigin(authority:LocalProfileAuthority,origin:LedgerOrigin,state:TaskLedgerOrigin['source_state']):TaskLedgerOrigin {
  return {ledger_id:profileSourceKey(authority,origin.identity),workspace_id:origin.workspaceId,session_id:origin.sessionId,source_state:state}
}
export function profileLedgerPresent(directory:string,authority:LocalProfileAuthority):boolean {
  const file=join(directory,localProfileLedgerName(authority)),main=lstatSync(file,{throwIfNoEntry:false})
  if(main&&(!main.isFile()||main.isSymbolicLink()))throw new OrchError('FORBIDDEN','全局账本不是普通文件')
  for(const suffix of ['-wal','-shm','-journal']){
    const side=lstatSync(file+suffix,{throwIfNoEntry:false})
    if(side&&(!main||!side.isFile()||side.isSymbolicLink()))throw new OrchError('FORBIDDEN','全局账本附件无效')
  }
  return Boolean(main)
}
export function profileReadSources(ctx:ReadCtx,authority:LocalProfileAuthority,registry:LocalRegistry) {
  const rows=ctx.tx.all<{source_scope:string;workspace_id:string;workspace_path:string;source_session_id:string}>('SELECT * FROM local_execution_sources ORDER BY source_scope')
  const sources=new Map<string,{origin:LedgerOrigin;state:TaskLedgerOrigin['source_state']}>()
  for(const row of rows){
    const origin={identity:row.source_scope,workspaceId:row.workspace_id,workspacePath:row.workspace_path,sessionId:row.source_session_id}
    const state=sourceState(origin,registry,authority.human)
    if(state)sources.set(profileSourceKey(authority,origin.identity),{origin,state})
  }
  return sources
}
/** A bootstrapped database is not yet a published authority. Reads do not
 * discover a staging database, even while the cutover is taking place. */
export function localProfileActivation(directory:string,authority:LocalProfileAuthority,master:string) {
  if(!profileLedgerPresent(directory,authority))return undefined
  const secret=deriveLedgerSecret(master,authority.identity)
  const db=openDb(join(directory,localProfileLedgerName(authority)),{readonly:true,busyTimeoutMs:100})
  try{
    // During bootstrap, the migration transaction may not yet have created
    // events. No signed activation means this file is not a read authority.
    if(!db.raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='service_meta'").get())return undefined
    if(!readProfileActivation(makeTx(db.raw),authority,secret))return undefined
    return withReadTxOnReader(db,ctx=>{
    const record=readProfileActivation(ctx.tx,authority,secret)
    if(!record)return undefined
    assertLocalProfileLedgerReady(db,authority,secret)
    return record
  })}finally{db.raw.close()}
}
export const profileActivationPresent=(directory:string,authority:LocalProfileAuthority,master:string)=>Boolean(localProfileActivation(directory,authority,master))
/** This port is read-only and never activates a session or a writer. The
 * owner proof and query execute in one SQLite snapshot. */
export function withAuthorizedProfileReader<T>(directory:string,authority:LocalProfileAuthority,master:string,fn:(db:Db,ctx:ReadCtx,secret:string)=>T):T {
  if(!/^[a-f0-9]{64}$/u.test(master)||!profileLedgerPresent(directory,authority))throw new OrchError('FORBIDDEN','全局账本身份不可用')
  const secret=deriveLedgerSecret(master,authority.identity)
  const db=openDb(join(directory,localProfileLedgerName(authority)),{readonly:true,busyTimeoutMs:100})
  try{db.raw.exec('PRAGMA query_only=ON');return withReadTxOnReader(db,ctx=>{
    assertLocalProfileLedgerReady(db,authority,secret)
    requireProfileActivation(ctx.tx,authority,secret)
    return fn(db,ctx,secret)
  })}finally{db.raw.close()}
}
export function getAuthorizedProfileSource<T>(directory:string,authority:LocalProfileAuthority,master:string,registry:LocalRegistry,key:string,fn:(db:Db,origin:LedgerOrigin,state:TaskLedgerOrigin['source_state'],secret:string)=>T):T {
  if(!/^[a-f0-9]{64}$/u.test(key))throw new OrchError('FORBIDDEN','全局任务来源编号无效')
  return withAuthorizedProfileReader(directory,authority,master,(db,ctx,secret)=>{
    const match=profileReadSources(ctx,authority,registry).get(key)
    if(!match)throw new OrchError('FORBIDDEN','全局任务来源未获准访问')
    const result=fn(db,match.origin,match.state,secret)
    if(sourceState(match.origin,registry,authority.human)!==match.state)throw new OrchError('FORBIDDEN','读取期间任务来源授权发生变化')
    return result
  })
}
