import type { DeliveryCheck } from './run-trace.ts'

export const supervisionModes = {
  manual:'用户逐项审批', escalate:'存疑上报', delegate:'主脑全权审批', inherit:'跟随全局',
}
export type ReviewMode = keyof typeof supervisionModes
export type ReviewTarget = { source:string; task:string; run:string }
export type ReviewGrant = { mode:ReviewMode; revision:number; at:number; until:number }
export type ReviewProof = {
  node:string; step:number; files:number; consumers:DeliveryCheck['consumers']
  status:'waiting'|'complete'; fingerprint:string
}
export type ReviewCase = {
  target:ReviewTarget; title:string; proof:ReviewProof; grant:ReviewGrant; inherited:boolean
  id:string; previous?:string; opened:number; until:number; state:'pending'|'approved'|'returned'|'withdrawn'
  handler:'user'|'brain'; decided?:number; reported:boolean
}
export type ReviewSnapshot = {
  policy:ReviewGrant; effective:ReviewGrant; global:ReviewGrant; history:ReviewGrant[]
  version:string; cases:ReviewCase[]; more:boolean; time:number; proof?:ReviewProof; existing?:ReviewCase
}
