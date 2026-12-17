import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import { ORCHESTRA_MESSAGE_SOURCE } from '../core/dsh-message-source.ts'
import { OrchError } from '../core/errors.ts'
import type { ModelCatalogProfile, ModelProfile } from './model-routing.ts'

export type DshExecutionModel = ModelProfile & { provider: string; model: string }
export type DshAgent = AgentHandle['agent']
type NamedModel = Pick<DshExecutionModel, 'provider' | 'model'>
export type PinnedModel = NamedModel & { reasoningEffort?: string | null }
export type CatalogRoute = ModelCatalogProfile & NamedModel
const MAX_REPORT_BYTES = 256 * 1024

export function waitForCatalog<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function sameRoute(selection: NamedModel | undefined, expected: NamedModel) {
  return selection?.provider === expected.provider && selection.model === expected.model
}

export function sameSelection(selection: (NamedModel & { reasoningEffort?: string }) | undefined, route: PinnedModel) {
  return sameRoute(selection, route) && selection?.reasoningEffort === (route.reasoningEffort ?? undefined)
}

function dshSelection(route: PinnedModel): Parameters<DshAgent['model']['select']>[0] {
  const { provider, model, reasoningEffort } = route
  type Effort = NonNullable<Parameters<DshAgent['model']['select']>[0]['reasoningEffort']>
  return { provider, model, ...(reasoningEffort == null ? {} : { reasoningEffort: reasoningEffort as Effort }) }
}

export function pinRoute(context: Context, agent: DshAgent, route: PinnedModel, toolFree = true) {
  if (toolFree) context.tools.restrict({ allow: [] })
  agent.model.select(dshSelection(route))
  context.on('agent/pre-step', async (step, next) => {
    if (step.agent === agent && !sameSelection(step.modelSelection, route)) {
      throw new OrchError('PROTOCOL_VERSION_MISMATCH', 'DSH 会话的模型或思考深度变更超出派发授权')
    }
    return next()
  })
}

export function childOptions(parent: DshAgent, route: PinnedModel, setup: CreateAgentOptions['setup'], maxTokens?: number) {
  const cwd = parent.session.header.cwd!
  const options: CreateAgentOptions & { parentAgent: DshAgent } = {
    sessionId: randomUUID() as CreateAgentOptions['sessionId'], parentAgent: parent,
    meta: { cwd, parentSession: parent.session.id, isSeeded: false, origin: 'subagent',
      delegationDepth: (parent.session.header.delegationDepth ?? 0) + 1 },
    agentOptions: { ...dshSelection(route), maxTokens },
    setup,
  }
  return options
}

export function requireLiveParent(context: Context, parent: DshAgent | undefined): asserts parent is DshAgent {
  const depth = (parent?.session.header.delegationDepth ?? 0) + 1
  if (!parent?.session.header.cwd || !Number.isSafeInteger(depth) || depth > 4
    || context.agents.get(parent.session.id) !== parent) throw new OrchError('FORBIDDEN', '主脑会话未在线或子智能体深度超出范围')
}

export async function requireAvailableModel(context: Context, route: PinnedModel) {
  const available = await context.llm.listModels(route.provider)
  if (!available.some((item) => item.id === route.model)) {
    throw new OrchError('FORBIDDEN', 'DSH 模型目录不包含指定模型')
  }
  if (typeof route.reasoningEffort === 'string') {
    const resolved = await context.llm.resolveModelInfo(route.provider, route.model)
    if (!resolved.reasoning?.efforts.some(({ id }) => id === route.reasoningEffort)) {
      throw new OrchError('FORBIDDEN', 'DSH 模型目录已不提供所选思考深度，请重新读取模型分配')
    }
  }
}

export function observedModel(events: ReturnType<DshAgent['session']['snapshotEvents']>, route: PinnedModel) {
  const requests = events.flatMap((event) => event.type === 'request/header' ? [event.data.header.config] : [])
  if (!requests.length || requests.some((request) => !sameRoute(request, route)
    || (typeof route.reasoningEffort === 'string' && request.reasoningEffort !== route.reasoningEffort))) {
    throw new OrchError('PROTOCOL_VERSION_MISMATCH', 'DSH 未发出与派发模型和思考设置一致的请求')
  }
  return requests
}

type DshEvents = ReturnType<DshAgent['session']['snapshotEvents']>

export type ModelObservation={sessionId:string;nodeRunId:string;attempt:number;provider:string;model:string;reasoning_effort?:string|null}

/** A final report and a confirmed stop can observe the same session headers.
 * Report each verified request once, including attempts displaced before their final turn. */
export function modelUseObserver(emit?: (use:ModelObservation)=>void) {
  const last=new WeakMap<object,number>()
  return (step:{nodeRunId:string;attempt:number;route:PinnedModel},sessionId:string,events:DshEvents)=>{
    const requests=observedModel(events,step.route)
    if(emit)for(const event of events){
      if(event.type!=='request/header'||event.seq<=(last.get(step)??-1))continue
      const request=event.data.header.config
      last.set(step,event.seq)
      emit({sessionId,nodeRunId:step.nodeRunId,attempt:step.attempt,provider:request.provider,model:request.model,
        ...(request.reasoningEffort===undefined?{}:{reasoning_effort:request.reasoningEffort})})
    }
    return requests
  }
}

export function readJsonOutput(events: DshEvents, planning = false): unknown {
  const reason = events.findLast((event) => event.type === 'turn/end')?.data.reason
  if (reason?.kind !== 'completed') {
    if (planning && (reason?.kind === 'blocked' || (reason?.kind === 'error' && [401, 403].includes(reason.error.status ?? 0)))) {
      throw new OrchError('FORBIDDEN', 'DSH 或模型服务拒绝了当前规划请求', { planning_issue: 'access' })
    }
    if (planning && reason?.kind === 'max-tokens') throw new OrchError('PAYLOAD_SCHEMA_INVALID', '主脑输出达到上限，未返回完整规划', { planning_issue: 'length' })
    if (reason?.kind === 'error') {
      const { status, code } = reason.error
      if (status === 402 || code === 'QUOTA' || code === 'ACCOUNT_QUOTA') {
        if (!planning) throw new OrchError('SERVICE_UNAVAILABLE', '当前执行模型的账户额度不足', { reason: 'execution_model_quota' })
        throw new OrchError('SERVICE_UNAVAILABLE', '当前规划模型服务额度不足，请补充额度或切换模型后重新发送任务', { planning_issue: 'quota' })
      }
      if (planning) throw new OrchError('SERVICE_UNAVAILABLE', '模型服务未能完成规划，请检查连接或模型状态', { planning_issue: 'connection' })
    }
    throw new OrchError('SERVICE_UNAVAILABLE', 'DSH 子智能体的运行未正常结束')
  }
  const raw = assistantText(events)
  if (Buffer.byteLength(raw, 'utf8') > MAX_REPORT_BYTES) throw new OrchError('RANGE_TOO_LARGE', 'DSH 子智能体报告超出长度限制')
  try { return JSON.parse(raw.replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1')) }
  catch { throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'DSH 子智能体没有返回有效 JSON', planning ? { planning_issue: 'format' } : { reason: 'execution_report_invalid' }) }
}

export function assistantText(events: DshEvents) {
  const output = events.findLast((event) => event.type === 'assistant/message')
  return output?.data.message.content.flatMap((block) => block.type === 'text' ? [block.text] : []).join('').trim() ?? ''
}

export function prompt(agent: DshAgent, text: string) {
  type Message = Parameters<DshAgent['followup']>[0]
  agent.followup({ id: randomUUID(), role: 'user',
    source: { kind: ORCHESTRA_MESSAGE_SOURCE }, content: [{ type: 'text', text }] } as unknown as Message)
}
