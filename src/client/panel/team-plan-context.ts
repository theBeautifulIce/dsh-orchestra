import { createContext } from 'react'

/** A navigation hint. No roles, prompt, past files or execution grant crosses projects. */
export type TeamPlanHint = ({ mode?:'create'|'team-drafts'; id:string; revision:number; name:string } | {mode:'mind-drafts'}) & {
  leaveGuard?: { current: ((go:()=>void, keep?:()=>void)=>void) | undefined }
}
export const TeamPlanContext = createContext<TeamPlanHint | undefined>(undefined)
export function selectedTeam(hint?:TeamPlanHint) {
  if(hint && (!hint.mode||hint.mode==='create')) return hint
}
