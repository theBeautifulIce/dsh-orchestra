// Shared immutable limit for validation, runtime dispatch and directory access.
export const SUBWORKFLOW_MAX_DEPTH = 2

/** Unconditional dependency fanout is distinct from branch routing and parallel
 * completion policies. Approval releases successors only after the original
 * bound human decision completes; graph edges do not grant permissions. */
export function workflowAllowsMultipleSuccessors(type: string): boolean {
  return type === 'trigger' || type === 'agent' || type === 'approval' || type === 'branch' || type === 'parallel'
}
