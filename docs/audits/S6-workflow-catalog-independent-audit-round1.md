# Workflow 全局目录 · 独立审计第 1 轮

门：WC1
候选提交：f9c8ef0dfdebc802b23ca3902108db5a741b38bf

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 基准与复核范围

分支 main，刷新后 origin/main 为 `c00572e34211c990ccc68aeecefe3f13e8098828`，与上方候选差异 20 个文件。上一轮 [RV1 第 1 轮](S6-receipt-version-independent-audit-round1.md) 无未结 P0、P1。独立审计核对 RV1 的 8 份文件未改，启动重放仍返回文本版本，运行详情仍保留数字，模块版本来自清单。审阅了需求、术语表、设计、测试约定与决策记录。两份代码图谱定位调用关系，直接读取语句、95 项迁移和索引不完整处。

## 独立只读复核

| 检查 | 路径、条件和证据 |
| --- | --- |
| CATALOG | `src/service/queries/workflow-catalog.ts:28–105` 在分页前核对来源和类型。四个原库各含 10 条同号同时间记录，页长 1、2、3、5、13、20、50 均返回 40 条唯一记录且次序一致。四库的运行记录分别定位原任务。 |
| HISTORY | `src/service/local-workflow-catalog.ts:43–125`、`engine-v2-cutover.ts:55–72` 核对工作区、封存代次、序号和结算副本。已导入发布与独立的旧草稿分开处理。内存库复核 81–95 版，读操作写入增量均为 0。中间版发现见下。 |
| AUTH | `local-dsh-host.ts:197–208,815–836,951–983` 与 `local-task-center-read.ts:103–129` 限定本机只读端口。详情经 `local-profile-http.ts:85–115` 验证，`queries/runs.ts:168–190` 按原来源筛选。新建、发布、审批和执行保留 `commands/workflows.ts`、`task-plan-snapshot.ts`、`task-planning.ts` 的原有检查。 |
| UI | `src/client/dsh-task-center.tsx:133,190–214,233–235` 与 `panel/global-workflows.tsx:27–92` 允许无会话查看，切换会话保留目录或流程详情。编辑须显式进入，经原绑定核对。打开某次任务运行再返回时重开默认目录。 |
| CHECK | 核对实施者的原版复现、类型、专项、构建、升级与记忆插件恢复日志。独立审计另行执行内存库验证，未操作用户目录。 |

核对 `commands/nodes.ts` 中的状态迁移、断链、尝试和代次，`clock-recovery.ts` 与 `commands/recovery.ts` 的恢复路径，`commands/run-close.ts`、`commands/run-acceptance.ts` 的终态和证据，以及 `commands/parallel.ts`、`commands/cancel.ts`、`commands/compensation.ts`、`executor/tool-settlement.ts` 的补偿和单次结算。只读目录不进入以上写入路径，未赋予命令、宿主工具或审批权限。

## P2-2026-12-14-02

`engine-v2-legacy-inventory.ts:18` 接受 81–95 版。独立复核为每个版本构建一份签名原库，先在 81 版发布流程并留存另一份草稿，升级后从 83 版开始用 `adoptProvenLocalLegacyAuthority` 登记。15 个库各盘点 2 条。81、82、87 至 95 版的目录和详情正常。83 至 86 版只有原始来源表，`local-workflow-directory.ts:25–30,49–60` 与 `queries/workflows.ts:120` 会查询 087 版才引入的等价发布表，导致目录提示来源不可用。无数据改写或越权，尚无这些中间版本实际发行的证据。列为 P2，决定在本次交付内修复并复审。

## 实施者复验与边界

原版缺少全局流程入口和相应界面。候选通过入口退役、463 文件结构、类型检查、19 文件 154 项专项及构建。隔离的 Desktop 后台通过正常接口在两个工作区各创建一份草稿，重启前后无会话目录均为 2，详情返回 200，错源返回 404，全局写入返回 403，两次正常退出。首次创建账本的短暂初始化期间可能提示来源暂不可用，完成初始化后重新查询正常。另验证开发模式七步升级回退和 Q-63。日常账本临时副本的 8 条当前流程及 22 条历史流程可投影，均属原任务。真实用户会话、外部模型与长期负载不在上述试验中。

本轮全量回归在决定修复 P2 后主动停止，完整回归将按第二轮候选重新执行。P0 和 P1 均为 0，P2 为 1，P3 为 0。建议结束本候选全面审计并对后续修复复审。本记录仅对应第一轮，未签发新的工程门。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "WC1",
  "audit_round": 1,
  "candidate_commit": "f9c8ef0dfdebc802b23ca3902108db5a741b38bf",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "CATALOG",
    "HISTORY",
    "AUTH",
    "UI",
    "CHECK"
  ],
  "failed_items": [],
  "notes": "独立验证发现 P2-2026-12-14-02，安排本次修复与复审。"
}
```
<!-- audit-verdict:end -->

结论：通过
