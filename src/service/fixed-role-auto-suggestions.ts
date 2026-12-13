import { recordLocalSample } from './diagnostic-collector.ts'
import { OrchError } from '../core/errors.ts'
import { onLedgerCommit, withTx, type Db } from '../infra/sqlite/driver.ts'
import { acceptedRoleContribution, roleProjectKey } from './fixed-roles.ts'
import { profileReadSources } from './local-profile-reads.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import type { LocalRegistry } from './local-task-ownership.ts'
import { withReadTx, type ReadCtx } from './queries/read-tx.ts'

type Job = {
  task_id: string; role_id: string; role_version: number; base: number
  run_id: string; project: string; consent_id: string
}

function nextJob(ctx: ReadCtx, authority: LocalProfileAuthority, registry: LocalRegistry, job?: Job) {
  const projects = Object.fromEntries([...profileReadSources(ctx, authority, registry).values()]
    .filter(source => source.state === 'available')
    .map(({ origin }) => [origin.identity, roleProjectKey(origin.workspaceId, origin.workspacePath)]))
  const filter = job
    ? 'AND t.task_id=? AND c.role_id=? AND c.role_version=? AND role.revision=? AND r.run_id=? AND origin.value=? AND p.consent_id=?'
    : 'AND NOT EXISTS (SELECT 1 FROM fixed_role_auto_tasks seen WHERE seen.task_id=t.task_id AND seen.role_id=c.role_id AND seen.role_version=c.role_version)'
  return ctx.tx.get<Job>(`SELECT t.task_id,c.role_id,c.role_version,role.revision AS base,r.run_id,origin.value AS project,p.consent_id
    FROM fixed_role_auto_preferences p JOIN fixed_roles role USING(role_id)
    JOIN fixed_role_versions v ON v.role_id=role.role_id AND v.version=role.revision
    JOIN fixed_role_contributions c ON c.role_id=p.role_id
    JOIN node_runs n ON n.node_run_id=c.node_run_id AND n.attempt=c.attempt
    JOIN runs r USING(run_id) JOIN tasks t USING(task_id) JOIN local_task_sources s USING(task_id)
    JOIN json_each(?) origin ON origin.key=s.source_scope
    JOIN events terminal ON terminal.type='run.terminal' AND terminal.run_id=r.run_id AND terminal.seq>p.after_seq
    WHERE ${acceptedRoleContribution} AND json_extract(v.definition,'$.enabled')=1
      AND origin.value IN (SELECT value FROM json_each(p.projects))
      AND (json_array_length(v.definition,'$.projects')=0 OR origin.value IN (SELECT value FROM json_each(v.definition,'$.projects')))
      ${filter} ORDER BY terminal.seq,c.role_id,c.role_version LIMIT 1`,
  [JSON.stringify(projects), ...(job ? [job.task_id,job.role_id,job.role_version,job.base,job.run_id,job.project,job.consent_id] : [])])
}

type Generate = (raw: {action:'suggest';task_id:string;role_id:string;base:number;project:string}, signal: AbortSignal,
  guard: (ctx: ReadCtx) => void, pinnedVersion: number) => Promise<unknown>

/** One outstanding automatic call per profile. The claim survives a host restart and a provider timeout. */
export function startAutoRoleSuggestions(db: Db, authority: LocalProfileAuthority, registry: LocalRegistry,
  verifyOwner: (signal: AbortSignal) => Promise<void>, generate: Generate) {
  const stopped = new AbortController()
  let active: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: { controller: AbortController; guard: (ctx: ReadCtx) => void } | undefined

  async function drain() {
    while (!stopped.signal.aborted) {
      const job = withReadTx(db, ctx => nextJob(ctx, authority, registry))
      if (!job) return
      const guard = (ctx: ReadCtx) => {
        if (!nextJob(ctx,authority,registry,job)) throw new OrchError('FORBIDDEN','自动建议的授权、角色或验收依据已变更')
      }
      current = { controller: new AbortController(), guard }
      const signal = AbortSignal.any([stopped.signal,current.controller.signal,AbortSignal.timeout(60_000)])
      const start=performance.now()
      let claimed = false
      try {
        await verifyOwner(signal)
        signal.throwIfAborted()
        claimed = withTx(db, tx => {
          guard({tx,as_of_seq:0})
          return tx.run('INSERT INTO fixed_role_auto_tasks(task_id,role_id,role_version) VALUES (?,?,?) ON CONFLICT DO NOTHING',
            [job.task_id,job.role_id,job.role_version]).changes === 1
        })
        if (claimed) recordLocalSample(db,{kind:'role_auto',subject:job.role_id,reason:'started'})
        if (claimed) await generate({action:'suggest',task_id:job.task_id,role_id:job.role_id,base:job.base,project:job.project},signal,guard,job.role_version)
        if (claimed) recordLocalSample(db,{kind:'role_auto',subject:job.role_id,outcome:'ok',ms:performance.now()-start})
      } catch {
        recordLocalSample(db,{kind:'role_auto',subject:job.role_id,outcome:signal.aborted?'cancelled':'failed',ms:performance.now()-start})
        // An unclaimed job can be reconsidered on the next ledger wake. A failed claimed call stays manual.
        if (!claimed) return
      } finally { current = undefined }
    }
  }

  function wake() {
    if (stopped.signal.aborted || timer) return
    if (!current && !db.raw.prepare('SELECT 1 FROM fixed_role_auto_preferences LIMIT 1').get()) return
    timer = setTimeout(() => {
      timer = undefined
      if (current) {
        try { withReadTx(db,current.guard) } catch { current.controller.abort() }
      } else if (!active) {
        active = drain().catch(() => {}).finally(() => { active = undefined })
      }
    }, 50)
    timer.unref?.()
  }
  const unsubscribe = onLedgerCommit(db,wake)
  wake()
  return { async close() {
    stopped.abort()
    unsubscribe()
    clearTimeout(timer)
    await active
  } }
}
