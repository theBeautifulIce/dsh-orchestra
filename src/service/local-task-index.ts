import type { createLegacyQueryCache } from './local-legacy-query-cache.ts'
import { profilePublicOrigin,profileReadSources,withAuthorizedProfileReader } from './local-profile-reads.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { OrchError } from '../core/errors.ts'
import { authorizeLedger, publicOrigin, type LocalRegistry } from './local-task-ownership.ts'
import { withLegacyTaskLedger } from './engine-v2-cutover.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { getPageTaskSummaries } from './queries/tasks.ts'
import { readTaskFlowSummaries } from './queries/task-flow.ts'
import type { GlobalDecisionRow, GlobalTaskPage, GlobalTaskRow } from '../core/local-task-center.ts'
import { isOrdinaryHostStopDecision } from './decision/choices.ts'
import { assertIndexedTaskRows, localIndexChanged, readIndexedDecisionStops, scanLocalTaskProjection, type LocalIndexParams } from './local-task-projection.ts'

/** Profile-local management index. Discovery and detail hydration are read-only;
 * no session service is started, and each ledger retains its original authority. */
export function createLocalTaskIndex(directory: string, registry: LocalRegistry, human: string, profile?: LocalProfileAuthority, cache?: ReturnType<typeof createLegacyQueryCache>) {
  return { async page(master: string, params: LocalIndexParams, signal?: AbortSignal): Promise<GlobalTaskPage> {
    const projection = await scanLocalTaskProjection(directory, registry, human, master, params, signal, profile, cache)
    const { page, decisions, now, legacy, profileKeys, activeProfile, activation, library, fileable, assertCurrent, checkBudget, ...summary } = projection
    type Group = { tasks: (typeof page)[number][]; decisions: GlobalDecisionRow[] }
    const items: GlobalTaskRow[] = [], groups = new Map<string, Group>()
    const stopped = new Set<GlobalDecisionRow>()
    const groupFor = (id: string) => {
      const existing = groups.get(id)
      if (existing) return existing
      const group: Group = { tasks: [], decisions: [] }
      groups.set(id, group)
      return group
    }
    for (const row of params.view === 'decisions' ? [] : page) {
      groupFor(row.origin.ledger_id).tasks.push(row)
    }
    for (const row of decisions) {
      if (isOrdinaryHostStopDecision(row.kind)) groupFor(row.origin.ledger_id).decisions.push(row)
    }
    const hydrate = (ctx: ReadCtx, group: Group, publicRef: GlobalTaskRow['origin'], ledgerSecret: string, scope?: string) => {
      const { tasks: rows, decisions: decisionRows } = group
      for (const row of readIndexedDecisionStops(ctx, decisionRows, publicRef, params, { ledgerSecret, now }, scope)) stopped.add(row)
      if (!rows.length) return
      const ids=rows.map(row=>row.task_id)
      if(scope){
        const owned=ctx.tx.get<{n:number}>('SELECT COUNT(*) AS n FROM local_task_sources WHERE source_scope=? AND task_id IN ('+ids.map(()=>'?').join(',')+')',[scope,...ids])
        if(owned?.n!==ids.length)localIndexChanged(params)
      }
      assertIndexedTaskRows(ctx,rows,publicRef,params)
      const tasks=getPageTaskSummaries(ctx,ids,now,human)
      const flows=readTaskFlowSummaries(ctx,tasks,now)
      // An authorized settlement writer migrates its working copy before the first command.
      // Migration 090 supplies these exact defaults; the command still compares the run and revision.
      const canUpgradeControls = library?.supported && publicRef.source_state==='available'
        && activation?.settlementIds?.includes(publicRef.ledger_id)
      for(const task of tasks){
        if(canUpgradeControls && !task.controls)task.controls={revision:0,paused_at:null,deleted_at:null}
        const flow=flows.get(task.task_id)
        if(flow&&flow.run_id===task.current_run_id)task.flow=flow
        const filing=library?.supported && fileable.has(publicRef.ledger_id)
          ? library.folders.get(publicRef.ledger_id)?.get(task.task_id) ?? {folder:task.controls?.deleted_at?2 as const:task.archived_at?1 as const:0 as const,
            revision:0,changed_at:task.controls?.deleted_at??task.archived_at??task.updated_at}
          : undefined
        items.push({origin:publicRef,task_id:task.task_id,task,...(filing && {filing:{folder:filing.folder,revision:filing.revision,changed_at:filing.changed_at}})})
      }
    }
    try{
      const profileGroups=[...groups].filter(([id])=>profileKeys.has(id))
      if(profileGroups.length){
        if(!profile)localIndexChanged(params)
        withAuthorizedProfileReader(directory,profile!,master,(_db,ctx,secret)=>{
          const sources=profileReadSources(ctx,profile!,registry)
          for(const [id,group] of profileGroups){
            checkBudget()
            const match=sources.get(id)
            if(!match)localIndexChanged(params)
            hydrate(ctx,group,profilePublicOrigin(profile!,match!.origin,match!.state),secret,match!.origin.identity)
          }
        })
      }
      for(const [id,group] of groups){
        if(profileKeys.has(id))continue
        checkBudget()
        withLegacyTaskLedger(directory,id,activation,master,db=>withReadTxOnReader(db,ctx=>{
          const {origin,state,secret}=authorizeLedger(db,id,master,registry,human,legacy.get(id))
          hydrate(ctx,group,{...publicOrigin(origin,state),...(activeProfile&&!activation?.settlementIds?.includes(id)&&{read_only:true})},secret)
        }))
      }
    }catch(error){
      // Losing a row after discovery invalidates the page rather than returning
      // a short page with a cursor that skips it.
      if(error instanceof OrchError&&error.code==='CURSOR_EXPIRED')throw error
      localIndexChanged(params)
    }
    assertCurrent()
    const order = new Map(page.map((row,i)=>[JSON.stringify([row.origin.ledger_id,row.task_id]),i]))
    items.sort((a,b)=>(order.get(JSON.stringify([a.origin.ledger_id,a.task_id]))??0)-(order.get(JSON.stringify([b.origin.ledger_id,b.task_id]))??0))
    return { ...summary, ...(params.view === 'decisions' && !params.records ? { next_cursor: null } : {}), items,
      decisions: decisions.map(row => stopped.has(row) ? { ...row, host_stop_confirmed: true } : row),
      legacy_archive_available: activeProfile, captured_at: new Date(now).toISOString() }
  }}
}
