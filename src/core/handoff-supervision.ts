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
export type FollowGate = {expires:number|null;id:string;step:number;title:string;token:string}
export type FollowRecord = {
  target:ReviewTarget; title:string; id:string; opened:number; hours:number; started?:number; until:number
  node:string; step:number; gate:FollowGate; files:number; consumers:DeliveryCheck['consumers']
  state:'scheduled'|'waiting'|'complete'|'expired'|'withdrawn'|'invalid'
}
export type FollowList = {items:FollowRecord[];more:boolean}
export type ReviewSnapshot = {
  gates?:FollowGate[]
  policy:ReviewGrant; effective:ReviewGrant; global:ReviewGrant; history:ReviewGrant[]
  version:string; cases:ReviewCase[]; more:boolean; time:number; proof?:ReviewProof; existing?:ReviewCase
}
