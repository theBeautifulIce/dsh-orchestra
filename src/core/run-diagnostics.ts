// Fixed public labels only. Do not add free-form fields to the diagnostic format.
export const diagnosticsPath = '/v1/settings/run-diagnostics'
export const diagnosticLabels = {
  handoff:'任务交接', plan_declined:'未同意启动', plan_wait:'等待计划确认', command: '会话接单', command_failure: '接单失败', plan_confirm: '计划确认', runtime: '引擎状态',
  archive:'历史任务归档', routing:'会话路由', operation_page:'操作记录', overview:'总览', lifecycle: '任务管理', session: '来源会话', update: '插件更新', library: '任务库', logs: '历史与日志',
  trigger: '任务触发器', execution: '步骤执行', authorization: '执行授权', workflow_manage: '流程管理',
  mailbox_enqueue: '信箱入队', mailbox_claim: '信箱已领取', mailbox_discard: '信箱被丢弃',
  mailbox_direct: '直接写入会话', mailbox_post: '尝试投递', mailbox_retry: '重试投递', mailbox_inflight: '信箱处理中',
  mailbox_check:'会话信箱检查', mailbox_pending:'回执等待确认',mailbox_quiet:'无需通知',mailbox_persist: '回执持久化', mailbox_failed: '回执未确认', notice_received: '通知已送达',
  inbox_read: '查询协作信箱', inbox_send: '投递协作', inbox_reply: '回复协作', inbox_expired: '协作已过期',
  inbox_unavailable: '协作对象不可用', inbox_withdrawn: '协作撤回', inbox_ack: '协作确认', inbox_report: '上报阻碍',
  note_read:'读取运行便条', note: '写入运行便条', note_evicted: '便条移出信箱', human: '人工审批', brain: '主脑审批', policy:'宿主与规则检查',
  sup_dispatch: '监督 · 派发', sup_coordination: '监督 · 协作信箱', sup_materials: '监督 · 材料到期',
  sup_runtime: '监督 · 运行巡检', sup_intake: '监督 · 任务准入', sup_memory: '监督 · 记忆恢复',
  sup_verification: '监督 · 核验', sup_rework: '监督 · 返工恢复', sup_model: '监督 · 模型调整',
  sup_triggers: '监督 · 触发器', sup_other: '监督 · 其他', progress: '主脑进度复查',
  observe: '转入观察', rearm: '重新计时', stop: '停止确认', adjustment: '模型调整', native_retry: '重试或恢复',
  schedule: '调度', business_event: '其他运行事件', task_event: '其他任务事件', tool_start: '开始调用工具',
  engine: '引擎切换', run_control: '任务暂停或继续', supervisory_check: '主脑进度判断',
  effect: '操作核验', evidence: '证据核验', agent: '执行会话', lease: '执行租约',
  result_reused: '复用原成果', development: '研发执行', dispatch: '派发执行', dispatch_wait:'派发等待', dispatch_error: '派发失败',
  operation: '操作回执', settings_change: '偏好变更', task_inbox: '任务信箱', role_change: '角色配置',
  install_update: '检查或安装更新', host_start: '插件已加载', host_ready: '执行服务就绪', host_stop: '插件已卸载', host_blocked: '执行服务受阻',
  task_page: '任务页面', approval_page: '审批与核验', memory_page: '记忆页面', workflow_page: '工作流',
  results_page: '成果访问', role_page: '角色管理', settings_page: '设置与更新', panel: '其他面板操作',
  intake: '进入规划', plan: '主脑规划', workflow: '生成工作流', plan_failed: '规划失败',
  task: '创建任务', run: '开始运行', end: '运行结束', receipt: '终态回执送达', receipt_wait: '回执等待送达',
  role: '固定角色', general: '默认智能体', model_auxiliary:'仅调用辅助模型',model_unknown:'实际模型未回传',model_refused:'执行模型被拒绝',model_selected:'选定模型', model_confirmed:'宿主确认模型', model: '实际使用模型', flash: 'Flash 模型', pro: 'Pro 模型',
  step: '步骤状态', approval: '审批', recovery: '恢复或返工', intervention: '需要核验',
  quota: '执行模型额度不足', timeout: '执行超时', invalid: '报告格式异常', accepted: '报告已入账', rejected: '报告被拒绝',
  tool: '其他工具', bili: 'B 站工具', search: 'B 站搜索', video: 'B 站视频详情', public_read: '公共信息读取',
  mcp: 'MCP 工具', builtin: 'DSH 工具', skill: '技能', memory_hit: '项目记忆命中', memory_miss: '项目记忆未命中',
  memory_denied: '项目记忆不可用', memory_event: '任务记忆', memory_advance:'推进记忆任务', memory_write:'写入获批记忆', upstream: '读取已有原件',
  scope:'步骤工具范围', publication:'步骤提交原件', host_settled:'宿主会话已退出', role_auto:'自动生成角色建议', role_advice:'生成角色建议', role_chat:'主脑配置角色',
  revision: '成果复核退回', artifact: '登记成果', collaboration: '协作与便条', gap: '记录缺口',
} as const
export const outcomeLabels = {
  ok: '成功', failed: '失败', wait: '待处理', cancelled: '已取消', info: '记录',
} as const
export type DiagnosticKind = keyof typeof diagnosticLabels
export type DiagnosticOutcome = keyof typeof outcomeLabels
export const routeLabels = {
  'tasks/archive':'归档管理','tasks/control':'任务控制','tasks/recovery-preview':'恢复预览',
  'tasks/get':'任务详情','tasks':'任务列表','local-task-center':'全局任务','local-roles':'管理角色',
  'local-role-history':'角色履历','local-role-options':'角色选项','local-role-metrics':'角色统计',
  'task-plans/confirm':'确认计划','task-plans/discard':'放弃计划','task-plans/materials':'添加材料',
  'task-plans/materials/revoke':'撤回材料','task-plans/progress':'查看进度','runs/start':'启动任务','runs/stop':'停止任务',
  'decisions/resolve':'处理审批','decisions/acknowledge':'确认审批','effects/resolve':'操作核验',
  'collaboration/reassign':'重新分工','collaboration/review':'审查协作','collaboration/scopes':'协作范围',
  'rework/request':'发起返工','rework/review':'返工评审','rework/plan/approve':'批准返工',
  'artifacts/open-browser':'打开成果','artifacts/download':'下载成果','artifacts/content':'查看内容','artifacts':'成果列表',
  'workflows/generate':'生成工作流','workflows/test':'测试工作流','workflows/publish':'发布工作流',
  'workflows/update':'修改流程','workflows/status':'工作流状态','workflows/open-draft':'打开草稿',
  'settings/result-review':'成果复核设置','settings/model-routing':'模型分配','settings/planning-timeouts':'规划时限',
  'settings/execution-capacity':'执行容量','settings/workflow-concurrency':'工作流并发','ledger/verify':'校验账本',
  'run-notes':'便条','run-coordination':'协作','task-triggers':'触发器','local-memory-history':'记忆历史',
} as const
export const reasonLabels = {
  ...routeLabels,
  command_parse:'识别任务命令',command_check:'检查命令可用性',replay:'检查重复请求',input:'输入校验',snapshot:'读取来源快照',
  profile:'来源授权与历史核验',service:'任务服务',journal:'登记接单进度',handoff:'交接要求',workflow:'生成工作流',
  proposal:'生成计划',approval:'启动审批',launch:'启动任务',record_started:'登记启动结果',quality:'计划质量检查',
  SERVICE_UNAVAILABLE:'服务不可用',PAYLOAD_SCHEMA_INVALID:'请求内容不符合约定',OPERATION_TIMEOUT:'操作超时',FORBIDDEN:'未获授权',
  CONFIRMATION_REQUIRED:'需要确认',STALE_GENERATION:'操作已失效',VERDICT_POLICY_UNMET:'未达到验收要求',
  save:'保存',accept:'采纳',undo:'撤销',dismiss:'忽略',delete:'删除','set-enabled':'启用或停用','auto-suggest':'自动建议设置',verifying:'核验中',failed_with_unverified:'执行失败，仍有操作待核验',succeeded_with_unverified:'执行完成，仍有操作待核验',
  orphaned:'执行会话失联',
  fixed_role_wait:'等待角色空闲',attempt_reserved:'该执行已提交',capacity:'等待执行名额',skipped:'本轮跳过',checking:'检查版本',downloading:'下载安装包',staged:'已校验并安排安装',continue:'仍在进展',stalled:'疑似卡住',uncertain:'判断不确定',
  cutover:'核对升级条件', legacy:'历史任务结算', verifying_source:'来源核验',
  timer: '定时巡检', wake: '事件唤醒', read: '读取', write: '操作', denied: '权限不足', unavailable: '服务不可用',
  invalid: '请求无效', conflict: '状态冲突', timeout: '超时', exception: '调用异常', other: '未观测到原因',
  producing: '仍在生成', tool_progress: '工具有进展', tool_pending: '等待工具', no_progress: '没有新进展',
  repeated_failure: '重复或失败', insufficient: '证据不足', waiting: '等待授权', looping: '重复结果',
  extended: '继续执行', permission_wait: '等待权限确认', grace: '额外观察', observe: '停止新操作并核验',
  started: '开始', finished: '完成', failed: '失败', paused: '已暂停', retry: '重试', direct: '直接送达',
  queued: '已排队', claimed: '已领取', confirmed: '已确认', cancelled: '已取消', blocked: '受阻',
  unknown: '未观测到', progress: '进展', inspecting: '已触发复查', stale: '已失效', missed: '未命中',
} as const
export type Reason = keyof typeof reasonLabels
export type DiagnosticRow = {
  id: number; at: number; kind: DiagnosticKind; outcome: DiagnosticOutcome
  trace: string | null; step: string | null; subject: string | null
  ms: number | null; amount: number; reason: Reason|null; detail: Reason|null
  completed: number|null; failed: number|null; nextMs: number|null
}
export type DiagnosticQuery = { days: 1|7|14; trouble: boolean; group?: 'inbox'|'supervision'|'execution'|'management'; trace?: string; before?: number }
export type DiagnosticReport = {
  enabled: boolean; revision: number; dropped: number; retained: number; more: boolean
  rows: DiagnosticRow[]
  counts: { runs: number; success: number; problems: number; slow: number; memory: number; reused: number }
  groups: Array<{ kind: DiagnosticKind; total: number; problems: number; maxMs: number|null }>
}

export function diagnosticGroup(kind:DiagnosticKind): NonNullable<DiagnosticQuery['group']> {
  if (/^(?:mailbox_|inbox_|notice_|receipt|collaboration|note|task_inbox)/.test(kind)) return 'inbox'
  if (/^(?:sup_|supervisory_|progress|observe|rearm|quota|timeout|intervention|stop|recovery|adjustment)/.test(kind)) return 'supervision'
  if (/(_page|^host_|^panel$|^install_update$|^settings_|^logs$|^update$|^library$|^operation_page$|^overview$|^archive$|^routing$|^runtime$|^engine$|^workflow_manage$|^role_)/.test(kind)) return 'management'
  return 'execution'
}
