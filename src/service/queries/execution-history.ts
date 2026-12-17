import { OrchError } from '../../core/errors.ts'
import { NATIVE_REVIEW_EVENT, NATIVE_REVIEW_REASON_LABELS, type NativeReviewReceipt } from '../../core/execution-permissions.ts'
import { readModelUse } from '../../executor/model-routing.ts'
import type { Db } from '../../infra/sqlite/driver.ts'
import { withReadTx } from './read-tx.ts'

type Detail = { label: string; value: string }
type Row = { id: number; type: string; created_at: string; payload: string; run_id: string; node_id: string; node_run_id: string }
const TITLES: Record<string, string> = {
  status_changed: '节点状态变更', verify_human: '请求人工核验', lease_granted: '分配执行租约',
  lease_lost: '执行租约失效', deadline_rearmed: '更新执行时限', tool_started: '工具调用开始',
  tool_finished: '工具调用结束', report_applied: '执行报告已入账', report_rejected: '执行报告被拒绝',
  report_replayed: '记录执行报告重放',
  lease_acquired:'取得执行租约', 'executor.agent_stopped':'执行会话已结束', 'recovery.host_stopped':'宿主已确认停止',
  'artifact.published_for_attempt':'此步骤已交付成果', 'executor.tool_scope':'记录本次步骤可用工具',
  'report.stale': '忽略过期报告', 'report.contradicted': '检测到报告冲突',
  'bridge.step': '智能体执行步骤', 'bridge.turn': '智能体提交报告', 'bridge.tool.call': '智能体请求调用工具',
  'bridge.tool.start': '宿主开始调用工具', 'bridge.tool.result': '宿主返回工具结果',
  'executor.result_reused':'已重新核验并复用原成果', 'executor.progress_review':'执行进度复查', 'executor.observation_only':'已停止发起新操作，等待原步骤回报',
  'executor.model_selected': '选择执行模型', 'executor.model_confirmed': '宿主确认模型',
  'executor.model_used': '记录模型调用与用量', 'executor.model_rejected': '模型选择未获确认',
  [NATIVE_REVIEW_EVENT]: '原生工具审核回执', 'approval.role_human':'独立角色人工裁决',
}

const attention = `(e.type IN ('verify_human','lease_lost','report_rejected','report.contradicted','executor.model_rejected')
  OR CASE WHEN e.type='approval.native_review' AND LENGTH(e.payload)<=512000 AND json_valid(e.payload) THEN json_extract(e.payload,'$.decision') IN ('deny','ask') ELSE 0 END
  OR CASE WHEN e.type='bridge.tool.result' AND LENGTH(e.payload)<=512000 AND json_valid(e.payload)
    THEN json_type(e.payload,'$.payload.succeeded')='false' ELSE 0 END
  OR CASE WHEN e.type IN ('status_changed','tool_finished') AND LENGTH(e.payload) <= 512000 AND json_valid(e.payload) THEN
    (e.type = 'status_changed' AND json_extract(e.payload, '$.to') IN
      ('blocked_pre','blocked_post','indeterminate_side_effect','startup_unknown','paused_bridge_missing','failed','timeout','orphaned','failed_with_unverified','abandoned_unverified'))
    OR (e.type = 'tool_finished' AND json_type(e.payload, '$.exit_code') = 'integer' AND json_extract(e.payload, '$.exit_code') <> 0)
  ELSE 0 END)`
const filters: Readonly<Record<string, string>> = {
  all: '1',
  attention,
  tool: "(e.type IN ('tool_started','tool_finished','approval.native_review','executor.tool_scope') OR e.type GLOB 'bridge.tool.*')",
  report: "(e.type IN ('report_applied','report_rejected','report_replayed','bridge.turn') OR e.type GLOB 'report.*')",
  model: "e.type GLOB 'executor.model_*'",
}
const FIELDS: Readonly<Record<string, string>> = {
  from: '原状态', to: '新状态', status: '状态', next_status: '报告状态', reason: '原因',
  registry_state: '记录状态', attempt: '尝试次数', action_generation: '派发代次', revision: '修订',
  model_ref: '模型配置', complexity: '复杂度', tool: '工具', tool_seq: '调用序号', exit_code: '退出码',
  execution_id: '系统证据 ID', report_id: '报告 ID', callId: '调用 ID', executorAgentId: '执行会话',
  started_at: '开始时间', finished_at: '完成时间', timeoutMs: '超时毫秒数',
  workflow_id: 'Workflow ID', workflow_version: 'Workflow 版本', decision_id: '审批 ID',
  resolution: '处理结论', trigger_kind: '触发方式', scheduled_for: '计划时间',
  due_at: '计划触发时间', summary: '摘要', evidence_digest: '证据摘要', command_hash: '调用摘要',
  trigger_id: '触发器 ID', event_type: '事件类型', artifact_id: '产物 ID', file_name: '文件名称',
  evidence_id: '证据 ID', error_code: '错误代码', node_count: '节点数量',
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function parse(raw: string | null) {
  if (!raw || raw.length > 512_000) return {}
  try { return object(JSON.parse(raw)) } catch { return {} }
}

function add(details: Detail[], label: string, value: unknown) {
  if (typeof value === 'string' && value.trim()) details.push({ label, value: value.slice(0, 1800) })
  else if (typeof value === 'number' && Number.isFinite(value)) details.push({ label, value: String(value) })
}

export function describeEvent(type: string, payload: string | null): Detail[] {
  const event = parse(payload)
  const bridge = type.startsWith('bridge.')
  const body = bridge ? object(event.payload) : event
  const report = object(body.report)
  const fields: Record<string, unknown> = bridge ? { attempt: event.attempt, executorAgentId: event.executorAgentId,
    tool: body.tool, timeoutMs: body.timeoutMs, callId: body.callId, status: report.status } : body
  const details: Detail[] = []
  for (const [key, label] of Object.entries(FIELDS)) add(details, label, fields[key])
  if(type==='executor.tool_scope'||type===NATIVE_REVIEW_EVENT||type==='approval.role_human'){
    add(details,'承接角色',body.assigned_role)
    const effect=body.declared_effect
    if(effect==='read'||effect==='workspace_write'||effect==='external_write'||effect==='unknown'){
      add(details,'操作影响',({read:'只读',workspace_write:'修改工作区',external_write:'写入外部系统',unknown:'影响待核对'})[effect])
    }
  }
  if(type==='executor.tool_scope'){
    const modes:Record<string,string>={full:'默认执行',inherit:'继承来源',brain:'主脑审核',user:'人工审核'}
    add(details,'权限模式',modes[String(body.mode)])
    add(details,'可用工具数',body.tool_count)
    for(const [key,label] of [['tools','可用工具'],['fixed_tools','固定命令'],['denied','流程禁用工具']] as const){
      const names=body[key]
      if(Array.isArray(names)&&names.every(name=>typeof name==='string')) {
        details.push({label,value:names.length?names.slice(0,512).join('、'):'无'})
      }
    }
    if(Array.isArray(body.tools)&&Number(body.tool_count)>body.tools.length)add(details,'名单范围',`记录前 ${body.tools.length} 个工具名称`)
  }
  if (type === 'executor.result_reused') {
    add(details,'原运行',body.previous_run_id)
    add(details,'原步骤',body.previous_node_run_id)
    add(details,'复用成果数',Array.isArray(body.artifacts) ? body.artifacts.length : undefined)
  }
  if (type === 'executor.progress_review' || type === NATIVE_REVIEW_EVENT) {
    const meter = object(type === NATIVE_REVIEW_EVENT ? object(body.model).meter : body.meter)
    add(details,'主脑用量（Token）',meter.tokens)
    add(details,'主脑耗时（毫秒）',meter.elapsed)
    if (meter.partial === true) add(details,'统计范围','已回传部分')
  }
  if (type === 'executor.progress_review') {
    const reasons: Record<string,string> = { producing:'仍在生成内容', tool_progress:'有新工具结果', tool_pending:'工具仍在执行',
      no_progress:'没有新进展', repeated_failure:'重复调用或连续失败', insufficient:'进展证据不足' }
    add(details, '处理', body.outcome === 'permission_wait' ? '等待 DSH 权限确认，暂不判断卡死' : body.outcome === 'extended' ? '主脑判断有进展，继续执行' :
      body.outcome === 'grace' ? '给一次额外观察时间' : '停止发起新操作，核验原步骤')
    add(details, '依据', body.waiting_approval ? '正在等待权限确认' : body.looping ? '相同调用连续返回相同结果' :
      body.decision === 'unavailable' ? '未能取得主脑判断' : reasons[String(body.reason)])
    if (typeof body.waiting_ms==='number') add(details,'首次复查后已等',Math.floor(body.waiting_ms/1000)+' 秒')
    add(details, '下次复查', Number(body.next_ms) > 0 ? Math.ceil(Number(body.next_ms)/1000) + ' 秒后' : undefined)
    add(details, '主脑模型', body.model)
    add(details, '本轮输出片段', body.chunks)
    add(details, '工具成功次数', body.completed)
    add(details, '工具失败次数', body.failed)
  }
  if(type==='decision.resolved'){
    const actors:Record<string,string>={human:'人工',agent:'核验代理',system:'系统'}
    add(details,'处理主体',actors[String(body.actorKind)]);add(details,'处理人',body.resolvedBy)
  }
  if(type==='run.note_created'){
    const scopes:Record<string,string>={run:'本次运行共同可见',downstream:'下游步骤',brain:'任务主脑'}
    add(details,'便条接收方',scopes[String(body.scope)])
  }
  if(type==='approval.role_human'){
    add(details,'审核主体','人工');add(details,'审核结论',body.decision==='allow'?'仅批准本次调用':'拒绝')
    add(details,'工具',body.tool);add(details,'调用 ID',body.call_id);add(details,'参数 SHA-256',body.arguments_hash)
    add(details,'来源会话',body.source_session_id);add(details,'执行会话',body.executor_session_id)
  }
  if (type === NATIVE_REVIEW_EVENT) {
    const actor=body.actor==='brain'?'主脑':body.actor==='host'?'宿主':body.actor==='policy'?'执行策略':'未记录'
    const decision=body.decision==='allow'?'允许本次只读调用':body.decision==='deny'?'拒绝':body.decision==='ask'?'转人工审核':'未记录结论'
    const model=object(body.model)
    add(details,'审核主体',actor);add(details,'审核结论',decision)
    const code=body.reason_code
    if(typeof code==='string'&&Object.hasOwn(NATIVE_REVIEW_REASON_LABELS,code))add(details,'审核依据',NATIVE_REVIEW_REASON_LABELS[code as NativeReviewReceipt['reason_code']])
    add(details,'调用 ID',body.call_id);add(details,'执行会话',body.executor_session_id);add(details,'参数 SHA-256',body.arguments_hash)
    add(details,'审核模型提供方',model.provider);add(details,'审核模型',model.model);add(details,'思考设置',model.reasoning_effort)
    if(model.completed===false)add(details,'模型状态','未取得完整裁决')
  }
  if (type.startsWith('executor.model_')) {
    const observed = object(body.usage)
    add(details, '提供方', type==='executor.model_used' ? observed.provider ?? body.provider : body.provider)
    const auxiliaryOnly = type === 'executor.model_used' && observed.execution_started === false
    const label = type==='executor.model_selected' || auxiliaryOnly ? '选定模型' : type==='executor.model_confirmed' ? '宿主确认模型' : type==='executor.model_rejected' ? '请求模型' : '实际模型'
    if (auxiliaryOnly) add(details, '调用范围', '执行模型尚未调用；仅记录辅助模型用量')
    // A requested route alone does not prove what an executor actually used.
    add(details, label, type==='executor.model_used' ? observed.model : body.model)
    add(details, '思考设置', observed.reasoning_effort ?? body.reasoning_effort)
  }
  if (type === 'bridge.tool.result' || type === 'bridge.tool.start' || type === 'bridge.tool.call') {
    add(details,'调用 ID',body.call_id)
    if (typeof body.succeeded==='boolean') add(details,'工具结果',body.succeeded?'成功':'失败')
    if (typeof body.started==='boolean') add(details,'实际启动',body.started?'是':'否')
    add(details,'结果摘要校验值',body.result_hash)
  }
  if (type === 'artifact.published_for_attempt') {
    add(details,'成果名称',body.title ?? body.file_name)
    add(details,'文件大小（字节）',body.size_bytes)
  }
  if (type === 'report_replayed') add(details, '报告序号', body.report_seq)
  if ((type === 'bridge.tool.start' || type === 'bridge.tool.result') && body.tool === 'orchestra_assist') {
    add(details, '复核批次', body.summary)
  }
  if (type === 'executor.model_used') {
    const usage = object(body.usage)
    const metering = readModelUse(usage)?.metering
    if (metering?.settlement_incomplete) add(details, '用量范围', '仅含结束前模型已报告的用量')
    add(details, '输入（未缓存）Token', metering?.tokens.uncached_input_tokens ?? '不可用')
    add(details, '输出 Token', metering?.tokens.output_tokens ?? '不可用')
    add(details, '缓存读取 Token', metering?.tokens.cache_read_tokens ?? '不可用')
    add(details, '缓存写入 Token', metering?.tokens.cache_write_tokens ?? '不可用')
    add(details, '上下文摘要次数', metering?.context_compactions?.summaries ?? '不可用')
    add(details, '工具结果裁剪次数', metering?.context_compactions?.tool_result_prunes ?? '不可用')
  }
  if (type === 'bridge.turn' && body.kind === 'report') {
    const output = object(report.output)
    add(details, '报告摘要', output.summary ?? output.result_summary)
    add(details, '错误代码', report.error_code)
  }
  return details
}

export function listExecutionHistory(db: Db, opts: {
  taskId?: string; runId?: string; nodeId?: string; before?: number; limit?: number; filter?: string
}) {
  const scopes = [opts.taskId, opts.runId, opts.nodeId].filter(Boolean)
  const limit = opts.limit ?? 35
  const before = opts.before ?? Number.MAX_SAFE_INTEGER
  if (scopes.length !== 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(before) || before < 1) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '执行日志必须指定一个有效的任务、运行或节点范围')
  }
  const filter = opts.filter
  if (filter !== undefined && !Object.hasOwn(filters, filter)) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '执行日志筛选无效')
  const scope = opts.nodeId ? 'e.node_run_id' : opts.runId ? 'n.run_id' : 'r.task_id'
  return withReadTx(db, ({ tx, as_of_seq }) => {
    const rows = tx.all<Row & { attention?: number }>(`SELECT e.id,e.type,e.created_at,CASE WHEN LENGTH(e.payload) <= 512000 THEN e.payload ELSE '{}' END AS payload,
      n.run_id,n.node_id,n.node_run_id${filter !== undefined ? `, CASE WHEN ${attention} THEN 1 ELSE 0 END AS attention` : ''}
      FROM node_run_events e JOIN node_runs n ON n.node_run_id=e.node_run_id
      JOIN runs r ON r.run_id=n.run_id WHERE ${scope} = ? AND e.id < ?
      ${filter === undefined ? '' : `AND ${filters[filter]}`} ORDER BY e.id DESC LIMIT ?`, [scopes[0], before, limit + 1])
    const items = rows.slice(0, limit).map(({ payload, attention: flagged, ...row }) => ({
      ...row, title: Object.hasOwn(TITLES, row.type) ? TITLES[row.type]! : row.type, details: describeEvent(row.type, payload),
      ...(flagged === undefined ? {} : { attention: flagged === 1 }),
    }))
    return { items, next_before: rows.length > limit ? items.at(-1)!.id : null, as_of_seq }
  })
}

export type ExecutionEntry = ReturnType<typeof listExecutionHistory>['items'][number]
