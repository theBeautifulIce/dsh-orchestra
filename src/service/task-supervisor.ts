import { recordLocalSample } from './diagnostic-collector.ts'
import { onLedgerCommit, type Db } from '../infra/sqlite/driver.ts'

const jobsByName=new Map<string,import('./diagnostic-collector.ts').Sample['kind']>([
  ['dispatch','sup_dispatch'],['coordination','sup_coordination'],['materials','sup_materials'],
  ['runtime','sup_runtime'],['intake','sup_intake'],['memory','sup_memory'],['verification','sup_verification'],
  ['rework','sup_rework'],['model-escalation','sup_model'],['triggers','sup_triggers'],
])
export type SupervisorJob = { name: string; run(): void }
/** One writer-local event consumer; existing dispatcher remains the sole owner of dispatch. */
export function createTaskSupervisor(db: Db, options: {
  eventJobs: readonly SupervisorJob[]; periodicJobs: readonly SupervisorJob[];
  onError(name: string, error: unknown): void; debounceMs?: number; intervalMs?: number; eventDriven?: boolean;
}) {
  let closed = false, started = false
  let wake: ReturnType<typeof setTimeout> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let unsubscribe: (() => void) | undefined
  function run(jobs: readonly SupervisorJob[],reason:'timer'|'wake') {
    for (const job of jobs) {
      if (closed) return
      const start=performance.now()
      let failed=false
      try { job.run() } catch (error) {
        failed=true
        try { options.onError(job.name,error) } catch { /* isolate even diagnostic failure */ }
      }
      recordLocalSample(db,{kind:jobsByName.get(job.name)??'sup_other',reason,
        ms:performance.now()-start,outcome:failed?'failed':'ok'})
    }
  }
  function poke() {
    if (closed || wake) return
    // Never run nested inside the writer transaction or recursively on its commit stack.
    wake = setTimeout(() => { wake = undefined; run(options.eventJobs,'wake') }, options.debounceMs ?? 50)
    wake.unref?.()
  }
  return {
    start() {
      if (closed || started) return
      started=true
      if (options.eventDriven!==false) unsubscribe=onLedgerCommit(db,poke)
      timer=setInterval(()=>{
        run(options.periodicJobs,'timer')
        clearTimeout(wake); wake=undefined
        run(options.eventJobs,'timer')
      },options.intervalMs ?? 2000)
      timer.unref?.()
      if(options.eventDriven===false)run(options.eventJobs,'timer');else poke()
    },
    poke,
    close() {
      closed=true
      unsubscribe?.()
      clearTimeout(wake)
      clearInterval(timer)
    },
  }
}
