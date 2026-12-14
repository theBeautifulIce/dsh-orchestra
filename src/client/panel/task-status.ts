import type { TaskSummary } from '../api/types.ts'
import { COPY } from './copy.ts'
import { THEMED_COLOR as COLOR } from './tokens.ts'

const STATUS_LABEL: Record<string, string> = {
  reserved: '已接收', queued: '排队中', running: '进行中', waiting: '等待中', succeeded: '已完成', failed: '未成功', cancelled: '已取消',
  paused: '已暂停', settling: '正在收尾', orphaned: '等待接手', blocked: '执行受阻',
}

/** 未验证终态是独立状态：自己的中文文案与色板，不折叠进「已完成」或「未成功」。 */
const UNVERIFIED_STATUS: Record<string, { label: string; tone: string }> = {
  succeeded_with_unverified: { label: COPY.succeededWithUnverified, tone: COLOR.warning },
  failed_with_unverified: { label: COPY.failedWithUnverified, tone: COLOR.danger },
}

/** 交付验收结论的独立文案与色板：验收没过就不算目标达成，不能显示成「已完成」。 */
const ACCEPTANCE_STATUS: Record<string, { label: string; tone: string }> = {
  failed: { label: COPY.deliveryAcceptanceFailed, tone: COLOR.danger },
  unverifiable: { label: COPY.deliveryAcceptanceUnverifiable, tone: COLOR.warning },
}

/** 未验证终态的独立文案与色板：面板各处共用一份，不各写各的。 */
export function unverifiedStatusView(status: string): { label: string; tone: string } | undefined {
  return UNVERIFIED_STATUS[status]
}

/** 任务状态文案与色板：display_status 优先，未验证终态走独立文案。 */
export function taskStatusView(status: string, displayStatus = status): { label: string | undefined; tone: string | undefined } {
  const unverified = UNVERIFIED_STATUS[status] ?? UNVERIFIED_STATUS[displayStatus]
  if (unverified) return { label: unverified.label, tone: unverified.tone }
  return { label: STATUS_LABEL[displayStatus] ?? STATUS_LABEL[status], tone: undefined }
}

export function taskCardStatus(task: TaskSummary) {
  if (task.controls?.deleted_at) return { label: '已删除', tone: COLOR.inkMuted }
  if (task.controls?.paused_at) return { label: '已暂停派发', tone: COLOR.warning }
  if (task.lane === 'upcoming' && task.trigger_enabled === true) {
    return { label: task.trigger_kind === 'scheduled' ? '已排期' : '等待事件', tone: COLOR.link }
  }
  if (task.status === 'cancelled' && task.cancelled_without_delivery) {
    return { label: '已取消 · 无交付回执', tone: COLOR.inkMuted }
  }
  // 执行完成不等于目标达成：验收没过时把验收结论接在执行状态后面，别折叠成「已完成」
  const acceptance = task.delivery_acceptance ? ACCEPTANCE_STATUS[task.delivery_acceptance] : undefined
  if (acceptance) {
    const execution = taskStatusView(task.status, task.display_status).label ?? COPY.oldPanel
    return { label: `${execution} · ${acceptance.label}`, tone: acceptance.tone }
  }
  return taskStatusView(task.status, task.display_status)
}

export const ORIGINS = { manual: '人工', scheduled: '定时', event: '事件触发', continuous: '持续' } as const
const AUTONOMY = { autonomous: '自主执行', assisted: '协助执行', supervised: '人工监督' } as const

export const taskOriginLabel = ({ trigger_kind }: { trigger_kind?: TaskSummary['trigger_kind'] }) => trigger_kind ? ORIGINS[trigger_kind] : '来源未记录'
export const taskAutonomyLabel = (task: TaskSummary) => AUTONOMY[task.autonomy] ?? '自治档位未知'
