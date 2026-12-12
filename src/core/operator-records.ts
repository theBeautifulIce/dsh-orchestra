export const RECORD_KINDS = ['results', 'deliveries', 'human', 'brain', 'host', 'tools'] as const
export type RecordKind = typeof RECORD_KINDS[number]
export const isRecordKind = (value: unknown): value is RecordKind => RECORD_KINDS.some(kind => kind === value)
export type OperatorRecord = {
  id: string; at: string; task_id: string; task_title: string; run_id: string; node_run_id: string | null
  title: string; status: string; details: {label:string;value:string}[]
  artifact?: import('../service/queries/artifacts.ts').RunArtifact
  decision_id?: string
  current_run?: boolean
  deliverable_key?: string
}
export type LocatedRecord = OperatorRecord & { origin: import('./local-task-center.ts').TaskLedgerOrigin }
export type RecordPage = { items: OperatorRecord[]; next_cursor: string | null; as_of_seq: number }
