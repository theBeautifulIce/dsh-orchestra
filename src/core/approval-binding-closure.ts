import type { ConstraintBinding, RequirementsContract } from './task-requirements.ts'

/** Fixed ordinary dependencies only. Conditional/unknown control flow is not
 * proof, even if a textual plan claims that it is protected. */
export type ApprovalBindingNode = { id: string; type: string; dependsOn: readonly string[]; conditionalFanout?: boolean; approvalPrompt?: string }

function ordinaryAncestors(nodes: ReadonlyMap<string, ApprovalBindingNode>, start: string): Set<string> | undefined {
  const visited = new Set<string>(), active = new Set<string>()
  function visit(id: string): boolean {
    if (active.has(id)) return false
    if (visited.has(id)) return true
    const node = nodes.get(id)
    if (!node || node.conditionalFanout || !['agent', 'approval', 'wait', 'policy', 'tool'].includes(node.type)) return false
    active.add(id)
    for (const parent of node.dependsOn) if (!visit(parent)) return false
    active.delete(id); visited.add(id)
    return true
  }
  if (!visit(start)) return
  visited.delete(start)
  return visited
}

/** Compile NEW source-bound proposals only, before immutable hashing. Extend
 * an explicit, valid named gate binding to omitted downstream execution steps
 * ONLY when every execution remains provably protected and each omitted step
 * descends from an explicitly selected execution. Never infer a gate, repair
 * an invalid seed, add independent siblings, alter topology, or mutate an old
 * plan/receipt. The existing strict quality and dispatch checks still apply. */
export function completeApprovalBindings(contract: Pick<RequirementsContract, 'constraints'>,
  bindings: readonly ConstraintBinding[] | undefined, workflow: readonly ApprovalBindingNode[]): ConstraintBinding[] | undefined {
  if (!bindings) return
  const nodes = new Map(workflow.map(n => [n.id, n]))
  const unchanged = () => [...bindings]
  if (nodes.size !== workflow.length || new Set(bindings.map(b => b.constraint_id)).size !== bindings.length) return unchanged()
  const constraints = new Map(contract.constraints.map(c => [c.id, c]))
  if (constraints.size !== contract.constraints.length) return unchanged()
  const executions = workflow.filter(n => ['agent', 'tool', 'subworkflow'].includes(n.type))
  const executionIds = new Set(executions.map(n => n.id))
  // A subworkflow has no proven internal approval scope in the current contract.
  if (executions.some(n => n.type === 'subworkflow')) return unchanged()
  const ancestors = new Map(executions.map(n => [n.id, ordinaryAncestors(nodes, n.id)]))
  return bindings.map(binding => {
    const constraint = constraints.get(binding.constraint_id), gate = nodes.get(binding.approval_node_id)
    const seeds = new Set(binding.protected_node_ids)
    if (constraint?.kind !== 'approval_before' || constraint.scope !== 'steps' || constraint.reviewer.kind !== 'operator'
      || !constraint.gate_name || gate?.type !== 'approval' || gate.approvalPrompt !== constraint.gate_name
      || !seeds.size || seeds.size !== binding.protected_node_ids.length || [...seeds].some(id => !executionIds.has(id))) return binding
    if (executions.some(n => !ancestors.get(n.id)?.has(gate.id))) return binding
    const missing = executions.filter(n => !seeds.has(n.id))
    if (missing.some(n => ![...seeds].some(seed => ancestors.get(n.id)?.has(seed)))) return binding
    if (!missing.length) return binding
    return { ...binding, protected_node_ids: [...binding.protected_node_ids, ...missing.map(n => n.id)] }
  })
}

/** Bind display labels of a NEW, unpublished generated workflow. The caller
 * supplies its validated runtime projection (without the trigger). A label
 * is not a grant: each operator gate must already protect every executable
 * step under the same ordinary dependency proof as completeApprovalBindings.
 * Match exact names first; only a uniquely remaining pair is determined by
 * elimination. Never choose between two ambiguous gates, invent a gate, or
 * edit any published workflow. Keep all other strict approval checks. */
export function generatedApprovalLabels(contract: Pick<RequirementsContract, 'constraints'> | undefined,
  workflow: readonly ApprovalBindingNode[]): ReadonlyMap<string, string> {
  const none = () => new Map<string, string>()
  if (!contract || new Set(contract.constraints.map(c => c.id)).size !== contract.constraints.length) return none()
  const requests = contract.constraints.flatMap(c => c.kind === 'approval_before' && c.scope === 'steps' ? [c] : [])
  const names = new Set<string>()
  for (const request of requests) {
    if (request.reviewer.kind !== 'operator' || !request.gate_name || request.gate_name.length > 80
      || names.has(request.gate_name)) return none()
    names.add(request.gate_name)
  }
  const nodes = new Map(workflow.map(n => [n.id, n]))
  const gates = workflow.filter(n => n.type === 'approval')
  const executions = workflow.filter(n => n.type === 'agent' || n.type === 'tool')
  if (!names.size || gates.length !== names.size || !executions.length || nodes.size !== workflow.length
    || workflow.some(n => n.conditionalFanout || !['agent', 'tool', 'approval', 'wait', 'policy'].includes(n.type))) return none()
  // Prove every predecessor chain, including gates not on the model's selected
  // execution path. A dangling edge or cycle is not evidence of coverage.
  if (workflow.some(n => !ordinaryAncestors(nodes, n.id))) return none()
  if (executions.some(n => gates.some(g => !ordinaryAncestors(nodes, n.id)?.has(g.id)))) return none()
  const labels = new Map<string, string>(), remainingNames = new Set(names)
  for (const name of names) {
    const exact = gates.filter(g => g.approvalPrompt === name)
    if (exact.length > 1) return none()
    if (exact.length === 1) { labels.set(exact[0]!.id, name); remainingNames.delete(name) }
  }
  if (remainingNames.size > 1) return none()
  if (remainingNames.size === 1) {
    const unmatched = gates.filter(g => !labels.has(g.id))
    if (unmatched.length !== 1) return none()
    labels.set(unmatched[0]!.id, [...remainingNames][0]!)
  }
  return labels
}
