import { terminalRunStatuses as RUN_TERMINAL } from '../core/task-controls.ts'
// Read-only preflight for the Engine V2 cutover. NOT a writer lock or an activation protocol.
// Authority must come from the authenticated DSH host, never from a model or an HTTP body.
import { readdirSync } from 'node:fs'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { NON_TERMINAL_STATUSES, TERMINAL_STATUSES } from '../core/state-machine.ts'
import { loadSteps, defaultMigrationsDir } from '../infra/db/migrate.ts'
import { UNVERIFIED_EFFECT_OCCURRED } from '../infra/db/unverified-effects.ts'
import { authorizeLedger, deriveLedgerSecret, ledgerIdentity, legacyOrigins, legacyOwnerProven, readOwner, sourceState, withLocalLedger, type LedgerOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { verifyLedgerInReadTx } from './queries/verify_ledger.ts'
import { countUnsettledCommands } from './commands/rejected-receipts.ts'

// Review each new migration before admitting that schema here. Migration 096
// adds profile-only team tables. Reject any legacy team data. All existing
// migration checksums still apply to every single-source ledger.
const LEGACY_SCHEMAS = new Set([81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96])
const MAX_LEDGERS = 4096
const MAX_WORKFLOW_ROWS = 100000

const quoted = (values: readonly string[]) => values.map(value => "'" + value + "'").join(',')

export type LegacyBlocker = { ledger_id: string; code: string; count?: number; source_unavailable?: true }
const settlementReasons: Record<string, string> = {
  ACTIVE_RUN: '运行尚未收口', ACTIVE_NODE: '步骤尚未收口', PENDING_DECISION: '人工决定',
  ACTIVE_WAIT: '等待条件', PENDING_SOURCE_REPORT: '回执待送达原会话', UNVERIFIED_EFFECT: '外部操作待核验',
  UNSETTLED_COMMAND: '已登记命令待完成', PENDING_TOOL_RECEIPT: '工具回执待确认', UNSETTLED_COMPENSATION: '补偿待核实',
  UNSETTLED_MEMORY: '记忆写入待处理', ACTIVE_REWORK: '返工待完成', DELIVERY_HOLD: '交付待审', ENABLED_TRIGGER: '旧触发器仍启用',
}

export function canDrainLegacyBlockers(blockers: readonly LegacyBlocker[]) {
  return blockers.length > 0 && blockers.every(b => !b.source_unavailable && Object.hasOwn(settlementReasons, b.code))
}

export function describeLegacyBlockers(blockers: readonly LegacyBlocker[]): string {
  const totals = new Map<string, number>()
  const unverified = new Set<string>()
  for (const blocker of blockers) {
    const label = !blocker.source_unavailable && Object.hasOwn(settlementReasons, blocker.code) && settlementReasons[blocker.code]
    if (label) totals.set(label, (totals.get(label) ?? 0) + (blocker.count ?? 1))
    else unverified.add(blocker.ledger_id)
  }
  const items = Array.from(totals, ([label, count]) => `${label} ${count} 项`)
  if (unverified.size) items.push(`${unverified.size} 本旧账的归属、版本或完整性待核对`)
  return '升级等待旧账本结算。' + items.join('，') + '。在任务中心处理原任务、审批和操作核验；待送达的回执须回到原会话核对。结算后自动复查。'
}
export type LegacyVersion = { workflow_id: string; version: string; content_hash: string; published_by: string | null }
export type LegacyWorkflow = { workflow_id: string; name: string; status: string; scope: string; current_version: string | null; owner_task_id: string | null }
export type LegacyInventory = {
  ledger_id: string; workspace_id: string; source_session_id: string; source_state: string; epoch: number; as_of_seq: number
  counts: Record<string, number>; versions: LegacyVersion[]; workflows: LegacyWorkflow[]; blockers: LegacyBlocker[]
}

// Fail closed for unexpected legacy database objects. Do not silently ignore a symlink named like a ledger.
export function legacyFiles(directory: string): string[] {
  try {
    const entries = readdirSync(directory, { withFileTypes: true })
    const relevant = entries.filter(entry => /^[a-f0-9]{64}\.sqlite$/u.test(entry.name))
    if (relevant.length > MAX_LEDGERS) throw new OrchError('RANGE_TOO_LARGE', '旧账本数量超过迁移盘点上限')
    if (relevant.some(entry => !entry.isFile() || entry.isSymbolicLink())) throw new OrchError('FORBIDDEN', '旧账本不是普通文件')
    return relevant.map(entry => entry.name.slice(0, -7)).sort()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/** No network, process startup, ledger mutation, history rehashing or execution permission transfer. */
export function inspectLegacySnapshot(ctx: ReadCtx, ledgerId: string, steps = loadSteps(defaultMigrationsDir())) {
  const tx = ctx.tx
  const blockers: LegacyBlocker[] = []
  const block = (code: string, count?: number) => blockers.push({ ledger_id: ledgerId, code, ...(count !== undefined ? { count } : {}) })
  const count = (sql: string) => Number(tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM ' + sql)?.n ?? 0)
  const migrations = tx.all<{ version: number; checksum: string }>('SELECT version,checksum FROM schema_migrations ORDER BY version')
  if (!LEGACY_SCHEMAS.has(migrations.length) || migrations.some((row, i) => {
    const step = steps[i]
    return row.version !== i + 1 || !step || step.version !== row.version || (row.checksum !== step.checksum && !step.legacyChecksums?.includes(row.checksum))
  })) {
    block('SCHEMA_OR_CHECKSUM_UNSUPPORTED')
    return { counts: {}, versions: [] as LegacyVersion[], workflows: [] as LegacyWorkflow[], blockers }
  }
  if (tx.get("SELECT 1 FROM service_meta WHERE key='local_profile_authority_v2'")) block('PROFILE_AUTHORITY_NOT_LEGACY')
  if(migrations.length>=87&&tx.get('SELECT 1 FROM local_equivalent_workflow_sources LIMIT 1'))block('PROFILE_AUTHORITY_NOT_LEGACY')
  if(migrations.length>=91 && tx.get('SELECT 1 FROM fixed_roles UNION ALL SELECT 1 FROM fixed_role_proposals LIMIT 1'))block('PROFILE_AUTHORITY_NOT_LEGACY')
  if(migrations.length>=92 && tx.get('SELECT 1 FROM fixed_role_auto_preferences UNION ALL SELECT 1 FROM fixed_role_auto_tasks LIMIT 1'))block('PROFILE_AUTHORITY_NOT_LEGACY')
  if (migrations.length >= 96 && tx.get('SELECT 1 FROM role_teams UNION ALL SELECT 1 FROM role_team_versions UNION ALL SELECT 1 FROM role_team_members LIMIT 1'))
    block('PROFILE_AUTHORITY_NOT_LEGACY')
  const check = tx.all<{ quick_check: string }>('PRAGMA quick_check')
  if (check.length !== 1 || check[0]?.quick_check !== 'ok') block('SQLITE_INTEGRITY')
  const foreignKeys = tx.all('PRAGMA foreign_key_check')
  if (foreignKeys.length) block('FOREIGN_KEY_INTEGRITY', foreignKeys.length)
  const counts: Record<string, number> = {
    tasks: count('tasks'), runs: count('runs'), nodes: count('node_runs'), artifacts: count('artifacts'),
    events: count('events'), chain_entries: count('node_run_events'), workflows: count('workflows'),
    versions: count('workflow_versions'), plans: count('task_plans'), receipts: count('chat_task_receipts'),
  }
  const conditions: Record<string, string> = {
    UNKNOWN_RUN_STATUS: `runs WHERE status NOT IN (${quoted([...RUN_TERMINAL,'queued','running','paused','settling'])})`,
    UNKNOWN_NODE_STATUS: `node_runs WHERE status NOT IN (${quoted([...TERMINAL_STATUSES,...NON_TERMINAL_STATUSES])})`,
    ACTIVE_RUN: `runs WHERE status NOT IN (${quoted(RUN_TERMINAL)})`,
    ACTIVE_NODE: `node_runs WHERE status NOT IN (${quoted(TERMINAL_STATUSES)})`,
    UNVERIFIED_EFFECT: `node_runs n WHERE ${UNVERIFIED_EFFECT_OCCURRED}`,
    PENDING_TOOL_RECEIPT: "bridge_tool_outbox WHERE status = 'pending'",
    UNSETTLED_COMPENSATION: "compensations WHERE state IN ('running','unverified')",
    ACTIVE_WAIT: "wait_registrations WHERE state IN ('active','woken') AND EXISTS (SELECT 1 FROM node_runs n WHERE n.node_run_id=wait_registrations.node_run_id AND n.status NOT IN (" + quoted(TERMINAL_STATUSES) + '))',
    PENDING_DECISION: "decisions WHERE status IN ('pending','acknowledged','blocked_for_human')",
    UNSETTLED_MEMORY: "memory_batches WHERE status IN ('draft','evaluating','awaiting_human','approved','applying','indeterminate')",
    ACTIVE_REWORK: "rework_requests WHERE status NOT IN ('closed','declined','cancelled')",
    DELIVERY_HOLD: "delivery_review_holds WHERE status='held'",
    ENABLED_TRIGGER: 'task_triggers WHERE enabled<>0',
    UNSTARTED_PLAN: 'task_plans p WHERE NOT EXISTS (SELECT 1 FROM start_run_operations s WHERE s.operation_id=p.launch_operation_id) AND NOT EXISTS (SELECT 1 FROM task_plan_draft_end e WHERE e.plan_id=p.plan_id)',
    OPEN_WORKFLOW_DRAFT: 'workflow_drafts WHERE published_version IS NULL',
    PENDING_SOURCE_REPORT: "chat_task_receipts c JOIN task_plans p USING(plan_id) JOIN start_run_operations s ON s.operation_id=p.launch_operation_id WHERE COALESCE(c.reported_key,'') NOT LIKE 'delivered:terminal:%'",
  }
  // A migrated legacy database is still single-source. It cannot contain receipts
  // or in-flight progress from another source. Never mistake a mixed-source DB for v1.
  const mismatchProgress = tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_planning_progress WHERE scope<>?', [ledgerId])?.n ?? 0
  const mismatchReceipts = migrations.length >= 82
    ? tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_task_receipts WHERE source_scope IS NOT NULL AND source_scope<>?', [ledgerId])?.n ?? 0
    : 0
  if (mismatchProgress || mismatchReceipts) block('CHAT_SOURCE_SCOPE_MISMATCH', mismatchProgress + mismatchReceipts)
  if (migrations.length >= 83) {
    const marker = tx.get<{source_scope: string}>('SELECT source_scope FROM local_legacy_source WHERE singleton=1')
    if (marker && (marker.source_scope !== ledgerId
      || tx.get('SELECT 1 FROM local_execution_sources WHERE source_scope<>? LIMIT 1',[ledgerId])
      || tx.get('SELECT 1 FROM tasks t LEFT JOIN local_task_sources s USING(task_id) WHERE s.source_scope IS NULL OR s.source_scope<>? LIMIT 1',[ledgerId])
      || tx.get('SELECT 1 FROM task_plans p LEFT JOIN local_plan_sources s USING(plan_id) WHERE s.source_scope IS NULL OR s.source_scope<>? LIMIT 1',[ledgerId])
      || tx.get('SELECT 1 FROM workflows w LEFT JOIN local_workflow_sources s USING(workflow_id) WHERE s.source_scope IS NULL OR s.source_scope<>? LIMIT 1',[ledgerId]))) {
      block('TASK_SOURCE_SCOPE_MISMATCH')
    }
  }
  for (const [code, query] of Object.entries(conditions)) {
    const n = count(query)
    if (n) block(code, n)
  }
  const unsettledCommands = countUnsettledCommands(tx)
  if (unsettledCommands) block('UNSETTLED_COMMAND', unsettledCommands)
  if (counts.workflows! > MAX_WORKFLOW_ROWS || counts.versions! > MAX_WORKFLOW_ROWS) {
    block('WORKFLOW_INVENTORY_LIMIT')
    return { counts, versions: [] as LegacyVersion[], workflows: [] as LegacyWorkflow[], blockers }
  }
  const workflows = tx.all<LegacyWorkflow>('SELECT workflow_id,name,status,scope,current_version,owner_task_id FROM workflows ORDER BY workflow_id')
  const rawVersions = tx.all<LegacyVersion & { definition_json: string }>('SELECT workflow_id,version,content_hash,published_by,definition_json FROM workflow_versions ORDER BY workflow_id,version')
  const versions = rawVersions.map(({ definition_json, ...row }) => {
    try {
      const def: unknown = JSON.parse(definition_json)
      if (!def || typeof def !== 'object' || Array.isArray(def)) throw Error('invalid workflow definition')
      const value = { ...(def as Record<string, unknown>) }
      if (String(value.workflow_id ?? 'default') !== row.workflow_id || String(value.workflow_version) !== row.version) throw Error('identity mismatch')
      // Same normalization as WorkflowCatalog.definitionHashOf. Do not rewrite ID/version to resolve a conflict.
      if (value.workflow_id === undefined || String(value.workflow_id) === 'default') delete value.workflow_id
      else value.workflow_id = String(value.workflow_id)
      if (sha256Hex(canonicalJson(value)) !== row.content_hash) throw Error('hash mismatch')
    } catch { block('WORKFLOW_DEFINITION_MISMATCH') }
    return row
  })
  for (const workflow of workflows) {
    if (workflow.scope !== 'reusable' && workflow.scope !== 'task_local') block('UNKNOWN_WORKFLOW_SCOPE')
    if ((workflow.scope === 'task_local') !== Boolean(workflow.owner_task_id)) block('WORKFLOW_OWNER_MISMATCH')
    if (workflow.current_version !== null && !versions.some(v => v.workflow_id === workflow.workflow_id && v.version === workflow.current_version && v.published_by !== null)) block('WORKFLOW_CURRENT_VERSION_MISSING')
  }
  return { counts, versions, workflows, blockers }
}

/** Inventory all discoverable legacy ledgers with verified host ownership and HMAC chains.
 * The result is a read-only preflight, NOT proof that writers have stopped. A future
 * activation path must re-read under all old writer locks, reconcile blockers, preserve
 * original files and settings, and atomically commit a single authority generation. */
export function inventoryLegacyLedgers(directory: string, registry: LocalRegistry, human: string, master: string) {
  if (!/^[a-f0-9]{64}$/u.test(master)) throw new OrchError('FORBIDDEN', '旧账本归属凭据不可用')
  const ids = legacyFiles(directory)
  const legacy = legacyOrigins(registry, human, new Set(ids))
  const steps = loadSteps(defaultMigrationsDir())
  const inventories: LegacyInventory[] = [], blockers: LegacyBlocker[] = []
  const observed: { origin: Parameters<typeof sourceState>[0]; state: string }[] = []
  const seenWorkflows = new Map<string, string>()
  const seenVersions = new Map<string, { ledger: string; hash: string }>()
  for (const id of ids) {
    try {
      const result = withLocalLedger(directory, id, db => withReadTxOnReader(db, ctx => {
        const { origin, state, secret } = authorizeLedger(db, id, master, registry, human, legacy.get(id))
        const snapshot = inspectLegacySnapshot(ctx, id, steps)
        if (!snapshot.blockers.some(b => b.code === 'SCHEMA_OR_CHECKSUM_UNSUPPORTED')) {
          const verify = verifyLedgerInReadTx(ctx, secret)
          if (!verify.item.valid) snapshot.blockers.push({ ledger_id: id, code: 'HASH_CHAIN_INVALID', count: verify.item.gaps.length })
        }
        observed.push({ origin, state })
        return { ledger_id: id, workspace_id: origin.workspaceId, source_session_id: origin.sessionId,
          source_state: state, epoch: db.epoch, as_of_seq: ctx.as_of_seq, ...snapshot }
      }))
      inventories.push(result)
      blockers.push(...result.blockers)
      // Current global table keys are workflow_id and workflow_id+version. A duplicated
      // identity may NOT be merged or renamed until explicit collision policy exists.
      for (const workflow of result.workflows) {
        const other = seenWorkflows.get(workflow.workflow_id)
        if (other && other !== id) blockers.push({ ledger_id: id, code: 'WORKFLOW_ID_COLLISION' })
        else seenWorkflows.set(workflow.workflow_id, id)
      }
      for (const version of result.versions) {
        const key = JSON.stringify([version.workflow_id, version.version])
        const other = seenVersions.get(key)
        if (other && other.ledger !== id && other.hash !== version.content_hash) blockers.push({ ledger_id: id, code: 'WORKFLOW_VERSION_COLLISION' })
        else if (!other) seenVersions.set(key, { ledger: id, hash: version.content_hash })
      }
    } catch {
      blockers.push({ ledger_id: id, code: 'UNREADABLE_OR_UNAUTHORIZED_LEDGER' })
    }
  }
  if (JSON.stringify(ids) !== JSON.stringify(legacyFiles(directory)) || observed.some(({origin,state})=>sourceState(origin,registry,human)!==state)) {
    throw new OrchError('STALE_GENERATION', '旧账本或工作区归属在盘点期间变化，请停止写者后重新盘点')
  }
  return { kind: 'read_only_preflight' as const, inventories, blockers, eligible_for_next_preflight_step: blockers.length === 0,
    // This is a display/provenance fingerprint only, not a cutover lock or permission token.
    inventory_digest: sha256Hex(canonicalJson({ inventories, blockers })) }
}


/** Activation policy: archive only non-executable drafts and provably quiescent
 * sources. A missing current registry grant is not a reason to import data or
 * to guess its owner. The stricter inventory above remains useful for audits. */
export const LEGACY_ARCHIVE_CODES = ['UNSTARTED_PLAN','OPEN_WORKFLOW_DRAFT','SOURCE_UNAUTHORIZED','WORKFLOW_DUPLICATE','WORKFLOW_ID_COLLISION','WORKFLOW_DEPENDENCY_ARCHIVED'] as const
export type LegacyArchiveNotice = {ledger_id:string;code:typeof LEGACY_ARCHIVE_CODES[number];count:number;workflow_id?:string;workflow_name?:string}
export type CutoverSource = {ledger_id:string;epoch:number;as_of_seq:number;origin?:LedgerOrigin;state?:NonNullable<ReturnType<typeof sourceState>>}
export function isDormantDraftBlocker(code:string):boolean {return code==='UNSTARTED_PLAN'||code==='OPEN_WORKFLOW_DRAFT'}
// Only an already bound run or its notification can continue on a settlement
// ledger. In-flight commands, triggers and unknown effects retain the strict gate.
const recoverable = new Set(['ACTIVE_RUN','ACTIVE_NODE','ACTIVE_WAIT','PENDING_DECISION','PENDING_SOURCE_REPORT','UNVERIFIED_EFFECT','DELIVERY_HOLD','ACTIVE_REWORK'])
export const canSettleLegacyBlocker = (code:string) => recoverable.has(code)
export function scanLegacyCutover(directory:string,registry:LocalRegistry,human:string,master:string,allowSettlement=false) {
  if(!/^[a-f0-9]{64}$/u.test(master))throw new OrchError('FORBIDDEN','旧账本归属凭据不可用')
  const ids=legacyFiles(directory),legacy=legacyOrigins(registry,human,new Set(ids)),steps=loadSteps(defaultMigrationsDir())
  const sources:CutoverSource[]=[],blockers:LegacyBlocker[]=[],archives:LegacyArchiveNotice[]=[]
  const settlementIds:string[]=[]
  for(const id of ids){
    try{
      const found=withLocalLedger(directory,id,db=>withReadTxOnReader(db,ctx=>{
        const secret=deriveLedgerSecret(master,id)
        const snapshot=inspectLegacySnapshot(ctx,id,steps)
        const hard=snapshot.blockers.filter(b=>!isDormantDraftBlocker(b.code))
        if (hard.some(b => !Object.hasOwn(settlementReasons,b.code))) return {blockers:hard.filter(b => !Object.hasOwn(settlementReasons,b.code))}
        // Even for a sealed history, validate the chain. Never waive corrupt
        // signatures, unknown schema, uncertain effects, or outstanding work.
        let owner:LedgerOrigin|null
        try{owner=readOwner(db,id,secret)}catch{return {blockers:[{ledger_id:id,code:'OWNER_PROOF_INVALID'}]}}
        if(owner&&ledgerIdentity({id:owner.workspaceId,path:owner.workspacePath},owner.sessionId,human)!==id)
          return {blockers:[{ledger_id:id,code:'OWNER_IDENTITY_MISMATCH'}]}
        const verified=verifyLedgerInReadTx(ctx,secret).item
        if(!verified.valid)return {blockers:[{ledger_id:id,code:'HASH_CHAIN_INVALID',count:verified.gaps.length}]}
        // Ownerless, already-executed history requires a cryptographic proof.
        // An empty/draft-only legacy ledger may be sealed without assigning an
        // owner, but none of its contents or settings can be imported or shown.
        if(!owner&&!legacyOwnerProven(db,secret)&&((snapshot.counts.runs??0)>0||(snapshot.counts.nodes??0)>0))
          return {blockers:[{ledger_id:id,code:'UNPROVEN_EXECUTION_HISTORY'}]}
        if(!Number.isSafeInteger(db.epoch)||db.epoch<0||!Number.isSafeInteger(ctx.as_of_seq)||ctx.as_of_seq<0)
          return {blockers:[{ledger_id:id,code:'INVALID_LEDGER_STAMP'}]}
        let authorized:ReturnType<typeof authorizeLedger>|undefined
        try{authorized=authorizeLedger(db,id,master,registry,human,legacy.get(id))}catch(error){
          if(!(error instanceof OrchError&&error.code==='FORBIDDEN'))throw error
        }
        const settlement = hard.length > 0 && allowSettlement && Boolean(authorized) && hard.every(b=>canSettleLegacyBlocker(b.code))
        if (hard.length && !settlement) return {blockers: authorized ? hard : hard.map(blocker => ({...blocker, source_unavailable:true as const}))}
        const source:CutoverSource={ledger_id:id,epoch:db.epoch,as_of_seq:ctx.as_of_seq,...(authorized&&{origin:authorized.origin,state:authorized.state})}
        const notices:LegacyArchiveNotice[]=authorized?snapshot.blockers.filter(b=>isDormantDraftBlocker(b.code)).map(b=>({ledger_id:id,code:b.code as 'UNSTARTED_PLAN'|'OPEN_WORKFLOW_DRAFT',count:b.count??1})): [{ledger_id:id,code:'SOURCE_UNAUTHORIZED',count:1}]
        return {source,notices,settlement,blockers:[] as LegacyBlocker[]}
      }))
      blockers.push(...found.blockers)
      if(found.settlement)settlementIds.push(id)
      if(found.source){sources.push(found.source);archives.push(...found.notices)}
    }catch{blockers.push({ledger_id:id,code:'LEGACY_READ_FAILED'})}
  }
  if(canonicalJson(ids)!==canonicalJson(legacyFiles(directory))||sources.some(s=>s.origin&&sourceState(s.origin,registry,human)!==s.state))
    throw new OrchError('STALE_GENERATION','旧账本或工作区归属在盘点期间变化')
  return {sources,blockers,archives,settlementIds,authorizedIds:sources.filter(s=>s.origin).map(s=>s.ledger_id)}
}
