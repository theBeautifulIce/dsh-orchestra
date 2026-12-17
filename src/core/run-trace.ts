import type { ReworkAllowance } from './rework-register.ts'
export const traceSize = 10
export const traceGroupSize = 6
export type TraceQuery = {
  run_id: string; node_run_id?: string; step?: number; query?: string; match?: number
  section?: TraceSection; page?: number; since?: string
}
export const traceSections = { upstream: '直接前置', downstream: '交接去向', inputs: '输入原件', outputs: '产出版本', impact: '影响范围', attempts: '执行历史' } as const
export type TraceSection = keyof typeof traceSections
export type TraceFile = {
  artifact_id: string; run_id: string; sha256: string; file_name: string; expired: boolean; retain_until: string | null
}
export type ReturnDigest = {
  scope:string; cursor:string; state:'first'|'changed'|'reset'|'current'
  total:number; reviews:number; rework:number; outputs:number
  recent:{type:string; at:string; id?:string; step?:number; actor?:string; title?:string}[]
}
export type TraceRef = {
  id: string; step: number; title: string; actor: string; attempt: number; status: string
  evidence: 'input' | 'consumed' | 'indirect' | 'dependency' | 'unknown' | 'output' | 'history'
  file?: TraceFile
  revision?: 'revise'|'keep'
  delivery?: 'complete' | 'partial' | 'unknown' | 'unverified'
}
export type RunTrace<NodeRunView> = {
  task_id: string; run_id: string; total: number; completed: number; start: number
  selected: string; step: number; items: NodeRunView[]
  topology: boolean; input_recorded: boolean; incomplete: boolean
  matches: number; match: number; returned: boolean
  section: TraceSection; page: number; counts: Record<TraceSection, number>; links: TraceRef[]
  digest?: ReturnDigest
  handoff?: { actor:string; pending:number; current:boolean; repair?:ReworkAllowance }
  current: string; prior?: string; later?: string
}
