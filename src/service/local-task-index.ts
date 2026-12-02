import { profilePublicOrigin,profileReadSources,withAuthorizedProfileReader } from './local-profile-reads.ts'
import type { LocalProfileAuthority } from './local-profile-authority.ts'
import { OrchError } from '../core/errors.ts'
import { authorizeLedger, publicOrigin, withLocalLedger, type LocalRegistry } from './local-task-ownership.ts'
import { withReadTxOnReader, type ReadCtx } from './queries/read-tx.ts'
import { getTaskSummaryInReadTx } from './queries/tasks.ts'
import { readTaskFlowSummaries } from './queries/task-flow.ts'
import type { GlobalTaskPage, GlobalTaskRow } from '../core/local-task-center.ts'
import { assertIndexedTaskRows, localIndexChanged, scanLocalTaskProjection, type LocalIndexParams } from './local-task-projection.ts'

/** Profile-local management index. Discovery and detail hydration are read-only;
 * no session service is started, and each ledger retains its original authority. */
export function createLocalTaskIndex(directory: string, registry: LocalRegistry, human: string, profile?: LocalProfileAuthority) {
  return { async page(master: string, params: LocalIndexParams, signal?: AbortSignal): Promise<GlobalTaskPage> {
    const projection = await scanLocalTaskProjection(directory, registry, human, master, params, signal, profile)
    const { page, now, legacy, profileKeys, activeProfile, assertCurrent, checkBudget, ...summary } = projection
    const items: GlobalTaskRow[] = [], groups = new Map<string, typeof page>()
    for (const row of params.view === 'decisions' ? [] : page) {
      const group = groups.get(row.origin.ledger_id) ?? []
      group.push(row); groups.set(row.origin.ledger_id, group)
    }
    const hydrate=(ctx:ReadCtx,rows:typeof page,publicRef:GlobalTaskRow['origin'],scope?:string)=>{
      if(scope)for(const row of rows){
        if(!ctx.tx.get('SELECT 1 FROM local_task_sources WHERE task_id=? AND source_scope=?',[row.task_id,scope]))localIndexChanged(params)
      }
      assertIndexedTaskRows(ctx,rows,publicRef,params)
      const tasks=rows.map(row=>getTaskSummaryInReadTx(ctx,row.task_id,now,human).item)
      const flows=readTaskFlowSummaries(ctx,tasks,now)
      for(const task of tasks){
        const flow=flows.get(task.task_id)
        if(flow&&flow.run_id===task.current_run_id)task.flow=flow
        items.push({origin:publicRef,task_id:task.task_id,task})
      }
    }
    try{
      const profileGroups=[...groups].filter(([id])=>profileKeys.has(id))
      if(profileGroups.length){
        if(!profile)localIndexChanged(params)
        withAuthorizedProfileReader(directory,profile!,master,(_db,ctx)=>{
          const sources=profileReadSources(ctx,profile!,registry)
          for(const [id,rows] of profileGroups){
            checkBudget()
            const match=sources.get(id)
            if(!match)localIndexChanged(params)
            hydrate(ctx,rows,profilePublicOrigin(profile!,match!.origin,match!.state),match!.origin.identity)
          }
        })
      }
      for(const [id,rows] of groups){
        if(profileKeys.has(id))continue
        checkBudget()
        withLocalLedger(directory,id,db=>withReadTxOnReader(db,ctx=>{
          const {origin,state}=authorizeLedger(db,id,master,registry,human,legacy.get(id))
          hydrate(ctx,rows,{...publicOrigin(origin,state),...(activeProfile&&{read_only:true})})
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
    return { ...summary, ...(params.view === 'decisions' ? { next_cursor: null } : {}), items, legacy_archive_available: activeProfile, captured_at: new Date(now).toISOString() }
  }}
}
