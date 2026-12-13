/** A hint to the planner, never a binding or a grant. Use only directory fields already
 * visible to the model. Never include secret instructions or the user's raw operands. */
type Role = { role_id: string; name: string; brief: string; tags: readonly string[] }
type Step = { id: string; type: string; title?: string; description?: string }
type Workflow = { workflowId: string; version: string; nodes: Step[] }

function words(value: string) {
  const normalized = value.normalize('NFKC').toLowerCase().replace(/([a-z])\s+(?=站)/gu, '$1')
  const terms = new Set<string>()
  for (const [chunk] of normalized.matchAll(/[a-z][a-z0-9]*(?:站)?|[\p{Script=Han}]+/gu)) {
    if (/^[a-z]/u.test(chunk)) {
      if (chunk.length > 1) terms.add(chunk)
    } else for (let i = 0; i + 1 < chunk.length; i++) terms.add(chunk.slice(i, i + 2))
  }
  return terms
}

export function roleFitHints<W extends Workflow, R extends Role>(
  workflows: readonly W[], roles: readonly R[],
  eligible: (workflow: W, step: W['nodes'][number], role: R) => boolean,
) {
  if (roles.length < 2) return []
  const profiles = roles.map(role => ({
    role, focus: words([role.name, ...role.tags].join(' ')), overview: words(role.brief),
  }))
  const hints: {workflow_id:string; workflow_version:string; node_id:string; by_specialty:string[]}[] = []
  for (const workflow of workflows) for (const step of workflow.nodes) {
    if (hints.length >= 64) return hints
    if (step.type !== 'agent') continue
    const title = words(step.title ?? '')
    const terms = words([step.title, step.description].filter(Boolean).join(' '))
    if (!terms.size) continue
    const ranked = profiles.filter(p => eligible(workflow, step, p.role)).map(({role, focus, overview}) => {
      let score = 0
      // A named channel in the actual step title outweighs generic topic overlap.
      // A channel appearing only in the input list of a synthesis step does not.
      for (const term of terms) {
        if (focus.has(term)) {
          score += 4
          if (title.has(term) && /^[a-z][a-z0-9]*站$/u.test(term)) score += 6
        } else if (overview.has(term)) score++
      }
      return { id: role.role_id, score }
    }).sort((a,b) => b.score - a.score)
    if (ranked.length < 2 || ranked[0]!.score < 4 || ranked[0]!.score === ranked[1]!.score) continue
    hints.push({workflow_id:workflow.workflowId, workflow_version:workflow.version, node_id:step.id,
      by_specialty: ranked.filter(item => item.score > 0).slice(0,3).map(item => item.id)})
  }
  return hints
}
