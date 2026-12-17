/** These choices add Orchestra policy. Host guards and task constraints still apply. */
export const EXECUTION_PERMISSION_MODES = ['full', 'inherit', 'brain', 'user'] as const
export type ExecutionPermissionMode = (typeof EXECUTION_PERMISSION_MODES)[number]
export type ExecutionPermissionView = { mode: ExecutionPermissionMode; revision: number }
export const DEFAULT_EXECUTION_PERMISSION_MODE: ExecutionPermissionMode = 'full'

/** One native review policy. A model verdict is not an effect classification or
 * an independent grant. The caller has already enforced node and host policy. */
export type NativeToolEffect = 'read' | 'workspace_write' | 'external_write' | 'unknown'
export type NativeReviewVerdict = { decision: 'allow' | 'deny' | 'ask_user'; effect: NativeToolEffect; reason: string }
export type NativeReviewDecision = { decision: 'allow' | 'deny' | 'ask'; reason_code: 'brain_read_confirmed' | 'brain_denied' | 'brain_review_uncertain' }
export function decideNativeReview(effect: NativeToolEffect, verdict: NativeReviewVerdict): NativeReviewDecision {
  if (verdict.decision === 'deny') return {decision:'deny',reason_code:'brain_denied'}
  if (verdict.decision === 'allow' && effect === 'read' && verdict.effect === 'read')
    return {decision:'allow',reason_code:'brain_read_confirmed'}
  return {decision:'ask',reason_code:'brain_review_uncertain'}
}
export const NATIVE_REVIEW_TIMEOUT_MS = 30_000
export const TOOL_SCOPE_EVENT = 'executor.tool_scope' as const
export type ToolScopeReceipt = {
  node_run_id:string; attempt:number; action_generation:number; executor_session_id:string; mode:ExecutionPermissionMode;
  tools:string[]; tool_count:number; fixed_tools:string[]; denied:string[]
}
export const NATIVE_REVIEW_EVENT = 'approval.native_review' as const
export type NativeReviewReceipt = {
  node_run_id: string; attempt: number; action_generation: number; executor_session_id: string;
  call_id: string; tool: string; arguments_hash: string; policy_hash: string;
  declared_effect: NativeToolEffect; decision: 'allow' | 'deny' | 'ask';
  actor: 'brain' | 'host' | 'policy'; reason_code: NativeReviewDecision['reason_code'] | 'host_requires_human' | 'host_denied' | 'opaque_code_human' | 'user_mode_human' | 'brain_unavailable' | 'brain_review_timeout';
  model?: { provider: string; model: string; reasoning_effort: string | null; completed: boolean; meter?: import('./brain-usage.ts').BrainMeasurement };
  model_reason_hash?: string;
}
export type RoleHumanReceipt = Pick<NativeReviewReceipt,'node_run_id'|'attempt'|'action_generation'|'executor_session_id'|'call_id'|'tool'|'arguments_hash'|'policy_hash'> & {
  source_session_id: string; decision:'allow'|'deny'
}
export const NATIVE_REVIEW_REASON_LABELS: Record<NativeReviewReceipt['reason_code'],string> = {
  brain_read_confirmed:'主脑确认调用与任务相关，且通过现行只读能力检查',
  brain_denied:'主脑拒绝本次调用', brain_review_uncertain:'主脑无法确认本次调用的范围或效果，需要人工核对',
  host_requires_human:'宿主要求人工批准，主脑不得代批', host_denied:'宿主拒绝本次调用',
  user_mode_human:'本次工具调用需要来源会话操作者批准',
  opaque_code_human:'通用代码执行的效果不可由主脑证明，需要人工核对', brain_unavailable:'主脑审核未获得可用裁决，需要人工核对',
  brain_review_timeout:'主脑审核超过本次时限，需要人工核对',
}
