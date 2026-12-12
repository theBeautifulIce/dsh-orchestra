// src/executor/agent-lifecycle.ts —— Agent 会话的生命周期：订阅、事件落账、工具回传、最终结构化输出。
// 自然语言输出不能直接改账本；这里只收集 Agent 的报告，状态变更仍走 submitReport()/applyReport()。
import { OrchError } from '../core/errors.ts'
import type { BridgeClient, BridgeEvent, BridgeEventBuffer, ResidentAttemptBinding } from './bridge.ts'
import { BridgeEventBuffer as BufferImpl } from './bridge.ts'
import { BridgeConsumer } from './bridge-consumer.ts'
import { BridgeLedger } from './bridge-ledger.ts'
import { EvidenceCollector, type ToolTraceEntry } from './evidence-collector.ts'
import type { Db } from '../infra/sqlite/driver.ts'
import type { ClockProvider } from '../core/clock.ts'
import type { ToolPolicy } from './session.ts'
import type { ToolRegistry, ReadOnlyToolRunner } from './tools.ts'
import type { ExecutorAgent } from './session.ts'
import { readModelUse, type ModelUse } from './model-routing.ts'

const DEFAULT_STOP_RPC_TIMEOUT_MS = 2_000
const OBSERVATION_POLL_MS = 100

export type AgentReportEnvelope = {
  report: unknown
  evidence: unknown | null
  bridgeSeq?: number
  modelUse?: AttemptModelUse
}

type AttemptModelUse = ModelUse & { model_ref: string }

export type AttemptSupervision = {
  binding: ResidentAttemptBinding
  mayUseTools(): boolean
  budget(rearmGeneration: number): number
  poll(finalReport?: BridgeEvent): boolean
  close?(): void
}

export type AgentLifecycleDeps = {
  db: Db
  secret: string
  client: BridgeClient
  registry: ToolRegistry
  runner: ReadOnlyToolRunner
  policy: ToolPolicy
  allowedTools: string[]
  nodeRunId: string
  attempt: number
  lease?: { lease_id: string; action_generation: number }
  agent: ExecutorAgent
  instruction: string
  timeoutMs: number
  supervision?: AttemptSupervision
  idleTimeoutMs: number
  // 收口 RPC 的单次上限：cancel/state/dispose 由宿主实现，编排层不能无限等。
  stopRpcTimeoutMs?: number
  onStopModelUse?: (usage: AttemptModelUse) => void
  nowAt: () => string
  clock?: ClockProvider
  spillDir: string
}

type ReportWaiter = {
  resolve: (value: AgentReportEnvelope) => void
  reject: (reason: unknown) => void
}

// 一个节点对应一个 Agent 会话：事件流只消费本 attempt，工具调用只走宿主执行器。
export class AgentLifecycle {
  private readonly ledger: BridgeLedger
  private readonly collector: EvidenceCollector
  private readonly buffer: BridgeEventBuffer
  private readonly consumer: BridgeConsumer
  private readonly deps: AgentLifecycleDeps
  private readonly controller = new AbortController()
  private readonly toolAuthority = new AbortController()
  private waiter: ReportWaiter | null = null
  private reportSeen = false
  private listening = false
  private monitored = false
  private running: Promise<void> | null = null
  private stopTask: Promise<void> | null = null

  constructor(deps: AgentLifecycleDeps) {
    this.deps = deps
    const key = { nodeRunId: deps.nodeRunId, attempt: deps.attempt, executorAgentId: deps.agent.agentId }
    this.ledger = new BridgeLedger(deps.db, deps.secret, key)
    this.collector = new EvidenceCollector({
      db: deps.db,
      secret: deps.secret,
      registry: deps.registry,
      runner: deps.runner,
      policy: deps.policy,
      allowedTools: deps.allowedTools,
      nodeRunId: deps.nodeRunId,
      attempt: deps.attempt,
      executorAgentId: deps.agent.agentId,
      lease: deps.lease,
      nowAt: deps.nowAt,
      clock: deps.clock,
      signal: deps.supervision ? this.toolAuthority.signal : undefined,
    })
    const cursor = this.ledger.handled()
    this.buffer = new BufferImpl({
      agentId: deps.agent.agentId,
      attempt: deps.attempt,
      nodeRunId: deps.nodeRunId,
      spillDir: deps.spillDir,
      limitBytes: 4 * 1024 * 1024,
      highWaterBytes: 2 * 1024 * 1024,
    }, {
      lastPersistedAckSeq: cursor,
      lookupPersisted: (seq) => this.ledger.lookup(seq),
    })
    this.consumer = new BridgeConsumer(deps.client, this.buffer, this.ledger, (ev) => this.onEvent(ev))
  }

  get trace(): ToolTraceEntry[] {
    return this.collector.traceEntries
  }

  get lastEvidence(): unknown | null {
    return this.collector.lastEvidence
  }

  get agentId(): string {
    return this.deps.agent.agentId
  }

  get cursor(): number {
    return this.ledger.handled()
  }

  get lastSeq(): number {
    return this.buffer.lastSeq
  }

  get hasMonitor(): boolean {
    return this.monitored
  }

  // 启动事件流并发出任务；只有收到结构化 report 才收口，自然语言文本不触发完成。
  async run(signal: AbortSignal): Promise<AgentReportEnvelope> {
    const expire = (): void => {
      this.controller.abort(new OrchError('OPERATION_TIMEOUT', 'Agent 生命周期超过节点动作上限', {
        nodeRunId: this.deps.nodeRunId, attempt: this.deps.attempt, timeoutMs: this.deps.timeoutMs,
      }))
    }
    const closeToolAuthority = (): void => {
      this.toolAuthority.abort(new OrchError('STALE_GENERATION', '执行授权已结束，继续观察原尝试'))
    }
    const timeout = setTimeout(() => {
      if (!this.monitored) expire()
      // A resident attempt is polled against its current review window.
      // Non-resident subscription and send still have the original hard bound.
    }, this.deps.timeoutMs)
    const onAbort = (): void => { this.toolAuthority.abort(signal.reason); this.controller.abort(signal.reason) }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    // 中止竞速必须从 subscribe 之前就存在：订阅或发送挂住时，动作超时同样要能打穿。
    const aborted = new Promise<never>((_, reject) => {
      const onStop = (): void => { reject(this.abortReason()) }
      if (this.controller.signal.aborted) onStop()
      else this.controller.signal.addEventListener('abort', onStop, { once: true })
    })
    // 若超时先发生、后续才走到 race，这个拒绝仍然必须被视为已处理，不能让进程因 unhandledRejection 退出。
    void aborted.catch(() => {})
    const guarded = <T>(task: Promise<T>): Promise<T> => Promise.race([task, aborted])
    let removeMonitor: (() => void) | undefined
    let pollTimer: ReturnType<typeof setInterval> | undefined
    try {
      const fromSeq = this.ledger.handled()
      const subscribed = await guarded(this.deps.client.subscribe({
        executorAgentId: this.agentId, attempt: this.deps.attempt, fromSeq,
      }))
      if (!subscribed.subscribed) {
        throw new OrchError('BRIDGE_NOT_SUBSCRIBED', 'Agent 订阅未确认，不能开始执行', { agentId: this.agentId })
      }
      const supervision = this.deps.supervision
      if (supervision) {
        removeMonitor = this.deps.client.installAttemptMonitor({
          binding: supervision.binding,
          budget: (rearmGeneration) => this.listening && !this.controller.signal.aborted && !this.reportSeen
            ? supervision.budget(rearmGeneration) : 0,
          actionTimeoutMs: this.deps.timeoutMs,
        }, () => this.canUseTools(), this.toolAuthority.signal)
        if (removeMonitor) {
          this.monitored = true
          pollTimer = setInterval(() => {
            try {
              if (!this.canUseTools()) closeToolAuthority()
              if (!this.reportSeen && !supervision.poll()) expire()
            } catch (error) {
              this.toolAuthority.abort(error)
              this.controller.abort(error)
            }
          }, OBSERVATION_POLL_MS)
        }
      }
      const report = new Promise<AgentReportEnvelope>((resolve, reject) => {
        this.waiter = { resolve, reject }
      })
      // consume 可能在 send 还没返回时就拒绝 report；此刻还没有 await 挂 handler。
      // 先挂一个空白 catch，避免这段窗口变成 unhandledRejection；真正的错误仍由后面的
      // guarded(report) 抛出，不吞结果。
      void report.catch(() => {})
      this.running = this.consume(this.controller.signal).catch((err) => {
        if (!this.reportSeen) this.waiter?.reject(err)
      })
      await guarded(this.deps.client.send({
        executorAgentId: this.agentId,
        attempt: this.deps.attempt,
        instruction: this.deps.instruction,
        attemptId: this.deps.nodeRunId + ':' + String(this.deps.attempt),
      }))
      return await guarded(report)
    } catch (err) {
      if (this.controller.signal.aborted && this.controller.signal.reason instanceof OrchError) {
        throw this.controller.signal.reason
      }
      throw err
    } finally {
      clearTimeout(timeout)
      this.deps.supervision?.close?.()
      if (pollTimer) clearInterval(pollTimer)
      this.toolAuthority.abort()
      removeMonitor?.()
      signal.removeEventListener('abort', onAbort)
    }
  }

  // 断线重连：每次都从账本已确认位重新 listen，宿主按 fromSeq 重放；已落账事件由 buffer 幂等去重。
  // 重试有界，连续失败就把错误交给 run()，节点按失败收口，不无限挂住。
  private async consume(signal: AbortSignal): Promise<void> {
    let lastError: unknown = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal.aborted) return
      const fromSeq = this.ledger.handled()
      try {
        const stream = this.deps.client.listen(
          { executorAgentId: this.agentId, attempt: this.deps.attempt, fromSeq },
          signal,
        )
        this.listening = true
        try { await this.consumer.run(stream, signal) }
        finally { this.listening = false }
        if (signal.aborted) return
        lastError = new OrchError('SERVICE_UNAVAILABLE', '桥事件流提前结束，等待重连', { fromSeq })
      } catch (err) {
        if (signal.aborted) return
        // 只有“流断了/宿主暂不可用”才重连；工具越权、协议冲突、证据缺失是确定性失败，
        // 重放同一条事件只会把错误拖成 BRIDGE_SEQ_CONFLICT。
        if (!(err instanceof OrchError) || err.code !== 'SERVICE_UNAVAILABLE') throw err
        lastError = err
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw lastError ?? new OrchError('SERVICE_UNAVAILABLE', '桥事件流重连次数用尽', {})
  }

  // 让消费器把收到的最后一条追平到持久确认位；追不平就按未完成处理。
  async flush(timeoutMs: number): Promise<boolean> {
    return this.consumer.waitPersisted(this.buffer.lastSeq, timeoutMs)
  }

  // 同一次生命周期只执行一轮停止：第一次失败后 finally 再调不能重发取消/释放，
  // 否则会把一次可确认的失败变成两次副作用。
  stop(): Promise<void> {
    this.stopTask ??= this.stopInternal()
    return this.stopTask
  }

  private abortReason(): OrchError {
    const reason = this.controller.signal.reason
    if (reason instanceof OrchError) return reason
    return new OrchError('SERVICE_UNAVAILABLE', 'Agent 生命周期被中止', {
      nodeRunId: this.deps.nodeRunId, attempt: this.deps.attempt,
    })
  }

  // 单次收口 RPC 必须有上限；宿主 cancel/state/dispose 挂住时不能把执行槽一起拖死。
  private async bounded<T>(task: Promise<T>, method: string): Promise<T> {
    const timeoutMs = this.deps.stopRpcTimeoutMs ?? DEFAULT_STOP_RPC_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OrchError('OPERATION_TIMEOUT', `Agent 停止确认超时：${method}`, {
        nodeRunId: this.deps.nodeRunId, attempt: this.deps.attempt, method, timeoutMs,
      })), timeoutMs)
      timer.unref?.()
    })
    try {
      return await Promise.race([task, expired])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // 先 abort 监听并取消会话，再等消费任务退出。
  // 顺序不能反：工具执行中的 run() 会卡在 onEvent 的宿主工具上，若先 await running，
  // cancel 永远发不出去，B07 的真实进程取消会死锁。
  private async stopInternal(): Promise<void> {
    this.toolAuthority.abort()
    this.controller.abort(new OrchError('SERVICE_UNAVAILABLE', '节点收口，停止监听', {}))
    try {
      await this.bounded(this.deps.client.cancel({ executorAgentId: this.agentId, attempt: this.deps.attempt }), 'cancel')
    } catch {
      // 取消失败不掩盖真正的失败原因；下面仍要复核状态
    }
    if (this.running) {
      // 工具可能不响应 abort；消费任务只做有界等待，真正的停止结论仍看 whenIdle+state。
      await this.bounded(this.running.catch(() => undefined), 'running').catch(() => undefined)
      this.running = null
    }
    let idle: { idle: boolean; timedOut: boolean } | null = null
    try {
      idle = await this.bounded(
        this.deps.client.whenIdle({ executorAgentId: this.agentId, timeoutMs: this.deps.idleTimeoutMs }),
        'whenIdle',
      )
    } catch {
      idle = null
    }
    let state: { state: string; toolCallSeq: number; hasToolCall: boolean } | null = null
    try {
      state = await this.bounded(this.deps.client.state({ executorAgentId: this.agentId }), 'state')
    } catch {
      state = null
    }
    if (this.deps.onStopModelUse) {
      try {
        const use = this.deps.client.snapshotAttemptModelUse({ executorAgentId: this.agentId, attempt: this.deps.attempt })
        if (use !== undefined) this.deps.onStopModelUse(decodeModelUse(use))
      } catch {
        // Optional billing metadata cannot change the execution or stop outcome.
      }
    }
    // 两个条件都要成立：whenIdle 只说明“当前没在跑”，state 才说明会话确实落到可释放的终态；
    // idle:true + state:running 这种矛盾回包不能直接 dispose。
    const idleOk = idle?.idle === true
    const stateOk = state?.state === 'idle' || state?.state === 'unloaded' || state?.state === 'deleted'
    if (!idleOk || !stateOk) {
      throw new OrchError('LEASE_EXPIRED', 'Agent 未确认停止，不能推断副作用不存在', {
        agentId: this.agentId, idle, state,
      })
    }
    // 服务端确认位没追平桥事件位时，dispose 会拒绝；这是有意的，不能提前放掉宿主。
    await this.bounded(this.deps.client.dispose({
      executorAgentId: this.agentId,
      serviceAckSeq: this.ledger.handled(),
      bridgeLastSeq: this.buffer.lastSeq,
    }), 'dispose')
    this.buffer.cleanupSpill()
  }

  private async onEvent(ev: BridgeEvent): Promise<void> {
    const payload = ev.payload as Record<string, unknown> | null
    if (ev.type === 'tool.call') {
      if (!this.canUseTools()) return
      let result: Awaited<ReturnType<EvidenceCollector['collect']>>
      try { result = await this.collector.collect(payload) }
      catch (error) {
        if (this.monitored && !this.canUseTools()) return
        throw error
      }
      if (!this.canUseTools()) return
      await this.deps.client.toolResult({
        executorAgentId: this.agentId,
        attempt: this.deps.attempt,
        callId: result.callId,
        result: { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
          ...(result.trace ? { evidenceId: result.trace.executionId } : {}) },
      })
      return
    }
    if (!this.reportSeen && isReportEnvelope(payload)) {
      if (this.monitored && !this.deps.supervision!.poll(ev)) {
        throw new OrchError('OPERATION_TIMEOUT', '回报到达时本次执行的观察窗口已结束')
      }
      const raw = (payload as Record<string, unknown>).model_use
      const modelUse = raw === undefined ? undefined : decodeModelUse(raw)
      this.reportSeen = true
      const report = payload.report
      // 不能在这里 await flush：本条事件的 ACK 要等 onEvent 返回后由消费器推进，
      // 在 onEvent 里等确认位会自我等待到超时。交给后台追平，run() 仍等确认后再收口。
      void this.flush(5_000).then((persisted) => {
        if (persisted) this.waiter?.resolve({ report, evidence: this.collector.lastEvidence, modelUse,
          ...(this.monitored ? { bridgeSeq: ev.seq } : {}) })
        else this.waiter?.reject(new OrchError('SERVICE_UNAVAILABLE', 'Agent 报告未落账，不能收口', {
          lastSeq: this.buffer.lastSeq, cursor: this.ledger.handled(),
        }))
      }, (err: unknown) => { this.waiter?.reject(err) })
    }
  }

  private canUseTools(): boolean {
    return !this.toolAuthority.signal.aborted && (!this.monitored || this.deps.supervision!.mayUseTools())
  }
}

function decodeModelUse(raw: unknown): AttemptModelUse {
  const usage = readModelUse(raw)
  const modelRef = (raw as { model_ref?: unknown } | null)?.model_ref
  if (!usage || typeof modelRef !== 'string') throw new OrchError('PROTOCOL_VERSION_MISMATCH', '宿主的模型请求回执格式不合法')
  return { ...usage, model_ref: modelRef }
}

function isReportEnvelope(payload: Record<string, unknown> | null): payload is { report: unknown } {
  if (!payload || typeof payload !== 'object') return false
  if (payload.kind !== 'report') return false
  const report = payload.report
  return report !== null && typeof report === 'object' && !Array.isArray(report)
}
