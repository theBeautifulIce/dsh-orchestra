import { createHmac } from 'node:crypto'
import { lstatSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { sha256Hex } from '../core/canonical.ts'
import { chainHash, type ChainRow } from '../core/hash-chain.ts'
import { OrchError } from '../core/errors.ts'
import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import { openDb, type Db, type Tx } from '../infra/sqlite/driver.ts'

export type RegistryWorkspace = { id: string; path: string; sessionIds: readonly string[] }
export type LocalRegistry = { list(): readonly RegistryWorkspace[]; archivedSessionIds: readonly string[] }
export type LedgerOrigin = { identity: string; workspaceId: string; workspacePath: string; sessionId: string }
export const OWNER_KEY = 'local_task_center_owner_v1'
export const ledgerIdentity = (workspace: Pick<RegistryWorkspace,'id'|'path'>, sessionId: string, human: string) =>
  sha256Hex(JSON.stringify([workspace.id, workspace.path, sessionId, human]))
export const deriveLedgerSecret = (master: string, identity: string) => createHmac('sha256',master).update(identity).digest('hex')
function ownerValue(origin: LedgerOrigin, secret: string) {
  const body=JSON.stringify([origin.identity,origin.workspaceId,origin.workspacePath,origin.sessionId])
  return JSON.stringify({body,mac:createHmac('sha256',secret).update('local-task-center-v1\0'+body).digest('hex')})
}
export function ledgerOwnerRecord(origin: LedgerOrigin, secret: string) { return ownerValue(origin,secret) }
export function readOwner(db: Db, identity: string, secret: string): LedgerOrigin | null {
  const raw=db.raw.prepare('SELECT value FROM service_meta WHERE key=?').get(OWNER_KEY) as {value:string}|undefined
  if(!raw)return null
  try {
    const v=JSON.parse(raw.value),a=JSON.parse(v.body)
    if(!Array.isArray(a)||a.length!==4||a.some(x=>typeof x!=='string'||!x)||a[0]!==identity)throw Error('bad owner')
    const origin={identity:a[0] as string,workspaceId:a[1] as string,workspacePath:a[2] as string,sessionId:a[3] as string}
    if(ownerValue(origin,secret)!==raw.value)throw Error('bad signature')
    return origin
  } catch { throw new OrchError('FORBIDDEN','账本归属证明无效') }
}
/** Legacy ledgers are discovered only from a known host registry identity and a
 * signature made by the existing per-ledger credential. A filename alone is not proof.
 * This is ownership proof, NOT a full hash-chain verification. */
export function legacyOwnerProven(db: Pick<Db,'raw'>, secret: string): boolean {
  const e=db.raw.prepare('SELECT node_run_id,seq,type,prev_hash,hash,payload FROM node_run_events ORDER BY rowid LIMIT 1').get() as ChainRow|undefined
  return !!e&&chainHash(secret,e.prev_hash,{type:e.type,payload:e.payload,seq:e.seq,node_run_id:e.node_run_id})===e.hash
}
/** Must run under the existing ledger writer lock, BEFORE bumpEpoch opens a
 * writable handle. An existing file is never claimed from its name alone. */
export function assertLocalLedgerStartup(file: string, origin: LedgerOrigin, secret: string): void {
  if (!/^[a-f0-9]{64}$/u.test(origin.identity) || basename(file)!==origin.identity+'.sqlite'
      || !origin.workspaceId || !origin.workspacePath || !origin.sessionId || !secret) {
    throw new OrchError('FORBIDDEN','账本启动来源无效')
  }
  const main=lstatSync(file,{throwIfNoEntry:false})
  for(const suffix of ['-wal','-shm','-journal']){
    const side=lstatSync(file+suffix,{throwIfNoEntry:false})
    if(side&&(!main||!side.isFile()||side.isSymbolicLink()))throw new OrchError('FORBIDDEN','账本启动附件无效')
  }
  if(!main)return
  if(!main.isFile()||main.isSymbolicLink())throw new OrchError('FORBIDDEN','账本启动文件无效')
  const db=openDb(file,{readonly:true})
  try { assertStartupOwnership(db.raw,origin,secret) } finally { db.raw.close() }
}
function assertStartupOwnership(raw: Db['raw'],origin: LedgerOrigin,secret:string): void {
  const table=(name:string)=>!!raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  const owner=table('service_meta')?raw.prepare('SELECT value FROM service_meta WHERE key=?').get(OWNER_KEY):undefined
  if(owner){
    if(owner.value!==ledgerOwnerRecord(origin,secret))throw new OrchError('FORBIDDEN','账本归属不一致')
  }else if(!(table('node_run_events')&&legacyOwnerProven({raw},secret))){
    // Interrupted empty bootstrap is safe to claim. An ownerless migrated
    // ledger (even without nodes) is NOT proof of this source's authority.
    const objects=raw.prepare("SELECT name,type FROM sqlite_master WHERE substr(name,1,7) <> 'sqlite_'").all()
    const onlyBootstrap=objects.every(o=>o.type==='table'&&(o.name==='service_meta'||o.name==='schema_migrations'))
    if(!onlyBootstrap||(table('schema_migrations')&&raw.prepare('SELECT 1 FROM schema_migrations LIMIT 1').get())
      ||(table('service_meta')&&raw.prepare("SELECT 1 FROM service_meta WHERE key<>'instance_epoch' LIMIT 1").get())){
      throw new OrchError('FORBIDDEN','旧账本缺少可核验的归属证明')
    }
  }
  // Reopening an already adopted source must not bump epoch before checking
  // immutable origin records. A missing association in an adopted ledger is
  // corruption, not a reason to assign the current source again.
  if(table('local_legacy_source')){
    const marker=raw.prepare('SELECT source_scope FROM local_legacy_source WHERE singleton=1').get()
    const stored=raw.prepare('SELECT source_scope,workspace_id,workspace_path,source_session_id FROM local_execution_sources WHERE source_scope=?').get(origin.identity)
    if(raw.prepare('SELECT 1 FROM local_execution_sources WHERE source_scope<>? LIMIT 1').get(origin.identity)
      || raw.prepare('SELECT 1 FROM local_task_sources WHERE source_scope<>? LIMIT 1').get(origin.identity)
      || raw.prepare('SELECT 1 FROM local_plan_sources WHERE source_scope<>? LIMIT 1').get(origin.identity)
      || raw.prepare('SELECT 1 FROM local_workflow_sources WHERE source_scope<>? LIMIT 1').get(origin.identity)
      || (stored&&(stored.workspace_id!==origin.workspaceId||stored.workspace_path!==origin.workspacePath||stored.source_session_id!==origin.sessionId))
      || (marker&&(marker.source_scope!==origin.identity||!stored
        ||raw.prepare('SELECT 1 FROM tasks t LEFT JOIN local_task_sources s USING(task_id) WHERE s.source_scope IS NULL LIMIT 1').get()
        ||raw.prepare('SELECT 1 FROM task_plans p LEFT JOIN local_plan_sources s USING(plan_id) WHERE s.source_scope IS NULL LIMIT 1').get()
        ||raw.prepare('SELECT 1 FROM workflows w LEFT JOIN local_workflow_sources s USING(workflow_id) WHERE s.source_scope IS NULL LIMIT 1').get()))){
      throw new OrchError('FORBIDDEN','账本任务来源绑定不一致')
    }
  }
  // Pre-082 receipts have no source column. A signed per-source ledger may
  // adopt those only if all already recorded source facts agree.
  if((table('chat_planning_progress')&&raw.prepare('SELECT 1 FROM chat_planning_progress WHERE scope<>? LIMIT 1').get(origin.identity))
    ||(table('chat_task_receipts')&&raw.prepare('PRAGMA table_info(chat_task_receipts)').all().some(c=>c.name==='source_scope')
      &&raw.prepare('SELECT 1 FROM chat_task_receipts WHERE source_scope IS NOT NULL AND source_scope<>? LIMIT 1').get(origin.identity))){
    throw new OrchError('FORBIDDEN','旧账本存在不一致的来源绑定')
  }
}
/** Recheck inside the epoch transaction; provenance and writer generation
 * become durable together. No supervisor or dispatcher can precede this. */
export function claimLocalLedgerStartup(tx: Tx,origin: LedgerOrigin,secret:string):void {
  assertStartupOwnership(tx.raw,origin,secret)
  tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO NOTHING',
    [OWNER_KEY,ledgerOwnerRecord(origin,secret),new Date().toISOString()])
}
export function sourceState(origin: LedgerOrigin, registry: LocalRegistry, human: string): TaskLedgerOrigin['source_state']|null {
  const workspaces=registry.list(),matches=workspaces.filter(w=>w.id===origin.workspaceId),workspace=matches[0]
  if(matches.length!==1||!workspace||workspace.path!==origin.workspacePath||ledgerIdentity(workspace,origin.sessionId,human)!==origin.identity)return null
  const owners=workspaces.filter(w=>w.sessionIds.includes(origin.sessionId))
  if(owners.some(w=>w.id!==workspace.id)||owners.length>1)return null
  if(registry.archivedSessionIds.includes(origin.sessionId))return 'archived'
  return owners.length===1?'available':'unavailable'
}
export function publicOrigin(origin: LedgerOrigin,state:TaskLedgerOrigin['source_state']):TaskLedgerOrigin {
  return {ledger_id:origin.identity,workspace_id:origin.workspaceId,session_id:origin.sessionId,source_state:state}
}
export function ledgerFile(directory:string,identity:string) {
  if(!/^[a-f0-9]{64}$/u.test(identity))throw new OrchError('FORBIDDEN','账本编号无效')
  const file=join(directory,identity+'.sqlite')
  const st=lstatSync(file,{throwIfNoEntry:false})
  if(!st?.isFile()||st.isSymbolicLink())throw new OrchError('NOT_FOUND','账本不存在或不是普通文件')
  // These are SQLite implementation files, never a business revision. Reject
  // unexpected attachment types for every authorized read, including detail.
  for(const suffix of ['-wal','-shm','-journal']){
    const sidecar=lstatSync(file+suffix,{throwIfNoEntry:false})
    if(sidecar&&(!sidecar.isFile()||sidecar.isSymbolicLink()))throw new OrchError('FORBIDDEN','账本附件不是普通文件')
  }
  return file
}
/** Build the legacy reverse lookup from registry-owned sources, including archived IDs
 * removed from workspace membership. Never guess from task.session_id or arbitrary paths. */
export function legacyOrigins(registry:LocalRegistry,human:string,files:ReadonlySet<string>) {
  const result=new Map<string,LedgerOrigin>(),workspaces=registry.list(),archived=new Set(registry.archivedSessionIds)
  const ownerCounts=new Map<string,number>()
  for(const w of workspaces)for(const s of new Set(w.sessionIds))ownerCounts.set(s,(ownerCounts.get(s)??0)+1)
  // No cross product for ordinary sessions; archive lookup stops once all filenames match.
  const add=(w:RegistryWorkspace,s:string)=>{
    const identity=ledgerIdentity(w,s,human)
    if(files.has(identity))result.set(identity,{identity,workspaceId:w.id,workspacePath:w.path,sessionId:s})
  }
  for(const w of workspaces)for(const s of new Set(w.sessionIds))if(ownerCounts.get(s)===1)add(w,s)
  for(const s of archived)if(!ownerCounts.has(s)){
    if(result.size===files.size)break
    for(const w of workspaces)add(w,s)
  }
  return result
}
export function listLedgerIds(directory:string) {
  try {return new Set(readdirSync(directory,{withFileTypes:true}).filter(e=>e.isFile()&&!e.isSymbolicLink()&&/^[a-f0-9]{64}\.sqlite$/u.test(e.name)).map(e=>e.name.slice(0,-7)))}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return new Set<string>();throw e}
}
export function authorizeLedger(db:Db,identity:string,master:string,registry:LocalRegistry,human:string,legacy?:LedgerOrigin) {
  if(!/^[a-f0-9]{64}$/u.test(master))throw new OrchError('FORBIDDEN','账本凭据不可用')
  const secret=deriveLedgerSecret(master,identity),owner=readOwner(db,identity,secret)
  const origin=owner??legacy
  if(!origin||(!owner&&!legacyOwnerProven(db,secret)))throw new OrchError('FORBIDDEN','旧账本缺少可核验的归属证明')
  const state=sourceState(origin,registry,human)
  if(!state)throw new OrchError('FORBIDDEN','账本工作区授权已变化')
  return {origin,state,secret}
}
export function withLocalLedger<T>(directory:string,identity:string,fn:(db:Db)=>T):T {
  const db=openDb(ledgerFile(directory,identity),{readonly:true,busyTimeoutMs:100})
  try {db.raw.exec('PRAGMA query_only=ON');return fn(db)}finally{db.raw.close()}
}
/** Strict shared origin proof, so listing and detail routing use the same authority. */
export function getAuthorizedLedger<T>(directory:string,identity:string,master:string,registry:LocalRegistry,human:string,fn:(db:Db,origin:LedgerOrigin,state:TaskLedgerOrigin['source_state'],secret:string)=>T):T{
  return withLocalLedger(directory,identity,db=>{
    const legacy=legacyOrigins(registry,human,new Set([identity])).get(identity)
    const {origin,state,secret}=authorizeLedger(db,identity,master,registry,human,legacy)
    return fn(db,origin,state,secret)
  })
}
