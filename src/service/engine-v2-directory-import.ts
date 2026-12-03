// Prepare a new authority's reusable publication directory from verified legacy
// snapshots. This never activates the engine or transfers execution grants.
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { Db, Tx } from '../infra/sqlite/driver.ts'
import { withTx } from '../infra/sqlite/driver.ts'
import { registerLocalExecutionSource } from './local-task-authority.ts'
import { bindLocalWorkflowSource, workspaceWorkflowFilter } from './local-workflow-directory.ts'
import { authorizeLedger, legacyOrigins, sourceState, withLocalLedger, type LedgerOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { canSettleLegacyBlocker, inspectLegacySnapshot, legacyFiles, scanLegacyCutover, isDormantDraftBlocker, type LegacyArchiveNotice } from './engine-v2-legacy-inventory.ts'
import { verifyLedgerInReadTx } from './queries/verify_ledger.ts'
import type { WorkflowDefinition } from '../core/workflow-def.ts'

type Publication = { workflow_id:string; name:string; status:string; current_version:string; created_by:string; updated_by:string; created_at:string; updated_at:string; scope:'reusable';owner_task_id:null }
type PublishedVersion = { workflow_id:string; version:string; content_hash:string; definition_json:string; created_at:string; doc_json:string|null; published_by:string; based_on_version:string|null; publish_note:string|null }
export type StagedDirectory = {kind:"staged_directory";workflows:number;versions:number;source_ledgers:{ledger_id:string;epoch:number;as_of_seq:number}[];archives?:LegacyArchiveNotice[];authorized_ids?:string[]}
type Snapshot = { origin:LedgerOrigin; epoch:number; seq:number; state:string; workflows:Publication[]; versions:PublishedVersion[]; configuredWorkflows:Set<string> }
const workflowColumns='workflow_id,name,status,current_version,created_by,updated_by,created_at,updated_at,scope,owner_task_id'
const versionColumns='workflow_id,version,content_hash,definition_json,created_at,doc_json,published_by,based_on_version,publish_note'
const key=(id:string,version:string)=>JSON.stringify([id,version])
function fail(message:string,details?:Record<string,unknown>):never {throw new OrchError('WORKFLOW_VALIDATION_FAILED',message,details)}

function extract(ctx:ReadCtx, origin:LedgerOrigin, epoch:number, state:string):Snapshot {
  const workflows=ctx.tx.all<Publication>(`SELECT ${workflowColumns} FROM workflows WHERE scope='reusable' AND current_version IS NOT NULL ORDER BY workflow_id`)
  const versions=ctx.tx.all<PublishedVersion>(`SELECT ${versionColumns.split(',').map(c=>'v.'+c).join(',')} FROM workflow_versions v JOIN workflows w USING(workflow_id)
    WHERE w.scope='reusable' AND w.current_version IS NOT NULL AND v.published_by IS NOT NULL ORDER BY v.workflow_id,v.version`)
  const configuredWorkflows=new Set<string>()
  const prefix='orchestra.workflow-concurrency.v1:'
  for(const setting of ctx.tx.all<{key:string}>('SELECT key FROM service_meta WHERE key GLOB ?',[prefix+'*'])){
    const key=JSON.parse(setting.key.slice(prefix.length)) as unknown
    if(Array.isArray(key)&&typeof key[0]==='string')configuredWorkflows.add(key[0])
  }
  return {origin,epoch,seq:ctx.as_of_seq,state,workflows,versions,configuredWorkflows}
}
/** Validate every publication before deciding whether it can be reused. The
 * original versions remain untouched. Independently authorized equivalent
 * definitions can share an immutable content object, not execution grants.
 * Different definitions, or cross-workspace mutable concurrency settings,
 * remain archived. Dependency visibility is checked for EVERY workspace. */
function verifyDirectory(snapshots:readonly Snapshot[], validateDefinition:(def:WorkflowDefinition)=>void, archiveInactive=false) {
  type WorkflowEntry={row:Publication;snapshot:Snapshot}
  type VersionEntry={row:PublishedVersion;snapshot:Snapshot;definition:WorkflowDefinition}
  const groups=new Map<string,WorkflowEntry[]>()
  const bySource=new Map<Snapshot,Map<string,VersionEntry[]>>()
  const workflows=new Map<string,WorkflowEntry>(),versions=new Map<string,VersionEntry>()
  const archives:LegacyArchiveNotice[]=[]
  const shared=new Set<string>()
  const sameWorkspace=(a:Snapshot,b:Snapshot)=>a.origin.workspaceId===b.origin.workspaceId&&a.origin.workspacePath===b.origin.workspacePath
  const notice=(entry:WorkflowEntry,code:LegacyArchiveNotice['code'])=>archives.push({ledger_id:entry.snapshot.origin.identity,code,count:1,workflow_id:entry.row.workflow_id,workflow_name:entry.row.name})
  for(const snapshot of snapshots){
    const local=new Map<string,Publication>(),localVersions=new Map<string,VersionEntry>()
    const byWorkflow=new Map<string,VersionEntry[]>()
    bySource.set(snapshot,byWorkflow)
    for(const row of snapshot.workflows){
      if(local.has(row.workflow_id)||row.scope!=='reusable'||row.owner_task_id!==null||!['active','disabled'].includes(row.status))fail('可复用流程归属或状态无效',{workflow_id:row.workflow_id})
      local.set(row.workflow_id,row)
      const group=groups.get(row.workflow_id)??[];group.push({row,snapshot});groups.set(row.workflow_id,group)
    }
    for(const row of snapshot.versions){
      if(!local.has(row.workflow_id)||localVersions.has(key(row.workflow_id,row.version))||!row.published_by)fail('发布版本归属无效',{workflow_id:row.workflow_id,version:row.version})
      let definition:WorkflowDefinition
      try{definition=JSON.parse(row.definition_json) as WorkflowDefinition}catch{fail('发布定义不是有效 JSON',{workflow_id:row.workflow_id,version:row.version})}
      if(!definition!||typeof definition!=='object'||Array.isArray(definition)||String(definition.workflow_id??'default')!==row.workflow_id||String(definition.workflow_version)!==row.version)fail('发布版本身份不一致',{workflow_id:row.workflow_id,version:row.version})
      const copy={...definition}
      if(copy.workflow_id===undefined||String(copy.workflow_id)==='default')delete copy.workflow_id
      else copy.workflow_id=String(copy.workflow_id)
      if(sha256Hex(canonicalJson(copy))!==row.content_hash)fail('发布定义哈希不一致',{workflow_id:row.workflow_id,version:row.version})
      validateDefinition(definition)
      const entry={row,snapshot,definition}
      localVersions.set(key(row.workflow_id,row.version),entry)
      const list=byWorkflow.get(row.workflow_id)??[];list.push(entry);byWorkflow.set(row.workflow_id,list)
    }
    for(const row of local.values())if(!localVersions.has(key(row.workflow_id,row.current_version)))fail('当前发布版本缺失',{workflow_id:row.workflow_id})
  }
  const members=(entry:WorkflowEntry)=>bySource.get(entry.snapshot)?.get(entry.row.workflow_id)??[]
  // Name, availability, current version, all immutable version hashes and
  // editor documents must agree. Dates/publisher are provenance, not execution
  // authority; every original row and publisher remains in the signed backups.
  const identity=(entry:WorkflowEntry)=>canonicalJson({name:entry.row.name,status:entry.row.status,current:entry.row.current_version,
    versions:members(entry).map(v=>({version:v.row.version,hash:v.row.content_hash,doc:v.row.doc_json===null?null:JSON.parse(v.row.doc_json),base:v.row.based_on_version})).sort((a,b)=>a.version.localeCompare(b.version))})
  const quarantined=new Set<string>()
  for(const [id,group] of groups){
    const first=group[0]!
    if(group.length>1){
      if(!archiveInactive)fail('多个旧账本存在相同工作流身份，必须先明确解决冲突',{workflow_id:id})
      const crossWorkspace=group.some(e=>!sameWorkspace(first.snapshot,e.snapshot))
      if(!group.every(e=>identity(e)===identity(first))||(crossWorkspace&&group.some(e=>e.snapshot.configuredWorkflows.has(id)))){quarantined.add(id);for(const e of group)notice(e,'WORKFLOW_ID_COLLISION');continue}
      if(crossWorkspace)shared.add(id)
      for(const e of group.slice(1))notice(e,'WORKFLOW_DUPLICATE')
    }
    workflows.set(id,first)
    for(const entry of members(first))versions.set(key(id,entry.row.version),entry)
  }
  // Remove the complete closure of any ambiguous publication rather than
  // silently pinning a parent to whichever colliding version was seen first.
  if(archiveInactive){
    let changed=true
    while(changed){changed=false
      for(const [id,entry] of workflows){
        const blocked=members(entry).some(v=>v.definition.nodes.some(n=>{
          const pin=n.type==='subworkflow'?n.subworkflow:undefined
          if(!pin)return false
          return quarantined.has(pin.workflow_id)||(shared.has(id)&&!groups.get(id)!.every(parent=>groups.get(pin.workflow_id)?.some(c=>sameWorkspace(c.snapshot,parent.snapshot))))
        }))
        if(blocked){
          quarantined.add(id);workflows.delete(id);for(const v of members(entry))versions.delete(key(id,v.row.version))
          for(const e of groups.get(id)!)notice(e,'WORKFLOW_DEPENDENCY_ARCHIVED');changed=true
        }
      }
    }
  }
  const walk=(id:string,version:string,root:Snapshot,stack:Set<string>,depth:number)=>{
    const k=key(id,version),entry=versions.get(k)
    if(!entry||!groups.get(id)?.some(member=>sameWorkspace(root,member.snapshot)))fail('固定子流程不在获准工作区的可复用发布目录',{workflow_id:id,version})
    if(stack.has(k)||depth>2)fail('固定子流程存在循环或超出深度限制',{workflow_id:id,version})
    const next=new Set(stack);next.add(k)
    for(const node of entry.definition.nodes)if(node.type==='subworkflow'){
      if(!node.subworkflow)fail('子流程未固定版本',{workflow_id:id,node_id:node.node_id})
      walk(node.subworkflow.workflow_id,String(node.subworkflow.pinned_version),root,next,depth+1)
    }
  }
  for(const {row} of versions.values())for(const member of groups.get(row.workflow_id)!)walk(row.workflow_id,row.version,member.snapshot,new Set(),0)
  return {workflows,versions,archives,groups,shared}
}

/** Internal migration operation. The owner must hold the old writers' locks
 * and freeze intake before calling it. Re-read each authorized snapshot and
 * fail if any pending action, corrupt chain or conflicting version remains.
 * No caller-supplied snapshot is accepted. The target must be a disposable,
 * empty staging database, NOT a live service. The caller must still complete
 * profile-wide cutover fencing before using the target for real tasks. */
export function stageLegacyPublicationDirectory(target:Db, input:{directory:string;ledgerIds:readonly string[];registry:LocalRegistry;human:string;master:string;validateDefinition:(def:WorkflowDefinition)=>void;commitActivation?:(tx:Tx,summary:StagedDirectory)=>void;archiveInactive?:boolean;settlementIds?:readonly string[]}) {
  const {directory,ledgerIds,registry,human,master,validateDefinition}=input
  if(!/^[a-f0-9]{64}$/u.test(master)||ledgerIds.length>4096||new Set(ledgerIds).size!==ledgerIds.length||ledgerIds.some(id=>!/^[a-f0-9]{64}$/u.test(id)))throw new OrchError('FORBIDDEN','迁移目录身份无效')
  const expected=new Set(ledgerIds)
  const assertCompleteDirectory=()=>{
    const actual=new Set(legacyFiles(directory))
    if(actual.size!==expected.size||[...actual].some(id=>!expected.has(id)))throw new OrchError('STALE_GENERATION','旧账本目录与冻结清单不一致')
  }
  assertCompleteDirectory()
  const legacy=legacyOrigins(registry,human,expected)
  const scan=input.archiveInactive?scanLegacyCutover(directory,registry,human,master,Boolean(input.settlementIds)):undefined
  if(scan?.blockers.length)throw new OrchError('FORBIDDEN','旧账本存在迁移阻断项',{blockers:scan.blockers})
  if(input.settlementIds && canonicalJson(input.settlementIds)!==canonicalJson(scan?.settlementIds))throw new OrchError('STALE_GENERATION','旧任务的办理清单已变化')
  const eligible=scan?.authorizedIds??ledgerIds
  const snapshots=eligible.map(id=>withLocalLedger(directory,id,db=>withReadTxOnReader(db,ctx=>{
    const {origin,state,secret}=authorizeLedger(db,id,master,registry,human,legacy.get(id))
    const inventory=inspectLegacySnapshot(ctx,id)
    const separate=scan?.settlementIds.includes(id)
    if(inventory.blockers.some(b=>!input.archiveInactive||!(isDormantDraftBlocker(b.code)||separate&&canSettleLegacyBlocker(b.code)))||!verifyLedgerInReadTx(ctx,secret).item.valid)throw new OrchError('FORBIDDEN','旧账本存在迁移阻断项',{ledger_id:id,blockers:inventory.blockers})
    return extract(ctx,origin,db.epoch,state)
  })))
  const verified=verifyDirectory(snapshots,validateDefinition,input.archiveInactive)
  if(scan&&canonicalJson(snapshots.map(s=>({ledger_id:s.origin.identity,epoch:s.epoch,as_of_seq:s.seq,origin:s.origin,state:s.state})))!==canonicalJson(scan.sources.filter(s=>s.origin)))
    throw new OrchError('STALE_GENERATION','旧账本来源在迁移校验期间发生变化')
  assertCompleteDirectory()
  return withTx(target,tx=>{
    assertCompleteDirectory()
    // This operation cannot be used to inject a definition into a running or
    // already published authority. The entire staging operation is atomic.
    const occupied=['workflows','workflow_versions','workflow_drafts','tasks','runs','task_plans','events','local_execution_sources','local_legacy_source']
    if(occupied.some(table=>tx.get('SELECT 1 FROM '+table+' LIMIT 1')))throw new OrchError('FORBIDDEN','迁移目标不是全新暂存账本')
    for(const snapshot of snapshots){
      if(sourceState(snapshot.origin,registry,human)!==snapshot.state)throw new OrchError('STALE_GENERATION','迁移期间工作区归属变化')
      registerLocalExecutionSource(tx,snapshot.origin)
    }
    insertVerifiedPublications(tx,verified,new Set(verified.workflows.keys()),verified.shared)
    const summary:StagedDirectory={kind:'staged_directory',workflows:verified.workflows.size,versions:verified.versions.size,
      source_ledgers:scan?scan.sources.map(({ledger_id,epoch,as_of_seq})=>({ledger_id,epoch,as_of_seq})):snapshots.map(s=>({ledger_id:s.origin.identity,epoch:s.epoch,as_of_seq:s.seq})),
      ...(scan&&{authorized_ids:scan.authorizedIds,archives:[...scan.archives,...verified.archives]})}
    input.commitActivation?.(tx,summary)
    return summary
  })
}

/** Insert only verified immutable definitions. All rows and workspace grants
 * are committed together, before the in-memory catalog is loaded. */
function insertVerifiedPublications(tx:Tx,verified:ReturnType<typeof verifyDirectory>,selected:Set<string>,immutable:Set<string>):void {
  for(const {row,snapshot} of verified.workflows.values()){
    if(!selected.has(row.workflow_id))continue
    tx.run(`INSERT INTO workflows(${workflowColumns}) VALUES(?,?,?,?,?,?,?,?,?,?)`,[row.workflow_id,row.name,row.status,row.current_version,row.created_by,row.updated_by,row.created_at,row.updated_at,row.scope,row.owner_task_id])
    bindLocalWorkflowSource(tx,row.workflow_id,snapshot.origin.identity)
  }
  for(const {row,snapshot} of verified.versions.values()){
    if(!selected.has(row.workflow_id))continue
    tx.run(`INSERT INTO workflow_versions(${versionColumns}) VALUES(?,?,?,?,?,?,?,?,?)`,[row.workflow_id,row.version,row.content_hash,row.definition_json,row.created_at,row.doc_json,row.published_by,row.based_on_version,row.publish_note])
    tx.run('INSERT INTO local_imported_workflow_versions(workflow_id,version,source_scope,content_hash,source_epoch,source_as_of_seq) VALUES(?,?,?,?,?,?)',[row.workflow_id,row.version,snapshot.origin.identity,row.content_hash,snapshot.epoch,snapshot.seq])
  }
  for(const id of immutable){
    if(!selected.has(id))continue
    for(const {snapshot} of verified.groups.get(id)!)tx.run('INSERT INTO local_equivalent_workflow_sources(workflow_id,source_scope,source_epoch,source_as_of_seq) VALUES(?,?,?,?)',[id,snapshot.origin.identity,snapshot.epoch,snapshot.seq])
  }
}

/** R11d already committed a signed activation that archived identical IDs in
 * different workspaces. Reconcile ONLY the archived identities from the
 * verified frozen backups. Never edit activation, copy an approval, replace a
 * live publication, or attach a newly authorized source not in the original
 * conflict notice. An unresolved group stays archived without blocking V2. */
export function restoreArchivedPublications(target:Db,input:{directory:string;registry:LocalRegistry;human:string;master:string;stamps:readonly {ledger_id:string;epoch:number;as_of_seq:number}[];archives:readonly LegacyArchiveNotice[];validateDefinition:(def:WorkflowDefinition)=>void}):void {
  const notices=input.archives.filter(n=>(n.code==='WORKFLOW_ID_COLLISION'||n.code==='WORKFLOW_DEPENDENCY_ARCHIVED')&&n.workflow_id)
  if(!notices.length)return
  const desired=new Map<string,Set<string>>()
  for(const n of notices){const ids=desired.get(n.workflow_id!)??new Set<string>();ids.add(n.ledger_id);desired.set(n.workflow_id!,ids)}
  // Already reconciled or occupied identities never get mutated on restart.
  const present=target.raw.prepare('SELECT 1 FROM workflows WHERE workflow_id=?')
  if([...desired.keys()].every(id=>present.get(id)))return
  const scan=scanLegacyCutover(input.directory,input.registry,input.human,input.master)
  if(scan.blockers.length)return // optional restoration cannot bypass a failed legacy proof
  if(canonicalJson(scan.sources.map(({ledger_id,epoch,as_of_seq})=>({ledger_id,epoch,as_of_seq})))!==canonicalJson(input.stamps))fail('历史备份盘点与切换签名不一致')
  const legacy=legacyOrigins(input.registry,input.human,new Set(input.stamps.map(s=>s.ledger_id)))
  const snapshots=scan.authorizedIds.map(id=>withLocalLedger(input.directory,id,db=>withReadTxOnReader(db,ctx=>{
    const {origin,state,secret}=authorizeLedger(db,id,input.master,input.registry,input.human,legacy.get(id))
    if(!verifyLedgerInReadTx(ctx,secret).item.valid)fail('历史备份证据链校验失败',{ledger_id:id})
    return extract(ctx,origin,db.epoch,state)
  })))
  // A formerly authorized dependency may now be unavailable. Do not stop the
  // active engine for this optional restoration; retain the archive instead.
  let verified:ReturnType<typeof verifyDirectory>
  try{verified=verifyDirectory(snapshots,input.validateDefinition,true)}catch(error){if(error instanceof OrchError)return;throw error}
  withTx(target,tx=>{
    const selected=new Set<string>()
    const settings=tx.all<{key:string}>('SELECT key FROM service_meta WHERE key GLOB ?',['orchestra.workflow-concurrency.v1:*']).map(row=>JSON.parse(row.key.slice('orchestra.workflow-concurrency.v1:'.length)) as unknown)
    for(const [id,ids] of desired){
      if(!verified.workflows.has(id)||tx.get('SELECT 1 FROM workflows WHERE workflow_id=?',[id])||settings.some(k=>Array.isArray(k)&&k[0]===id))continue
      const group=verified.groups.get(id)!
      if(group.length!==ids.size||group.some(e=>!ids.has(e.snapshot.origin.identity)||e.snapshot.configuredWorkflows.has(id)))continue
      if(group.some(e=>sourceState(e.snapshot.origin,input.registry,input.human)!==e.snapshot.state))continue
      selected.add(id)
    }
    // Require an entire pinned dependency closure to be either restored in
    // this transaction or already present with exactly the verified hash in
    // every workspace that needs it. No name matching or current-version fallback.
    let changed=true
    while(changed){changed=false
      for(const id of selected){
        const pins=[...verified.versions.values()].filter(v=>v.row.workflow_id===id).flatMap(v=>v.definition.nodes.filter(n=>n.type==='subworkflow').map(n=>n.subworkflow!))
        const allowed=pins.every(pin=>{
          if(selected.has(pin.workflow_id))return true
          const expected=verified.versions.get(key(pin.workflow_id,String(pin.pinned_version)))
          if(!expected)return false
          return verified.groups.get(id)!.every(({snapshot})=>{
            const filter=workspaceWorkflowFilter({workspace_id:snapshot.origin.workspaceId,workspace_path:snapshot.origin.workspacePath})
            return !!tx.get("SELECT 1 FROM workflows w JOIN workflow_versions v USING(workflow_id) WHERE w.workflow_id=? AND v.version=? AND v.content_hash=? AND v.published_by IS NOT NULL AND w.scope='reusable'"+filter.sql,[pin.workflow_id,String(pin.pinned_version),expected.row.content_hash,...filter.params])
          })
        })
        if(!allowed){selected.delete(id);changed=true}
      }
    }
    for(const id of selected)for(const {snapshot} of verified.groups.get(id)!)registerLocalExecutionSource(tx,snapshot.origin)
    insertVerifiedPublications(tx,verified,selected,selected)
  })
}
