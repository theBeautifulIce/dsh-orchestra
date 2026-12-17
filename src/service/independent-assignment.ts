import type { TeamEntry } from '../core/role-team.ts'
import { OrchError } from '../core/errors.ts'

/** A role marked independent may own at most one execution step in this plan. */
export function requireIndependentAssignments(team:TeamEntry|undefined, roles:readonly (string|undefined)[]) {
  if (!team) return
  const seen=new Set<string>()
  const independent=new Set(team.definition.members.flatMap(m=>m.kind==='existing'&&m.independent?[m.role_id]:[]))
  for(const id of roles) {
    if(!id || !independent.has(id))continue
    if(seen.has(id))throw new OrchError('CONFIRMATION_MISMATCH','独立复核岗位不能同时负责其他步骤')
    seen.add(id)
  }
}
