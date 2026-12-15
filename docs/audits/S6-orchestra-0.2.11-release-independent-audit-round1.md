# Orchestra v0.2.11 发布独立审计 · 第 1 轮

门：REL211
候选提交：4534c372efa6a5575204611db91f73863f733def

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 维护范围和上轮问题

2026-12-15，S6 发布维护。从远端主线 `4a64f1ce3ff2a8564e58f38d48ec50465dcd873b` 到本地候选共 15 个文件，新增 95 行，删除 54 行。追踪普通任务从交办到交付或受阻的完整路径，检查发布附件和旧版升级。REL211 仅为本次维护记录，不签发新的工程门。

[交接专项第 2 轮](S6-handoff-clarification-independent-audit-round2.md)和[前版发布第 1 轮](S6-orchestra-0.2.10-release-independent-audit-round1.md)均无遗留 P0 或 P1。P2-2026-12-15-01 已关闭。复核 `src/service/chat-native.ts:284–321,1024–1036,1102–1111`、`src/service/chat-admission.ts:134–149` 和 `tests/integration/chat-native.spec.ts:3166–3269`。交接暂停后重复启动、查询无关任务、同时收到新消息或其他运行通知，原有条件都要保留。新消息仅排队一次，无重复运行。

## 独立审计结果

| 检查项 | 触发条件和证据 |
| --- | --- |
| HANDOFF | `src/service/chat-admission.ts:39–45`、`src/service/chat-native.ts:265–274,357–405,486–488,581–584` 核对真人命令、来源及消息快照。`src/service/local-dsh-host.ts:575,592–608`、`src/executor/dsh-task-requirements.ts:17–32,58,92–116` 在命令与表单交接阶段均不发现工具。保留日期、时区与公共来源。`src/executor/dsh-json.ts:187–202` 交给模型的工具数组为空并拒绝其调用工具。`src/service/command-handoff.ts:26–40,95–109,124–130` 仅把真人命令当作交办，完整保留所有未决条件与表单确认。`tests/unit/dsh-task-requirements.spec.ts:36–90` 核对提示中没有工具清单，私有访问条件仍须核实，工具注册表不可读也不影响表单交接。 |
| PLAN | `src/executor/dsh-planning-callback.ts:143–144,176–203` 和 `src/executor/dsh-execution-capabilities.ts:164–205` 在许可范围内提供分工提示，标明来源和截断。清单缺项不能证明执行会话缺少该工具。`src/service/task-planning.ts:156–164,235–313,663–783,912–928`、`src/core/role-eligibility.ts:26–44` 继续核实固定命令、角色资格和版本、来源、计划哈希、流程版本、审批及材料。`src/core/source-bound-planning.ts:105–141` 只补齐宿主可证明的固定审批或等待。`src/core/engine-v2-contract.ts:26–35,50–53` 和 `src/service/task-plan-quality.ts:168–219` 仍会拦下真实前置缺口。`tests/integration/dsh-model-selection.spec.ts:242–259` 覆盖禁止读取工作区和正常分工。 |
| WORKER | `src/executor/dsh-host.ts:306–331,383–403,505–528,1067–1090` 重新核实来源、角色、工具定义、当前权限与任务限制。普通角色和默认代理接单后核实工具，缺少必需工具时说明原因、未完成项及下一步。`src/core/fixed-role-report.ts:4–12`、`src/core/fixed-role.ts:40–50` 允许受阻且没有可核实成果时提交空结果。`src/service/fixed-role-evidence.ts:34–75` 仍要求声称完成且角色要求附件时引用正式附件。`src/executor/run-node.ts:552–563,803–826,850–866`、`src/service/chat-run-report.ts:30–76,124–162` 和 `src/service/chat-display.ts:103–115,323–324` 把缺口记入待核实记录并通知原会话。`tests/integration/fixed-role-native-flow.spec.ts:61–74,181–185,353–401` 分别验证两种身份进入 `blocked_post`，有 `verify_human` 记录，无成果、无成功回执，原会话收到原因和下一步。 |
| GUARD | `src/core/command-handoff.ts:62–66`、`src/service/command-handoff.ts:47–76,147–176` 和 `src/core/handoff-evidence-correction.ts:22–35` 保留只做计划、审批原文、材料及纠错边界。`src/service/chat-native.ts:537–578,632–685,695–758` 遇未决条件登记后返回，避免误启动。`src/service/chat-task-receipts.ts:24–62`、`src/service/local-dsh-host.ts:621–630` 复核历史来源与输入哈希，旧回执不重复派工。`src/service/dispatcher.ts:131–175,295–358` 仍检查依赖、取消状态和派发代次。 |
| PACKAGE | `package.json:2–5`、`README.md:28,119–125,168` 和 `README.en.md:28,117–123,166` 版本、附件名与操作说明一致。`src/service/plugin-releases.ts:21–33,69–80`、`src/core/plugin-update.ts:24` 识别版本和唯一公开附件。以真实包和测试元数据验证 0.2.10 可升级，同版不重复提示，修改一字节拒绝验收。 |

## 反向核查

- 控制节点走 `src/service/commands/nodes.ts:130–252` 的 `applyTransition`。规范所写的单一入口与已有实现有一处差异。执行和上报另走 `src/service/commands/node-state.ts:40–64,130–163` 的 `transitionNode`，同样检查哈希链、合法状态、尝试号、版本和唯一命中行，阻塞时留裁决或核实凭据。两处本次均未改变，未发现非法推进。动作和重新武装代次在 `src/core/state-machine.ts:251–257,302–313` 和 `src/service/commands/apply-report.ts:671–794` 分开核对，保留终态和交付证据检查。
- `src/service/clock-recovery.ts:54–79,96–167` 依检查点续算，缺失时标记不确定。`src/service/commands/recovery.ts:41–93` 经版本核对清除标记与旧时钟锚点。`src/service/sweep.ts:99–125,394`、`src/service/queries/verify_ledger.ts:40–149`、`src/service/commands/run-close.ts:65–119` 和 `src/service/server.ts:920,1003` 保留断链检测、隔离、阻止收口与核验恢复入口。未对真实账本做故障注入。
- `src/service/commands/cancel.ts:46–161`、`src/service/commands/subworkflow.ts:804–887` 保持取消围栏和对不可逆动作的保护。`src/service/commands/compensation.ts:139–175` 同一补偿编号只结算一次。`src/service/server.ts:386–417,684–700` 未开放内部列的自由写入。
- 根据 `scripts/gate-check.ts:2838–2920,2983–3025`、`src/core/audit-verdict.ts:150–185` 核对候选、裁决和证据。候选文件再改动需复审。

## 证据来源和边界

独立只读审计核查了 130 处定义及调用关系。代码图项目 `D-aboutAI-dsh-orchestra` 的索引代次为 `2026-12-15T14:47:09Z`。审计方检查 93 条路径，91 条显示元数据变化，规范文件在图中缺失，临时包被排除。已补读文本与图提示的 70 份迁移和 `src/service/local-management-queries.ts:92`。审计环境的命令钩子限制了其独立重算 Git 和安装包的能力。Git、CodeGraph 同步及调用方、安装包和实测数据由实施者提供。实施者另对照候选检查 100 份文件，统一换行后全部一致。CodeGraph 已同步。以上核对不代表索引没有其他盲区。

## 实施者验证

- 入口退役检查、463 文件结构检查、类型检查、构建通过。协议测试 37 项通过。Vitest 全量 3,063 项中有 3,059 项通过，4 项按条件跳过，耗时 436.76 秒。跳过项涉及 G1 互斥状态、专用性能采样、G13 历史归档和记忆恢复面板。Node 更新器测试 40 项通过，3 项限 POSIX 的测试跳过。Python 双更新器测试 3 项通过。
- 通过候选包导出的 `apply` 做 5 项额外测试。使用模拟宿主和固定模型回复。固定角色与默认代理各验证正常完成和缺少报表工具两种结果，另验证缺少访问权限时无运行记录。模型若仍将某项列为未决条件，插件会原样保留。未验证各真实模型的自由回答。
- 在空白隔离 DSH Desktop 中先安装公开 v0.2.10，再原地升级至 v0.2.11。两次启动均注入成功，诊断返回 200，缺少请求标记返回 403，正常关闭。安装后的 118 个文件逐一比对，差异为零。与上版相比仅许可、两份安装说明、包清单、客户端和服务端脚本及声明文件共 7 项变化，95 项迁移完全相同。未使用日常配置或真实业务数据。
- 候选包 1,731,725 字节。两个更新器逐项与前版对照，单插件 16 个文件、双插件 19 个文件，每个包仅替换两份 MIT 许可文本。下表为发布前摘要，线上 Latest 和下载件另行复核。

| 文件 | SHA-256 |
| --- | --- |
| `dsh-orchestra-0.2.11.tgz` | `b168ab22deb4977d11c8a74f16a0793ab0e5aec02ea5475c4922c892a7e6da91` |
| `dsh-orchestra-pair-updater-1.0.1.zip` | `d95d9494af4f59fffbd4bfaa3055422401048211cdb6d82d5aab75a75a00dc91` |
| `dsh-orchestra-updater-1.1.3.zip` | `4a0d508866d7d22f6ad79ada72f83984d1fd02412eaee675a8daaa86b7541925` |
| `SHA256SUMS.txt` | `09355b8603ad92fd7c191eabe67c19cb71cf2ff8f73c0ccee42d215067b665cb` |

本次维护范围内 P0、P1、P2、P3 均为 0。建议结束本次收敛审计，发布 v0.2.11 并进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REL211",
  "audit_round": 1,
  "candidate_commit": "4534c372efa6a5575204611db91f73863f733def",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "HANDOFF",
    "PLAN",
    "WORKER",
    "GUARD",
    "PACKAGE"
  ],
  "failed_items": [],
  "notes": "普通任务的交办和权限分开处理。两种执行身份的受阻反馈有合成回归。安装和升级由实施者实测，真实模型行为未验证。"
}
```
<!-- audit-verdict:end -->

结论：通过
