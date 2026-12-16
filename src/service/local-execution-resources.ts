import { OrchError } from '../core/errors.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import type { createDshExecutor } from '../executor/dsh-host.ts'
import type { RunNodeDeps } from '../executor/run-node.ts'
import type { ProjectContextSource } from './project-shared-context.ts'
import type { LedgerOrigin } from './local-task-ownership.ts'
import { resolveRegisteredLocalSource, resolveLocalRunAuthority, resolveLocalNodeAuthority, sameLedgerOrigin, type LocalRunAuthority, type LocalNodeAuthority } from './local-task-authority.ts'

export type LocalExecutionResources = Pick<RunNodeDeps,'registry'|'runner'> & {
  ensureCommands?(): Promise<void>
  origin:LedgerOrigin
  projectContext:ProjectContextSource
  /** Task-origin bound native host, not a selected UI session. */
  native?: { parent: () => ReturnType<Parameters<typeof createDshExecutor>[0]['parentForNode']>; modelRef: () => string|undefined }
}
/** This resolver is an internal host port. No browser, model, workflow or
 * command body may supply a resource object, source selection or workspace. */
export type LocalExecutionResourceResolver = (origin:LocalRunAuthority|LocalNodeAuthority)=>LocalExecutionResources|undefined

/** Resolve using the authoritative task binding, including at queue dequeue.
 * A cached adapter cannot silently substitute another source or root. Merely
 * selecting the resource does not grant permission: its native operations
 * still independently check the current live Agent and source authorization. */
export type LocalSourceResourceResolver = (origin:LedgerOrigin)=>LocalExecutionResources|undefined
function assertLegacyScope(origin:LedgerOrigin,legacyOrigin?:LedgerOrigin) {
  if(legacyOrigin&&!sameLedgerOrigin(origin,legacyOrigin))throw new OrchError('FORBIDDEN','旧服务不能执行其他来源任务',{reason:'local_source_mismatch'})
}
function verifyResources(origin:LedgerOrigin,resources:LocalExecutionResources|undefined):LocalExecutionResources {
  if(!resources)throw new OrchError('FORBIDDEN','任务来源没有可用的受信执行上下文',{reason:'local_source_unavailable'})
  if(!sameLedgerOrigin(resources.origin,origin)||resources.runner.root!==origin.workspacePath||resources.projectContext.workspaceRoot!==origin.workspacePath) {
    throw new OrchError('FORBIDDEN','执行上下文与持久化任务来源不匹配',{reason:'local_source_mismatch'})
  }
  if(!resources.projectContext.isAuthorized())throw new OrchError('FORBIDDEN','任务来源的实时执行授权已撤回',{reason:'local_source_unavailable'})
  return resources
}
export function createLocalSourceResourceRouter(db:Pick<Db,'raw'>,resolve:LocalSourceResourceResolver,legacyOrigin?:LedgerOrigin) {
  return (sourceScope:string)=>{
    const origin=resolveRegisteredLocalSource(db,sourceScope)
    assertLegacyScope(origin,legacyOrigin)
    return verifyResources(origin,resolve(origin))
  }
}
export function createLocalExecutionResourceRouter(db:Pick<Db,'raw'>,resolve:LocalExecutionResourceResolver,legacyOrigin?:LedgerOrigin) {
  const read=(origin:LocalRunAuthority|LocalNodeAuthority)=>{assertLegacyScope(origin,legacyOrigin);return verifyResources(origin,resolve(origin))}
  return {
    forRun(runId:string){return read(resolveLocalRunAuthority(db,runId))},
    forNode(nodeRunId:string,attempt?:number){
      const origin=resolveLocalNodeAuthority(db,nodeRunId)
      if(attempt!==undefined&&attempt!==origin.attempt)throw new OrchError('STALE_GENERATION','执行尝试已变化')
      return read(origin)
    },
  }
}

/** The guard recognizes a subset of OrchError, not every OrchError. Keep the
 * false branch usable for other permission failures in the dispatch pump. */
export type LocalExecutionDenial = OrchError & {
  readonly code: 'FORBIDDEN'
  readonly details: Record<string, unknown> & {
    reason: 'local_source_unavailable' | 'local_source_mismatch'
  }
}

/** Only trusted host routing errors, not arbitrary tool/model errors, are
 * eligible for the pre-dispatch permission-denial settlement. */
export function isLocalExecutionDenial(error:unknown):error is LocalExecutionDenial {
  return error instanceof OrchError && error.code==='FORBIDDEN'
    && (error.details.reason==='local_source_unavailable'||error.details.reason==='local_source_mismatch')
}

/** Re-read persisted scope, generation and run state just before a signed
 * queued-node failure. No eligibility may be inferred from an exception alone. */
export function localPreflightDenialEligibility(db:Pick<Db,'raw'>,runId:string,nodeRunId:string,attempt:number,generation?:number):
  {kind:'eligible'}|{kind:'moved';status:string}|{kind:'unbound'} {
  const current=db.raw.prepare(`SELECT n.status,n.attempt,n.action_generation,n.run_id,r.status AS run_status,r.cancel_requested_at,t.operator_paused_at
    FROM node_runs n JOIN runs r USING(run_id) JOIN tasks t ON t.task_id=r.task_id WHERE n.node_run_id=?`).get(nodeRunId) as
    {status:string;attempt:number;action_generation:number;run_id:string;run_status:string;cancel_requested_at:string|null;operator_paused_at:string|null}|undefined
  if(!current||current.run_id!==runId)return {kind:'unbound'}
  if(current.attempt!==attempt||(generation!==undefined&&current.action_generation!==generation)||current.status!=='queued'||current.run_status!=='running'||current.cancel_requested_at||current.operator_paused_at)
    return {kind:'moved',status:current.status}
  return {kind:'eligible'}
}
