# dsh-orchestra 设计审计台账

用途：把每一轮独立审计的结论按统一口径记下来，好看清「问题是在变多、变少，还是只是变难」。统计口径说明在末尾。

## 一、逐轮记录

### S6 生产升级与任务核验

| 日期 | 候选 | 结果 |
| --- | --- | --- |
| 2026-12-03 | `564ba893` | 独立代码审计有条件通过。两套数据目录分别通过正式旧包和修复包的冷加载验证。正式 Desktop 升级和真实回环验收尚待完成。[专项报告](audits/S6-production-upgrade-independent-audit-round1.md) |

### Orchestra 0.1.0 正式版

| 日期 | 候选提交 | 独立审计与实机结果 |
| --- | --- | --- |
| 2026-12-02 | `c6c60282` | 第一轮发现 3 项 P2。全局审批摘要漏掉已停止信息，旧通知标题找不到同一待办，双语 README 引用的动图尚未进入候选。见[第一轮审计](audits/S6-orchestra-0.1.0-release-independent-audit-round1.md)。 |
| 2026-12-02 | `93dc5c1c`、`aab5ee00` | 审批中心和详情经隔离 Desktop 复核，附件原件、具名审批和新任务交付有真实回执。补充提交收录了动图。原 H3 会话在重新打开并受控重启后仍缺一条纠正通知，单独续修。见[第二轮审计](audits/S6-orchestra-0.1.0-release-independent-audit-round2.md)和[桌面验证记录](reviews/orchestra-0.1.0-release.md)。 |
| 2026-12-03 | `f75030fb` | 复现了宿主先恢复会话、后打开共享账本时漏发回执的问题。修复了来源发现，保留原消息编号及人工核验。17 个工程阶段通过，此次产物留作中间记录。见[第三轮审计](audits/S6-orchestra-0.1.0-release-independent-audit-round3.md)。 |
| 2026-12-03 | `f433ec81` | 正式候选 17 个工程阶段通过，完整回归 2,768 项通过、10 项按条件跳过。隔离 Desktop 验证 H3 补发一次、新旧运行与步骤用时、来源会话原件，以及 3,571 个文件的发布前恢复点和正常复开。见[第四轮独立审计](audits/S6-orchestra-0.1.0-release-independent-audit-round4.md)和[完整验证与恢复范围](reviews/orchestra-0.1.0-release.md)。 |

### S6 终末地动效专项审计

| 日期 | 轮次 | 候选提交 | 结论 | P0 | P1 | P2 | P3 | 范围与遗留 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | 1 | `93031443` | 专项通过 | 0 | 0 | 0 | 1 | 可选 Endfield 的局部入场、按钮、导航、字标、真实加载/回执及详情退出；三项预审展示/兼容问题均已关闭。新增38项动效用例，最终客户端397通过、1条件跳过，类型/退役检查及生产构建通过。全量2629通过、6项既有失败、12跳过，精确失败集合与干净基线一致；初次临时空间耗尽日志单列，最终使用任务TMPDIR。P3承接原OFL排版，本轮无新增未关闭问题。没有真实浏览器动态或Windows DSH验收，不签G5/G6。[独立审计](audits/S6-endfield-motion-independent-audit-round1.md) · [验证记录](reviews/endfield-motion-validation-2026-12-01.md) |

### S6 双样式专项审计

| 日期 | 轮次 | 候选提交 | 结论 | P0 | P1 | P2 | P3 | 范围与遗留 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | 1 | `fc2cfa48` | 专项通过 | 0 | 0 | 0 | 1 | 保留经典默认，新增浅色终末地样式、共享顶栏/设置切换及偏好持久化；输入、选择、焦点、滚动和业务门控保持。最终客户端359通过、1条件跳过，类型及同生产输入构建通过；初始两项颜色声明测试问题已修复，六项既有全量失败和G08新观测分别保留，原参数G08基线/候选诊断通过。P3为原样OFL行末空格，接受保留。阶段截图不作为最后修订或后续动效验收；浏览器回看受URL策略限制，Windows DSH未运行，不签G5/G6。[独立审计](audits/S6-endfield-style-independent-audit-round1.md) · [验证记录](reviews/endfield-style-validation-2026-12-01.md) |

### S6 展示优化专项审计

| 日期 | 轮次 | 候选提交 | 结论 | P0 | P1 | P2 | P3 | 范围与遗留 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | 1 | `1ca45233` | 专项通过 | 0 | 0 | 0 | 0 | 全局任务、流程详情、审批、记忆与共享框架展示优化；菜单彩条规范偏差已修复。最终类型检查、347项客户端用例及构建通过，宽屏/390px预览已核对。同步前后候选Git tree完全一致，已独立复核。全量检查的历史对象与旧夹具失败经干净基线对照，未改断言消除失败；Windows DSH实机未执行，不重签G5/G6。[独立审计](audits/S6-ui-presentation-independent-audit-round1.md) · [验证记录](reviews/ui-presentation-validation-2026-12-01.md) |

### S6 协作开销专项审计

| 日期 | 轮次 | 候选提交 | 结论 | P0 | P1 | P2 | P3 | 范围与遗留 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-26 | 1 | `38beb4ab` | 未通过 | 0 | 1 | 0 | 0 | 同一条真实发送回执从 505 缩到 206 字节。T09 规划续写成功后因沿用请求头被误拒，尚未建立运行。[第 1 轮](audits/S6-coordination-overhead-independent-audit-round1.md) |
| 2026-11-26 | 2 | `19b5208c` | 有条件通过 | 0 | 0 | 1 | 0 | 终版 T04、T06、T09 均在官方桌面完成。T06 重发只留一条请求，A 只查一次。终态账本和插件通知准确，来源模型误报了关闭原因。[第 2 轮](audits/S6-coordination-overhead-independent-audit-round2.md) |
| 2026-11-26 | 3 | `787572df` | 有条件通过 | 0 | 0 | 1 | 0 | T06 在 2.038 秒关闭，原会话准确显示原因和两份计算原件，通知未另开模型回合。T09 由 DevKit 派发并得到真实循环拒绝。T04 出现迟到答复触发的两次无效重写，原件完整。[第 3 轮](audits/S6-coordination-overhead-independent-audit-round3.md) |
| 2026-11-26 | 4 | `b9437cef` | 通过 | 0 | 0 | 0 | 0 | T04 的 A 在登记后 30 毫秒收到 B 的答复，下一次模型请求只保留读取和反馈操作，重复登记正文从 1430 字符降到 0。C 读两份原件，净收入 900 元，三项验收通过。[第 4 轮](audits/S6-coordination-overhead-independent-audit-round4.md) |

### S6 执行会话专项审计

| 日期 | 轮次 | 候选提交 | 结论 | P0 | P1 | P2 | P3 | 范围与遗留 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-11-25 | 1 | `d0c10a50` | 通过 | 0 | 0 | 1 | 0 | 原会话七个用例完成实机核验，日用 Orchestra 已加载。暂缓但尚未启动的任务在桌面重启后需要重述。[独立审计报告](audits/S6-task-session-reliability-independent-audit-round1.md) |
| 2026-11-26 | 2 | `8c5f7ca0` | 未通过 | 0 | 2 | 1 | 0 | 拆成两条消息时可漏掉人数限制；汇报求助状态可能被误认成缺数授权；文件型成果的标题和序号可能丢失。[第 2 轮](audits/S6-task-session-reliability-independent-audit-round2.md) |
| 2026-11-26 | 3 | `cd6e8851` | 未通过 | 0 | 2 | 0 | 0 | 上轮三项已修复。真实流程二选一时可能高估并行人数，单纯汇报审批状态可能被误认成缺数授权。[第 3 轮](audits/S6-task-session-reliability-independent-audit-round3.md) |
| 2026-11-26 | 4 | `4ce0b93b` | 未通过 | 0 | 1 | 1 | 0 | 真实停止后存在只有阻塞事件、没有可办核验卡的运行。另发现看板待办在分页后仍扫描历史数据。[第 4 轮](audits/S6-task-session-reliability-independent-audit-round4.md) |
| 2026-11-26 | 5 | `8e3d0fcf` | 有条件通过 | 0 | 0 | 1 | 0 | 上轮两项在实机和严格性能原件中关闭。T07 的两份长报告首次登记时附上正确标题仍被拒收，导致逐字重发 6575 个字符。[第 5 轮](audits/S6-task-session-reliability-independent-audit-round5.md) |
| 2026-11-26 | 6 | `e4dc739a` | 未通过 | 0 | 1 | 1 | 0 | 两份历史报告的原参数首发均成功。原题 T10 曾在任务建立前被引文校验挡住，同时发现部分合法业务标题仍受文件名限制。[第 6 轮](audits/S6-task-session-reliability-independent-audit-round6.md) |
| 2026-11-26 | 7 | `fc2b8d4c` | 未通过 | 0 | 1 | 0 | 0 | 业务标题修复已通过。本地两种错误分类能把「不联网」并入人数或重派指令，最终执行合同缺失联网限制。[第 7 轮](audits/S6-task-session-reliability-independent-audit-round7.md) |
| 2026-11-26 | 8 | `00560edd` | 未通过 | 0 | 1 | 0 | 0 | 两种错误分类已修复。T10 在真实求助窗口停止后信箱关闭，重开后两名代理已有停止回执，原运行却仍无终态和可办卡。[第 8 轮](audits/S6-task-session-reliability-independent-audit-round8.md) |
| 2026-11-26 | 9 | `a02357cf` | 未通过 | 0 | 1 | 0 | 0 | 旧运行在同库重开后自行关闭并通知来源。已取消、没有交付也没有可办理事项的任务仍错误占用待办。[第 9 轮](audits/S6-task-session-reliability-independent-audit-round9.md) |
| 2026-11-26 | 10 | `f6f97857` | 未通过 | 0 | 1 | 1 | 0 | 同库待办、新任务停止与重启均通过。T06 的真实规划在输出上限处丢单，T07 一份已登记的原件又生成了 4868 字符并遭拒。[第 10 轮](audits/S6-task-session-reliability-independent-audit-round10.md) |
| 2026-11-26 | 11 | `f5eee562` | 通过 | 0 | 0 | 0 | 0 | 原题 T06 在同款模型完成，截断由同会话限次恢复覆盖。T07 三份原件各登记一次，具名打开，后续查询仅读第三份。独立审计建议结束专项。[第 11 轮](audits/S6-task-session-reliability-independent-audit-round11.md) |

### S5 开发审计

| 日期 | 基线 | 结论 | P0 | P1 | P2 | 范围 |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-11-18 | `9ee9e2b` | 未通过 | 0 | 3 项发现，1 项恢复闭环未完成 | 4 项修复，另留 1 项证据语义风险 | [S5 开发审计与修复记录](audits/S5-development-audit-2026-11-18.md) |
| 2026-11-19 | `de7936f`（修复提交 `fea8008`） | 修复完成，本轮未派独立审计 | 0 | 6 项 P1 全部修复并补回归用例（P1-03b 实现完成，回归测试文件本轮未写） | 3 项 P2 本轮未处理，另留 1 项 P3 状态键约定偏差 | [S5 P1 修复与证据](audits/S5-p1-fix-round-2026-11-19.md) |
| 2026-11-19 | `925e2e5` | 本批有条件通过，G5 未签 | 0 | 0 | 1 项既有自动生成流程的回归证据缺口 | [跨节点反馈与返工独立审查](audits/S5-rework-development-audit-2026-11-19.md) |

首轮从 `be2f2b4` 开始复核历史问题和 G5 全部 73 项，见 [S5 第 1 轮独立审计](audits/S5-independent-audit-round1.md)。第二轮从 `a21e813` 开始，范围为成果版本切换、15 项定向验收与前置门证据漂移。冻结候选、裁决和遗留计数以 [S5 第 2 轮独立审计](audits/S5-independent-audit-round2.md) 为准。[G5 复核矩阵](reviews/S5-g5-item-map.md) 给出逐项复现入口与证据文件。

G1–G5 签署依赖的专项从 `01b3571` 开始。候选范围、默认联检与五道门各自的技术裁决见 [S1 第 73 轮](audits/S1-independent-audit-round73.md)、[S2 第 74 轮](audits/S2-independent-audit-round74.md)、[S3 第 25 轮](audits/S3-independent-audit-round25.md)、[S4 第 5 轮](audits/S4-independent-audit-round5.md)及 [S5 第 3 轮](audits/S5-independent-audit-round3.md)。

### 历史设计审计

| 轮次 | 审的范围 | 结论 | 致命 | 加固 | 小项 | 这一轮挖出来的主要性质 |
|---|---|---|---|---|---|---|
| 1 | 第一、二段 | fail | — | — | 11 条 | 骨架级硬伤：回写「接收/接受」不分、超时从派发起算、重启只救已超时、上下文随节点数平方增长、回写身份无防、payload 自由文本、判定规则无执行模型、重试打回语义缺、SQLite 读写分离误解、与原生双账本、接入无回执契约 |
| 2 | 第一、二段 | fail | 2 | 10 | — | 执行载体自相矛盾、orphan sweep 覆盖不全、received 阶段多余、started 靠模型自报、外部验证与「引擎不执行工具」冲突、重试缺副作用策略、会话存活未分三态、事件投递语义缺失、checkpoint 与实例锁不成立、payload 契约过重 |
| 3 | 第一、二段 | **pass**（附四条在案） | 0 | 0 | 0 | 会话池上限与归档、活跃数由 slot 租约限制、ctx.agents.get 空值按「判不准即 orphan」、补两类并发测试 |
| 4 | 第三段 v1 | fail | 1 | 8 | — | 批次边界按类型切应改按来源、tool_runner 成第二执行组件、wait 唤醒排队丢事件、parallel 与单活跃投递互斥、decision 缺 N/A、子工作流递归哈希、branch 措辞 |
| 5 | 第三段 v1 | fail | 2 | 6 | 2 | resume 不看不可逆标志会重放、工具闭包绑旧引擎、子图 visited key 未定义、wait 事件丢失、parallel 无未结算语义、slot 无心跳、decision 缺「等人」态、artifact 缺类型分支 |
| 6 | 第三段 v1 | fail | 3 | 5 | — | 独立进程缺宿主锚点与收尸、代次没进 CAS 的 WHERE、原子性边界自欺、能力矩阵未校验声明与实现、wait 边沿触发、parallel 无 run 级结算、never_started 计时混排队、sweep 漏 indeterminate |
| 7 | 第三段 v1 | fail | 3 | 5 | — | 缺 executor.cancel 与事件重放、三个态未进恢复表、blocked 缺回派边、watchdog 与 drain 无交接、60 分钟写成全局常数、decision 缺终态、verifier 证据半闭合、prev_hash 不是真链 |
| 8 | 第三段 v1 | fail | 3 | 5 | — | 桥缺 cancel 与事件重放、三个态未进恢复表、blocked 缺回派边、watchdog 与 drain 只有锁没有交接、不可逆 60 分钟全局化且心跳依赖主循环、decision 缺终态、verifier 缺证据来源、哈希链可重算 |
| 9 | 第三段 v1 | fail | 3 | 5 | — | 引擎改独立进程后的所有权与收尸、代次进 WHERE、原子性边界写实、能力矩阵校验、wait 边沿触发、parallel 的 run 级结算、启动计时与排队计时混、sweep 漏 indeterminate |
| 10 | 第三段 v1 | fail | 3 | 5 | — | 桥 RPC 表补全（cancel/runTool/事件订阅）、sweep 恢复表逐态映射、blocked 拆前后两条边、控制面加 service.state、不可逆时限按节点/工具级、心跳独立线程、decision 加终态、证据与核验策略分离、哈希链移到 append-only 事件表 |
| 11 | 第三段 v1 | fail | 2 | 8 | — | 超时把「立围栏」与「动作停下」混成一件、恢复表一一映射没闭合、blocked_pre 入口与租约写错、run 单枚举表达不了并存状态、核验基线可被作者写空、桥缓冲归档后归属、任务会话仍带工具、runTool 边界只写四个字 |
| 12 | 第三段 v1 | fail | 2 | 5 | 1 | stopping 的计时锚点与兜底、blocked_pre 的租约与 CAS、run 对外投影、passCondition 未受约束、stopping 依赖桥、保留期与 dispose-ack 口径、run 终态前置条件、runTool 禁用后的证据链 |
| 13 | 第三段 v1 | fail | 5 | 6 | — | 插件卸载与宿主死亡分不开、stopping 迁出后脱离监管、「放弃」无合法目标、计时锚点仍未落在真起跑时刻、弱证据可被作者滥用、sweep 恢复不查期限、旧定时器仍能推走节点、桥恢复可无限延期、run.resumed 条件不全、跨行线性化与代次持久化、证据分强弱、裁决合并去重 |
| 14 | 第三段 v1 | fail | 5 | 4 | — | 先问能不能停再决定立围栏、迟到完成被自己的时限挡掉、代次没进执行器回写、插件与宿主死亡仍无法区分、abandon_ack 三出口没闭环、启动层把「没观测到」当「没发生」、裁决出口没进状态机、两个 60 秒并存、版本残留 |
| 15 | 第三段 v1 | fail | 5 | 6 | 1 | 代次双重语义、围栏撤销无回写通道且 whenIdle 无出口、启动层「不明」被塞进 stopping、executor 报不出「没发过 tool.call」、continue_wait 与 decision 行自相矛盾、abandon_ack 与迁移表冲突、终态 CAS 不查活跃 decision、未结算集合生命周期、派生无单一来源、弱证据闸门可绕、called_no_start 被当执行中、桥缓冲无上限 |
| 16 | 第三段 v1 | fail | 7 | 4 | 1 性能项 | 代次矩阵化、被挡回写要有幂等账、timing_out 恢复同步、continue_wait 回边、结论态收口边、startup_unknown 补齐 kind 与出口、桥预算只作用于没开跑的节点、confirm_started 锚点与拒绝、abandon_ack 改 run 级键、三个出口的副作用、capability 覆盖全部节点、派生不许全量扫描 |
| 17 | 第三段 v1 | fail | 4 | 6 | 2 | startup_unknown 缺执行器回写边、迁移表与启动层判定冲突、abandoned_unverified 与 run succeeded 可同时成立、capability 与 compensable 自相矛盾、三个出口的 executor 落点没写完、registry 与旧标量双来源、恢复路径缺代次自增、registry 查重与应用未同事务、confirm_started 是死路、capability 仍漏执行面、run 级唯一键在 SQLite 下不成立、registry 不在哈希链上 |
| 18 | 第三段 v16 | fail | 3 | 5 | 2 | startup_unknown「仍活」分支无时钟也不在 paused_bridge_missing 五态内、「已失联」分支未拆到 deleted/未知/桥断、abandoned_unverified 的独立确认停止无迁移也无字段、display_status 与 succeeded_with_unverified 冲突且无 run 事件、startup_unknown→done/failed 不继承 schema/判定/证据门、超时表绕过「先问停不停得下来」、startup_unknown 的迟到 report 无账可入、补偿证据只有要求没有事件名与字段、verdict 归类与 Ga 初始化时点不一致、「已在正文生效」检查口径要改成机器可判定 |
| 19 | 第三段 v17 | fail | 9 | 3 | 0 | indeterminate_side_effect 无出边、orphaned 未列终态也无 replacement、verifying 没有时钟、startup_unknown 四支的钟与出口清理没写全、两个 120 秒钟没有先后且桥预算无持久字段、stopping 缺人裁决行（confirm_applied 无迁移）、stopped_at 被当成 succeeded 的通行证、pending_irreversible_children 只硬编码四态、compensable 的前向动作过不了能力闸门、applyReport 只有文字复用没有单一入口、迟到 report 只留账不阻断会重复副作用、succeeded_with_unverified 与 failed 的边界没写死 |
| 20 | 第三段 v18 | fail | 10 | 2 | 0 | failed_with_unverified 只进终态集合没有入边、stopped_at 仍被当成副作用没发生的通行证、run 终态 CAS 不按子节点结果分叉、applyReport 缺 attempt 且新 attempt 把 Ga 重置成 1、continue_wait 的 approved→pending 与结论落地即 closed 互相抵消、verifying 与 timing_out 在桥断期间钟没口径且 verify_* 未清、startup_unknown 出口仍有两处不闭合、report_contradicted 只有 kind 没有挂起态与过期规则、证据门不是统一可执行路径且人工裁决可绕过、capability 规则自相矛盾致 compensable 不可达 |
| 21 | 第三段 v19 | fail | 6 | 4 | 4 | 重试行模型自相矛盾（同一行 attempt+1 与「新 attempt 必新行」并存）；桥断口径三套（continue_tracking 两支、watchdog 暂停与桥断预算两个时间基、paused_bridge_missing 与 startup_unknown 互撞）；人工证据门自相矛盾（attested 既要 evidence_id 又说不作验证证据）；report_contradicted 有挂起格却没有出口闸门，decision 表也没有 uphold_report / uphold_decision 的落点；confirm_not_started 缺 executor 三支；终态集合四处重复；另有三条措辞口径 |
| 22 | 第三段 v20 | fail | 3 | 5 | 4 | 约束写成了句子而不是数据库：UNIQUE(node_run_id, attempt) 在新 attempt 必换行时形同虚设；桥断仍从三处漏进 startup_unknown；hang_reason IS NULL 只在总则、逐行漏十处。另有三处落点缺失（uphold_report 无用例、状态未知重查不明无处可去、started→done 的时点判反）与一处键冲突（decision 四列键撞既有 partial index）；M-06 缺 has_tool_call 拒绝路径；四条措辞把五条分支写成四条 |
| 23 | 第三段 v21 | fail | 3 | 3 | 2 | 冲突裁决的另一半没写死：uphold_decision 无独立迁移行、无执行用例、目标仍写 queued；uphold_report 从 startup_unknown 迁出不清钟；裁决收口代次把 uphold_report 统写 Gr；confirm_started 被错误对称成 has_tool_call=true 即拒（应只拒 confirm_not_started）；另有「两条 resolution 行」例外只列两处、Gr+1 包住终态出口两条措辞 |
| 24 | 第三段 v22 | fail | 1 | 1 | 2 | 裁决终态出口代次互斥：L231/L279/L281/M-60/§3.4n 第 1 条仍带 Ga，与 §3.4h「裁决收口类只 Gr、唯一例外 uphold_report」冲突；M-60 缺新行 origin_node_run_id、attempt=旧+1 与 failed 支断言；另两处措辞（L288 路径数、L803 历史 M-59 代次） |
| 25 | 第三段 v23 | **pass** | 0 | 0 | 3 条措辞观察 | v23 按第 24 轮 4 条落稿：L231/L279/L281/M-60/§3.4n 第 1 条删终态出口的 Ga，只留 Gr；M-60 补 origin_node_run_id、attempt=旧+1、failed 支 status=failed 且不建新行；L288 补「共三处路径」，L803 补「v22 起不占 Gr」；§3.4n 降 HISTORY，新增 §3.4o [CURRENT] 四条清单；版本升 v23（866 行）；第二十五轮 7 项全过，判 pass（0 致命 / 0 重大 / 3 条非阻断措辞） |

## 二、几件能算出来的事

**轮次与问题数不是一条下降曲线。** 第一段三轮收敛（第三轮 pass）；第三段从第 4 轮起一路 fail 到第 17 轮，致命项在 1–7 之间摆动，加固项长期在 4–8 之间。总数不减。

**原因不是「没改对」，是范围一直在长。** 每写一段新内容就回头和前面所有规则对照，新旧撞车本身是新问题；每加一个状态格就多一对要核对的边。第 13 轮之后新增的 startup_unknown、stopping、abandoned_unverified、report_registry，全是为了让规则可执行才长出来的格子——格子刚长出来时干净，长到十几轮才被看出毛病。

**性质在变硬。** 早期挖的是「两段话自相矛盾」；中后期挖的是边界与竞态：旧 attempt 的队头挡住当前 attempt、旧定时器推走已续期的节点、SQLite 里带 NULL 的唯一约束不生效。这类要跑起来才碰得到，纯纸面想只会越想越细。

**致命项的来源在换。** 第 11–17 轮的致命项几乎都出在「人裁决之后节点去哪」「不可中断动作还在跑怎么办」「代次与围栏谁说了算」这三处——它们不是新设计出来的，是前面每一轮修一处、就挤出一处。第 18 轮又集中到另一族：「半态的时钟与出口没写全」——startup_unknown 一旦拆成两支，两支各自都要时钟、证据门、迟到回写与账目位置，第十八轮把这一族一次挖出三条致命。

**第 18 轮之后仍不能收口。** 审计给出的收敛判断是：结构性/致命 8 条（含 1 条补偿证据契约）、措辞/口径 2 条、性能 0 条，尚未到可进第四段。性能这一类从第 16 轮起已经清零，说明剩下的确实集中在语义而不是速度上；致命项集中在 startup_unknown 这一个半态的两支上，而这一支是第 15 轮才长出来的格子，到第 18 轮才被审到四层不齐（时钟、证据门、迟到回写、账目位置）。

**第 19 轮之后仍不能收口。** 审计给出的收敛判断是：结构性/致命 12 条（9 条致命 + 3 条重大结构性）、措辞/性能/文档卫生 0 条，仍未到可进第四段。最易低估的风险是：`stopped_at` 只证明动作不再跑、不证明副作用没发生，把它当 `succeeded` 的通行证，会让一笔已写出、只是不再动的副作用从 `succeeded_with_unverified` 里消失。这一轮的致命项开始成族地落在同一件事上——**半态没有自己的时钟、证据门、迟到回写路径和账目位置**：indeterminate_side_effect 无出边、orphaned 未列终态、verifying 无时钟、startup_unknown 四支清理不齐，都是这一族。主人 15:39 的口径「状态机啃得更死一点，毕竟这是流程的核心」正是对症的：审计火力从措辞转向状态机本身，第十四条硬教训里的「半态要有出口」「超时是两件事」「恢复表逐态闭合」「时限分层」「证据分强弱」在这一轮被逐条兑现成检查项。

**第 20 轮之后仍不能收口。** 审计给出的收敛判断是：结构性/致命 10 条、契约/高优先 2 条、措辞/性能/文档卫生 0 条，仍未到可进第四段。这一轮的致命项不再分散在「半态时钟」一族，而是**收尾判据**一族——`failed_with_unverified` 只进了终态集合没有入边、`stopped_at` 仍被当成「副作用没发生」的通行证、run 终态 CAS 不按子节点结果分叉、capability 规则自相矛盾导致 compensable 分支不可达、证据门由调用方传 policy 所以人工裁决可绕过。审计点出的最易低估风险是一句话：**「节点终态」不等于「run 可以成功」**——`failed / timeout / orphaned / failed_with_unverified` 都是终态，若 run 只查「无非终态 node_run」，账本会在工作失败或失联时收成 `succeeded`；叠加 `stopped_at` 只证明动作停了、不证明副作用没发生，就会在现实仍可能落刀时把账做平。这与第十四条硬教训里的「停止不等于结算」「证据分强弱」同源，但此前都停在字段级，没有落成一条可执行的判定。

**第 20 轮之后，v19 已按 12 条落稿。** 2026-11-11 19:08 设计稿升 v19（769 行，SHA256 前缀 4C50EB6B41732026），#7–#12 逐条落进正文：startup_unknown 只留 unknown_watchdog 一个钟、report_contradicted 有挂起格与两个 resolution、applyReport 内部加载 policy 且人工裁决同走 evaluateEvidence、capability 三值推导与加载期用例、already_stopped 两条出边与 confirm_not_started 闸门、§14 行级唯一约束；另补行→幂等键对照表与 M-01…M-56 逐行用例。第二十一轮审计已送，等结论；未过之前不动第四段。

**第 21 轮之后 v19 被判 fail。** 结论是 6 致命 + 4 重大 + 4 措辞。这一轮的性质不是新格子不够，而是同一件事被写成了两三套：重试一处写旧行 attempt+1、一处写新 attempt 必新行；桥断期间 continue_tracking、watchdog 暂停与桥断预算各有一套时间基；人工证据门对 attested 既要求 evidence_id 又说只作状态事实；report_contradicted 造了挂起格却没有出口闸门，decision 表也没有 uphold_report / uphold_decision 的落点；confirm_not_started 的 executor 闸门比 confirm_started 少了三支；终态集合在 §8 与 §3.4j 各写了一份；§14 只覆盖四类行级唯一约束。

**v20 已按 14 条落稿。** 2026-11-11 19:27 设计稿升 v20（809 行，SHA256 前缀 0C90060F7D0ACFCC；19:24 落稿后自检又修正回写边计数与 deleted 例外三处）：重试一律新建行、旧行落中性终态 superseded；桥断只走 bridge_absence_accumulated 一个时间基、continue_tracking 只对 executor 仍活且桥可用开放；confirm_applied / confirm_not_applied 必须走 evaluateEvidence，confirm_started_attested 豁免只记 attestation_id；两格迁出一律带 hang_reason IS NULL；applyReport 加第 6 参 decision、decision 表补 uphold 映射；confirm_not_started 补四支 executor.state；终态集合只在 §8 写一份并含 superseded（run 级五个名字）；另补 §3.4l [CURRENT] 十四条清单。第二十二轮审计待送。

**第 22 轮之后 v20 被判 fail。** 结论是 3 致命 + 5 重大 + 4 措辞。性质是「约束写的是句子，不是数据库」：UNIQUE(node_run_id, attempt) 在新 attempt 必换行时形同虚设；桥断从三处仍能进 startup_unknown；hang_reason 闸门只写在总则、逐行漏了十处。另有三处落点缺失（uphold_report 没有用例、状态未知重查不明无处可去、started→done 的时点判反）与一处键冲突（decision 四列键撞既有 partial index）。

**v21 已按 12 条落稿。** 2026-11-11 20:05 设计稿升 v21（838 行，SHA256 全值 AE771DB18D7CFBEC30C5832D3416D69DA7D873BC239120ADAFA34F9DF4D885B0）：唯一约束改 UNIQUE(run_id, node_id, attempt) 并补 origin_node_run_id 部分唯一索引，M-58 加「换新 node_run_id 仍被拒」；桥断入口从三处删除，只留 startup_timeout；hang_reason IS NULL 逐行内联十三处，例外仅清 hang 与桥断边；M 扩到 M-59；状态未知重查不明统一落 RESOLUTION_NOT_AVAILABLE；started→done 改 now <= effective_deadline_at；decision 唯一键统一 (node_run_id, kind) partial index；M-06 补 has_tool_call=true 的五条分支；四条措辞与三处引用订正；另新增 §3.4m [CURRENT] 十二条清单，§3.4l 降为 v20 历史。第二十三轮已送，未过之前不动第四段。

**第 23 轮之后 v21 被判 fail。** 结论是 3 致命 + 3 重大 + 2 措辞。性质是「冲突裁决的另一半没有落成可执行路径」：uphold_decision 只有一句「维持原裁决」，没有独立迁移行、没有清钟、没有执行用例，目标还写着旧 queued；uphold_report 从 startup_unknown 迁出不清 startup_unknown_deadline_at；裁决收口的代次矩阵把 uphold_report 统写成 Gr；confirm_started 被错误对称成 has_tool_call=true 即拒，实际该闸门只作用于 confirm_not_started。

**v22 已按 8 条落稿。** 2026-11-11 20:0x 设计稿升 v22（854 行，SHA256 全值 0A73DB61550D462797AFA1511AD58A9959F5566FA19C8C54F399FF478B65FE1B）：新增 uphold_decision 独立收口行与 M-60，D2 落 rejected+closed、节点按 D1 的 decision_id+revision 收口，清 hang 与 startup 钟，幂等落 superseded 并回写双指针、不可重试 failed、迟到 report 标 stale；uphold_report 的 CAS 补「来源 startup_unknown 时清钟」，M-59 加断言；代次矩阵与一句话判据补 uphold_report 走 Ga 的例外；L139/L443 改成「旧行 superseded + 新建 queued 新行 / 不可重试 failed」；has_tool_call=true 只拒 confirm_not_started，补 M-61；「两条 resolution 行」例外改三处；Gr+1 只给需重新武装的出口；M 扩到 M-01…M-61；新增 §3.4n [CURRENT] 八条清单，§3.4m 降为 v21 历史。第二十四轮已送，未过之前不动第四段。

**第 24 轮之后 v22 被判 fail。** 结论是 1 致命 + 1 重大 + 2 措辞。性质不是新规则缺，而是同一迁移的 CAS 代次写成两套：L231/L279/L281 三个人裁决终态出口、M-60 与 §3.4n 第 1 条都带 action_generation=Ga，而 §3.4h 明写裁决收口类用 Gr、唯一例外是 uphold_report；照 §3.4h 实现会过不了 M-60，照 M-60 实现又违反矩阵。M-60 还只断言 superseded 支回写 replacement_node_run_id，缺新行 origin_node_run_id、attempt=旧+1 与 failed 支不建新行。

**v23 已按 4 条落稿。** 2026-11-11 19:59 设计稿升 v23（866 行，SHA256 全值 2E529CDC209F8A2D538F3C5A987D429244040E8F54450708FAE7A2338150B054）：L231/L279/L281/M-60/§3.4n 第 1 条删掉终态出口的 Ga，只留 rearm_generation=Gr；M-60 补 origin_node_run_id、attempt=旧+1、failed 支 status=failed 且不建新行；L288 补「共三处路径」，L803 补「v22 起不占 Gr」；§3.4n 降 HISTORY，新增 §3.4o [CURRENT] 四条清单；M 总数仍 M-01…M-61。第二十五轮已送，未过之前不动第四段。

**第 25 轮 pass。** 2026-11-11 20:04 收到结论：7 项全过，0 致命、0 重大，只有 3 条非阻断措辞（旧历史标题仍指 §3.4n、L803 同句仍写 Gr、§3.3 未带 report_contradicted 不落 expired 例外）。第三段达到收口条件，按主人口径进第四段；措辞留到第四段一并清理。

**审计子代理的任务就是挑刺**，它会一直找下去。其中「加固项」本质是加保险而非缺陷，保险没有归零的那天，这条线就不该按「清零」验收。

## 三、收敛判据（自定，用于第四段起的门禁）

不按「条数归零」验收，改按这三条：

1. 连续两轮没有新的致命项（剩下的只有措辞、命名与性能口径）；
2. 致命项必须落在实现期能验证的点上（有明确用例、能写成测试），而不是需要靠读文档想象才能判断；
3. 纸面审计的边际收益低于真实运行的边际收益时，把风险挪到实现期——先落最小可用（一个 trigger + 一个 agent 节点 + 记忆审计工作流），用真实运行暴露剩下的。

## 四、统计口径

- 「致命」= 会让账本与现实不一致、或让流程卡死无出口的错；「加固」= 健壮性与性能层面的改进，不改也不至于出错；「小项」= 措辞、命名、索引、事务边界一类。
- 第 1 轮原始记录未分严重度，记在「小项」列的 11 条里，但实际含致命项，故只作参考，不计入趋势判断。
- 第 3 轮是 pass（附四条在案），是第一、二段的收敛点。
- 第 4 轮起审的是第三段（九种节点），轮次编号沿用全局计数。

## 五、当前进度与续跑指引（2026-11-12 01:37 记）

- 设计稿：D:\aboutAI\dsh-orchestra\docs\orchestra-design-draft.md，当前 2006 行（SHA256 全值 683F3D6C2B347E5C0728E487A875B6E051ECB1A38ED59D181CB9D42733F76FD9），文件头 v34；§3.4u 仍是唯一 [CURRENT] 清单。第三十四轮由 a8f7647d 判 **pass**（0 致命 / 0 重大 / 4 条非阻断措辞），v33 只做四条收口清理；第四段已收口。v34 新增第五段「记忆插件对接（memory-audit-v1）」初稿 5.1–5.14、Q-43–Q-56，尚未送审。

- 项目已于 2026-11-11 16:50 整体迁到 D:\aboutAI\dsh-orchestra（设计稿、台账、requirements.md、design-notes.md、根目录 handoff.md 与 codebasemap.md、references\ 三份参考项目、四份 codebase-memory 图谱）；旧址 D:\aboutAI\dshQQ\docs\ 保留同内容副本，后续只改新址。
- 第二十轮审计已出结论：fail，10 致命 + 2 重大结构性，措辞/性能 0 条。最易低估的风险：「节点终态」不等于「run 可以成功」；叠加 stopped_at 只证明动作停了、不证明副作用没发生。
- v19 落定的 12 条（第二十轮原文要点，v20 在其上加固）：
  1. failed_with_unverified 只有终态集合没有入边 → 补「verifying → failed_with_unverified」、补偿失败来源 → failed_with_unverified、compensable 无可执行补偿 → failed_with_unverified 三条显式迁移行；L229 那行的「到」列改成条件二选。
  2. stopped_at 被当成副作用没发生的通行证 → succeeded 只认 side_effect_verified_none=true 且带 stop_evidence；stopped_at 单独存在只能支撑 succeeded_with_unverified；unverified_side_effect 不得因 stopped_at 消失。L297 / L301 / L303 统一引用这一句。
  3. run 终态 CAS 不按子节点结果分叉 → 存在 failed / timeout / failed_with_unverified 子节点则 run 只能 failed 或 failed_with_unverified；存在未被 replacement_node_run_id 替换的 orphaned 子节点则 run 只能 orphaned 或留 paused；全部 done 才允许 succeeded。
  4. applyReport 缺 attempt、新 attempt 把 Ga 重置成 1 → 签名加 attempt，所有回写 CAS 带「attempt + Ga + report_id」；首次 Ga=1，其余一律 Ga+1，删掉 leased→dispatched 硬写 1。
  5. continue_wait 的 approved → pending 与「结论落地即 closed」互斥 → 只留一套（推荐：对 pending / acknowledged 追加 revision 保持活跃、不经过 approved）。
  6. verifying 与 timing_out 在桥断期间的钟无口径、verify_* 未清 → 补桥断时钟矩阵表（每钟 × 桥断行为 × 恢复处理）、写死 bridge_absence_accumulated 清零语义、每条离开 verifying 的行显式清 verify_started_at / verify_deadline_at。
  7. startup_unknown 出口两处不闭合 → 只保留 unknown_watchdog 一个钟；continue_tracking 只对「executor 仍活且桥可用」开放（v20 起桥断已转 paused_bridge_missing）；deleted 支出口按 L139 收窄或改 L139。
  8. report_contradicted 只有 kind → 补挂起状态与理由、resolution 取值与节点迁移、围栏规则、过期只落账不释放围栏。
  9. 证据门可绕过 → applyReport 不收调用方 policy，按 node_run_id + workflow_version 从不可变模板加载；落成 evaluateEvidence(policy, evidence) → {pass, reason}；所有人工裁决迁移行必须调同一函数。
  10. capability 规则自相矛盾致 compensable 不可达 → 删掉「mutating 只能是 irreversible」，写死「mutating + 可执行 compensation → compensable；无 compensation → irreversible；作者声明只能更严」。
  11. already_stopped 无合法目标行、confirm_not_started 的 dispose 违反「只在节点终态后 dispose」→ 补 already_stopped 行并写 stopped_at；dispose 前置改为「该 attempt 已收口或重试已落库」；confirm_not_started 加 executor 已删且桥断已确认的前置检查。
  12. report_registry.report_id 唯一键只在正文不在 DDL → §14 写 report_id PRIMARY KEY 或 UNIQUE 索引；补「行 → 幂等键」对照表（report_id / decision_id+revision / event_seq / attempt+Ga）；补一条 DDL 验收用例。
- 执行者自留 7 处：第二十轮判 6 条必须补（policy 判定落成 evaluateEvidence、行→幂等键对照 + report_id DDL、桥断时钟矩阵、settling 与 failed_with_unverified 逐行对齐、补偿描述符注册校验落 §2、迁移表逐行生成用例清单）、1 条可接受（§3.5 标题已补回）。
- 收敛判据（§三）不按条数归零验收。状态机这一族已在第二十五轮清零（0 致命 0 重大，只剩 3 条非阻断措辞），按主人口径收口进第四段（面板与查询）。
- 按主人 2026-11-11 15:39 口径「审计这一步，没通过、没获得正确结果前，就不能往后走」：第三段在 2026-11-11 20:04 拿到 pass，闸门已开，可进第四段。
- 换会话不影响进度：设计稿、本台账、记忆底账（asset 记事本 mem_mwbqav4n_23bd4f8d）与在办条目（L5 mem_mwbq9pys_9139830f）都落在磁盘上，换会话后按这四处接手即可。
- 审计口径的复用条目：pitfall mem_wbsf89z_3ac546f6（审计轮次不收敛的三条收敛判据）；记忆分层口径 L4 mem_wbtckln_5dd4de9f（项目细节进记事本，长期记忆只留一个待办和索引）。
- 2026-11-11 23:19 第二十七轮已送：v25，1274 行，SHA256 CCF1FD9D…DB672，收件子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId d45b99b9-b9de-49b0-9cb2-aacbbdc7971e；只读复核第二十六轮 2 致命 / 9 重大 / 7 措辞，待回包。v24 备份 `.v24.bak` 未跟踪，尚未提交。

- 2026-11-11 23:25 第二十八轮已送：v26，1279 行，SHA256 62B9F857…F555，收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 6e785359-bc9d-46f9-a1b9-58c479cc5279；只读复核第二十七轮 2 致命 / 4 重大 / 3 措辞与 v26 新增存储落点，待回包。第二十七轮回包判 fail：F1/F2 遗留、M1–M4 新增、W1–W3 措辞；第二十六轮旧 2 致命已修好。

- 2026-11-11 23:54 第二十八轮回包判 fail：0 致命 / 1 重大（两阶段确认与 inbox 幂等未接上）/ 0 措辞。第二十九轮已送：v27，1289 行，SHA256 AE360E98…86B0，收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 663edcf9-fd46-4cfd-bd4c-d69639ce36a3；只读复核「预检不落 command 行、challenge 先验于冲突、并发唯一键兜底、7 天回执窗口」与 §14.2 command 行 DDL，待回包。

- 2026-11-12 00:00 第二十九轮回包判 fail：1 致命 / 3 重大 / 2 措辞（终态回执过期无承载字段、command 行 CHECK 遇 NULL 放行、唯一索引建在 idempotency_key、payload_hash 未覆盖 target/expected、回执窗口与过期优先未限定、MISMATCH 误含 revision）。v28 已修：新增 receipt_expired_at；request_hash = SHA256(JCS({command,target,expected,payload}))；CHECK 三支显式判 NULL；唯一索引改 operation_id；7 天窗口从 completed_at 起算；错误码与 Q-13/14/15/35 同步；§3.4q 为唯一 CURRENT。v28 1307 行，SHA256 02AB845F…2F8B，第三十轮已送：收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId bb8191bb-7fcf-4fa0-8805-74a7c981e257；待回包。

- 2026-11-12 00:26 第三十轮回包判 fail：0 致命 / 1 重大（in_flight 的 10 分钟超时只有起算、没有收口，调用方会一直收到 COMMAND_BUSY）/ 1 措辞（OPERATION_ID_CONFLICT 只写窗口内终结回执，漏了同 operation_id 的非终结行）。v29 已修：§4.6.2 增加维护扫描每分钟 CAS 置 rejected、写 completed_at 与 receipt_json=OPERATION_TIMEOUT、追加 command.rejected、不改业务状态；执行侧 applied 用同一 CAS，败方整笔回滚；错误码表新增 OPERATION_TIMEOUT（504），OPERATION_ID_CONFLICT 触发补非终结行；§4.6.4 面板行为与 §14.2 DDL 交叉引用同步；补 Q-36，Q 总数 36；§3.4r 为唯一 CURRENT，§3.4q 转历史。v29 1317 行、345529 bytes、SHA256 C7F91FC438993116FEFAF2093E31F60BF7EA14B81CE2001EE1E1D63852787F8F。

- 2026-11-12 00:26 第三十一轮已送：收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 958d7fc7-79d0-4560-a0bf-6a0c33fdadf7；只读复核 v29 的在途超时闭环、OPERATION_TIMEOUT 与 OPERATION_ID_CONFLICT 分界、Q-36、§14.2 CHECK，以及 10 分钟与 7 天两个窗口是否互相打架；待回包。

- 2026-11-12 00:55 第三十一轮回包判 **pass**：0 致命 / 0 重大 / 3 条非阻断措辞（v29 L1175 在途超时收口未写明同一事务；L1175 与 L504 两个维护扫描同名不同周期；L856 的 [历史] 与 L850 的 [HISTORY] 不一致）。审查对象 v29 1317 行、SHA256 C7F91FC438993116FEFAF2093E31F60BF7EA14B81CE2001EE1E1D63852787F8F；三条措辞已在 v30 清。

- 2026-11-12 00:55 第三十二轮已送：v30，1495 行；送审后补 open_draft 的 base_version 必须等于 current_version、publish 错误优先级（先 DRAFT_NOT_OPEN 后 VERSION_CONFLICT），终稿 371142 bytes、SHA256 5B39674E606D7E4C7F09ED61080050F880456E2E54A465DC7CD8FF00C4A7BF9B；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 85952d82-ad4e-4a32-b362-6f7970703622，补正 messageId 6dbabbe4-9a92-4544-8b42-7f1ad819282a。本轮新增流程定义三表 DDL（§14.3）、四个 workflow 命令（§4.6.5）、定义校验与发布门禁（§4.12）、Q-37…Q-42、§3.4s 当前清单；只读复核流程定义写模型，并查读模型/索引/结构回归，待回包。

- 2026-11-12 01:06 第三十二轮回包判 **fail**：1 致命 / 6 重大 / 1 措辞。致命：发布回执写在业务事务提交之后（v30 L1479），与 L1257 的幂等/重试口径冲突，提交后、写回执前崩溃会留下版本已生成而 command 仍 in_flight。重大：① CAS current_version 排在插版本之前，会撞版本连续触发器；② current_version 触发器未实现「只许上调」，允许回退或置 NULL；③ 自环/重复边没有拒绝码；④ 空草稿 definition.name 无来源；⑤ 已消费草稿的优先级未进 CAS 谓词；⑥ 子流程环用例在正常发布路径不可达、depth 单位未定义。措辞：publish_note 必填范围前后不一致。审查对象 v30 1494 行、371142 bytes、SHA256 5B39674E606D7E4C7F09ED61080050F880456E2E54A465DC7CD8FF00C4A7BF9B。

- 2026-11-12 01:06 v31 已按上轮 8 条逐条修入正文：发布成功路径把 command applied、receipt_json、completed_at、command.applied 与插版本/更新 current_version/消费草稿放进同一事务；写序统一为 BEGIN IMMEDIATE→读草稿(revision=R 且 published_version IS NULL)→读 current_version→全量校验→插 version=base+1→CAS current_version→消费草稿→事件与回执；触发器只许上调并补 DDL 验收；保存层与发布层共用 WORKFLOW_EDGE_SELF_LOOP / WORKFLOW_EDGE_DUPLICATE；空草稿 name 取 payload.name；已消费草稿优先 DRAFT_NOT_OPEN；depth 统一为从根到叶的 subworkflow 边数、根 0、max_depth=2，环改用测试夹具；publish_note 所有调用方必填 1–500 字。§3.4t 为当前唯一清单。

- 2026-11-12 01:06 第三十三轮已送：v31，1509 行，379434 bytes，SHA256 4E3DDE777D8E60AE27298EBA1528FE3EF477781004BBE49AF422411F1FFE67D9；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId b68b4ad8-ebfe-430c-86ff-cbce6f019ace；只读复核 §3.4t 八条落点、§4.6.5/§4.12/§14.3/Q-38–Q-40 一致性、发布事务与在途超时/幂等边界、读模型/索引/结构回归，待回包。

- 2026-11-12 01:10 第三十三轮回包判 **fail**：1 致命 / 4 重大 / 2 措辞。致命：发布成功路径两处 UPDATE 漏 `workflow_id`，其中一处写 `current_version=base`，首发时 `base=0`、`current_version IS NULL`，`NULL=0` 不成立，命中 0 行并整笔回滚；另一处会跨流程上调版本、消费别的草稿。重大：① 12 处历史清单仍把 §3.4s 当现行基准；② `WORKFLOW_NOT_FOUND` 只在冲突码表，三个带 workflow_id 的命令都没有「workflow 行不存在」分支，会被误报成 409；③ `workflow_versions.based_on_version` 有列、外键与视图，发布事务却不写；④ 节点 `title` 与流程名 1–80 字未进保存层，超长绕过门禁或撞 DB CHECK。措辞：保存层拒绝项摘要漏节点 id 格式；触发器错误统一映射 409 与版本不存在 404 冲突。审查对象 v31 1509 行、379434 bytes、SHA256 4E3DDE777D8E60AE27298EBA1528FE3EF477781004BBE49AF422411F1FFE67D9。

- 2026-11-12 01:15 v32 已按上轮 7 条修完：头部升 v32，§3.4t 降 HISTORY，新增 §3.4u [CURRENT] 七条；三处发布写序统一到 §4.6.5 模板（先查 workflow 行 404、读草稿 revision + published_version IS NULL、读 current_version、全量校验、插 version=base+1 且 based_on_version=CASE WHEN base=0 THEN NULL ELSE base END、UPDATE workflows 带 workflow_id + COALESCE、UPDATE drafts 带 workflow_id + revision + published_version IS NULL、事件与回执同事务）；保存层补 title/name 1–80 字与 WORKFLOW_TITLE_INVALID / WORKFLOW_NAME_INVALID（422）；Q-37 补 based_on_version 断言与不存在 workflow 的 404，Q-39 补 title/name 81 字用例；12 处历史指针改指当前 §3.4u（新增当前清单后同步再改，避免指到 HISTORY 的 §3.4t）；触发器映射拆开为 VERSION_SEQUENCE→409、VERSION_NOT_FOUND→404；保存层摘要补「节点 id 格式与重复」。终稿 1525 行、385466 bytes、SHA256 D6DCE45C403ABB0EE57E58B98DF95BA7B317305F33A1C53431B5C23BDA1FF7D4。第三十四轮待送。

- 2026-11-12 01:16 第三十四轮已送：v32，1525 行，385466 bytes，SHA256 D6DCE45C403ABB0EE57E58B98DF95BA7B317305F33A1C53431B5C23BDA1FF7D4；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId c3d2eec6-1dc1-4755-b09b-8bb3f5bc7b0c；只读复核 §3.4u 七条、三处发布写序、WORKFLOW_NOT_FOUND 三命令、历史指针、title/name 保存层、Q-37/Q-39 与结构回归，待回包。
- 2026-11-12 01:20 第三十四轮回包判 **pass**：0 致命 / 0 重大 / 4 条非阻断措辞。四条：① `workflow.open_draft` 不能与 update/publish 共用「草稿行未命中按 published_version 分流」，已有草稿应 DRAFT_EXISTS、已消费应重置并 revision+1、从未发布应 NOT_PUBLISHED；② 名称校验要拆成 create 校验 `payload.name` 与 `definition.name` 一致、update 只校验 `definition.name`；③ Q-39 补 create 的 `payload.name` 81 字用例；④ 三处写序的占位符命名不同，L946 的「逐字一致」改为「语义一致」。v33 只做这四条收口清理，并同步 §3.4u 第 3/5 条与 §4.12 表，不改变审查结论。终稿 1528 行、387116 bytes、SHA256 78F9ED9209330B3671219951416DD7778D872295292C92ACA3039504D6266E26；`^### .*\[CURRENT\]` 仅 1 条，Q 共 42 条，H3 43 个。

- 2026-11-12 01:20 第四段达到收口条件：第 31 轮 pass 之后，第 32、33 轮 fail 的 15 条已全部落正文，第 34 轮 pass；v33 只清收口措辞与测试覆盖。按主人「没通过、没获得正确结果前不能往后走」的口径，第四段闸门已开，可进第五段（记忆插件对接）。

- 2026-11-12 01:37 第五段 v34 初稿已落：记忆写入分直接通道（插件 audit.js，fail-open）与受控通道（核心大脑发起的独立 memory run `sys.memory_write@1`，fail-closed）；新增 `memory.evaluate` / `memory.apply_governed` / `memory.inspect_batch` 三个内部端口；固定图 `mem_trigger → mem_prepare → mem_check → mem_route → ready/mem_confirm(audit_result) → mem_apply → mem_report`，empty/blocked 各有报告叶子；新增 memory_batches / memory_items / memory_evaluations 三表；评估裁判无工具、4000 字截断、ready/empty/blocked；审批一张卡整批、24h 过期、audit_result 的 allowed_resolutions 为空；写入只收 decision_id，三道核对、原子、按 (batch_id, client_key) 幂等，source 带 orchestra 元数据；Q-43–Q-56。边界：不新增节点类型/run 状态/decision kind/resolution，不新增面板命令；blocked/empty run succeeded，declined/expired/failed run failed。终稿 2006 行、424679 bytes、SHA256 683F3D6C2B347E5C0728E487A875B6E051ECB1A38ED59D181CB9D42733F76FD9。第五段已于 2026-11-12 01:40 送审，第六段不写。

- 2026-11-12 01:40 第五段已送：v34，2006 行，424679 bytes，SHA256 683F3D6C2B347E5C0728E487A875B6E051ECB1A38ED59D181CB9D42733F76FD9；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 668094a2-77e6-446a-ad10-da4104aa3fbe；只读复核第五段 5.1–5.14、与 §4.6.3/§9 resolution 的边界、两条通道、memory run、固定图、三表唯一键、评估 fail-closed、审批/写入、Q-43–Q-56、交叉引用与结构，待回包。

- 2026-11-12 01:43 第三十五轮（第五段 v34）回包判 **fail**：2 致命 / 9 重大 / 2 措辞。致命：① §4.12 第 9 行未接 MEMORY_WRITE_TOOL_FORBIDDEN，发布层没有遍历 executor / agent / 任务会话模板的 allow；② 批准时没有不可变哈希快照，apply 拿 batch.proposal_hash 与「批准时哈希」比较会退化成自比较。重大：audit_result 空 payload 与 §9 / §4.6.3 冲突；评估幂等唯一键写成 (batch_id, attempt)；memory_start_run 缺 request_key；mem_prepare 输出 proposals[] 与评估请求 items[] 不一致；批次 / 条目状态没有迁移表与 status→outcome 映射；部分写入没有批次终态与 verify_human 出口；错误码优先级冲突；truncated 只在裁判纪律里、服务端不强制；Q-43 / 44 / 52 / 54 不可执行或与正文冲突。措辞：trigger source=human 与 §3.2 语义偏差；三个内部端口不注册但 mem_check / mem_apply 是 tool 节点的调用路径没写。审查对象 v34 2006 行、424679 bytes、SHA256 `683F3D6C2B347E5C0728E487A875B6E051ECB1A38ED59D181CB9D42733F76FD9`。

- 2026-11-12 01:50 v35 已按上轮 13 条逐条修入：§4.12 第 9 行接 MEMORY_WRITE_TOOL_FORBIDDEN 并写发布层遍历三类 allow；批准事务写 approved_proposal_hash / approved_item_hashes_json / approved_content_hash 快照，apply 只与快照比；§9 / §4.6.3 明确只有异常出口要求 resolution、audit_result 正常批准 / 驳回空 payload；评估唯一键改 (batch_id, eval_attempt)；memory_start_run 加 request_key 并按 (source_run_id, request_key) 幂等；mem_prepare 输出改 items[]；补批次 / 条目生命周期、唯一写者与 status→outcome CHECK；部分写入落批次 indeterminate，verify_human 只给 abandon，签字后 run 落 succeeded_with_unverified；错误码按 ①–⑥ 顺序判定并补 Q-57…Q-63；truncated=true 且非 needs_user 由服务端直接 MEMORY_EVAL_INVALID_OUTPUT；Q-43b / Q-47b / Q-52 / Q-54 补齐可执行断言；W1 用 requested_by=core_brain 区分；W2 写清内存桥执行 mem_check / mem_apply。终稿 2057 行、435759 bytes、SHA256 `B62B07BC9A7A832A6849C20D1B57041CEB3D515EF6A2A2985D8647790A6BF554`；结构校验：表格列一致、Q-43…Q-63 无缺号、无 (batch_id, attempt)、无 proposals[]、无 v34 残留。第三十六轮已送；提交 `ce36151`。

- 2026-11-12 01:52 第三十六轮已送：v35，2057 行、435759 bytes、SHA256 `B62B07BC9A7A832A6849C20D1B57041CEB3D515EF6A2A2985D8647790A6BF554`；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 997b71e5-24ef-4e7d-a27d-5d4eaaf86ece；只读复核 F1 / F2 / M1–M9 / W1–W2 的闭合、Q-43b / 47b / 52 / 54 / 57–63、发起幂等 request_key、部分写入与 abandon_ack 终态、表格列与交叉引用，待回包。
- 2026-11-12 02:00 第三十六轮（第五段 v35）回包判 **fail**：2 致命 / 4 重大 / 1 措辞。致命：① apply 仍拿批次列里的 proposal_hash 与 approved_proposal_hash 比，没有从当前 memory_items 重算；approved_item_hashes_json 是映射却要求验改序；批准后没有封住 memory_items 的 INSERT / DELETE 与非 content 字段 UPDATE，Q-52 也未覆盖。② request_key 没有持久化列 / 表与唯一约束，5.11 仍写工具层 check-then-create，非原子，重启后无法返回同一 run。重大：① L1544 / L2048 / Q-44 仍只写 executor，漏 agent toolPolicy 与任务会话模板；② memory bridge 没有独立注册表，§11 通用闸门可能把 memory.evaluate / apply_governed 拒掉；③ 批次 blocked / 评估 failed 没有把 proposed 条目收口成 skipped；④ Q-54 的 confirm_* 未带 stopped_at 与 evidence_id，会被 VERIFICATION_TOO_WEAK 挡住。措辞：L3 改动范围漏了 §3.2 trigger 口径。审查对象 v35 2057 行、435759 bytes、SHA256 `B62B07BC9A7A832A6849C20D1B57041CEB3D515EF6A2A2985D8647790A6BF554`；子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7。
- 2026-11-12 02:01 v36 已按第三十六轮 7 条逐条修入：apply 从当前 items 重算 `proposal_hash = SHA256(JCS(当前 items 的完整提议字段))` 与批准快照比，approved_item_hashes_json 改为按 client_key 升序的 `{client_key, content_hash}` 有序数组并逐项比；批准后 memory_items 禁止 INSERT / DELETE，除 status / applied_item_id 外全部提议字段只读；新增 memory_run_requests(source_run_id, request_key, memory_run_id, created_at)，PK(source_run_id, request_key)、UNIQUE(memory_run_id)，5.11 改为源 run 行锁下同事务查映射 / 查活跃 run / 建 run 插映射；memory bridge 独立注册表 bridge_id=memory-audit-v1 接上 §11 的 toolRef.kind 分派，mem_check / mem_apply 用 memory_bridge: 前缀；blocked / failed 批次在收口事务里把 proposed 全部迁 skipped，补批次终态不变式；Q-54 的 confirm_* 必须带 stopped_at 与 evidence_id，缺任一 VERIFICATION_TOO_WEAK；Q-44 / Q-44b / Q-44c 覆盖三面 toolPolicy 与加载期注册表，Q-43b / Q-43c 覆盖重启与并发同 key，Q-52b 覆盖增删条目 / 非 content 字段 / 换序；L3 范围补 §3.2 与 §11。终稿 2076 行、442107 bytes、SHA256 `2C9E586C71DA7C4D51C3E221384ED5020F6F1943A12653A77F555F0B62EFFA09`；结构校验：表格列一致、Q-43…Q-63 主编号齐全并含 43b/43c/44b/44c/47b/52b、无旧 (batch_id, attempt)、无 proposals[]、无 v34 残留。
- 2026-11-12 02:02 第三十七轮已送：v36，2076 行、442107 bytes、SHA256 `2C9E586C71DA7C4D51C3E221384ED5020F6F1943A12653A77F555F0B62EFFA09`；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 81301e05-56a7-4afc-923f-3cb77dceac73；只读复核 F-1 / F-2 / M-1–M-4 / W-1 的闭合、Q-43b / 43c / 44b / 44c / 52b / 54、memory_run_requests 原子性、bridge 注册表分派与批次终态收口，待回包。

- 2026-11-12 02:08 第三十七轮（第五段 v36）回包判 **fail**：3 致命 / 4 重大 / 3 措辞。致命：① proposal_hash 与 content_hash 的原像未定义字段白名单与排序，content_hash 可能自指、proposal_hash 若含 status 会在批准时变；② tool.result 丢失被混同为部分写入，批次迁 indeterminate 只给 abandon，与 Q-54 的对账全在→applied、全不在→重试冲突，且迁移表缺 indeterminate→applying/applied；③ irreversible 前置审批与固定图冲突，mem_confirm 只有一张卡，图里没有第二张 pre_execution 卡。重大：① toolRef 三套并存（toolRef.kind、前缀字符串、toolPolicy.allow）；② Q-44c 把 apply 声明成 read_only 写错层；③ 批准后只读字段漏 client_key；④ inspect_batch 契约缺 written_count / missing_count / partial。措辞：① L1592 写三张表实际四张；② Q-52b 说升序数组可检出换序；③ L1588 的整批不落与部分写入矛盾。审查对象 v36 2076 行、442107 bytes、SHA256 `2C9E586C71DA7C4D51C3E221384ED5020F6F1943A12653A77F555F0B62EFFA09`；子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7。

- 2026-11-12 02:12 v37 已按第三十七轮 10 条逐条修入：新增 §5.4.1 canonical_item / canonical_proposal 白名单与排序，content_hash 不含自身与 status 等、proposal_hash 按 client_key 升序且 status 不入原像；5.7 区分插件返回失败 / tool.result 丢失 / 对账确认部分写入，tool.result 丢失时批次保持 applying、同批次节点 attempt+1 重试，只有对账确认部分写入才迁 indeterminate；audit_result 复用为 mem_apply 的 pre_execution 批准（同一 decision_id、不新建卡、pre_execution.reused），不满足才补卡；toolRef 统一为 memory_bridge: 前缀、tool 节点无 toolPolicy.allow；Q-44c 改为节点声明 side_effect_policy=pure 而注册表 capability=mutating；批准后只读字段补 client_key；inspect_batch 返回 written_count / missing_count / partial；W1 四张表、W2 物理行序不参与语义、W3 失败口径限定正常返回。终稿 2082 行、447818 bytes、SHA256 `B7D7475B735773A085955CCACD19DB6E5EAFC8A100E89A86DD3031409DCE6C94`；结构校验：36 张表列一致、Q-01…Q-63 主编号齐全并含 43b/43c/44b/44c/47b/52b、10 个围栏、无 toolRef.kind / 无旧重试句 / 无 read_only 声明。第 38 轮准备送。

- 2026-11-12 02:13 第三十八轮已送：v37，2082 行、447818 bytes、SHA256 `B7D7475B735773A085955CCACD19DB6E5EAFC8A100E89A86DD3031409DCE6C94`；提交 `33b093e`；收件同一子代理 a8f7647d-1f41-49f7-90d2-fa38a3c3bce7，messageId 1e79ad6f-fde6-40bb-b703-4a3f17412c1d；只读复核 F1 / F2 / F3 / M1–M4 / W1–W3 的闭合与 Q-43b / 43c / 44b / 44c / 47b / 52b / 54，待回包。

- 2026-11-12 02:15 第三十八轮（第五段 v37）回包判 **pass**：0 致命 / 0 重大 / 2 条非阻断措辞。子代理核读 2081 个内容行、447818 bytes、SHA256 `B7D7475B735773A085955CCACD19DB6E5EAFC8A100E89A86DD3031409DCE6C94`，与请求一致，未改文件。F1/F2/F3/M1–M4/W1–W3 全部闭合；Q-43b/43c/44b/44c/47b/52b/54 断言可执行。两条措辞：① L1933 的 inspect_batch 未显式列出返回 batch_id；② L1903 未直接引用 5.4.1 的 canonical 函数。
- 2026-11-12 02:16 v38 已清理上述两条非阻断措辞：inspect_batch 返回体显式带同一个 `batch_id`；apply 重算改为 `canonical_proposal(当前 items)`。终稿 2081 行、448133 bytes、SHA256 `7872A5442ECE77950CAFDD7A5CF175331E0B10177D4463CAA9D33264578A78B5`；结构校验 36 张表列一致、Q 共 69 个编号、10 个围栏。第五段闸门已开，进入第六段。

- 2026-11-12 02:22 第六段 v39 初稿已落并送第 39 轮：新增「## 第六段 分阶段落地与验收（v39 初稿）」6.1–6.10，含六阶段 S1–S6、六道门 G1–G6、I1–I10、故障注入 G-01–G-13、验收矩阵、发布大脑 wf_release_v1、回滚升级、三圈试用 R0/R1/R2、门记录；并补两条一致性口径（wf_release_v1 只在 S6 启用，G1–G5 人工按同一张卷子跑；门 run 业务结论只分通过与不通过，状态名沿用第三段终态集合）。终稿 2330 行、472237 bytes、SHA256 `B370D0C4551F6E4476197C60481C6BFC14954F75DBF7AED42CB7C946B4BBC228`；收件子代理 `5e2ff1da-4102-4a28-94c2-c35440178bad`，只读复核六阶段/六门/不变量/故障注入/验收矩阵/发布大脑/全稿衔接，待回包。第六段 pass 前不写 spec。

- 2026-11-12 02:36 第六段第 39 轮回包判 **fail**：1 致命 / 15 重大 / 5 措辞；审查对象 2330 行、472237 bytes、SHA256 `B370D0C4551F6E4476197C60481C6BFC14954F75DBF7AED42CB7C946B4BBC228` 与送审一致，只读未改。A-01 账本只前进与 S1 快照恢复互斥；B-01 阶段开关只校验枚举；B-02 S6 含三圈而 G6 不含 R2；B-03 G6 由候选编排自证；B-04 G2 裸 blocked；B-05 G-04/G-06/G-12 与阶段能力错位；B-06 对比度/p95/隔离区/账本时间/队列/P1 未定义；B-07 辅门无签字；B-08 I4 对 orphaned/superseded 无证据；B-09 I10 例外与 G5/G6 冲突；B-10 2223 终态集合指第三段且把 blocked 当终态；B-11 branch 读 run 终态不可执行；B-12 门记录/artifact/子流程三套格式未对齐；B-13 单向兼容与 S3/S6 跨状态回滚冲突；B-14 F8 五种 resolution 与十种不一致；B-15 缺迁移中途崩溃/备份损坏/取消传播三类注入。

- 2026-11-12 02:36 上述 21 条已逐条修入：线上账本只追加、备份只恢复独立目录、线上按事件日志重放（RPO=0）；阶段能力表；S6=G6+R1+R2；G6 双 artifact；paused_bridge_missing；故障注入按阶段拆并补 G-14–G-16；门禁判据、辅门规则、I4 终态证据表、I10 收窄、第二段 §8、branch 读 policy、GateArtifact 契约、双向兼容窗口、F8 十种 resolution；G-01–G-16 每条补回滚动作。终稿 2377 行、482650 bytes、SHA256 `DBB091C39415275C7C2C58E5DACB538CC6872C073AE70B54AE900F3A7ED947EC`；结构校验 46 张表 0 列不一致、第六段 10 张表、G-01–G-16 五行齐全、6.1–6.10 齐全、无「第三段终态集合」。待送第 40 轮。

- 2026-11-12 02:39 第六段 v39 已送第 40 轮：2377 行、482650 bytes、SHA256 `DBB091C39415275C7C2C58E5DACB538CC6872C073AE70B54AE900F3A7ED947EC`；commit `359f1e0`；收件子代理 `5e2ff1da-4102-4a28-94c2-c35440178bad`，messageId `0b1f4355-500e-4abb-85a4-693ca8898b1c`；只读复核第 39 轮 1 致命 / 15 重大 / 5 措辞的闭合、S6/G6 自洽、门记录八段与 GateArtifact 对齐、G-01–G-16 五列与回滚动作、终态集合、I4 证据表、I10 例外，待回包。

- 2026-11-12 02:48 第六段第 40 轮回包判 **fail**：0 致命 / 9 重大 / 4 措辞；审查对象 2377 行、482650 bytes、SHA256 `DBB091C39415275C7C2C58E5DACB538CC6872C073AE70B54AE900F3A7ED947EC` 与送审一致，只读未改。九条重大：门 run 终态被缩成 succeeded/failed；policy 无 decision；I4 缺 run 终态证据；辅门失败要求改主门结论；GateArtifact 自指与 canonical 哈希缺失；events.recorded_at 未定义；G-01/G-14 在 G1 无旧构建；早期门缺必过注入；G2 缺 S2 parallel 拒绝。四条措辞：wf_gate_check_v1 子流程/退出码混用；事件滞后阈值句子不成立；S6 完成说明缺 R0；例外回滚无对象。
- 2026-11-12 02:48 上述 9 重大 / 4 措辞已逐条修入 v40：门 run 终态沿用 §8 五值、仅 succeeded 签 pass；policy 输出 `decision=pass|fail`；I4 证据表改「层级 / 终态 / 证据」并补 run 五行；主门先签条件通过、辅门失败只补记；GateArtifact 去 `record_hash` 自指，补 `candidate_hash` / `change_scope_hash` / `evidence_index_hash` / `invariants_hash` 的 canonical 定义与八段映射；`wf_gate_check_v1` 改 tool/命令并输出 `result_code` 与 `evidence_index_hash`；EventView 用 `occurred_at`，超时按 boot_id+monotonic_ns+seq 派生；G-01/G-14 改「有旧构建则回退，无旧构建停 S1 修复」；新增门×注入矩阵并补 G1–G5 必过注入；G2 补 S2 parallel 拒绝；S6 顺序统一 R0→G6→R1→R2，R0 不计入；回滚对象写死上一过门构建。终稿 2409 行、487617 bytes、SHA256 `0C5FB3490E9C3FE0061AA1A883ACFFFC3194CC296CC4DF3BA1445003D43D7606`；90 个标题、10 个围栏、表列一致、Q 编号 69 个（1–63，含 43b/43c/44b/44c/47b/52b）。第 41 轮送审中。

- 2026-11-12 02:57 第六段第 41 轮回包判 **fail**：0 致命 / 5 重大 / 5 措辞；审查对象 2409 行、487617 bytes、SHA256 `0C5FB3490E9C3FE0061AA1A883ACFFFC3194CC296CC4DF3BA1445003D43D7606` 与送审一致，只读未改。五条重大：门 run 五值无确定性消费端；I4 的 run succeeded 行要求 `side_effect_verified_none=true`，与 done 不可逆节点副作用已发生矛盾；GateArtifact 八段与字段不对应；时钟跳变只有输入名没有派生公式、截止字段仍是墙钟；G-06/G-11 违反 §5.8 对账顺序。五条措辞：G6 超阈句像「超阈十分钟算过」；G1 必过项缺 G-15 编号；G-01/G-14 的「停 S1」与「停当前阶段」不一致；change_scope_hash 集合数组未规定升序；artifact_hash 写「文末」与「补记」冲突。

- 2026-11-12 03:02 上述 5 重大 / 5 措辞已逐条修入 v41：run 终态改由 run 外收口器在门 run 结束后直抄 `runs.status`，run 内节点（含 policy/branch/收口草稿）一律不读本 run 终态，部署脚本同时校验 `conclusion=pass` / `run_terminal=succeeded` / `gate_run_id` 指向的 run 仍为 succeeded；policy 只判 policy 之前节点全部终态且无未验证副作用；I4 的 run succeeded 行只留 done 强证据与 superseded 无副作用证据，abandoned_unverified 归 succeeded_with_unverified；GateArtifact 字段与八段一一对应，`must_pass_items[]` 逐项，`artifact_hash=` 锚点固定在补记之前；canonical_json 集合数组升序去重；截止字段成对带 boot_id/monotonic_ns，跨 boot 用 boots 投影扣 downtime，跳钟/漂移转 timer_uncertain；G-06/G-11 改先保持 applying、对账确认部分写入后才转 indeterminate；W1–W4 与 G1/G-15、G-01/G-14 阶段口径同步。终稿 2437 行、496819 bytes、SHA256 `EE9BBD028B67CF59036F0B3B51D99357DDA11F3C03D688C812C1198B59861EDD`；10 个围栏、表列 0 不一致、Q 编号 69 个（01–63，含 43b/43c/44b/44c/47b/52b）、6.1–6.10 与 G-01–G-16 齐全。commit `a1afa13`，随后 `fd0df0b` 补 G1 无 run 例外（G1 固定 `gate_run_id=null`、`run_terminal=not_applicable`、`producer=human`，仅 G1 允许）。

- 2026-11-12 03:07 第 42 轮首送对象 `E047DFD0292F8703AFAB3FB650B0D37BE581B1A1A5B58D9FA4E93EEBD6CF56C2` 因补 G1 无 run 例外撤回（子代理 `82560a48-08d0-4b4c-9f9c-784200e02155` 已停，无结论）；重送对象为 2437 行、496819 bytes、SHA256 `EE9BBD028B67CF59036F0B3B51D99357DDA11F3C03D688C812C1198B59861EDD`；已重送第 42 轮，收件子代理 `9797af78-0142-40cd-b2db-f8b25087cd77`，待回包。

- 2026-11-12 03:12 第六段第 42 轮回包判 **fail**：1 致命 / 7 重大 / 4 措辞；审查对象 2437 行、496819 bytes、SHA256 `EE9BBD028B67CF59036F0B3B51D99357DDA11F3C03D688C812C1198B59861EDD` 与送审一致，只读未改。N1 致命：2294 的「G1 唯一无 run、G2–G6 必须有 run」与 G2–G5 人工门、`wf_release_v1` 仅 S6 启用、`wf_gate_check_v1` 不是 run 冲突。N2：2310 的 run_terminal 唯一写入者与人工门冲突。N3：2203 的 abandoned_unverified 与 398 允许条件冲突。N4：状态段旧 policy 口径与重复版本段。N5：152/295 的 report CAS 仍读墙钟。N6：104/1079/2172 的 boots 投影字段与 EventView 缺 boot_id/monotonic_ns、clock_uncertain 无生产者。N7：144/146/182/264/297 用 paused_at+120 或 verify_timeout+桥断时长重置满预算。N8：2404/2417/2418 的 exceptions/rollback 形状未定义。N9：2307/652 的 must_pass_items 无持久化载体与读取契约。N10：2163 的 G6 超阈句可读成超阈十分钟算过。N11：104/106/119/121 的 remaining 公式不一致。N12：2404 未复述 G1 的 gate_run_id=null。
- 2026-11-12 03:16 v42 已按 N1–N12 逐条修入：G1–G5 与 G6 独立 artifact 明确无 run（gate_run_id=null、run_terminal=not_applicable、producer=human|s5_build），只有 G6 的 wf_release_v1 artifact 有 run；run_terminal 唯一来源改为 runs.status，有 run 由收口器注入，无 run 固定 not_applicable；I4 的 run succeeded 放开已核实无副作用的 abandoned_unverified（side_effect_verified_none=true 且带 stop_evidence），indeterminate_side_effect 一律不许；状态段删 policy 读终态旧口径并只留 v40/v42 两段历史；report CAS 改读 action_deadline/deadline 的 boot_id + monotonic_ns；EventView 补 boot_id/monotonic_ns，boots 改投影并写 clock_uncertain 的生产者与清除条件；桥断暂停冻结 startup_unknown_remaining_ns / verify_remaining_ns，恢复按剩余重挂、0 立即到点、null 才补 120 秒；node_run schema_version 升 2，只加两列可空列、默认 null、不回填；GateArtifact 定义 exceptions[]{scope,expires_at,compensation,approver} 与 rollback{target,action,duration_s,verification}；policy 输出固定 payload 并写 policy.evaluated 事件，收口器只读该门 run 最后一条终态 policy 节点；G6 告警与放行拆句，告警不等于放行；跨 boot 公式统一为 remaining=(deadline_monotonic_ns-prev.last_event_monotonic_ns)-(current_boot.started_at-prev.last_event_at)，重挂锚点 current_boot.started_monotonic_ns+remaining；G1 的 gate_run_id 固定 null。终稿 2437 行、502632 bytes、SHA256 `0E17A01F6BFC1818EE5C4C3B62CED165F3452E17C124CA986FDF14D185B53C65`；结构校验 48 张表 0 列不一致、10 个围栏、Q 编号 69 个（01–63，含 43b/43c/44b/44c/47b/52b）、G-01–G-16 齐全。
- 2026-11-12 03:17 v42 定稿提交 `0f950e6`（docs: 第六段 v42 修第42轮审计 12 条并送第43轮，3 files changed 59+/54-）；第 43 轮只读审计已送 subagent `c479b7de-a658-4b81-b0fb-44fb1020e676`，等待回包。原件 SHA256 `0E17A01F6BFC1818EE5C4C3B62CED165F3452E17C124CA986FDF14D185B53C65`、2437 行、502632 bytes。
- 2026-11-12 03:43 第 43 轮只读审计回包 **fail：0 致命 / 2 重大 / 8 措辞**。审计对象 v42：2437 行、502632 bytes、SHA256 `0E17A01F6BFC1818EE5C4C3B62CED165F3452E17C124CA986FDF14D185B53C65`；结构核读一致（10 围栏、48 表 0 列不一致、Q 69、G-01–G-16）。重大两项：① EventView/SSE 仍缺 boot_id 与 monotonic_ns，行 3 提前称已补；② candidate_hash 原像两套（2404 构建时间 vs 2406 schema 版本）。措辞八项：选择器仍读 action_deadline_at、6.10 第1段漏 gate/gate_run_id、第7段漏 rollback.target、exceptions[] 无回滚对象、seq/event_seq 混用、payload_json 未进 §14、producer 全局枚举未按门绑定、6.4 标题「十条例不变量」。
- 2026-11-12 03:45 v43 已按第 43 轮 10 条逐条修入：EventView 与 SSE 补 `boot_id` / `monotonic_ns` 并写清 seq 与 event_seq 不互换；candidate_hash 原像统一为 git sha、schema 版本、阶段开关，构建时间只进正文；6.10 第1段补 `gate` / `gate_run_id`，第7段补回滚对象，`exceptions[]` 增 `rollback_target`，`producer` 按门绑定去管道；654 行改 `event_seq`；新增 §14.0 定义 `node_run_events` 列与 `payload_json` 唯一载体；6.4 标题改「十条不变量」；`clock_uncertain.clear` 命名；`abandoned_unverified` 进 succeeded 必须带 `side_effect_verified_none=true`。终稿 **2439 行、504087 bytes、SHA256 `AE5B50F92A514FB4A49EAC519B37F97C35B418E5068A3F96A27230F16C8D2E24`**；结构核读：10 围栏成 5 对、Q 69 个、G-01–G-16 共 16 条、表列 0 不一致。提交 `6777ea4`（设计稿 + 原型 v12，2 files changed 160+/54-）。第 44 轮只读审计已送 subagent `1f208fe6-fd33-4824-b1c1-015a4e4bf101`，等待回包。
- 2026-11-12 03:42 第 44 轮（第六段 v43）回包判 **fail：0 致命 / 1 重大 / 8 措辞**。重大：`candidate_hash` 原像含未定义键 `phase_flags`，`schema_version` 指哪一层不明；正文只出现一处 `phase_flags`，而 2120 已写阶段开关是单值 `phase`（S1–S6）。措辞：518 行 `seq` 应点名 `report_seq`；G-05 自称落 G2 但 G2 必过项与矩阵都没有它；2406 行无 run 时只点名 G1 的 `gate_run_id`；2296 行无 run 门结论未写固定值；526 行 `payload_json` 的「唯一持久载体」未限定范围且 `occurred_at` 关系不明；2398 行变更范围未点名进哈希的字段；2402/2403 行「回滚对象」同时指两个字段。审查对象 v43：2439 行、504087 bytes、SHA256 `AE5B50F92A514FB4A49EAC519B37F97C35B418E5068A3F96A27230F16C8D2E24` 与送审一致，只读未改；结构核读标题 90、围栏 10、48 表 0 列不一致、Q-01…Q-63 齐全（含 43b/43c/44b/44c/47b/52b）、G-01–G-16 齐全、6.4 十条不变量 I1–I10。
- 2026-11-12 03:44 v44 已按第 44 轮 9 条逐条修入：`candidate_hash` 原像改为 `{"git_sha":"<40 位小写 hex>","schema_version":<GateArtifact schema 整数>,"phase":"<S1..S6>"}`，删除 `phase_flags`；518 行改 `report_seq`（即 `report_registry.seq`）；G2 必过项与矩阵补 G-05，证据列补取消后晚到 `tool.result` 只进隔离区；2406 行明确无 run 的 artifact（G1–G5 与 G6 独立 artifact）`gate_run_id` 一律 null；2296 行补无 run 时 `run_terminal=not_applicable`、`gate_run_id=null` 是固定值；526 行把 `payload_json` 限定为 `node_run_events` 内结构化事件的唯一持久载体，`policy.evaluated` 只写该表，`occurred_at` 与 `events.occurred_at` 同源同刻、只用于链内排序、不用于截止判断；2398 行补 `capability_ids[]` / `touched_paths[]` 按 canonical 排序去重后进 `change_scope_hash`；2402/2403 行分离为「回滚目标 `rollback_target`」与「回滚 target（`rollback{}` 的 `target`）」。终稿 **2439 行、505410 bytes、SHA256 `D534FA8317A74C48286C83A65C994FC80D812B6B26110BCC533A7BA82699B793`**；结构校验 10 围栏、90 标题、Q 69、G 16、48 表 0 列不一致；`phase_flags` 0 处。第 45 轮待送。

- 2026-11-12 03:46 v44 定稿提交 `fb7d1f1`（docs: 第六段 v44 修第44轮审计9条并同步台账与 handoff，3 files changed 32+/28-）；第 45 轮只读审计已送 subagent `a057acad-da91-4917-a844-1a936ed82ca0`，等待回包。原件 2439 行、505410 bytes、SHA256 `D534FA8317A74C48286C83A65C994FC80D812B6B26110BCC533A7BA82699B793`。

- 2026-11-12 03:52 第 45 轮（第六段 v44）回包判 **pass：0 致命 / 0 重大 / 7 措辞**。审查对象 2439 行、505410 bytes、SHA256 `D534FA8317A74C48286C83A65C994FC80D812B6B26110BCC533A7BA82699B793` 与送审一致，只读未改；结构核读 90 标题、10 围栏、48 表 0 列不一致、Q 69、G 16。7 条措辞：2406/2309「人工门」未定义；2408 三个哈希原像用伪 JSON；2406 G6 双 artifact「两者一致」范围过宽；2165 G6 告警句歧义；2164 子用例漏 52b；2321 例外写入门记录与 2303/2406 冲突；2400「artifact 哈希」与 `artifact_hash` 易混。七条均在写 spec 时清，设计稿保持 v44 冻结，不重开审计。六段设计至此全部 pass。

- 2026-11-12 04:02 v44 实施规格已落盘并提交：`docs/superpowers/specs/2026-11-11-workflow-orchestration-design.md`，1283 行 / 88785 bytes / SHA256 `73119E7FDC8DC69ED9C9C1F0A57EFF1D1F406C796E2B00EFDBC78F3E99C2F6B9`，commit `ee17d03`。规格以设计稿 v44（第 45 轮 pass）为来源，第 45 轮七条措辞已在规格第 15 章逐条清；自审结构：120 标题、章 0–17、14 个表块 0 列不一致、非终态 13 值、全文 0 反引号；GateArtifact 示例为 G6 有 run（16 字段 JSON 可解析），四个哈希原像均为合法 JSON、四个 sha256 全 64 位 hex。规格状态为「自审通过，待主人审阅」，通过后转 `writing-plans`。

- 2026-11-12 08:52 实施规格已校准升 **v1.1** 并提交 `4e646eb`：按设计稿 v44 §4.12（保存层表行 1506–1520 / 发布层 12 项表行 1524–1543）改 §6.1 校验分层为两层——保存层只拒不可解析 / 超限 / 节点 id 格式与重复 / 边端点缺失 / 坐标非法 / 自环重复边 / 标题名非法，缺入口多入口有环 branch 缺路由 节点契约非法不阻断保存并返回 `validation.errors[]` 带 RFC 6901 path；发布层全量校验，失败 `WORKFLOW_VALIDATION_FAILED` 422 `details.errors[]` 带 path。§6.1 表格 workflow.update 结果列改「保存层校验后写草稿并返回 validation.errors[]」、workflow.publish expected 改「draft revision + base_version」；§6.2 第 4 步版本比对改 `expected.base_version`（从未发布按 0）；§17.1 由 64 码扩到 **85 码**（补 21 个流程定义类 422 码：WORKFLOW_DEFINITION_INVALID / WORKFLOW_NODE_ID_INVALID / WORKFLOW_NODE_ID_DUPLICATE / WORKFLOW_EDGE_ENDPOINT_MISSING / WORKFLOW_LAYOUT_INVALID / WORKFLOW_NO_TRIGGER / WORKFLOW_MULTIPLE_TRIGGERS / WORKFLOW_TRIGGER_HAS_INBOUND / WORKFLOW_TRIGGER_FANOUT / WORKFLOW_NODE_FANOUT_INVALID / WORKFLOW_NODE_UNREACHABLE / WORKFLOW_GRAPH_CYCLE / WORKFLOW_BRANCH_ROUTE_INVALID / WORKFLOW_BRANCH_PRIORITY_DUPLICATE / WORKFLOW_BRANCH_DEFAULT_DUPLICATE / NODE_NOT_SUPPORTED / WORKFLOW_NODE_CONFIG_INVALID / TOOL_NOT_ALLOWED / PAYLOAD_SCHEMA_INVALID / WORKFLOW_SUBWORKFLOW_VERSION_MISSING / SUBWORKFLOW_DEPTH_EXCEEDED）。设计稿 v44 保持冻结，结论一律回到设计稿。终稿 **1306 行 / 92209 bytes / SHA256 `9B47AB32B7EA122E05148D12088CDD02083170BF6AEA6B069AC7186D6EFCC4A3`**。
- 2026-11-12 08:52 实施计划开始落地：总纲 `docs/superpowers/plans/2026-11-12-dsh-orchestra-overview.md` 定下工程约定与 S1–S6 批次顺序、目录布局（唯一允许 import node:sqlite 的目录改为 `src/infra/sqlite/{driver.ts, migrations/}`，`src/infra/db/` 改为服务侧封装）、未决参数三条（report_registry 语义缺口、迁移脚本编号序列未定、桥 RPC 与宿主插件 API 对应名待对齐）。S1 账本地基计划 1532 行 / 63019 bytes / 11 Task（门 G1）提交 `fd9571b`；S3 九节点与状态机计划 858 行 / 14 Task（门 G3）与 S4 流程定义与版本计划 736 行 / 12 Task（门 G4）随 `4e646eb` 落盘，S4 按 v1.1 细分码回 8 处。规格 v1.1 插入 21 行导致行号位移（old≤5 不变；old 6–535 +1；old 536 → 537-538；old 537–1239 +2；old ≥1240 +23），六份计划里 248 处规格引用已整体平移并抽样核对（S1 24、S3 12、S4 10、S5 139、S6 63）。

- 2026-11-12 17:15 **实施计划七份齐备**（总纲 + S1–S6），本轮落 S2 / S5 / S6 三份：S2 单节点闭环 **132981 bytes / 2852 行 / 14 Task**（门 G2；本批定值 lease_ttl_ms=30000、lease_renew_interval_ms=10000、action_timeout_ms=120000、cancel_grace_ms=30000、桥缓冲 8 MiB / 高水位 4 MiB / spill 落 storages/dsh-orchestra/bridge-spill/、时钟漂移容忍 2000ms、payload 64 KiB 与摘要 800 字；提案错误码 LEASE_EXPIRED(409) 与 BRIDGE_ACK_LAG(409) 不并入 ERROR_STATUS，走 proposedError + details.proposed=true；新增文件仅 src/core/clock.ts）；S5 面板与记忆 **109349 bytes / 2341 行 / 16 Task**（门 G5）；S6 硬化与发布 **58592 bytes / 1223 行 / 17 Task**（门 G6 + R0/R1/R2 三圈）。六份计划的围栏均成对（S1 102、S2 138、S3 50、S4 36、S5 164、S6 108）。
- 2026-11-12 17:15 **规格行号校准事故与修复**：S2 的 119 处规格引用在批量平移时替换串写错，把「行号-号」整段当分隔符保留，范围引用变成「380-381382」式三数粘连，单号引用对已被改过的新编号又平移一次。修复口径改为「小节归属 + 目标行内容」双向校验：粘连项还原为「shift(首)-shift(尾)」（35 处），单号引用按整行二元组重合度在当前值与 unshift(当前值)间择优（9 处），再人工定点修 12 处（whenIdle=588、命令哈希=589、dispose=586、作者声明=399、EVIDENCE_SOURCE_UNAVAILABLE=384、围栏宽限=354、跨 boot 公式=342、产出三件套=272、桥断号 7.3 594-597、围栏期间排队=358、六步=294-300、§4.9 扫描=425-429/426）。S2 越节引用由 40 处降到 0；S3/S4 两处「§11.2 第 908 行」改为「§11.5 第 908 行」。经查 S1/S3/S4/S5/S6 的范围引用形态正常，未受影响。教训：批量改行号引用必须先做小节归属校验，纯算术平移会掩盖原本就偏一两行的引用。
- 2026-11-12 17:15 **迁移编号定案**：总纲 §3 与 §7 同步落定分段 —— S1=001 段、S2=002 段、S3=010–019、S4=020–029、S5=030–039、S6=040–049，同批内两位递增；实际落为 001(S1) / 002_s2_agent_loop.sql(S2) / 010-node-run-transitions / 011-decisions / 012-wait-registrations(S3) / 020-workflow-tables(S4) / 030_memory.sql(S5)，S6 无新迁移。原 S5 的 002_memory.sql 与 S2 撞号，改名 030_memory.sql（5 处）。
- 2026-11-12 17:15 **待主人裁定的九处规格/总纲/设计稿不一致**（子代理只报告、未改任何一方）：①设计稿 Q-39/Q-40 引用了规格 §17.1 没有的四个码 WORKFLOW_TRIGGER_FANOUT / WORKFLOW_NODE_FANOUT_INVALID / WORKFLOW_SUBWORKFLOW_VERSION_MISSING / SUBWORKFLOW_DEPTH_EXCEEDED（其中前两个已随 v1.1 进 §17.1，后两个仍缺）；②总纲 §3 目录树写 src/infra/db/{open,tx,migrate,migrations}，与 §4.1.1（唯一允许 import node:sqlite 的是 src/infra/sqlite/driver.ts，迁移放 src/infra/sqlite/migrations/NNN-name.sql）冲突，S1 已按 §4.1.1 定案；③总纲 §3 缺 src/infra/sqlite/、面板六屏文件名与 docs/gates/ 内容；④规格 §17.2 配置样例缺保留期与写队列上限字段，而总纲 §7 列为未决；⑤设计稿 §5.4 有 memory_batches.status 枚举而规格 §9 未逐字列（S5 采用设计稿口径并在口径说明登记差异）；⑥记忆三端口字段名规格与总纲均未定义（S5 集中一处标未决，未自造协议）；⑦设计稿 §5.5 引用 TOOL_NOT_ALLOWED（不在 §17.1，S5 未使用）；⑧规格 §11.3 只点名 producer=human 与 s5_build，G6 发布 artifact 的 producer 未定（S6 按同构取 s6_build 并登记）；⑨规格 §8.3 查询清单 18 条总纲未逐条列出（S5 以规格为准）。

- 2026-11-12 17:52 **九处不一致逐条裁定（主人 17:22 点名「把子代理核出的九处规格、总纲、设计稿不一致逐条裁定」）**：
  ① 设计稿 Q-39/Q-40 引用的四个码 —— **误报，作废**：spec v1.1 §17.1 已含 WORKFLOW_TRIGGER_FANOUT（行 1250）、WORKFLOW_NODE_FANOUT_INVALID（1251）、WORKFLOW_SUBWORKFLOW_VERSION_MISSING（1261）、SUBWORKFLOW_DEPTH_EXCEEDED（1262）；子代理核的是 08:52 校准前快照。
  ② 总纲 §3 的 `src/infra/db/{open,tx,migrate}` 与 §4.1.1 冲突 —— **不冲突**：spec v1.1 只允许 `src/infra/sqlite/driver.ts` import node:sqlite，`src/infra/db/` 是服务侧封装且不 import node:sqlite。已在总纲 §4.1.1 补这句边界。
  ③ 总纲 §3 缺目录 —— **部分已解决**：总纲已有 `src/infra/sqlite/`（行 63-65）与 `docs/gates/`（行 95）；本次只补面板十二个文件名。
  ④ spec §17.2 缺保留期与写队列上限 —— **不新增配置键**：写队列上限 1000 是 S1 定值（进 G1 门记录），保留期属 §16.3 开放项。§17.2 只补两句口径：写队列上限 1000 的定值位置；事件与证据保留期未定前不启用清理。
  ⑤ 规格 §9 未列 memory_batches.status 等枚举 —— **按设计稿补**：新增 §9.10，逐字取设计稿 §5.4（行 1618-1727）：批次状态 12 值、outcome 7 值、memory_items.status 5 值、verdict 4 值、memory_evaluations.recommendation 3 值、终态不变式（批次终态不得留 proposed；empty/blocked/declined/expired/failed 收口时把剩余 proposed 迁 skipped；indeterminate 是唯一允许留 approved 的终态）、唯一写者 memory bridge。
  ⑥ 记忆三端口字段名规格与总纲均未定义 —— **按设计稿补**：新增 §9.11，逐字取设计稿 §5.6（行 1807-1865，memory.evaluate）与 §5.8（行 1924-1963，apply_governed / inspect_batch）的请求与响应字段。
  ⑦ 设计稿 §5.5 引用 TOOL_NOT_ALLOWED —— **误报，作废**：spec v1.1 §17.1 行 1259 已含。
  ⑧ 规格 §11.3 未定 G6 独立 artifact 的 producer —— **按设计稿定死**：设计稿行 2296 与 2404 定 G1–G5 主 artifact producer=human、G6 独立 artifact producer ∈ {human, s5_build}、G6 发布大脑 artifact=wf_release_v1（唯一有 run 的门）。§11.3 补三类 producer 绑定；S5 的 G5 producer 由 s5_build 改 human；S6 自造的 s6_build 作废，改 wf_release_v1。
  ⑨ 规格 §8.3 的 18 条查询总纲未列 —— **总纲补指针**：总纲 §1 加「查询清单以规格 8.3 为准（18 条）」；六份计划均不引用总纲行号（实测 0 处），故总纲改动不波及计划引用。

- 2026-11-12 17:52 **规格升 v1.2**：1306 → 1401 行 / 97769 bytes / SHA256 `EB46CA604B1C1DB6E95FEFBE3A0AF3EA0D3E2E7061009BB9689483C710315CE7`。改动集中于：行 3 版本号、行 4 状态行、行 6 修订说明（注明来源设计稿行号）、§9.2 与 §9.5 后各加一句指针、新增 §9.10 与 §9.11、§11.3 门 artifact 改三类 producer 绑定、§17.2 补两句定值口径。提交 `f094760`。
- 2026-11-12 17:52 **规格行号重校准事故与修法**：第一次写 v1.2 时插入分支把锚点行号记成「最后一条插入行的新行号」，三处锚点（旧 689 / 721 / 1292）映射错位，首轮 308 处重映射后校验发现 2 处内容不一致 → `git checkout -- docs/superpowers/plans/` 回到 `b8352db` 干净态重做。最终用 `git diff -U0` 的 hunk 反推 old→new 映射（old 1306 → new 1401，纯插入 + 4 处替换行），1306 行全部映射、内容不一致仅那 4 行。教训：插入类编辑必须把锚点行映射到它自己的新位置；行号映射一律从 diff hunk 反推，不靠脚本自己记账。
- 2026-11-12 17:52 **六份计划 468 处规格引用重校准结果**：内容不一致 0、小节归属不符 0（引用行必须落在所引小节内）。逐条修正：S2:335「4.5 行 341」→「349-353」；S2:1328「4.8 行 400」→「401-417」；S4:78「§17.1（第 1191–1300 行）」→「第 1284–1372 行」；S4:190 / 721 的 v1.1 提法改 v1.2、S4:498 去掉版本号；S6:829「15.3 行 1212-1214」→「1214-1216」。
- 2026-11-12 17:52 **总纲四处补齐**：§3 目录树补面板十二个文件（task-list.tsx、task-detail.tsx、decision-inbox.tsx、unverified-effects.tsx、workflow-list.tsx、workflow-canvas.tsx、memory-panel.tsx、shell.tsx、components.tsx、copy.ts、tokens.ts、contrast.ts）；§4.1.1 补 `src/infra/db/` 边界句；§1 补 18 条查询清单指针；第 15 行规格元数据改 v1.2 / 1401 行 / 97769 bytes / SHA256 `EB46CA60…CE7`，commit 回填 `f094760`。
- 2026-11-12 17:52 **结构自检**：七份计划代码围栏全部闭合，无 TBD / TODO / 待补；S6 的「占位」是值班表占位内容（正文语义），非计划占位。
- 2026-11-12 17:52 **提交**：`f094760`「docs(spec,plans): 规格升 v1.2 裁定九处不一致并重校六份计划的规格行号」（spec + 总纲 + S1–S6 共 8 文件）；台账与 handoff 同步为第二条提交。**当前状态：规格 v1.2 与七份实施计划已落盘，等主人审阅；原型 v17 仍等主人评审。**

- 2026-11-13 09:30 **规格升 v1.3（按主人 m09136 口径）**：1400 → 1493 行 / 106173 bytes / SHA256 `D78E4E2B7F3C569D20F8FEC27564B031240B4E1B947F34E47EF493CE9976F82E`。做法：只在文末追加第 18 章（§18 起于行 1402），前文六处原地替换不插行，§1–§17 行号零位移（## 8. 行 607、## 10. 行 855、### 10.1 行 857、### 10.5 行 909、## 17. 行 1282、### 17.3 行 1389），六份计划 468 处规格引用继续有效、无需重校准。原地改动：行 3 版本 1.2→1.3、行 4 状态行、行 6 修订说明、§10.1 末句加 `orchestra.author` 默认授予指针、§10.5 末条加对话不被占用指针、§17.3 第一条改「0 到 18 章齐全」。
- 2026-11-13 09:30 **第 18 章内容**：18.1 任意会话都是主脑（能力位默认授予、能力位≠写库权、同账本两视图）；18.2 对话不被任务占用（接单三步回合内完成＝立单→回执→放后台、5 秒转后台、单回合 30 分钟上限、一次只问一件事、插话优先、执行在 executor 子会话）；18.3 自治档位（start_run 增 autonomy 默认 autonomous 与 escalations[]；autonomous / assisted / supervised 三档，supervised 唯一会卡住必须显式选；档位在任务不在节点；改档不追溯已生成 decision；用户的话优先于默认值）；18.4 三种批准人（decision 增 approver：agent:<role> 带 orchestra.audit / human / either；审计不得批自己产出；人只收 human 一档，审计收口留「已由审计通过」可回看不可代批）；18.5 执行纪律六条（5 秒转后台、30 分钟上限、连续 3 次失败或 attempt 达上限冻结且不删账本、重试说明上次做到哪/这次接哪/哪些副作用不确定、max_parallel_nodes 且给人留执行位、安静纪律）；18.6 与 superagent 七项概念映射（Trigger→run、Ticket→task、Assignment→node_run、Report→report、Decision→decision、Mandate→能力位、Source→入口适配器）；18.7 照 references/dsh-superagent-prototype docs/005-panel.md 七原则的逐条差异；18.8 对既有计划与总纲的增量三条。
- 2026-11-13 09:30 **计划增量**：S3 新增 Task 15「起运行命令与自治档位」（src/service/commands/start-run.ts、src/service/decision/approver.ts、两组单测；含 workflow_version 必填不回退、三档校验、escalations 三类匹配、approver 与证据产出者比对、operation_id 幂等、task.set_autonomy 记事件、加载期授予 orchestra.audit），完成定义补「起运行命令只建任务与 run，不实现面板命令面」；S5 新增 Task 17「自治档位与审计留痕的显示」（TaskView 增 autonomy/escalations 人话、DecisionView 增 approver/resolved_by、待你决定只列 human 与未收口的 either、审计收口进折叠区不可代批、卡片数字等于列表长度），完成定义由 12 条增至 13 条。
- 2026-11-13 09:30 **总纲同步**：行 15 规格元数据改 v1.3 / 1493 行 / 106173 bytes / SHA256 `D78E4E2B…F82E` / commit `26fc1af`；§3 `commands/` 注释补 start-run.ts；§5 批次表 S3 覆盖补「起运行命令与自治档位（15 个 Task）」、S5 覆盖补「自治档位与审计留痕的显示（17 个 Task）」。
- 2026-11-13 09:30 **结构自检**：§18 表格列数一致（0 处不一致）、spec 全文无 TBD/TODO/待补/???、六份计划围栏闭合；v1.3 六处原地改动逐行 diff 复核，前 1401 行仅 7 行变化（行 3/4/6/859/914/1391/1401）。
- 2026-11-13 09:30 **提交**：`26fc1af`「docs(spec,plans): 规格升 v1.3 补第十八章主脑与自治档位，S3/S5 各加一任务」（spec + 总纲 + S3 + S5 共 4 文件，189 插入 / 12 删除）；台账与 handoff 同步为第二条提交。**当前状态：规格 v1.3 与七份实施计划已落盘，等主人审阅。**

## 2026-12-01 · R12s2 整批生命周期收敛

- 范围：R12r2 前像到 R12s2 的材料/交接/预算/路由、工具动态曝光、最终发布回执、通知持久化、脱敏和隔离交付；无宿主或 DevKit 变更。
- 上轮：原 R12s 独立 NO-GO；审计检查点仅供续研。本轮保留该历史裁决，候选直接从 R12r2 一次应用。
- 本轮独立预审新增实证：通知 A→A+B→A 内容键复用吞掉最新快照；修为 pending/delivered 持久化 v3 代次，并验证 flush 失败、SQLite 重开、来源重建和终态收口。
- 自审与独立审计的固定 tree、P0/P1 关闭证据、测试原始结果、已知边界及当前裁决统一见交付包 `AUDIT.md`、`INDEPENDENT-AUDIT.md`、`TEST-MATRIX.md` 与 `manifest.json`。不得从本台账推断真实 Windows 已通过或发布已授权。
- 工程阶段与真实宿主阶段分开：前者通过且无已知实质阻断后交一个本地验收候选；后者复用已授权 R12r2 lab、DevKit 0.1.11 和已锁依赖。


## 2026-12-01 · R12s3 真实协议与诊断闭环

- 重新审计 R12s2 `a8694d71d835b5f25cb8e17689ee17449284e74c`，确认官方 `sha256:` 原生文件 ID 与裸 digest 混用导致真实材料链拒绝；已沿源消息、读取、主脑投影、计划绑定、诊断全部修复，未扩大权限或兼容旧错误协议。
- 修复 Git 子进程异常细节丢失、Windows 单 worker 旁置未合入、采集截断误标完整、跨输出目录重复发题风险及 JSON 字符串嵌套脱敏缺口。交付工具/辅助工具位于整包，权威脱敏实现与测试留在本源码。
- 当轮源码/测试/完整工程/独立审计结果以最终包的固定身份报告为准；实际 Win32 宿主、真实模型和 H1–H4 未验证项不可签为 PASS。用户当前未安装，本轮不安装、不推送或发布。
- 最新 main 的独立 UI 增量与本批 R12r2 验收前像分别记录，不把候选 tree 当 commit，不伪造新历史。
- 同批追加用户截图要求：主脑内部审核不推送来源会话；真实 ASK 独立标记人工介入并保留通知，修正把配置模式混写为“主脑判断或你的授权”的文案。核对宿主 hook→服务映射→通知快照→正文的完整传递，覆盖内部等待、升级人工、旧待办清除、去重及终态优先。

## 2026-12-01 · R12s3 同批追加 UI 同步与跨工作区工作台

- 用户追加同步已更新的 main `3095a15f9ee3ec4f9351ee0b5ece822485a567f7`。其七个原始提交、树和文件均按 Git SHA 核对，保留真实作者/提交者；在该真实开发 HEAD 上整合旧 R12s3，安装前像仍为已验收 R12r2。展示页/样式/动效与业务补丁三处交叉经独立逐字复核，保留两批完整内容。
- 用户明确任务中心须覆盖全部有权访问的工作区和会话。生产注册生命周期反例证实：原全局读取 route 等待全部执行依赖，只有认证 connection/credentials/workspaceRegistry 时不注册。修复合同将只读服务发现与执行处理器拆开，客户端来源 stores 的晚到/释放不得撤销或重挂全局工作台；来源写权限、材料、审批和版本围栏保持。
- 新增验收覆盖无选中来源、从未接单来源、多工作区持久任务、执行依赖晚到/释放、冷空目录与身份不明的区别、来源 stores 变化后的筛选/分页/详情保持及原始任务归属操作。具体通过数和新树身份仅由最终包原始回执签发。
- `09feb16ac6d8904046116ec0e730d4f455200948`、旧 ZIP `05ff8e5279cf7d352a0b73ec40327dc8fae0782114fc68683c3a8ab45fe7bf58` 及 2640 项全量通过为追加要求前检查点，不能转签新的整合候选。新树需独立冻结、回归、构建与封包；真实 Windows/DSH 全链仍按实际证据单列。

## 2026-12-03 · Windows Desktop 生产升级专项第 2 轮

- **范围与结论**　旧账待办、新任务接单、原会话回执、任务视图、Workflow 与记忆查询专项通过。最终候选为 `df5217a397ae9db2019a6f8c25c1fc0d90019c49`。独立审计未结 P0、P1 均为 0，P2、P3 未登记新增项。性质为生产缺陷修复。
- **现场结果**　空目录首次安装和日用环境升级均通过。日用桌面保留 20 本原账，新任务算得 42 并送达原会话。完整测试、升级包身份、审批与核验的隔离验证范围见[第 2 轮专项审计](audits/S6-production-upgrade-independent-audit-round2.md)。

## 2026-12-03 · 双来源任务执行专项第 1 轮

- **范围与结论**　从接单、原文引用、纠错、两路采集，一直到汇总和发起会话的完整成果。冻结候选为 `0faf2435afa00181291d1f826e0f1f5a2b629de0`。专项通过，独立审计未结 P0、P1 均为 0，P2、P3 无新增。性质为生产缺陷修复。
- **现场结果**　两次旧失败都能由原始计划复现。最终包在日用工作区用相同原话一次完成，19 次来源读取成功，三份正文验收通过，三个原件通过回执入口成功取回。相同包在空目录首装后四种视图、审批、操作核验、Workflow 和记忆均可打开。[双来源任务专项审计](audits/S6-dual-source-task-lifecycle-independent-audit-round1.md)

## 2026-12-03 · v0.1.1 插件可靠性审计第 3 轮

- **修复与复核**　冻结提交 `6b5c80ebf41e4c9fa01036085ec82ebbff89fa4e`。三轮依次修复旧命令结算、原文定位、等待与离线恢复、隔天签字、发布核验超时和管理面板读取。执行与存储、安装升级与管理端分别独立复核，维护范围内未结 P0、P1 均为 0。
- **实机与余项**　首次安装和从 GitHub v0.1.0 升级均核实 110 个文件。日用桌面一次提交完成三步、28 次工具调用和三份原件下载。极大账本的搜索与审批登记为 P2。14 项故障注入通过，两项缺少指定历史证据，全阶段 G6 仍待独立长期验收。[插件可靠性专项审计](audits/S6-plugin-reliability-independent-audit-round3.md)

## 2026-12-04 · v0.1.2 管理查询与账本专项第 1 轮

- **范围与结论**　冻结提交 `bdaede52b9271aa7a90b62265af152ad9ba65454`。上一轮十万条任务导致搜索与审批一起失败的 P2 已关闭。新的查询路径、记忆摘要、旧账本读取、升级中断恢复和生产安装经独立复核，范围内未结 P0、P1 均为 0。保留一项 P3 体验观察，同一笔审批撤下又补发时，任务列表可能退回首页。
- **结果**　在同一来源十万条任务和十万条待审批的账本中，任务和审批均可正常翻页。100 条记忆的列表响应从 3,341,108 降到 66,908 字节。全新安装、公开 v0.1.1 原位升级及日用安装均已核对。索引空间、只读历史账本的首读和实机验证范围见[管理查询与账本审计](audits/S6-management-query-performance-independent-audit-round1.md)。

## 2026-12-04 · v0.1.3 成果、审批与步骤链路专项第 1 轮

- **范围与结论**　冻结候选 `9e13524c54245bd91565735272bdcef02b0cac60`。检查成果跨账本授权与原件、各步骤的模型和工具、人工与主脑裁决、实际工具分配、协作问答、便条和升级。两路独立实机复核通过。未结 P0、P1 均为 0。本轮发现的多个问题已修复，保留上一轮同一事务补发审批时任务列表可能回首页的 P3 观察。
- **结果**　五类记录的两种主题、两种窗口宽度共 20 组实机检查均通过。用 240 条审批与工具记录复测，从第二页关闭详情后回到原行。宽窗主脑审批中位行高从 401 降至 51 像素。两个真实子会话互相求助、回信、共享便条并交回成果。最终包首次安装、从 GitHub v0.1.2 升级及日用安装均通过。日用 20 个旧账本原文件与当前账本的 9 组原记录逐项核对一致。[成果、审批与步骤链路审计](audits/S6-operator-management-independent-audit-round1.md)

## 2026-12-05 · 固定角色配置对话与日用 Desktop 补丁候选

从 Desktop 角色目录和角色详情进入同一配置窗口。读取配置与负载由本地宿主汇总，模型只给出受当前目录约束的字段建议。角色版本由操作人采纳时写入。复核涵盖无会话访问、项目可见性变化、模型等待期间撤权、草稿并发修订、逐项采纳、写入重试和任务建议旧入口。项目作用域与单项模板规则随角色版本保留。

发行包中提供双仓源码校验、Desktop 安装与回退脚本。实测范围、安装件摘要和回退演练见随包 audit/REPORT.md。实际日用 Windows Desktop 和供应商模型需在目标部署环境核验。

## 2026-12-06 · 固定角色和共享记忆正式发布专项

| 问题 | 等级 | 首次发现 | 状态 | 影响范围 | 修复提交 | 验证证据 | 延期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 固定角色查询独立端空库，工具申请在实际调用前挂起 | P1 | 双插件候选 | 已修复并验证 | 跨端读取与工具审核 | `256427e8`、Immunity `26dc1619` | 双端派发、执行端撤权、单次准许、主库事实与证据复核 | 否 |
| 恢复中断后缺少 manifest；pnpm 在源码链接升级时继续解析旧版本 | P1 | Windows 日用升级 | 已修复并验证 | 双插件安装与回退 | `256427e8`、`c3d26705` | 官方 CLI 的源码链接原位升级、禁用插件状态、重复更新以及旧版重启 | 否 |
| 角色详情遗漏等待原因，图片和履历拖慢角色目录 | P2 | Windows 补丁复核 | 已修复并验证 | 角色工作台 | `256427e8` | 对照原账本等待原因；九张角色卡实机测量 | 否 |

完整条件、独立复核和实测边界见[本次专项审计](audits/S6-fixed-role-memory-independent-audit-round1.md)。

## 2026-12-12 · 角色分派、进度复查与恢复专项

| 问题 | 等级 | 首次发现 | 状态 | 影响范围 | 修复提交 | 验证证据 | 延期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 规划可选到实际无法执行的角色，或缺分配理由 | P1 / P2 | 独立复核 1、2 | 已修复并验证 | 规划、确认、固定命令、专用执行端 | `a7ea5c4`、`c4af463` | 显式与流程声明命令、禁止名单、独立端、研发专用身份 | 否 |
| 旧角色建议占用可见历史分页 | P2 | 独立复核 2 | 已修复并验证 | 角色目录、建议 | `c4af463` | 过滤后跨两页，双主题折叠与逐批核对 | 否 |
| 仍有进展时触发时限，失败后无法重开 | P1 | 日用反馈 | 已修复并验证 | 本机普通步骤、当前失败的手动只读任务 | `c4af463` | 计时、停滞、签名、过期回滚、依赖及副本演练 | 否 |
| 多次运行后核验页可能读到旧计划 | P2 | 独立复核 3 | 已修复并验证 | 成果核验、计划读取 | `c196045` | 当前、历史及错误归属，复用后完整验收 | 否 |
| 任务首屏重复扫描审批 | P2 | 性能自查 | 已修复并验证 | 本页待办和办理入口 | `c4af463` | 万项首屏独立测试 p95 由 123.995 ms 降至 20.867 ms | 否 |

详见[本次专项审计](audits/2026-12-12-role-dispatch-progress-and-recovery.md)，含真实宿主与模型验证边界。

## 2026-12-12 · 角色目录、分派条件和恢复预览专项

| 问题 | 等级 | 首次发现 | 状态 | 影响范围 | 修复提交 | 验证证据 | 延期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 禁止读取工作区时可能选到依赖本机技能文件的角色 | P1 | 第一轮 | 已修复并验证 | 选角、确认、恢复、执行 | `d28d29e` | 禁止读取、禁止外部工具、内嵌技能和仅禁止联网的正反例 | 否 |
| 仅要求聊天正文却分配了必须交正式附件的角色 | P1 | 第一轮 | 已修复并验证 | 规划、交付、复用 | `d28d29e` | 明确要求正文、按步骤检查文件和允许正式附件 | 否 |
| 已创建的角色离开当前页后剩余建议不可采纳 | P2 | 第一轮 | 已修复并验证 | 目录与主脑建议 | `d28d29e` | 第 13 位角色、筛选隐藏、后续逐项采纳 | 否 |
| 中文说明仍介绍已取消的旧图片功能 | P2 | 第一轮 | 已修复并验证 | 发行说明、旧版升级 | `d28d29e` | 比对说明与安装包，旧入口拒绝读写 | 否 |
| 已完成步骤撤权会阻塞后继步骤 | P1 | 第二轮 | 已修复并验证 | 在途调度、等待与恢复 | `2446cfa` | 实际调度器派发后续步骤，当前步骤缺权先等待，重新授权后完成并清理等待 | 否 |

详见[专项审计与查询测量](audits/2026-12-12-role-directory-and-recovery-preview.md)。

## 2026-12-12 · Desktop 安装、更新和角色编辑专项

| 问题 | 等级 | 首次 | 状态 | 范围 | 修复 | 验证 | 阻断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 多个已取消的包重新成为正式版后可能自动排队 | P1 | 第一轮 | 已修复并复核 | 自动更新 | `73341cc` | 摘要序列、重启和手动安排 | 否 |
| 无法读进度时可能遗失待安装记录 | P1 | 第一轮 | 已修复并复核 | 撤销到退出安装 | `73341cc` | 读失败、撤销失败、安装前重新检查 | 否 |
| 等待退出期间重新打开了非 Windows Desktop | P2 | 第一轮 | 已修复并复核 | 安装条件 | `73341cc` | 进程路径判断，未做对应桌面实测 | 否 |
| 从缺项目提示切回时焦点仍在页底 | P2 | 第三轮 | 已修复并复核 | 角色设置 | `fa55205` | 跨区聚焦、禁用保存与隔离桌面 | 否 |

详见[第四轮专项审计与安装验证](audits/2026-12-12-desktop-release-updates.md)。

## 2026-12-12 · 0.2.6 全生命周期专项

| 问题 | 等级 | 首次 | 状态 | 范围 | 修复 | 验证 | 阻断 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 补签后仍暂停，复审补充跨版多步骤合签 | P1 | 初审及第一轮 | 已修复并复核 | 停止与回执 | `99f82ef`、`466751f` | 旧卡、新成员、换代、拒绝错签和唯一回执 | 否 |
| 02–03 角色保存覆盖隐藏设置、合并后超限影响规划 | P1 | 初审 | 已修复并复核 | 角色管理、建议和规划 | `99f82ef` | 权限变化、超限拒绝及旧角色修复 | 否 |
| 04–08 草稿丢失、翻页、刷新、重复切换和后台轮询 | P2 | 初审 | 已修复并复核 | 工作台 | `99f82ef` | 菜单、审批、资源和无会话场景 | 否 |
| 09–11 手动下载被中断、重试过密、遗留安装锁定位困难 | P2 | 初审 | 已修复并复核 | 更新器 | `99f82ef` | 手动与自动操作、重启、异常退出和锁归属 | 否 |
| 12 长流程查询逐步增加 | P3 | 初审 | 已修复并复核 | 步骤分页 | `99f82ef` | 200 步由 607 次读取降到 10 次 | 否 |
| 工具已执行仍记等待、离线刷新丢正文、超限历史撤销 | P2 | 第一轮 | 已修复并复核 | 授权进度、审批和角色 | `466751f` | 并发待批、临时故障、历史摘要与版本 | 否 |
| 长工作区名导致无会话选择框溢出 | P2 | 第二轮后 | 已修复并复核 | 三个资源入口 | `67ef565` | 第三轮双主题窄屏检查 | 否 |

详见[全生命周期专项审计与验证边界](audits/2026-12-12-lifecycle-026.md)。

### 2026-12-13 · Desktop 兼容性维护

候选 `e4074a3` 对应 0.2.7。独立复审第 1 轮通过，P0 至 P3 均为 0。补测两版宿主的原生读取、工具范围及不完整报告拒绝路径。[审计范围、证据与边界](audits/2026-12-13-desktop-030-compatibility.md)。

### 2026-12-14 · 五阶段维护 R1

第 1 轮，`2ff1d93f`。P0 和 P1 均为 0，P2 0，P3 0。[范围、回归、独立结论及边界](audits/S6-refactor-R1-independent-audit-round1.md)。

### 2026-12-14 · 五阶段维护 R2

第 1 轮，`19ef7f6a`。P0 和 P1 均为 0，P2 0，P3 0。[范围、回归、独立结论及边界](audits/S6-refactor-R2-independent-audit-round1.md)。

### 2026-12-14 · 五阶段维护 R3

第 1 轮，`11e01241`。P0 和 P1 均为 0，P2 0，P3 0。[范围、回归、独立结论及边界](audits/S6-refactor-R3-independent-audit-round1.md)。

### 2026-12-14 · 五阶段维护 R4

第 1 轮，`95a981ed`。P0 和 P1 均为 0，P2 0，P3 0。[范围、回归、独立结论及边界](audits/S6-refactor-R4-independent-audit-round1.md)。

### 2026-12-14 · 五阶段维护 R5

第 1 轮，`00037684`。P0 和 P1 均为 0。原有 P2 1，P3 1。[范围、回归、独立结论及边界](audits/S6-refactor-R5-independent-audit-round1.md)。

### 2026-12-14 · 启动回执与模块版本修复 RV1

第 1 轮，`9842ef80`。R5 登记的 P2-2026-12-14-01、P3-2026-12-14-01 均已修复并复核。本轮 P0 至 P3 均为 0。[独立审计、全量回归和历史兼容验证](audits/S6-receipt-version-independent-audit-round1.md)。

### 2026-12-14 · 工作流全局目录 WC1 第 1 轮

候选 `f9c8ef0d`。P0、P1 均为 0，P2 1，P3 0。独立验证发现 P2-2026-12-14-02，安排本次修复与复审。[范围、核验与独立结论](audits/S6-workflow-catalog-independent-audit-round1.md)。

### 2026-12-14 · 工作流全局目录 WC1 第 2 轮

候选 `39043129`。P0、P1 均为 0，P2 1，P3 0。P2-2026-12-14-02 已验证修复。登记 P2-2026-12-14-03，目录外框误用任务列表连接状态。全量 3052 项通过，3 项条件跳过。[范围、核验与独立结论](audits/S6-workflow-catalog-independent-audit-round2.md)。

### 2026-12-14 · 工作流全局目录 WC1 第 3 轮

候选 `ec4e057a`。P0、P1 均为 0，P2 0，P3 0。P2-2026-12-14-03 已修复并独立复核，旧库兼容保持。3055 项复测后通过，3 项条件跳过，其中 2 项在专用环境通过。[范围、核验与独立结论](audits/S6-workflow-catalog-independent-audit-round3.md)。

### 2026-12-14 · Orchestra v0.2.10 发布审计

候选 `5c366edc`。四项通过，P0 至 P3 均为 0。核对发布包、离线更新器与 v0.2.9 保留原草稿的升级过程。[独立审计与验证边界](audits/S6-orchestra-0.2.10-release-independent-audit-round1.md)。

### 2026-12-15 · 交接待核对 HC1 第 1 轮

候选 `28b55eea`。P0、P1 和 P3 均为 0，P2 为 1。记录 P2-2026-12-15-01，排队或其他运行通知插入后，提示仍可能建议查询状态。安排本次修复与复审。[独立审计和验证范围](audits/S6-handoff-clarification-independent-audit-round1.md)。

### 2026-12-15 · 交接待核对 HC1 第 2 轮

候选 `816b8332`。P2-2026-12-15-01 已修复，P0 至 P3 均为 0。3 项并发超时按原时限串行复测通过。全量及专项去重后 3,057 项通过，4 项条件跳过。隔离 Desktop 复核 118 个安装文件与读取权限。[独立复审、测试与边界](audits/S6-handoff-clarification-independent-audit-round2.md)。

### 2026-12-15 · Orchestra v0.2.11 发布 REL211 第 1 轮

候选 `4534c372`。独立审计 P0 至 P3 均为 0。真人命令表达交办，固定角色和默认代理在执行会话核实普通工具，实际权限与审批照常检查。全量 3,059 项通过、4 项条件跳过。实包模拟会话 5 项通过，隔离 Desktop 从上一正式版升级后 118 个安装文件一致。[审计报告和验证边界](audits/S6-orchestra-0.2.11-release-independent-audit-round1.md)。

### 2026-12-16 · 两步派工 · dispatch

| 审计范围 | 候选 | 结论 | P0 | P1 | P2 | P3 | 性质 |
|---|---|---|---|---|---|---|---|
| [接单恢复 第 1 轮](audits/S6-two-step-intake-independent-audit-round1.md) | `8d4f802b9` | 未通过 | 0 | 2 | 1 | — | 有反例，需复审 |
| [接单恢复 第 2 轮](audits/S6-two-step-intake-independent-audit-round2.md) | `778898a12` | 未通过 | 0 | 1 | 1 | — | 有反例，需复审 |
| [接单恢复 第 3 轮](audits/S6-two-step-intake-independent-audit-round3.md) | `cf81114d8` | 未通过 | 0 | 1 | 0 | — | 有反例，需复审 |
| [接单恢复 第 4 轮](audits/S6-two-step-intake-independent-audit-round4.md) | `6dfd7c24f` | 通过 | 0 | 0 | 0 | — | 候选核验，发布另审 |
| [派工与分工 第 1 轮](audits/S6-two-step-dispatch-independent-audit-round1.md) | `3ea977880` | 未通过 | 0 | 3 | 2 | — | 有反例，需复审 |
| [派工与分工 第 2 轮](audits/S6-two-step-dispatch-independent-audit-round2.md) | `97bd4f6be` | 未通过 | 0 | 4 | 1 | — | 有反例，需复审 |
| [派工与分工 第 3 轮](audits/S6-two-step-dispatch-independent-audit-round3.md) | `51e73b994` | 未通过 | 0 | 2 | 1 | — | 有反例，需复审 |
| [派工与分工 第 4 轮](audits/S6-two-step-dispatch-independent-audit-round4.md) | `2b7b35b9d` | 未通过 | 0 | 3 | 0 | — | 有反例，需复审 |
| [派工与分工 第 5 轮](audits/S6-two-step-dispatch-independent-audit-round5.md) | `a42f8df99` | 未通过 | 0 | 2 | 0 | — | 有反例，需复审 |
| [派工与分工 第 6 轮](audits/S6-two-step-dispatch-independent-audit-round6.md) | `d3b139f9c` | 未通过 | 0 | 1 | 0 | — | 有反例，需复审 |
| [派工与分工 第 7 轮](audits/S6-two-step-dispatch-independent-audit-round7.md) | `c8c07ac5d` | 通过 | 0 | 0 | 0 | — | 候选核验，发布另审 |

### 2026-12-16 · 两步派工 · tools

| 审计范围 | 候选 | 结论 | P0 | P1 | P2 | P3 | 性质 |
|---|---|---|---|---|---|---|---|
| [执行工具 第 1 轮](audits/S6-two-step-tools-independent-audit-round1.md) | `5877f242f` | 未通过 | 0 | 1 | 1 | — | 有反例，需复审 |
| [执行工具 第 2 轮](audits/S6-two-step-tools-independent-audit-round2.md) | `42720f699` | 通过 | 0 | 0 | 0 | — | 候选核验，发布另审 |

### 2026-12-16 · 两步派工 · interaction

| 审计范围 | 候选 | 结论 | P0 | P1 | P2 | P3 | 性质 |
|---|---|---|---|---|---|---|---|
| [补充审批 第 1 轮](audits/S6-two-step-interaction-independent-audit-round1.md) | `daecbb94c` | 未通过 | 0 | 3 | 2 | — | 有反例，需复审 |
| [补充审批 第 2 轮](audits/S6-two-step-interaction-independent-audit-round2.md) | `de0723aed` | 未通过 | 0 | 0 | 1 | — | 有反例，需复审 |
| [补充审批 第 3 轮](audits/S6-two-step-interaction-independent-audit-round3.md) | `30a00d2f9` | 通过 | 0 | 0 | 0 | — | 候选核验，发布另审 |

### 2026-12-16 · 两步派工 · 最终验收

| 审计范围 | 候选 | 结论 | P0 | P1 | P2 | P3 | 性质 |
|---|---|---|---|---|---|---|---|
| [全链路 第 1 轮](audits/S6-two-step-release-independent-audit-round1.md) | `73f16a857` | 未通过 | 0 | 1 | 0 | — | 交接缺少简化派工信息时遗漏原文约束 |
| [全链路 第 2 轮](audits/S6-two-step-release-independent-audit-round2.md) | `85369b150` | 未通过 | 0 | 3 | 1 | — | 补齐读写限制、角色与成果核验 |
| [全链路 第 3 轮](audits/S6-two-step-release-independent-audit-round3.md) | `ee63489de` | 未通过 | 0 | 2 | 0 | — | 人数与人选必须分别核对 |
| [全链路 第 4 轮](audits/S6-two-step-release-independent-audit-round4.md) | `a26e194a8` | 未通过 | 0 | 2 | 0 | — | 冒号和后置并行写法可漏检 |
| [全链路 第 5 轮](audits/S6-two-step-release-independent-audit-round5.md) | `852321dfe` | 未通过 | 0 | 1 | 0 | — | 未加引号的人名可被忽略 |
| [全链路 第 6 轮](audits/S6-two-step-release-independent-audit-round6.md) | `63eb53245` | 未通过 | 0 | 0 | 1 | — | 独立复审无阻断，修正误问后再做同版全量 |
| [全链路 第 7 轮](audits/S6-two-step-release-independent-audit-round7.md) | `edcaebacd` | 通过 | 0 | 0 | 0 | — | 同一候选独立复核及完整回归，保留性能与平台范围 |

### 2026-12-16 · Orchestra v0.2.12 发布 REL212 第 1 轮

候选 `698a62d6`。独立审计 P0 至 P3 均为 0。与两步派工候选相比，统一版本号后 118 份文件逐字节相同。发布专项 24 项、实包合成验收 5 项、更新器 43 项通过，3 项仅适用 POSIX。隔离 Desktop 原地升级保留 299 行历史，重开后五类交办完成。[发布审计](audits/S6-orchestra-0.2.12-release-independent-audit-round1.md)。

### 2026-12-17 · 主脑与团队管理 TEAM

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-team-management-independent-audit-round1.md) | `7695b2b9` | 未通过 | 0 | 1 | 1 | TEAM-01 角色转移后旧职责可见。TEAM-02 新建相近队名误入编辑 |
| [第 2 轮](audits/S6-team-management-independent-audit-round2.md) | `5ab533d8` | 有条件通过 | 0 | 0 | 1 | 原版和当前角色权限共同生效。近似名称先澄清。余 TEAM-03 空格导致的名称匹配歧义 |
| [第 3 轮](audits/S6-team-management-independent-audit-round3.md) | `3a044a57` | 通过 | 0 | 0 | 0 | 去重与识别共用名称规则。三项均独立复核。隔离升级、真实构建入口和模拟模型验证，未发版 |

### 2026-12-17 · 任务执行用量与耗时 USAGE

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-run-usage-independent-audit-round1.md) | `4e907802` | 有条件通过 | 0 | 0 | 4 | 未派发误计、位置丢失、切组竞态、调用排序无次数 |
| [第 2 轮](audits/S6-run-usage-independent-audit-round2.md) | `51f647ba` | 通过 | 0 | 0 | 0 | 原路径独立复验，154 项回归通过。主脑独立用量和全量验收另计 |

### 2026-12-17 · 步骤追溯与事件日志 OBSERVE

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-trace-independent-audit-round1.md) | `a9cebd55` | 未通过 | 0 | 1 | 2 | 任务中心未登记，连续跳转丢位置，日志未直达步骤 |
| [第 2 轮](audits/S6-trace-independent-audit-round2.md) | `a928cf2f` | 有条件通过 | 0 | 0 | 1 | 109 项回归及独立实点通过，快照文案需区分实际接收 |
| [第 3 轮](audits/S6-trace-independent-audit-round3.md) | `c351b25e` | 通过 | 0 | 0 | 0 | 修正四处输入版本措辞，6 项回归，独立复核通过 |

### 2026-12-17 · 团队分工与材料 ASSIGN

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-assignment-independent-audit-round1.md) | `b85cbdf7` | 未通过 | 0 | 2 | 2 | 材料顺序影响授权，团队版本丢失，旧草稿提示与未保存输入 |
| [第 2 轮](audits/S6-assignment-independent-audit-round2.md) | `53e27d1b` | 有条件通过 | 0 | 0 | 1 | 原问题复验通过。同页切换草稿需确认 |
| [第 3 轮](audits/S6-assignment-independent-audit-round3.md) | `d3c2c3d0` | 有条件通过 | 0 | 0 | 1 | 点击前已有输入受保护。在途新增输入可被覆盖 |
| [第 4 轮](audits/S6-assignment-independent-audit-round4.md) | `4dd6b3a1` | 通过 | 0 | 0 | 0 | 按取回时的最新状态判断。原反例复验通过 |

### 2026-12-17 · 主脑记录与监管 MIND

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-brain-desk-independent-audit-round1.md) | `a7ea57e5` | 有条件通过 | 0 | 0 | 3 | 复查无效时漏计，审批返回丢失来源，审核返回丢失筛选 |
| [第 2 轮](audits/S6-brain-desk-independent-audit-round2.md) | `c254feb6` | 通过 | 0 | 0 | 0 | 三项关闭，150 项回归与独立复验 |

### 2026-12-17 · 版本交接与离开摘要 HANDOFF

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-handoff-independent-audit-round1.md) | `3e4ba318` | 未通过 | 0 | 1 | 2 | 已有签名损坏仍返回内容，遗漏返工原件，跳转失败后根来源丢失 |
| [第 2 轮](audits/S6-handoff-independent-audit-round2.md) | `3fec7a75` | 通过 | 0 | 0 | 0 | 20 次损坏链读取被拒，两轮返工重开，987 页码和焦点恢复 |

### 返工问题与复核 REPAIR

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-repair-independent-audit-round1.md) | `7318b3f4` | 未通过 | 0 | 1 | 4 | 已完成历史丢失仍可重建、零额度调用、失败计量及多文件与重试 |
| [第 2 轮](audits/S6-repair-independent-audit-round2.md) | `bcc58da3` | 通过 | 0 | 0 | 0 | 断链连续恢复不放行，零额度零调用，异常计费与逐件确认复验 |

### 固定负责人动态排队 QUEUE

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-queue-independent-audit-round1.md) | `4430bb20` | 待复验 | 0 | 0 | 4 | 长分支期间角色不补位，失效命令占位，计数及返回落点 |
| [第 2 轮](audits/S6-queue-independent-audit-round2.md) | `c3ae5516` | 通过 | 0 | 0 | 0 | 定时补位，不重派，拒绝错代，分列派发，恢复条目 |

### 模型选择与受控协作 FLEX

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-flex-independent-audit-round1.md) | `7d0e90b6` | 待复验 | 0 | 3 | 3 | 模型恢复、目录、回执、预览、焦点和反馈 |
| [第 2 轮](audits/S6-flex-independent-audit-round2.md) | `081df38f` | 待复验 | 0 | 1 | 1 | 合法返工后继误拦、已替代误报超时 |
| [第 3 轮](audits/S6-flex-independent-audit-round3.md) | `e4feeb2a` | 通过 | 0 | 0 | 0 | 后继、迟报、签收和 22 条隔离用量记录 |

### 分工建议与草稿管理 DRAFT

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-draft-independent-audit-round1.md) | `658b0aac` | 待复验 | 0 | 0 | 3 | 独立岗位冲突、预览和切换文件夹后选择丢失 |
| [第 2 轮](audits/S6-draft-independent-audit-round2.md) | `30710f6d` | 通过 | 0 | 0 | 0 | 合并校验、恢复上下文、离开确认及撤销 |

### 审批路径与本机跟进 FLOW

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-flow-independent-audit-round1.md) | `d5deb22d` | 未通过 | 0 | 0 | 4 | 连续转交、晚件、首次落点与跨窗口提示 |
| [第 2 轮](audits/S6-flow-independent-audit-round2.md) | `9ab1f813` | 通过 | 0 | 0 | 0 | 实际发放、取消、最新决定、定位和双窗口一致 |

### 2026-12-17 · 普通执行计量与隔离长链 CHAIN

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | P3 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-chain-independent-audit-round1.md) | `0e6e4792` | 通过 | 0 | 0 | 0 | 0 | 隔离 DSH 的 36 步、52 条依赖、34 个真实子会话与 68 笔模拟用量，双包、故障和交互。原题两日业务及正式发布未通过 |

### 2026-12-17 · 团队预设及主脑用量对照 PRESET

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | P3 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-preset-independent-audit-round1.md) | `df0d0d36` | 有条件通过 | 0 | 0 | 1 | 0 | 两入口、同名确认、来源、合计和返回均通过。更换预设时旧名称与目标残留 |
| [第 2 轮](audits/S6-preset-independent-audit-round2.md) | `90d40794` | 通过 | 0 | 0 | 0 | 0 | 名称与目标分开保留、两入口与状态配色、实装五岗草稿重开，旧并行测试时序单独复核 |

### 2026-12-17 · 并行分支重启回归 RECOVERY

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | P3 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-parallel-recovery-independent-audit-round1.md) | `ed9fbd52` | 通过 | 0 | 0 | 0 | 0 | 缺宿主凭据仍拒绝，历史裁决冲突另行复核，仅重试一次，十个分支完整汇总。仅改测试 |

### 2026-12-18 · 操作链路与真实模型协作 JOURNEYS

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | P3 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-journeys-independent-audit-round1.md) | `4c34c4b4` | 通过 | 0 | 0 | 0 | 0 | 64 项操作分范围复验，K09 保留桌面边界。隔夜恢复、模型目录、正文误交、旧文件反例和八岗交接，未另签正式门。 |

### 2026-12-18 · Orchestra 0.2.13 发布维护 REL213

| 轮次 | 候选 | 结论 | P0 | P1 | P2 | P3 | 复核要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-orchestra-0.2.13-release-independent-audit-round1.md) | `dbb7f967` | 通过 | 0 | 0 | 0 | 0 | 119 个文件、迁移和升级路径。离线复审通过，公开附件及 Latest 在发布后核验。 |

### RUNMAP · 全图、历史运行与长链复验

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-runmap-independent-audit-round1.md) | d2b523a6 | 未通过 | 0 | 0 | 4 |
| [第 2 轮](audits/S6-runmap-independent-audit-round2.md) | d03feff1 | 通过 | 0 | 0 | 1 |
| [第 3 轮](audits/S6-runmap-independent-audit-round3.md) | d794dbea | 通过 | 0 | 0 | 0 |

### METER · 用量与执行明细

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-meter-independent-audit-round1.md) | 79941eb9 | 未通过 | 0 | 0 | 3 |
| [第 2 轮](audits/S6-meter-independent-audit-round2.md) | ed04c388 | 未通过 | 0 | 0 | 1 |
| [第 3 轮](audits/S6-meter-independent-audit-round3.md) | f4940bd7 | 通过 | 0 | 0 | 0 |

### RUNHEADER · 单任务首屏、个人便条与指定审批

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-runheader-independent-audit-round1.md) | f16faab3 | 未通过 | 0 | 0 | 2 |
| [第 2 轮](audits/S6-runheader-independent-audit-round2.md) | adbf621a | 通过 | 0 | 0 | 0 |

### RETURN · 流程目录、成果阅读位置与列表间距

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-return-independent-audit-round1.md) | f138c7f4 | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-return-independent-audit-round2.md) | e4285b4e | 通过 | 0 | 0 | 1 |
| [第 3 轮](audits/S6-return-independent-audit-round3.md) | a92bf6c0 | 通过 | 0 | 0 | 0 |

### OVERVIEW · 总览分工与历史定位

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-overview-independent-audit-round1.md) | 1d111c1a | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-overview-independent-audit-round2.md) | f0912072 | 未通过 | 0 | 0 | 1 |
| [第 3 轮](audits/S6-overview-independent-audit-round3.md) | 8085178a | 通过 | 0 | 0 | 0 |

### QUEUE · 人工待办与执行排队

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-queue-independent-audit-round1.md) | e9f35d25 | 未通过 | 0 | 0 | 2 |
| [第 2 轮](audits/S6-queue-independent-audit-round2.md) | e9646f92 | 通过 | 0 | 0 | 0 |

### ACTIVITY · 日志事项与检索

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-activity-independent-audit-round1.md) | d642588b | 未通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-activity-independent-audit-round2.md) | 6868b6c1 | 通过 | 0 | 0 | 0 |

### DESK · 主脑处理记录与跨页核算

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-desk-independent-audit-round1.md) | 2615df9d | 未通过 | 0 | 0 | 2 |
| [第 2 轮](audits/S6-desk-independent-audit-round2.md) | 6f7b76d3 | 通过 | 0 | 0 | 0 |

### DIRECTORY · 角色与团队目录

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-directory-independent-audit-round1.md) | 29f03096 | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-directory-independent-audit-round2.md) | 2501d2aa | 通过 | 0 | 0 | 0 |

### PACKAGE · 整包阅读

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-package-independent-audit-round1.md) | 3c421f36 | 未通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-package-independent-audit-round2.md) | 77171576 | 通过 | 0 | 0 | 0 |

### CONSULT · 指定任务咨询

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-consult-independent-audit-round1.md) | 1cb9650f | 通过 | 0 | 0 | 0 |

### TEAMRUN · 团队执行记录与逐份解除关联

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-teamrun-independent-audit-round1.md) | 0adc7fe2 | 未通过 | 0 | 0 | 0 |
| [第 2 轮](audits/S6-teamrun-independent-audit-round2.md) | bad69bf2 | 通过 | 0 | 0 | 0 |

### RUNREVIEW · 回看过程与步骤模型

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-runreview-independent-audit-round1.md) | 60bb86d8 | 通过 | 0 | 0 | 0 |

### REGFIX · 整库回归修正

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-regfix-independent-audit-round1.md) | 5847b768 | 通过 | 0 | 0 | 0 |

### SUPERVISION · 交接核对审批

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-supervision-independent-audit-round1.md) | 5e9ba720 | 未通过 | 0 | 1 | 1 |
| [第 2 轮](audits/S6-supervision-independent-audit-round2.md) | 88b3efc3 | 通过 | 0 | 0 | 0 |

### FILESIGN · 逐件签收与归档

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-filesign-independent-audit-round1.md) | 6b4a7fb8 | 未通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-filesign-independent-audit-round2.md) | 39dc8707 | 通过 | 0 | 0 | 0 |

### PLANORDER · 草稿分工与新增前置

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-planorder-independent-audit-round1.md) | 01a278be | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-planorder-independent-audit-round2.md) | 66c30e09 | 通过 | 0 | 0 | 0 |

### REVFIND · 运行全图返工筛选与上次执行

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-revfind-independent-audit-round1.md) | 4f1b1bd2 | 通过 | 0 | 0 | 0 |
| [第 2 轮](audits/S6-revfind-independent-audit-round2.md) | 4f1b1bd2 | 通过 | 0 | 0 | 0 |

### VERIFYORIGIN · 协作核验与来源隔离

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-verifyorigin-independent-audit-round1.md) | 8e880244 | 未通过 | 0 | 0 | 3 |
| [第 2 轮](audits/S6-verifyorigin-independent-audit-round2.md) | 3282fad1 | 通过 | 0 | 0 | 0 |

### WATCH · 审批后交接委托

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-watch-independent-audit-round1.md) | 3d32b102 | 未通过 | 0 | 0 | 2 |
| [第 2 轮](audits/S6-watch-independent-audit-round2.md) | aa91c958 | 通过 | 0 | 0 | 0 |

### TIMELINE · 跨任务与历史运行时间线

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-timeline-independent-audit-round1.md) | 4c53d9b5 | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-timeline-independent-audit-round2.md) | 44b5999a | 通过 | 0 | 0 | 0 |

### LANDING · 桌面主脑启动与通知分流

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-landing-independent-audit-round1.md) | 57eb065f | 未通过 | 0 | 1 | 0 |
| [第 2 轮](audits/S6-landing-independent-audit-round2.md) | 4ba9d306 | 通过 | 0 | 0 | 0 |

### GRAPHREAL · 真实运行长标题与多分支交接

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-graphreal-independent-audit-round1.md) | 5b6ed4aa | 通过 | 0 | 0 | 1 |

### MAPENTRY · 统一依赖全图入口与任务卡预览

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-mapentry-independent-audit-round1.md) | 2ef919c3 | 通过 | 0 | 0 | 0 |

### ROLEDRAFT · 角色分工反查与失效提醒

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-roledraft-independent-audit-round1.md) | 46a47852 | 通过 | 0 | 0 | 2 |
| [第 2 轮](audits/S6-roledraft-independent-audit-round2.md) | 82fa827e | 通过 | 0 | 0 | 1 |
| [第 3 轮](audits/S6-roledraft-independent-audit-round3.md) | 9ec959a1 | 通过 | 0 | 0 | 0 |
| [第 4 轮](audits/S6-roledraft-independent-audit-round4.md) | 21e6780f | 通过 | 0 | 0 | 0 |

### ROLELOG · 主脑角色建议记录

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-rolelog-independent-audit-round1.md) | 9c89a0a3 | 通过 | 0 | 0 | 0 |

### GLOBALASK · 主脑跨页进度查询

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-globalask-independent-audit-round1.md) | 2f3155f1 | 通过 | 0 | 0 | 0 |

### TEAMSTART · 任务列表选择团队与目录返回

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-teamstart-independent-audit-round1.md) | 88948ce3 | 通过 | 0 | 0 | 1 |
| [第 2 轮](audits/S6-teamstart-independent-audit-round2.md) | 7ce8ca9a | 通过 | 0 | 0 | 0 |

### MAPSTATE · 决定连线和读取异常

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-mapstate-independent-audit-round1.md) | b81daf12 | 通过 | 0 | 0 | 0 |

### DELTAPACK · 跨阶段安装包集成复核

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-deltapack-independent-audit-round1.md) | b81daf12 | 通过 | 0 | 0 | 0 |

### ORCINTAKE · 中文粘贴、交办失败停止与原生回执

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-orcintake-independent-audit-round1.md) | 95028071 | 成功启动后可能仍显示未开始 | 0 | 1 | 0 |
| [第 2 轮](audits/S6-orcintake-independent-audit-round2.md) | 53efcc20 | 通过 | 0 | 0 | 0 |

### README · 双语入门、版本差异与协作示例

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-readme-independent-audit-round1.md) | 9cab5037 | 通过 | 0 | 0 | 0 |

### REL214 · Orchestra 0.2.14 正式版发布候选

| 轮次 | 候选 | 结论 | P0 | P1 | P2 |
| --- | --- | --- | --- | --- | --- |
| [第 1 轮](audits/S6-orchestra-0.2.14-release-independent-audit-round1.md) | a7261f53 | 通过 | 0 | 0 | 0 |
