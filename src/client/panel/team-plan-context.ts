import { createContext, useContext, useRef } from 'react'

/** A navigation hint. No roles, prompt, past files or execution grant crosses projects. */
export type TeamPlanHint = ({ mode?:'create'|'team-drafts'; id:string; revision:number; name:string } | {mode:'mind-drafts'} | {mode:'role-drafts'; id:string; name:string}) & {
  leaveGuard?: { current: ((go:()=>void, keep?:()=>void)=>void) | undefined }
}
export const TeamPlanContext = createContext<TeamPlanHint | undefined>(undefined)
export function selectedTeam(hint?:TeamPlanHint) {
  if(hint && (!hint.mode||hint.mode==='create')) return hint
}

export type PlanGuard = NonNullable<TeamPlanHint['leaveGuard']>
export function usePlanGuard(inherited?:PlanGuard) {
  const local=useRef<PlanGuard['current']>(undefined)
  const source=useContext(TeamPlanContext)
  return source?.leaveGuard??inherited??local
}

export function leavePlan(guard:PlanGuard,go:()=>void){
  if(guard.current)guard.current(go)
  else go()
}
