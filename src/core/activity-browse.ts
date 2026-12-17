export const activityKinds = {
  all: '全部', attention: '需关注', rework: '返工', decision: '审批', brain: '主脑审核',
  collaboration: '协作', delivery: '成果', model: '模型',
} as const
export type ActivityKind = keyof typeof activityKinds
export type ActivitySearch = {
  page?: number; through?: number; locate?: number; query?: string; category?: ActivityKind
}
export type ActivityPage = {
  page: number; pages: number; count: number; through: number; located?: boolean
  counts: Record<ActivityKind, number>
}
