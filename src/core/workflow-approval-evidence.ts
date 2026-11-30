/** Read-only projection. An absent list on a legacy workflow approval is
 * not evidence missing: dispatcher required no extra material for that gate.
 * Never use this helper to authorize, resolve or attest an approval. */
export function decisionRequiredEvidence(payload: Record<string, unknown>, boundWorkflowApproval: boolean): string[] | null {
  if (Object.hasOwn(payload, 'required_evidence')) {
    const list = payload.required_evidence
    return Array.isArray(list) && list.every(item => typeof item === 'string' && item.trim().length > 0)
      ? list.slice(0, 12) : null
  }
  return boundWorkflowApproval && payload.node_type === 'approval' && payload.on_timeout === 'fail'
    && typeof payload.target_summary === 'string' && payload.target_summary.trim().length > 0 ? [] : null
}
