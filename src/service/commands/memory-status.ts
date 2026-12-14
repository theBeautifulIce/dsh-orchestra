/** 批次终态：不在这个列表里的批次都算「还在进行」 */
export const MEMORY_TERMINAL_BATCH_STATUSES = [
  'applied', 'empty', 'blocked', 'declined', 'expired', 'failed', 'indeterminate',
] as const
