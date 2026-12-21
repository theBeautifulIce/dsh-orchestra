import type { AnyOrchErrorCode } from '../core/errors.ts'
import type { OrcFailure, OrcFailurePhase } from '../core/command-handoff.ts'
import { planningTimeoutText, type PlanningTimeoutDiagnostic } from '../core/diagnostic-fields.ts'

const PLANNING_ISSUES = {
  quota: ['规划模型额度不足', '请在 DSH 检查模型额度，或选择其他可用的主脑模型。处理后可重新发送原任务。'],
  access: ['规划请求被拒绝', '请检查当前模型的访问权限，或选择一个已授权的主脑模型。处理后可重新发送原任务。'],
  layout: ['生成流程的布局未通过校验', '流程图的布局数据不符合要求，执行尚未开始。可重新发送原任务生成新计划。'],
  length: ['计划超出模型的输出长度', '规划模型在完成计划前达到了输出上限。可缩小单次任务范围，或切换主脑模型后再发任务。'],
  connection: ['规划模型暂时不可用', '请检查模型服务的连接状态，恢复后可重新发送原任务。'],
  format: ['规划模型返回的计划无法读取', '可重新发送原任务。若仍无法读取，请切换主脑模型后再试。'],
} as const

type PlanningIssue = keyof typeof PLANNING_ISSUES

// 同一错误码下的可操作原因：用户看到的是“哪一步不成立、现在能做什么”，而不是宿主误诊。
const ERROR_REASONS = {
  plan_source_scope_overlap: ['两个并行步骤引用了相同的工作范围','计划未启动。请分别注明每个步骤负责的来源或工作，再发送任务。'],
  plan_source_quote_invalid: ['计划中的步骤引文与任务原文不符','计划未启动。步骤需要逐字引用能确定其职责的原文。可保留请求编号核对该次规划。'],
  legacy_cutover_pending: ['升级正在等待旧任务结算','请打开 Orchestra 的全局任务中心，按升级提示办理原任务的审批、操作核验或待送达回执。服务会在结算后自动复查。'],
  profile_engine_unavailable: ['当前 DSH 的任务引擎尚未就绪','请在 Orchestra 全局任务中心查看该宿主的账本启动状态。'],
  development_workspace_unauthorized: ['研发工作区授权不可用','请核对当前来源会话及测试工作区的绑定。不要改为全局完全访问。'],
  development_profile_missing: ['未配置受信研发策略','请核对当前测试 Desktop 启动时的研发策略环境变量，不要改用日用配置。'],
  development_workflow_mismatch: ['研发流程与批准策略不匹配','请核对当前来源会话的已发布流程 ID、固定版本、哈希及本机批准策略。'],
  development_plan_invalid: ['研发计划未满足宿主契约','请核对计划中的固定节点、工具与宿主交付物；执行没有开始。'],
  development_contract_missing: ['研发任务缺少约束契约','请重新提交完整任务并核对研发授权范围。'],
  development_constraint_conflict: ['研发授权与任务约束冲突','本机研发无法保证这项全局访问限制；未启动任务。请核对原始限制，不能通过扩大权限绕过。'],
  development_constraint_unproven: ['无法证明研发保护范围','本次未启动。请核对受保护文件、原工作区及批准的固定验证命令。'],
  development_preflight_failed: ['研发环境预检失败','请核对测试仓库、Git 权限和获批的本机验证程序；不要关闭全局安全检查。'],
  semantic_timeout: ['任务理解超时', '本次消息尚未完成任务理解，未由此消息启动新任务。请检查当前模型响应速度；可切换模型后重试。若在补充既有草稿，请核对完整目标及限制，避免遗漏新要求。'],
  orc_separator_invalid: ['任务命令格式不明确','请在 /orc 和任务内容之间加一个空格后重新发送。普通会话未接手执行。'],
  orc_flag_invalid: ['任务命令选项无效','请直接使用 /orc 加任务内容，不需要任何选项。已登记的旧命令只核对原回执。'],
  orc_command_conflict: ['任务命令存在宿主冲突','/orc 与已有命令或技能冲突，请先解除宿主冲突；无需更换 Orchestra 命令。'],
  orc_snapshot_conflict: ['来源会话消息身份冲突','本次无法安全冻结交接原文。请保留当前会话记录并检查消息身份。'],
  handoff_open_conditions: ['交接有待核对条件','请核对交接模型提出的条件；只补充实际缺失的材料或决定。'],
  handoff_brief_empty: ['交接未形成任务简报','请说明具体任务目标及交付要求。'],
  handoff_approval_name_required: ['步骤审批名称缺失','请提供原文中明确的审批名称和受控动作；不能猜测名称。'],
  handoff_context_unresolved: ['交接原文或材料未通过核验','请核对来源讨论、材料身份、读取状态及授权；未取得必要材料不启动。保留请求编号供排查。'],
  material_reference_invalid: ['材料引用与冻结来源不一致','请保留请求编号供排查；不要用同名文件或任意路径替代原材料。'],
  material_inventory_incomplete: ['历史材料清单不完整','本次无法确认是否遗漏必要材料。请保留请求编号；不能把重新上传当作已解决历史遗漏。'],
  material_unsupported_or_limit: ['材料超出当前读取范围','当前自动读取仅支持 UTF-8 文本、Markdown、CSV，最多8份且合计64 KiB；不支持的必要材料不会被静默省略。'],
  material_name_conflict: ['材料名称冲突','请区分实际所需文件版本，不能用名称猜测内容。'],
  material_reader_unavailable: ['当前宿主缺少原生材料读取能力','未读取实际材料。请保留请求编号及宿主版本供排查。'],
  material_original_missing: ['来源材料原件已不可用','宿主未找到该冻结版本的原件。任务尚未启动；请保留请求编号和材料引用，核对原件，不要用同名文件替代。'],
  material_integrity_mismatch: ['材料内容与冻结版本不符','未使用该材料启动任务；请核对原件版本及宿主读取回执。'],
  material_read_failed: ['来源材料读取失败','请核对原材料是否仍可访问；保留请求编号及失败阶段。'],
  material_scope_mismatch: ['材料接收节点与原授权不一致','请核对现有计划授权，修订不得扩大或暗中保留已移除的材料权限。'],
  material_assignment_missing: ['主脑未为必要材料确定接收节点','计划尚未保存。请保留请求编号供排查，不需要修改已有的材料正文。'],
  planning_input_limit: ['完整规划输入超过容量','原文、材料和流程清单合计序列化后须不超过96 KiB；尚未提交给主脑。请缩小本次材料范围，不能静默截断正文或只改材料名称。'],
  handoff_reply_invalid: ['交接模型输出字段无效','交接没有通过结构校验；请核对下方字段及请求编号，不必改写有效的任务目标。'],
  handoff_reference_invalid: ['交接消息引用无效','交接引用不是本次授权快照中的有效原文，或出现重复编号。'],
  handoff_constraint_invalid: ['交接约束与原文不一致','交接模型生成的引文或字段未通过验证，不代表原始需求无效。请保留请求编号供排查；不要手工构造约束 JSON。'],
  handoff_workflow_invalid: ['交接工作流引用无效','流程名称、版本及原文引用必须一致。'],
  explicit_workflow_unavailable:['指定流程或版本不可用','请核对当前工作区内的已发布流程编号和版本。不会自动改用其他流程。'],
  automatic_workflow_unavailable:['没有适用流程且自动生成能力不可用','请核对主脑的流程生成能力；无需预先创建固定流程。'],
  handoff_contract_invalid: ['交接契约未通过完整性检查','请核对下方字段，未通过的契约不会进入规划。'],
  handoff_correction_changed: ['交接纠错未保持原有约束','有限纠错未通过原始字段绑定检查；本次交接被拒绝，不会自动启动。'],
  handoff_context_limit: ['本次交接原文超过安全容量','请明确本次相关讨论或材料，再发送 /orc；未由此命令启动执行。'],
  semantic_unavailable: ['暂时无法理解本次任务', '任务理解模型没有返回可用结果，未由此消息启动新任务。请检查当前模型服务后重试。若有待确认的旧草稿，请同时保留此前目标及限制。'],
  semantic_model_missing: ['未选择可用的任务理解模型', '本次未启动新任务。请检查当前 DSH 会话的模型选择后重新发送原任务。'],
  semantic_busy: ['任务理解请求位已占满', '本次未启动新任务。此前的模型请求仍未结束，请稍后重发原任务，不要反复提交。'],
  semantic_input_limit: ['任务理解输入超出限制', '本次未启动新任务。请核对原目标和限制，分批补充已授权材料；不要省略必要条件。'],
  semantic_prepare_failed: ['任务理解请求准备失败', '本次未启动新任务。请检查所选模型的连接、访问权限及配置。'],
  semantic_config_mismatch: ['任务理解模型配置不一致', '本次未启动新任务。宿主实际模型、思考设置或输出上限不符合请求，请核对 DSH 的模型设置。'],
  semantic_context_changed: ['任务理解期间会话或授权已改变', '本次未启动新任务。请回到原会话，确认当前授权后重新发送原任务。'],
  semantic_stream_failed: ['任务理解模型响应中断或请求失败', '本次未启动新任务。请检查当前模型服务的连接、额度和可用性后重试。'],
  semantic_stream_incomplete: ['任务理解没有收到完整结束信号', '本次未启动新任务。模型未正常结束，或响应协议不完整；请核对当前模型服务后重试。'],
  semantic_output_truncated: ['任务理解输出达到上限', '已进行有限纠错，但仍未取得完整结构化结果，本次未启动新任务。请尝试缩小任务范围或切换支持较长输出的模型。'],
  semantic_output_invalid: ['任务理解输出格式不正确', '已进行有限纠错，但仍未取得完整 JSON 对象，本次未启动新任务。请检查当前模型的结构化输出能力。'],
  semantic_output_limit: ['任务理解响应超出安全限制', '本次未启动新任务。当前模型响应过长或事件过多，请检查模型思考设置后重试。'],
  semantic_tool_output: ['任务理解返回了不允许的工具调用', '本次未启动新任务。理解阶段不执行工具，请检查模型兼容性后重试。'],
  session_capacity: ['没有空闲的编排会话位', '同时打开的编排会话最多 8 个，而且都在使用中。请先在一个闲置会话里结束正在进行的任务或关闭该会话，再重新发送本任务。'],
  attachments_unsupported: ['附件没有被读入本次任务', '请在 Orchestra 的「任务 → 用自然语言规划任务」先生成计划，再展开「为本次任务补充材料」，选择可读步骤并授权。支持 UTF-8 的 .txt、.md、.csv，每份最多 64 KiB。'],
  only_attachments: ['这条消息只有附件，没有任务目标', '请在 Orchestra 的「任务 → 用自然语言规划任务」填写交付目标；生成计划后，在「为本次任务补充材料」选择文件和可读步骤。'],
  plan_updated: ['本次计划已更新，旧审批已失效', '材料授权或目标调整已生成新计划。请在 Orchestra 面板取回最新计划，核对是否已经启动；仅在尚未启动时重新确认。不要重复启动。'],
  plan_discarded: ['本次计划已放弃，旧审批已失效', '请核对当前计划或原运行回执。旧审批不能恢复已放弃的计划，不要重复启动。'],
  goal_empty: ['这条消息没有任务目标', '请说明要交付的结果，以及本次可使用的材料。'],
  goal_too_long: ['任务目标超过长度上限', '请把目标压缩到 2000 个字符以内，其余材料用已授权的只读文件提供。'],
} as const

type ChatErrorReason = keyof typeof ERROR_REASONS

export function isChatErrorReason(value: unknown): value is ChatErrorReason {
  return typeof value === 'string' && Object.hasOwn(ERROR_REASONS, value)
}

export function isChatPlanningIssue(value: unknown): value is PlanningIssue {
  return typeof value === 'string' && Object.hasOwn(PLANNING_ISSUES, value)
}

export type ChatErrorOutcome = { state: 'error'; code: AnyOrchErrorCode; retryable: boolean; planning_issue?: PlanningIssue; reason?: ChatErrorReason; validation_fields?: string[]; validation_codes?: string[]; planning_timeout?: PlanningTimeoutDiagnostic; diagnostic?: OrcFailure }
export type ChatErrorAction = 'start' | 'status' | 'artifact' | 'review' | 'stop'

const orcPhaseLabels: Record<OrcFailurePhase,string> = {
  command_parse:'命令解析',command_check:'命令可用性',replay:'历史回执核验',input:'原始交办检查',snapshot:'上下文快照',profile:'来源授权与历史核验',service:'服务获取',journal:'规划登记',handoff:'上下文交接',workflow:'流程定位',proposal:'计划生成与质量校验',approval:'审批确认',launch:'运行启动',record_started:'启动回执登记',
}
export function diagnosticText(outcome: Pick<ChatErrorOutcome,'code'|'diagnostic'|'validation_fields'|'validation_codes'|'planning_timeout'>):string {
  const d=outcome.diagnostic
  const fields=d?.validation_fields??outcome.validation_fields??[]
  const codes=d?.validation_codes??outcome.validation_codes??[]
  const timeout=d?.planning_timeout??outcome.planning_timeout
  return ['错误代码：'+outcome.code,...(d?['失败阶段：'+orcPhaseLabels[d.phase],'请求编号：'+d.request_key,'诊断记录：'+(d.persistence==='journal'?'已登记':d.persistence==='write_failed'?'写入失败，请保留本条回执':'仅在会话反馈')]:[]),...(timeout?['超时边界：'+planningTimeoutText(timeout)]:[]),...(fields.length?['校验字段：'+fields.join('、')]:[]),...(codes.length?['校验类型：'+codes.join('、')]:[]),...(d?.ledger_persistence==='write_failed'?['规划账本：失败记录未能写入，请保留本条回执并核对当前状态。']:[])].join('\n')
}
function startErrorDisplay(outcome: ChatErrorOutcome): readonly [string, string] {
  // Certainty about why an attempt was rejected is independent of certainty
  // about the current run. An updated/discarded plan must retain its recovery
  // instructions, even if a newer plan was independently launched meanwhile.
  if (outcome.diagnostic?.run_state === 'check_receipt') {
    if (outcome.code === 'CONFIRMATION_MISMATCH' && (outcome.reason === 'plan_updated' || outcome.reason === 'plan_discarded')) {
      const [heading, body] = ERROR_REASONS[outcome.reason]
      return ['本次请求状态需核验 · ' + heading, body]
    }
    if (outcome.reason === 'legacy_cutover_pending' || outcome.reason === 'profile_engine_unavailable') {
      const [heading, body] = ERROR_REASONS[outcome.reason]
      return [heading, body + ' 此次尝试停在准入检查；同一请求的既有结果仍以原回执为准。']
    }
    const cause = outcome.reason ? ERROR_REASONS[outcome.reason][0]
      : outcome.planning_issue ? PLANNING_ISSUES[outcome.planning_issue][0] : undefined
    return ['本次请求状态需核验', (cause ? '已知原因：' + cause + '。' : '')
      + '未能确认本次请求的最终状态。请凭请求编号查看原任务或回执，不要重复启动。']
  }
  if (outcome.reason) return ERROR_REASONS[outcome.reason]
  if (outcome.planning_issue) return PLANNING_ISSUES[outcome.planning_issue]
  switch (outcome.code) {
    case 'WORKFLOW_DEFINITION_INVALID':
    case 'WORKFLOW_VALIDATION_FAILED':
      return ['规划模型生成的计划未通过校验', '计划或流程的结构未通过校验，本次执行尚未开始。可切换主脑模型后重新发送原任务。']
    case 'COMMAND_BUSY':
      return ['规划服务正在处理其他请求', '当前没有空闲的规划执行位。请稍后重新发送原任务。']
    case 'OPERATION_TIMEOUT':
      return ['规划超时', '规划时间已用完。可在「设置 → 规划时限」延长时间，或更换主脑模型后再发送任务。']
    case 'PROTOCOL_VERSION_MISMATCH':
      return ['规划模型设置与本次请求不一致', '请检查 DSH 当前使用的主脑模型与思考设置，确认后重新发送原任务。']
    case 'VERDICT_UNSUPPORTED':
      return ['当前 DSH 宿主缺少所需的规划能力', '请检查 DSH 的 Orchestra 安装和主脑模型设置，恢复规划能力后重新发送原任务。']
    case 'WORKFLOW_NOT_PUBLISHED':
      return ['没有可用于本次任务的已发布流程', '请在 Orchestra 发布可复用的流程，再发送原任务。']
    case 'SERVICE_UNAVAILABLE':
      return ['启动任务所需的服务暂时不可用', '请检查 DSH 和主脑模型服务是否可用。服务恢复后，可重新发送原任务。']
    case 'VERDICT_POLICY_UNMET':
      return ['计划不满足执行或验收条件', '请核对固定流程及计划质量检查，不能通过放宽授权启动。']
    case 'RESOLUTION_NOT_AVAILABLE':
      return ['无法唯一确定本次执行对象', '请核对指定流程、版本或当前审批状态。']
    case 'CONFIRMATION_MISMATCH':
      return ['计划或授权已变化', '请回到当前来源会话核对最新的计划和授权范围。']
    case 'FORBIDDEN':
      return ['当前会话或工作区授权无法启动任务', '请检查原会话和工作区授权是否仍有效，并确认主脑模型可用。']
    case 'PAYLOAD_SCHEMA_INVALID':
      return ['本次任务参数或契约未通过校验', '请核对失败阶段及字段；这不代表任务目标字数不符合要求。']
    case 'CONFIRMATION_REQUIRED':
      return ['这条消息没有可查询的任务回执', '如需交办新任务，请在当前会话发送 /orc 任务内容。']
    case 'OPERATION_ID_CONFLICT':
      return ['这条消息与已有的接单记录冲突', '若要交办新的任务，请发送新的 /orc 命令。']
    default:
      return ['未能启动本次任务', `Orchestra 没有返回成功的接单回执（${outcome.code}）。请核对本次规划失败记录。`]
  }
}

function errorDisplay(outcome: ChatErrorOutcome, action?: ChatErrorAction): string {
  if (outcome.reason) return ERROR_REASONS[outcome.reason].join('')
  switch (outcome.code) {
    case 'NOT_FOUND':
      return action === 'artifact' ? '这次运行里没有找到该文件。请先查看已登记的文件，再选择要打开的一份。'
        : action === 'status' ? '这次查询没有找到匹配的任务。请在 Orchestra 面板选择要查看的任务。'
        : '当前会话中找不到对应的任务或处理事项。请回到原会话，或在 Orchestra 面板打开对应任务。'
    case 'FORBIDDEN':
      return '当前会话无法执行这项操作。请回到发起任务的会话，打开对应任务或待办后重试。'
    case 'CONFIRMATION_REQUIRED':
      return '这项操作需要人工确认。请在 Orchestra 面板打开待办处理。'
    case 'CONFIRMATION_EXPIRED':
    case 'DECISION_REVISION_CONFLICT':
    case 'CONFIRMATION_MISMATCH':
      return action === 'artifact'
        ? '文件内容与登记记录不一致，暂时无法展示。请核对该文件的来源并重新登记。'
        : '这次确认已经失效或待办内容已更新。请重新打开待办，核对当前内容后再决定。'
    case 'OPERATION_EXPIRED':
      return action === 'artifact' ? '文件已超过保留期限。请联系负责这项任务的人获取原件。'
        : '这项操作已过期。请从 Orchestra 面板重新打开对应任务后再试。'
    case 'EVIDENCE_SOURCE_UNAVAILABLE':
      return '当前无法读取所需的文件内容或核验材料。请打开对应步骤核对材料是否已登记。'
    case 'RESOLUTION_NOT_AVAILABLE':
      return action === 'artifact' ? '这份文件暂时无法在聊天中打开。请在 Orchestra 面板的产物列表选择对应文件预览或下载。'
        : action === 'status' ? '当前会话里有多个同名任务。请在 Orchestra 面板选择要查看的任务。'
        : '当前不能在聊天中处理这项待办。请到 Orchestra 面板查看可用操作和所需材料。'
    case 'RANGE_TOO_LARGE':
      return '本次读取超出限制。请缩小查询范围，或在 Orchestra 面板选择具体文件。'
    case 'PAYLOAD_SCHEMA_INVALID':
      return '这次操作的参数不完整。请说明要查看的任务、文件或待办。'
    default:
      return outcome.retryable
        ? 'Orchestra 暂时无法完成这项操作。请刷新任务状态后再试。'
        : 'Orchestra 无法完成这项操作。请在面板打开对应任务查看当前状态。'
  }
}

export function describeChatError(outcome: ChatErrorOutcome, action?: ChatErrorAction): { heading: string; body: string } {
  if (action === 'start' || outcome.diagnostic?.run_state === 'check_receipt') {
    const [heading, body] = startErrorDisplay(outcome)
    return { heading: `Orchestra ${heading}`, body: body + '\n' + diagnosticText(outcome) }
  }
  return { heading: 'Orchestra 未能完成本次操作', body: errorDisplay(outcome, action) + '\n' + diagnosticText(outcome) }
}
