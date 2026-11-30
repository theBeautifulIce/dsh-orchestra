export type StopDecisionSummary = { cancelled: number; pending: number }

/** These are ledger facts for the selected run only, not process exit evidence. */
export function stopDecisionText(summary: StopDecisionSummary | null | undefined): string {
  if (!summary) return '尚未核验所选运行的审批决定状态，请查看实际记录；不要据此认为审批仍待处理。'
  return [summary.cancelled ? `所选运行有 ${summary.cancelled} 项人工决定因取消而关闭，不再等待这些决定；取消不等于批准或拒绝。` : '',
    summary.pending ? `所选运行仍有 ${summary.pending} 项人工决定待处理。` : '所选运行当前没有待处理的人工决定。'].filter(Boolean).join('')
}
