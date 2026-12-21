import { operatorReason } from '../../core/operator-language.ts'

const LABELS: Readonly<Record<string, string>> = {
  'handoff.policy':'调整交接审批策略', 'handoff.requested':'提交交接核对', 'handoff.reported':'主脑上报交接核对',
  'handoff.delegated':'主脑受权办理交接核对', 'handoff.user_decided':'用户办理交接核对',
  'task_plan.assignment_updated': '更新任务分工',
  'rework.proposed': '提出返工', 'rework.approve': '批准返工', 'rework.authorized': '授权返工', 'rework.reject': '驳回返工',
  'rework.needs_human_approval': '返工提交用户审批', 'rework.authorization_deferred': '暂缓返工授权',
  'rework.plan_proposed': '提出返工方案', 'rework.plan_approved': '批准返工方案', 'rework.inspected': '核查返工范围',
  'rework.dispatch_blocked': '返工派发受阻', 'rework.recovery_blocked': '返工恢复受阻', 'rework.dispatch_unblocked': '解除返工阻塞',
  'rework.hold_hold': '暂缓验收', 'rework.hold_accept': '确认验收', 'rework.hold_withdraw': '撤回暂缓',
  'run.note_created': '提交便条', 'approval.role_human': '独立角色人工裁决', 'decision.blocked': '审批受阻',
  'task.created': '创建任务', 'task.restarted':'从头重跑任务', 'task.continued':'从失败步骤继续', 'task.reserved': '预留任务', 'task.paused':'暂停任务', 'task.resumed':'继续任务', 'task.deleted':'移入回收站', 'task.recovered':'从回收站恢复任务', 'task.archived': '归档任务', 'task.restored': '取回任务',
  'run.created': '创建运行', 'run.closed': '结束运行', 'decision.created': '创建审批', 'decision.resolved': '记录审批结果',
  'artifact.input_served':'返回输入原件内容',
  'artifact.registered': '登记交付产物',
  'task_plan.proposed': '生成待确认任务计划',
  'workflow.draft_tested': '完成流程结构与模拟流转测试', 'workflow.published': '发布 Workflow 版本',
  'workflow.status_changed': '变更 Workflow 启用状态',
  'run.terminal': '结束运行', 'task.run_started': '任务启动运行', 'task.trigger_created': '配置任务触发器',
  'task.trigger_enabled': '启用任务触发器', 'task.trigger_paused': '暂停任务触发器',
  'task.trigger_fired': '触发任务运行', 'task.trigger_skipped': '跳过这次触发',
  'effect.resolved': '核实外部操作', 'memory.apply.outcome_unknown': '记忆写入结果待核对',
  'executor.model_selected': '选定执行模型', 'executor.model_confirmed': '宿主确认执行模型', 'executor.model_rejected': '宿主未确认指定模型',
  'executor.model_used': '记录模型调用与用量', 'approval.native_review': '原生工具审核回执', 'executor.tool_scope':'记录步骤可用工具',
  'model_routing.updated': '更新模型分配',
  'collaboration.finding_reported': '提交核验发现',
  'collaboration.proposed': '请求独立核验',
  'collaboration.authorized': '授权独立核验',
  'collaboration.delivered': '核验请求已送达',
  'collaboration.accepted': '接收方已接手',
  'collaboration.withdrawn': '撤回原核验请求',
  'collaboration.reassigned': '重新指派核验',
  'collaboration.completed': '独立核验完成',
  'collaboration.adopted': '主理人采纳核验结论',
}

export function activityTitle(type: string) {
  if (Object.hasOwn(LABELS, type)) return LABELS[type]!
  if (type.startsWith('rework.')) return '更新返工状态'
  return /\p{Script=Han}/u.test(type) ? operatorReason(type) : '其他活动记录'
}
