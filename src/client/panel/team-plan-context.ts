import { createContext } from 'react'

/** A navigation hint. No roles, prompt, past files or execution grant crosses projects. */
export type TeamPlanHint = { id:string; revision:number; name:string
  leaveGuard?: { current: ((go:()=>void, keep?:()=>void)=>void) | undefined }
}
export const TeamPlanContext = createContext<TeamPlanHint | undefined>(undefined)
