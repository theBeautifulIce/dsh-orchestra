export const traceSize = 10
export const traceGroupSize = 6
export type TraceQuery = {
  run_id: string; node_run_id?: string; step?: number; query?: string; match?: number
  section?: TraceSection; page?: number
}
export const traceSections = { upstream: '直接前置', downstream: '交接去向', inputs: '收到的原件', outputs: '产出版本', impact: '影响范围', attempts: '执行历史' } as const
export type TraceSection = keyof typeof traceSections
export type TraceFile = {
  artifact_id: string; run_id: string; sha256: string; file_name: string; expired: boolean; retain_until: string | null
}
export type TraceRef = {
  id: string; step: number; title: string; actor: string; attempt: number; status: string
  evidence: 'input' | 'consumed' | 'indirect' | 'dependency' | 'unknown' | 'output' | 'history'
  file?: TraceFile
}
export type RunTrace<NodeRunView> = {
  task_id: string; run_id: string; total: number; completed: number; start: number
  selected: string; step: number; items: NodeRunView[]
  topology: boolean; input_recorded: boolean; incomplete: boolean
  matches: number; match: number; returned: boolean
  section: TraceSection; page: number; counts: Record<TraceSection, number>; links: TraceRef[]
  current: string; prior?: string; later?: string
}
