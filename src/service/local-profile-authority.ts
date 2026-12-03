import { createHmac } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { basename, isAbsolute, resolve } from 'node:path'
import { sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { makeTx, openDb, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { ledgerIdentity, OWNER_KEY } from './local-task-ownership.ts'

/** Trusted host identity. Never accept this record from an HTTP body, a model,
 * a workflow, or a previous source session. The caller supplies the canonical
 * profile directory from the host's own profile context. */
export type LocalProfileAuthority = { identity: string; profilePath: string; human: string }
export const PROFILE_AUTHORITY_KEY = 'local_profile_authority_v2'
export function localProfileAuthority(profilePath: string, human: string): LocalProfileAuthority {
  if (!isAbsolute(profilePath) || !human) throw new OrchError('FORBIDDEN','全局账本需要可信的宿主配置身份')
  const path=resolve(profilePath)
  return {identity:sha256Hex(JSON.stringify(['orchestra-engine-v2',path,human])),profilePath:path,human}
}
export function localProfileLedgerName(authority: LocalProfileAuthority): string { return 'engine-v2-'+authority.identity+'.sqlite' }
function validateIdentity(authority:LocalProfileAuthority,secret:string) {
  const expected=localProfileAuthority(authority.profilePath,authority.human)
  if(expected.identity!==authority.identity||expected.profilePath!==authority.profilePath||!/^[a-f0-9]{64}$/u.test(secret)) {
    throw new OrchError('FORBIDDEN','全局账本所有权凭据无效')
  }
}
export function profileAuthorityRecord(authority:LocalProfileAuthority,secret:string):string {
  validateIdentity(authority,secret)
  const body=JSON.stringify([authority.identity,authority.profilePath,authority.human])
  return JSON.stringify({body,mac:createHmac('sha256',secret).update('orchestra-engine-v2-owner\0'+body).digest('hex')})
}
type Reader=Pick<Tx,'get'|'all'>
const table=(tx:Pick<Tx,'get'>,name:string)=>Boolean(tx.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",[name]))
const meta=(tx:Pick<Tx,'get'>,key:string)=>table(tx,'service_meta')?tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[key])?.value:undefined
export function isProfileLedger(tx:Pick<Tx,'get'>):boolean { return meta(tx,PROFILE_AUTHORITY_KEY)!==undefined }
/** Empty shared authority is not a standalone service. The marker exists
 * before the first registered source and remains independent of row counts. */
export function hasLocalExecutionAuthority(tx:Pick<Tx,'get'>):boolean {
  return isProfileLedger(tx)||(table(tx,'local_execution_sources')&&Boolean(tx.get('SELECT 1 FROM local_execution_sources LIMIT 1')))
}
/** Registration happens only under the verified writer. Check the signed
 * authority's canonical body before accepting any new source; boot rechecks
 * the HMAC, and the immutable owner row cannot be replaced by an API caller. */
export function assertProfileSourceIdentity(tx:Pick<Tx,'get'>,origin:{identity:string;workspaceId:string;workspacePath:string;sessionId:string}):void {
  const record=meta(tx,PROFILE_AUTHORITY_KEY)
  if(record===undefined)return
  let body:unknown
  try { body=JSON.parse(JSON.parse(record).body) } catch { throw new OrchError('FORBIDDEN','全局账本所有权记录无效') }
  if(!Array.isArray(body)||body.length!==3||body.some(x=>typeof x!=='string'||!x))throw new OrchError('FORBIDDEN','全局账本所有权记录无效')
  const [identity,path,human]=body as [string,string,string]
  const expected=localProfileAuthority(path,human)
  if(identity!==expected.identity||path!==expected.profilePath||origin.identity!==ledgerIdentity({id:origin.workspaceId,path:origin.workspacePath},origin.sessionId,human)) {
    throw new OrchError('FORBIDDEN','全局账本来源身份不一致')
  }
}
function assertProfileRows(tx:Reader,authority:LocalProfileAuthority) {
  if(meta(tx,OWNER_KEY)!==undefined || (table(tx,'local_legacy_source')&&tx.get('SELECT 1 FROM local_legacy_source LIMIT 1'))) {
    throw new OrchError('FORBIDDEN','会话旧账本不能作为全局权威账本启动')
  }
  if(!table(tx,'local_execution_sources'))return // interrupted schema bootstrap, not ready for serving
  for(const row of tx.all<{source_scope:string;workspace_id:string;workspace_path:string;source_session_id:string}>('SELECT * FROM local_execution_sources')) {
    if(ledgerIdentity({id:row.workspace_id,path:row.workspace_path},row.source_session_id,authority.human)!==row.source_scope) {
      throw new OrchError('FORBIDDEN','全局账本来源身份不一致')
    }
  }
  const missing=[
    'SELECT 1 FROM (SELECT task_id FROM tasks EXCEPT SELECT task_id FROM local_task_sources ORDER BY task_id) LIMIT 1',
    'SELECT 1 FROM (SELECT plan_id FROM task_plans EXCEPT SELECT plan_id FROM local_plan_sources ORDER BY plan_id) LIMIT 1',
    'SELECT 1 FROM (SELECT workflow_id FROM workflows EXCEPT SELECT workflow_id FROM local_workflow_sources ORDER BY workflow_id) LIMIT 1',
    `SELECT 1 FROM chat_task_receipts c LEFT JOIN local_plan_sources p USING(plan_id)
      WHERE p.source_scope IS NULL OR c.source_scope IS NOT p.source_scope LIMIT 1`,
    `SELECT 1 FROM chat_planning_progress p LEFT JOIN local_execution_sources s ON s.source_scope=p.scope
      WHERE s.source_scope IS NULL LIMIT 1`,
  ]
  if(missing.some(sql=>tx.get(sql)))throw new OrchError('FORBIDDEN','全局账本存在未绑定来源的任务、计划、流程或回报')
}
function assertOwner(tx:Reader,authority:LocalProfileAuthority,secret:string) {
  const record=profileAuthorityRecord(authority,secret),current=meta(tx,PROFILE_AUTHORITY_KEY)
  if(current!==undefined){
    if(current!==record)throw new OrchError('FORBIDDEN','全局账本所有权不一致')
    assertProfileRows(tx,authority)
    return
  }
  // Only an empty bootstrap can be claimed. Never bless an existing database
  // by filename or silently convert an old ledger's HMAC chain.
  const objects=tx.all<{name:string;type:string}>("SELECT name,type FROM sqlite_master WHERE substr(name,1,7)<>'sqlite_'")
  if(objects.some(o=>o.type!=='table'||!['service_meta','schema_migrations'].includes(o.name))
    || (table(tx,'schema_migrations')&&tx.get('SELECT 1 FROM schema_migrations LIMIT 1'))
    || (table(tx,'service_meta')&&tx.get("SELECT 1 FROM service_meta WHERE key<>'instance_epoch' LIMIT 1"))) {
    throw new OrchError('FORBIDDEN','已有数据的账本缺少全局所有权证明')
  }
}
function safeMain(file:string):boolean {
  const main=lstatSync(file,{throwIfNoEntry:false})
  for(const suffix of ['-wal','-shm','-journal']){
    const side=lstatSync(file+suffix,{throwIfNoEntry:false})
    if(side&&(!main||!side.isFile()||side.isSymbolicLink()))throw new OrchError('FORBIDDEN','全局账本启动附件无效')
  }
  if(main&&(!main.isFile()||main.isSymbolicLink()))throw new OrchError('FORBIDDEN','全局账本启动文件无效')
  return Boolean(main)
}
/** Under the writer lock, before opening a writable connection. */
export function assertLocalProfileLedgerStartup(file:string,authority:LocalProfileAuthority,secret:string):void {
  validateIdentity(authority,secret)
  if(basename(file)!==localProfileLedgerName(authority))throw new OrchError('FORBIDDEN','全局账本文件身份不一致')
  if(!safeMain(file))return
  const db=openDb(file,{readonly:true});try{assertOwner(makeTx(db.raw),authority,secret)}finally{db.raw.close()}
}
/** Inside the same epoch transaction as every other writer startup. */
export function claimLocalProfileLedgerStartup(tx:Tx,authority:LocalProfileAuthority,secret:string):void {
  assertOwner(tx,authority,secret)
  tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO NOTHING',
    [PROFILE_AUTHORITY_KEY,profileAuthorityRecord(authority,secret),new Date().toISOString()])
}
export function assertLocalProfileLedgerReady(db:Db,authority:LocalProfileAuthority,secret:string):void {
  const tx=makeTx(db.raw)
  if(!table(tx,'local_execution_sources')||meta(tx,PROFILE_AUTHORITY_KEY)!==profileAuthorityRecord(authority,secret))throw new OrchError('FORBIDDEN','全局账本尚未完成所有权初始化')
  assertProfileRows(tx,authority)
}
/** Prevent current standalone/legacy assembly from reopening a profile ledger
 * without the authenticated profile startup port. Also reject an empty path
 * reserved for a profile authority, before the first writer could claim it. */
export function assertNotProfileLedgerStartup(file:string):void {
  if(/^engine-v2-[a-f0-9]{64}\.sqlite$/u.test(basename(file)))throw new OrchError('FORBIDDEN','全局账本必须从宿主配置启动')
  if(!safeMain(file))return
  const db=openDb(file,{readonly:true});try{if(isProfileLedger(makeTx(db.raw)))throw new OrchError('FORBIDDEN','不能将全局账本作为普通账本打开')}finally{db.raw.close()}
}
