/** 批次终态：不在这个列表里的批次都算「还在进行」 */
export const MEMORY_TERMINAL_BATCH_STATUSES = [
  'applied', 'empty', 'blocked', 'declined', 'expired', 'failed', 'indeterminate',
] as const

/** 记忆 run 固定用的工作流标识（规格 9.3 固定图；图运行时在 S5-F） */
export const MEMORY_WORKFLOW_ID = 'sys.memory_write'
