// 执行调度器：真正限制同时执行的并发数（配置 execution.concurrency / human_slots）
// 评审 P1：agent 执行是长时间任务，不许占着写队列的名额；并发闸单独放在这里，
// 写队列只管短时数据库写与背压。配置里的 concurrency 与 human_slots 在这里真正生效。
import { OrchError } from '../core/errors.ts'
import { type Logger, nullLogger } from '../infra/logger.ts'
import type { OrchestraConfig } from '../core/config.ts'

// 与 orchestra.config.json 的定值一致：并发 3、人工名额 1
export const DEFAULT_EXECUTION_CONCURRENCY = 3
export const DEFAULT_HUMAN_SLOTS = 1
// 排队上限：生产默认必须有界，不能让无限 Promise 把内存与停机时间拖垮（S2 第三十七轮 P1-01）。
export const DEFAULT_MAX_WAITING = 1000

/** This submission was rejected before joining the execution queue. */
export class ExecutionQueueFullError extends OrchError {
  constructor(maxWaiting: number, waiting: number) {
    super('SERVICE_UNAVAILABLE', '执行队列满了，先别排', { maxWaiting, waiting })
  }
}

export class ExecutionAlreadySubmittedError extends OrchError {
  constructor() { super('COMMAND_BUSY','此步骤已排队或正在执行，无需重复派发') }
}

export type ExecutionWorkflowScope = { runId: string; workflowId: string; nodeId: string; workspaceKey?:string }
type ResolveWorkflowLimits = (scope: ExecutionWorkflowScope) => { runLimit: number | null; nodeLimit: number | null }

export type ExecutionTaskOptions = {
  // 占人工名额：等人复核的任务同时最多 human_slots 个
  human?: boolean
  // 任务名：只进日志与排队信息，便于定位是谁在排
  label?: string
  nodeRunId?: string
  attempt?: number
  /** Only host-bound attempts claim a slot. Labels on generic callbacks are advisory. */
  queuedGeneration?: number
  workflowScope?: ExecutionWorkflowScope
}

export type ExecutionStats = {
  // 正在跑的任务数
  inFlight: number
  // 排队等名额的任务数
  waiting: number
  concurrency: number
  humanSlots: number
  // 正在跑且占着人工名额的任务数
  humanInFlight: number
  maxWaiting: number
  // Only scoped handles expose the real shared authority cap.
  authority?: { concurrency: number; maxWaiting: number; inFlight: number; waiting: number }
}

export type ExecutionScheduler = {
  // 排进调度器：名额空出来才开跑，任务抛错也照样释放名额
  run<T>(fn: () => Promise<T> | T, opts?: ExecutionTaskOptions): Promise<T>
  stats(): ExecutionStats
  isWaiting?(nodeRunId: string): boolean
  cancelWaiting?(nodeRunId: string, attempt: number): void
  configureWorkflowLimits?(resolve: ResolveWorkflowLimits): void
  readonly inFlight: number
  readonly waiting: number
  readonly concurrency: number
  readonly humanSlots: number
  // 关闭调度器：drain=true 等队列与在跑任务收完；drain=false 立即拒掉排队任务，在跑任务自然结束。
  // 两种模式都会停止接收新任务，重复调用返回同一个 Promise。
  close(opts?: { drain?: boolean }): Promise<void>
}

export type ExecutionCapacity = Pick<ExecutionStats, 'concurrency' | 'maxWaiting'>

export type ConfigurableExecutionScheduler = ExecutionScheduler & {
  setCapacity(capacity: ExecutionCapacity): void
  configureWorkflowLimits(resolve: ResolveWorkflowLimits): void
}

type Owner = {
  id: number
  accepting: boolean
  draining: boolean
  concurrency: number
  maxWaiting: number
  running: number
  humanRunning: number
  resolveLimits?: ResolveWorkflowLimits
  closePromise?: Promise<void>
  resolveClose?: () => void
}

type QueuedTask = {
  owner: Owner
  human: boolean
  label: string
  nodeRunId?: string
  attempt?: number
  claim?: string
  workflow?: { scope: ExecutionWorkflowScope; runKey: string; nodeKey: string }
  // 真正开跑的那一步
  invoke: () => Promise<unknown> | unknown
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

type SchedulerOptions = {
  concurrency: number
  humanSlots: number
  maxWaiting: number
  log: Logger
}

// 名额与上限都得是正经正数：配错就在装配期拒掉，不许带着 0 并发跑起来
function positive(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new OrchError('SCHEMA_VERSION_UNSUPPORTED', '执行调度的参数不合法', { field, value })
  }
  return value
}

class Scheduler {
  private concurrencyLimit: number
  private readonly humanSlotLimit: number
  private maxWaiting: number
  private readonly log: Logger
  private readonly activeClaims = new Set<string>()
  private readonly queue: QueuedTask[] = []
  private running = 0
  private humanRunning = 0
  private readonly runningByRun = new Map<string, number>()
  private readonly runningByWorkflowNode = new Map<string, number>()
  private readonly defaultOwner: Owner = {id:0,accepting:true,draining:false,concurrency:Infinity,maxWaiting:Infinity,running:0,humanRunning:0}
  private readonly owners = new Set<Owner>()
  private nextOwner = 1
  // 关闭状态：accepting=false 后新任务一律拒；draining=true 时队列继续跑完。
  private accepting = true
  private draining = false
  private closePromise: Promise<void> | null = null
  private resolveClose: (() => void) | null = null

  constructor(opts: SchedulerOptions) {
    this.concurrencyLimit = positive(opts.concurrency, 'concurrency')
    this.humanSlotLimit = positive(opts.humanSlots, 'human_slots')
    this.maxWaiting = positive(opts.maxWaiting, 'max_waiting')
    this.log = opts.log
  }

  get inFlight(): number {
    return this.running
  }

  get waiting(): number {
    return this.queue.length
  }

  get concurrency(): number {
    return this.concurrencyLimit
  }

  get humanSlots(): number {
    return this.humanSlotLimit
  }

  stats(): ExecutionStats {
    return {
      inFlight: this.running,
      waiting: this.queue.length,
      concurrency: this.concurrencyLimit,
      humanSlots: this.humanSlotLimit,
      humanInFlight: this.humanRunning,
      maxWaiting: this.maxWaiting,
    }
  }

  isWaiting(nodeRunId: string): boolean { return this.isWaitingFor(this.defaultOwner, nodeRunId) }
  cancelWaiting(nodeRunId: string, attempt: number): void { this.cancelFor(this.defaultOwner, nodeRunId, attempt) }
  private isWaitingFor(owner: Owner, nodeRunId: string): boolean {
    return this.queue.some(task => task.owner === owner && task.nodeRunId === nodeRunId)
  }
  private cancelFor(owner: Owner, nodeRunId: string, attempt: number): void {
    for (let index = this.queue.length - 1; index >= 0; index--) {
      const task = this.queue[index]!
      if (task.owner !== owner || task.nodeRunId !== nodeRunId || task.attempt !== attempt) continue
      this.queue.splice(index, 1)
      task.reject(new OrchError('STALE_GENERATION', '本次步骤尝试已取消排队'))
    }
    this.pump()
    this.settleClose()
  }
  private waitingFor(owner: Owner): number { return this.queue.reduce((n,t)=>n+Number(t.owner===owner),0) }
  /** A service owns only its handle. The authority owns the physical queue and shutdown. */
  openScope(): ConfigurableExecutionScheduler {
    if (!this.accepting) throw new OrchError('SERVICE_UNAVAILABLE','调度器已关闭')
    const owner: Owner = {id:this.nextOwner++,accepting:true,draining:false,concurrency:this.concurrencyLimit,
      maxWaiting:this.maxWaiting,running:0,humanRunning:0}
    this.owners.add(owner)
    const root=this
    return {
      run<T>(fn:()=>Promise<T>|T,opts?:ExecutionTaskOptions){return root.runFor(owner,fn,opts)},
      get inFlight(){return owner.running},get waiting(){return root.waitingFor(owner)},
      get concurrency(){return owner.concurrency},get humanSlots(){return root.humanSlotLimit},
      stats(){return {inFlight:owner.running,waiting:root.waitingFor(owner),concurrency:owner.concurrency,
        humanSlots:root.humanSlotLimit,humanInFlight:owner.humanRunning,maxWaiting:owner.maxWaiting,
        authority:{concurrency:root.concurrencyLimit,maxWaiting:root.maxWaiting,inFlight:root.running,waiting:root.queue.length}}},
      isWaiting(nodeRunId){return root.isWaitingFor(owner,nodeRunId)},
      cancelWaiting(nodeRunId,attempt){root.cancelFor(owner,nodeRunId,attempt)},
      configureWorkflowLimits(resolve){owner.resolveLimits=resolve;root.pump();root.settleClose()},
      setCapacity(capacity){
        const concurrency=positive(capacity.concurrency,'concurrency'),maxWaiting=positive(capacity.maxWaiting,'max_waiting')
        owner.concurrency=concurrency;owner.maxWaiting=maxWaiting;root.pump();root.settleClose()
      },
      close(opts={}){return root.closeOwner(owner,opts.drain!==false)},
    }
  }
  private closeOwner(owner: Owner, drain: boolean): Promise<void> {
    if(owner.closePromise)return owner.closePromise
    owner.accepting=false;owner.draining=drain
    owner.closePromise=new Promise<void>(resolve=>{owner.resolveClose=resolve})
    if(!drain)for(let i=this.queue.length-1;i>=0;i--){
      const t=this.queue[i]!
      if(t.owner!==owner)continue
      this.queue.splice(i,1);t.reject(new OrchError('SERVICE_UNAVAILABLE','来源调度已关闭，排队任务已取消'))
    }
    this.pump();this.settleClose()
    return owner.closePromise
  }

  setCapacity(capacity: ExecutionCapacity): void {
    const concurrency = positive(capacity.concurrency, 'concurrency')
    const maxWaiting = positive(capacity.maxWaiting, 'max_waiting')
    this.concurrencyLimit = concurrency
    this.maxWaiting = maxWaiting
    this.pump()
    this.settleClose()
  }

  configureWorkflowLimits(resolve: ResolveWorkflowLimits): void {
    this.defaultOwner.resolveLimits = resolve
    this.pump()
    this.settleClose()
  }

  run<T>(fn: () => Promise<T> | T, opts?: ExecutionTaskOptions): Promise<T> { return this.runFor(this.defaultOwner,fn,opts) }
  private runFor<T>(owner:Owner,fn:()=>Promise<T>|T,opts?:ExecutionTaskOptions):Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.accepting || !owner.accepting) {
        reject(new OrchError('SERVICE_UNAVAILABLE', '调度器已关闭，先别排', { label: opts?.label ?? '' }))
        return
      }
      const scope = opts?.workflowScope ? { ...opts.workflowScope } : undefined
      // The owner is the ledger boundary. A changed generation must first
      // release/cancel the old attempt, never run it alongside a replacement.
      const claim = scope && opts?.queuedGeneration !== undefined && opts.nodeRunId && opts.attempt !== undefined
        ? JSON.stringify([owner.id,opts.nodeRunId,opts.attempt]) : undefined
      if (claim && (this.activeClaims.has(claim) || this.queue.some(t => t.claim === claim))) {
        reject(new ExecutionAlreadySubmittedError())
        return
      }
      const task: QueuedTask = {
        claim,
        owner,
        human: opts?.human === true,
        label: opts?.label ?? '',
        nodeRunId: opts?.nodeRunId,
        attempt: opts?.attempt,
        workflow: scope && { scope, runKey:JSON.stringify([owner.id,scope.runId]), nodeKey: JSON.stringify([owner.id,scope.workspaceKey??null,scope.workflowId, scope.nodeId]) },
        invoke: fn,
        resolve: (value) => { resolve(value as T) },
        reject: (reason) => { reject(reason) },
      }
      const localWaiting=this.waitingFor(owner)
      if ((this.queue.length >= this.maxWaiting || localWaiting >= owner.maxWaiting) && !this.canStart(task)) {
        const globalFull=this.queue.length >= this.maxWaiting
        const waiting=globalFull?this.queue.length:localWaiting,maxWaiting=globalFull?this.maxWaiting:owner.maxWaiting
        this.log.warn('执行队列满了，拒掉这一件', { waiting, maxWaiting })
        reject(new ExecutionQueueFullError(maxWaiting, waiting))
        return
      }
      this.queue.push(task)
      this.log.info('执行任务入队', { label: task.label, waiting: this.queue.length, inFlight: this.running })
      this.pump()
    })
  }

  close(opts: { drain?: boolean } = {}): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.accepting = false
    this.draining = opts.drain !== false
    this.closePromise = new Promise<void>((resolve) => { this.resolveClose = resolve })
    if (!this.draining) {
      const pending = this.queue.splice(0)
      for (const task of pending) {
        this.log.warn('调度器关闭，取消排队任务', { label: task.label, waiting: pending.length })
        task.reject(new OrchError('SERVICE_UNAVAILABLE', '调度器已关闭，排队任务已取消', { label: task.label }))
      }
    } else {
      this.pump()
    }
    this.settleClose()
    return this.closePromise
  }

  // 只在所有该收的都收完时兑现关闭 Promise：drain 模式要等队列清空，紧急模式只等在跑任务结束。
  private settleClose(): void {
    for(const owner of this.owners){
      if(!owner.accepting&&owner.running===0&&(!owner.draining||this.waitingFor(owner)===0)){
        this.owners.delete(owner);owner.resolveClose?.();owner.resolveClose=undefined
      }
    }
    if (this.accepting || this.running > 0) return
    if (this.draining && this.queue.length > 0) return
    this.resolveClose?.()
    this.resolveClose = null
  }

  private canStart(task: QueuedTask): boolean {
    if (this.running >= this.concurrencyLimit || task.owner.running >= task.owner.concurrency || (task.human && this.humanRunning >= this.humanSlotLimit)) return false
    if (!task.workflow || !task.owner.resolveLimits) return true
    const { scope, runKey, nodeKey } = task.workflow
    const { runLimit, nodeLimit } = task.owner.resolveLimits(scope)
    return (runLimit === null || (this.runningByRun.get(runKey) ?? 0) < runLimit)
      && (nodeLimit === null || (this.runningByWorkflowNode.get(nodeKey) ?? 0) < nodeLimit)
  }

  private trackWorkflowTask(task: QueuedTask, delta: 1 | -1): void {
    if (task.claim) {
      if (delta === 1) this.activeClaims.add(task.claim)
      else this.activeClaims.delete(task.claim)
    }
    if (!task.workflow) return
    changeCount(this.runningByRun, task.workflow.runKey, delta)
    changeCount(this.runningByWorkflowNode, task.workflow.nodeKey, delta)
  }

  // Stable rotation: offer already waiting runs the next slot before the
  // remaining items of this batch. A blocked item never reserves capacity.
  private rotateBatch(runKey: string) {
    const later: QueuedTask[] = []
    let write = 0
    for (const task of this.queue) {
      if (task.claim && task.workflow?.runKey === runKey) later.push(task)
      else this.queue[write++] = task
    }
    for (const task of later) this.queue[write++] = task
  }

  private pump(): void {
    while (this.running < this.concurrencyLimit && this.queue.length > 0) {
      // A failed limit lookup is not permission to run without the limit. Reject
      // only that queued attempt; otherwise pump() can strand unrelated work and
      // even prevent the previous launch() from resolving its result.
      let idx = -1
      for (let i = 0; i < this.queue.length;) {
        const task = this.queue[i]!
        try {
          if (this.canStart(task)) { idx = i; break }
          i++
        } catch (error) {
          this.queue.splice(i, 1)
          task.reject(error)
        }
      }
      if (idx < 0) return
      const [task] = this.queue.splice(idx, 1)
      if (!task) return
      if (task.claim && task.workflow && this.queue.length > 1) this.rotateBatch(task.workflow.runKey)
      void this.launch(task)
    }
  }

  // 跑一件任务：名额在答复调用方之前就还回去
  // 这样调用方拿到结果时看到的计数已经是收干净的样子（成功与抛错都一样）
  private async launch(task: QueuedTask): Promise<void> {
    this.running += 1;task.owner.running+=1
    if (task.human) {this.humanRunning += 1;task.owner.humanRunning+=1}
    this.trackWorkflowTask(task, 1)
    this.log.info('执行任务开跑', { label: task.label, inFlight: this.running, waiting: this.queue.length })
    let value: unknown = undefined
    let failure: unknown = null
    let failed = false
    try {
      value = await task.invoke()
    } catch (err) {
      failed = true
      failure = err
    }
    this.running -= 1;task.owner.running-=1
    if (task.human) {this.humanRunning -= 1;task.owner.humanRunning-=1}
    this.trackWorkflowTask(task, -1)
    this.pump()
    this.settleClose()
    if (failed) task.reject(failure)
    else task.resolve(value)
  }
}

function changeCount(counts: Map<string, number>, key: string, delta: 1 | -1): void {
  const next = (counts.get(key) ?? 0) + delta
  if (next === 0) counts.delete(key)
  else counts.set(key, next)
}

export function createExecutionScheduler(opts: {
  concurrency?: number
  humanSlots?: number
  // 排队上限：超了直接拒（背压）。缺省为有界默认值，避免生产队列无界
  maxWaiting?: number
  log?: Logger
} = {}): ConfigurableExecutionScheduler {
  return new Scheduler({
    concurrency: opts.concurrency ?? DEFAULT_EXECUTION_CONCURRENCY,
    humanSlots: opts.humanSlots ?? DEFAULT_HUMAN_SLOTS,
    maxWaiting: opts.maxWaiting ?? DEFAULT_MAX_WAITING,
    log: opts.log ?? nullLogger,
  })
}

/** Profile-local physical queue; per-service handles cannot overwrite another
 * resolver, cancel its attempts or close the authority. This does not merge ledgers. */
export function createExecutionSchedulerPool(opts:{concurrency?:number;humanSlots?:number;maxWaiting?:number;log?:Logger}={}) {
  const scheduler=new Scheduler({concurrency:opts.concurrency??DEFAULT_EXECUTION_CONCURRENCY,
    humanSlots:opts.humanSlots??DEFAULT_HUMAN_SLOTS,maxWaiting:opts.maxWaiting??DEFAULT_MAX_WAITING,log:opts.log??nullLogger})
  return {openScope:()=>scheduler.openScope(),stats:()=>scheduler.stats(),close:(options?:{drain?:boolean})=>scheduler.close(options)}
}

// 配置提供宿主默认值；S6 可以在运行时覆盖并发和排队上限。
export function createExecutionSchedulerFromConfig(cfg: OrchestraConfig, log?: Logger): ConfigurableExecutionScheduler {
  return createExecutionScheduler({
    concurrency: cfg.execution.concurrency,
    humanSlots: cfg.execution.human_slots,
    maxWaiting: cfg.execution.max_waiting,
    log,
  })
}

// 没有装配调度器时的兜底也必须有界：默认并发 3、人工 1、排队 1000。
// 老装配不传 scheduler 时仍然受同一个上限约束，不能成为绕过并发闸的后门。
const fallbackScheduler = createExecutionScheduler()

export async function runThroughScheduler<T>(
  scheduler: ExecutionScheduler | undefined,
  fn: () => Promise<T> | T,
  opts?: ExecutionTaskOptions,
): Promise<T> {
  return await (scheduler ?? fallbackScheduler).run(fn, opts)
}
