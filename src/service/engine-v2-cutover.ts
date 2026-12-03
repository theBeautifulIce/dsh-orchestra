import { createHash, createHmac } from 'node:crypto'
import { createReadStream, lstatSync } from 'node:fs'
import { mkdir, mkdtemp, open } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { backupSqliteFile, makeTx, openDb, withTx, type Db, type Tx } from '../infra/sqlite/driver.ts'
import { stageLegacyPublicationDirectory, restoreArchivedPublications, type StagedDirectory } from './engine-v2-directory-import.ts'
import { scanLegacyCutover, legacyFiles, LEGACY_ARCHIVE_CODES, type LegacyArchiveNotice } from './engine-v2-legacy-inventory.ts'
import { assertLocalProfileLedgerReady, type LocalProfileAuthority } from './local-profile-authority.ts'
import { deriveLedgerSecret, ledgerFile, withLocalLedger, type LocalRegistry } from './local-task-ownership.ts'
import type { WorkflowDefinition } from '../core/workflow-def.ts'
import { withReadTxOnReader } from './queries/read-tx.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../infra/db/migrate.ts'
import { bindProvenLegacyChatScopes } from './chat-task-receipts.ts'

const KEY='local_profile_cutover_v2'
type Stamp={ledger_id:string;epoch:number;as_of_seq:number}
type Backup=Stamp&{sha256:string}
export type Activation={authority:string;version:2|3;directory:string;backups:Backup[];archives?:LegacyArchiveNotice[];settlementIds?:string[]}
const SETTLEMENT_KEY='local_settlement_generation'
type Reader=Pick<Tx,'get'>
const fail=(message:string,details:Record<string,unknown>={}):never=>{throw new OrchError('FORBIDDEN',message,details)}
const mac=(body:string,secret:string)=>createHmac('sha256',secret).update('orchestra-engine-v2-cutover\0'+body).digest('hex')
const idValid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/u.test(v)
const counter=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
export function readProfileActivation(tx:Reader,authority:LocalProfileAuthority,secret:string):Activation|undefined {
  const row=tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[KEY])
  if(!row)return undefined
  let record:Activation
  try{const x=JSON.parse(row.value);if(typeof x.body!=='string'||x.mac!==mac(x.body,secret))throw Error();record=JSON.parse(x.body)}catch{return fail('全局账本切换记录签名不一致')}
  if(!record||record.authority!==authority.identity||![2,3].includes(record.version)||typeof record.directory!=='string'
    ||!/^engine-v2-backup-[A-Za-z0-9]{6,32}$/u.test(record.directory)||!Array.isArray(record.backups)||record.backups.length>4096
    ||record.backups.some(b=>!b||!idValid(b.ledger_id)||!idValid(b.sha256)||!counter(b.epoch)||!counter(b.as_of_seq))
    ||new Set(record.backups.map(b=>b.ledger_id)).size!==record.backups.length)return fail('全局账本切换记录无效')
  if(record.version===3){
    const ids=new Set(record.backups.map(b=>b.ledger_id))
    if(!Array.isArray(record.settlementIds)||!record.settlementIds.length||record.settlementIds.length>ids.size
      ||new Set(record.settlementIds).size!==record.settlementIds.length||record.settlementIds.some(id=>!ids.has(id)))return fail('旧任务办理清单无效')
  }else if(record.settlementIds!==undefined)return fail('旧任务办理版本无效')
  if(record.archives!==undefined){
    const ids=new Set(record.backups.map(b=>b.ledger_id))
    if(!Array.isArray(record.archives)||record.archives.length>200000||record.archives.some(n=>!n||!ids.has(n.ledger_id)||!LEGACY_ARCHIVE_CODES.includes(n.code)||!counter(n.count)||n.count===0||
      (n.code.startsWith('WORKFLOW_')&&(typeof n.workflow_id!=='string'||!n.workflow_id||n.workflow_id.length>256||typeof n.workflow_name!=='string'||n.workflow_name.length>1024))))return fail('旧账本归档记录无效')
  }
  return record
}
export function requireProfileActivation(tx:Reader,authority:LocalProfileAuthority,secret:string):Activation {
  return readProfileActivation(tx,authority,secret)??fail('全局账本尚未完成原子切换')
}
function assertPlain(path:string,kind:'file'|'dir') {
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat||stat.isSymbolicLink()||(kind==='file'?!stat.isFile():!stat.isDirectory()))fail('迁移备份对象无效')
}
export function settlementLocation(directory:string,record:Activation,id:string,profileSecret:string) {
  if(!record.settlementIds?.includes(id))return undefined
  const snapshot=record.backups.find(b=>b.ledger_id===id)
  if(!snapshot)throw new OrchError('FORBIDDEN','旧任务缺少签名备份')
  const backup=join(directory,record.directory),working=join(backup,'settlement')
  assertPlain(backup,'dir');assertPlain(working,'dir')
  return {directory:working,proof:mac(canonicalJson(['settlement',record.authority,record.directory,snapshot]),profileSecret)}
}
export function assertSettlementGeneration(tx:Reader,proof:string) {
  if(tx.get<{value:string}>('SELECT value FROM service_meta WHERE key=?',[SETTLEMENT_KEY])?.value!==proof)fail('旧任务办理副本不属于本次升级')
}
export function withLegacyTaskLedger<T>(directory:string,id:string,record:Activation|undefined,master:string,read:(db:Db)=>T):T {
  const location=record && settlementLocation(directory,record,id,deriveLedgerSecret(master,record.authority))
  return withLocalLedger(location?.directory??directory,id,db=>{
    if(location)assertSettlementGeneration(makeTx(db.raw),location.proof)
    return read(db)
  })
}
async function digest(path:string):Promise<string> {
  assertPlain(path,'file');const hash=createHash('sha256')
  for await(const chunk of createReadStream(path))hash.update(chunk)
  return hash.digest('hex')
}
function stamps(directory:string,ids:readonly string[]):Stamp[] {
  if(canonicalJson(ids)!==canonicalJson(legacyFiles(directory)))fail('旧账本目录在切换期间变化')
  return ids.map(ledger_id=>withLocalLedger(directory,ledger_id,db=>withReadTxOnReader(db,ctx=>({ledger_id,epoch:db.epoch,as_of_seq:ctx.as_of_seq}))))
}
function assertStamps(record:Activation,directory:string) {
  const expected=record.backups.map(({sha256:_sha256,...stamp})=>stamp)
  if(canonicalJson(expected)!==canonicalJson(stamps(directory,expected.map(s=>s.ledger_id))))fail('旧账本在全局切换后被写入或替换；禁止启动双写者')
  assertPlain(join(directory,record.directory),'dir')
  for(const b of record.backups)assertPlain(join(directory,record.directory,b.ledger_id+'.sqlite'),'file')
}
// Only specific profile-level settings have a safe shared interpretation.
// Source notification bookmarks are retained in immutable history. Unknown
// configuration or conflicting values must not silently become defaults.
function mergeLegacySettings(directory:string,ids:readonly string[],target:Tx,archives:readonly LegacyArchiveNotice[]) {
  const settings=new Map<string,{value:string;updated_at:string}>()
  for(const id of ids)withLocalLedger(directory,id,db=>{
    for(const row of makeTx(db.raw).all<{key:string;value:string;updated_at:string}>('SELECT key,value,updated_at FROM service_meta ORDER BY key')){
      if(['instance_epoch','local_task_center_owner_v1'].includes(row.key)||row.key==='chat_last_original/'+id)continue
      if(!['orchestra.planning_timeouts.v1','orchestra.execution_capacity.v1'].includes(row.key)&&!row.key.startsWith('orchestra.workflow-concurrency.v1:'))fail('旧账本有尚未确认迁移语义的配置',{ledger_id:id,key:row.key})
      if(row.key.startsWith('orchestra.workflow-concurrency.v1:')){
        let targetKey:unknown
        try{targetKey=JSON.parse(row.key.slice('orchestra.workflow-concurrency.v1:'.length))}catch{return fail('旧流程并发配置标识无效',{ledger_id:id,key:row.key})}
        if(!Array.isArray(targetKey)||targetKey.length!==2||targetKey.some(v=>v!==null&&typeof v!=='string')||(!targetKey[0]&&targetKey[1]))return fail('旧流程并发配置标识无效',{ledger_id:id,key:row.key})
        // A flow that was not imported has no execution identity in V2. Its
        // settings remain in its original frozen ledger, never transferred to
        // a conflicting flow (including a same-ID one in another workspace).
        if(targetKey[0]){
          const old=makeTx(db.raw).get<{scope:string;current_version:string|null}>('SELECT scope,current_version FROM workflows WHERE workflow_id=?',[targetKey[0]])
          if(!old)return fail('旧流程并发配置没有对应流程',{ledger_id:id,key:row.key})
          if(archives.some(n=>n.ledger_id===id&&n.workflow_id===targetKey[0]&&(n.code==='WORKFLOW_ID_COLLISION'||n.code==='WORKFLOW_DEPENDENCY_ARCHIVED')))continue
          if(old.scope!=='reusable'||old.current_version===null)continue // private or unpublished, retained in original only
          if(!target.get('SELECT 1 FROM workflows w JOIN local_workflow_sources lws USING(workflow_id) JOIN local_execution_sources src ON src.source_scope=lws.source_scope JOIN local_execution_sources old ON old.source_scope=? WHERE w.workflow_id=? AND src.workspace_id=old.workspace_id AND src.workspace_path=old.workspace_path',[id,targetKey[0]]))fail('旧流程并发配置迁移目标不明确',{ledger_id:id,key:row.key})
        }
      }
      let normalized:string
      try{normalized=canonicalJson(JSON.parse(row.value))}catch{return fail('旧配置无效',{ledger_id:id,key:row.key})}
      const existing=settings.get(row.key)
      if(existing&&existing.value!==normalized)fail('多个旧账本的全局配置冲突',{ledger_id:id,key:row.key})
      settings.set(row.key,{value:normalized,updated_at:row.updated_at})
    }
  })
  return settings
}
type ModelSetting={revision:number;mapping_json:string;extended_mapping_json:string;model_notes_json:string;preferences_json:string;updated_by:string;updated_at:string}
function mergeLegacyModelSettings(directory:string,ids:readonly string[]):ModelSetting|undefined {
  let chosen:ModelSetting|undefined
  for(const id of ids)withLocalLedger(directory,id,db=>{
    const row=makeTx(db.raw).get<ModelSetting>('SELECT revision,mapping_json,extended_mapping_json,model_notes_json,preferences_json,updated_by,updated_at FROM model_routing_settings WHERE id=1')
    if(!row)return
    const normalized={...row}
    for(const field of ['mapping_json','extended_mapping_json','model_notes_json','preferences_json'] as const){
      try{normalized[field]=canonicalJson(JSON.parse(row[field]))}catch{return fail('旧账本模型设置无效',{ledger_id:id,field})}
    }
    if(chosen&&['mapping_json','extended_mapping_json','model_notes_json','preferences_json'].some(key=>chosen![key as keyof ModelSetting]!==normalized[key as keyof ModelSetting]))fail('多个旧账本的模型路由设置冲突',{ledger_id:id})
    if(!chosen||normalized.revision>chosen.revision)chosen=normalized
  })
  return chosen
}
type Release=()=>Promise<void>
type CutoverInput={directory:string;authority:LocalProfileAuthority;master:string;registry:LocalRegistry;lock:(path:string)=>Promise<Release>;validateSettings?:(tx:Tx)=>void}
/** Caller serializes profile startup, freezes old intake, and has stopped all
 * old in-process services. The lock on the profile fence plus all known old
 * writers is held until the new authority has stopped. Do not auto-downgrade. */
export async function prepareProfileCutover(input:CutoverInput) {
  const {directory,authority,master,registry}=input
  await mkdir(directory,{recursive:true,mode:0o700});assertPlain(directory,'dir')
  const releases:Release[]=[]
  const release=async()=>{const failures=[];for(const unlock of releases.splice(0).reverse())try{await unlock()}catch(error){failures.push(error)}if(failures.length)throw new AggregateError(failures,'释放迁移写锁失败')}
  try{
    releases.push(await input.lock(join(directory,'engine-v2-cutover-'+authority.identity)))
    const ids=legacyFiles(directory)
    for(const id of ids)releases.push(await input.lock(ledgerFile(directory,id)))
    const current=stamps(directory,ids)
    const secret=deriveLedgerSecret(master,authority.identity)
    let prepared=false
    const initialize=async(db:Db,validateDefinition:(def:WorkflowDefinition)=>void)=>{
      if(prepared)fail('切换初始化只能调用一次')
      assertLocalProfileLedgerReady(db,authority,secret)
      const existing=readProfileActivation(makeTx(db.raw),authority,secret)
      if(existing){
        assertStamps(existing,directory)
        const frozenDirectory=join(directory,existing.directory)
        for(const b of existing.backups)if(await digest(join(frozenDirectory,b.ledger_id+'.sqlite'))!==b.sha256)fail('旧账本备份校验不一致',{ledger_id:b.ledger_id})
        restoreArchivedPublications(db,{directory:frozenDirectory,registry,human:authority.human,master,stamps:existing.backups.map(({sha256:_hash,...stamp})=>stamp),archives:existing.archives??[],validateDefinition})
        prepared=true;return existing
      }
      const inventory=scanLegacyCutover(directory,registry,authority.human,master,true)
      if(inventory.blockers.length)fail('仍有旧任务、草稿、回报或证据未结算；不能启用全局写者',{blockers:inventory.blockers})
      if(canonicalJson(current)!==canonicalJson(inventory.sources.map(({ledger_id,epoch,as_of_seq})=>({ledger_id,epoch,as_of_seq}))))fail('旧账本盘点与冻结清单不一致')
      const modelSettings=mergeLegacyModelSettings(directory,inventory.authorizedIds)
      const backupDir=await mkdtemp(join(directory,'engine-v2-backup-'))
      const backups:Backup[]=[]
      for(const stamp of current){
        const destination=join(backupDir,stamp.ledger_id+'.sqlite')
        await backupSqliteFile(ledgerFile(directory,stamp.ledger_id),destination)
        // Windows FlushFileBuffers requires write access. Open the existing
        // backup (never create or truncate it); only sync, never write bytes.
        // Any sync failure must abort activation, including EPERM on a writable handle.
        const handle=await open(destination,'r+');try{await handle.sync()}finally{await handle.close()}
        const check=openDb(destination,{readonly:true})
        try{withReadTxOnReader(check,ctx=>{
          if(check.epoch!==stamp.epoch||ctx.as_of_seq!==stamp.as_of_seq||ctx.tx.get<{quick_check:string}>('PRAGMA quick_check')?.quick_check!=='ok')fail('旧账本备份未通过一致性校验',{ledger_id:stamp.ledger_id})
        })}finally{check.raw.close()}
        backups.push({...stamp,sha256:await digest(destination)})
      }
      // Linux supports directory fsync. Windows doesn't consistently expose it;
      // the actual backup bytes have already been synced and originals remain intact.
      if(process.platform!=='win32'){const handle=await open(backupDir,'r');try{await handle.sync()}finally{await handle.close()}}
      const activation:Activation={version:inventory.settlementIds.length?3:2,authority:authority.identity,directory:basename(backupDir),backups}
      if(inventory.settlementIds.length){
        activation.settlementIds=inventory.settlementIds
        const working=join(backupDir,'settlement')
        await mkdir(working,{mode:0o700})
        const steps=loadSteps(defaultMigrationsDir())
        for(const id of inventory.settlementIds){
          const target=join(working,id+'.sqlite')
          await backupSqliteFile(ledgerFile(backupDir,id),target)
          const copy=openDb(target)
          try{
            const location=settlementLocation(directory,activation,id,secret)!
            applySteps(copy,steps)
            withTx(copy,tx=>{
              bindProvenLegacyChatScopes(tx,id)
              tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[SETTLEMENT_KEY,location.proof,new Date().toISOString()])
            })
          }finally{copy.raw.close()}
          const handle=await open(target,'r+');try{await handle.sync()}finally{await handle.close()}
        }
        if(process.platform!=='win32')for(const path of [working,backupDir]){
          const handle=await open(path,'r');try{await handle.sync()}finally{await handle.close()}
        }
      }
      assertStamps(activation,directory)
      const commitActivation=(tx:Tx,summary:StagedDirectory)=>{
        if(canonicalJson(summary.source_ledgers)!==canonicalJson(current))fail('发布目录与冻结账本版本不一致')
        if(canonicalJson(summary.authorized_ids)!==canonicalJson(inventory.authorizedIds)||canonicalJson((summary.archives??[]).filter(n=>n.code==='SOURCE_UNAUTHORIZED'||n.code==='UNSTARTED_PLAN'||n.code==='OPEN_WORKFLOW_DRAFT'))!==canonicalJson(inventory.archives))fail('旧账本归档分类在切换期间变化')
        activation.archives=summary.archives??[]
        if(activation.archives.length>200000)fail('旧账本归档记录超出上限')
        const settings=mergeLegacySettings(directory,inventory.authorizedIds,tx,activation.archives)
        for(const [key,row] of settings)tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[key,row.value,row.updated_at])
        if(modelSettings)tx.run('INSERT INTO model_routing_settings(id,revision,mapping_json,extended_mapping_json,model_notes_json,preferences_json,updated_by,updated_at) VALUES(1,?,?,?,?,?,?,?)',[modelSettings.revision,modelSettings.mapping_json,modelSettings.extended_mapping_json,modelSettings.model_notes_json,modelSettings.preferences_json,modelSettings.updated_by,modelSettings.updated_at])
        input.validateSettings?.(tx)
        const body=canonicalJson(activation)
        tx.run('INSERT INTO service_meta(key,value,updated_at) VALUES(?,?,?)',[KEY,JSON.stringify({body,mac:mac(body,secret)}),new Date().toISOString()])
      }
      stageLegacyPublicationDirectory(db,{directory,ledgerIds:ids,registry,human:authority.human,master,validateDefinition,commitActivation,archiveInactive:true,settlementIds:inventory.settlementIds})
      prepared=true;return requireProfileActivation(makeTx(db.raw),authority,secret)
    }
    return {initialize,release,secret}
  }catch(error){await release();throw error}
}
