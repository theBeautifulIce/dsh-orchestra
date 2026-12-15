# Orchestra 交接待核对专项独立审计 · 第 1 轮

门：HC1
候选提交：28b55eeaaff78f129297349b088c48f95eecd8b8

2026-12-15，S6 发布后维护。基线 `20015123d9d53faabd9323c1482d13ed8ee6bae0`。本轮检查七个文件和相关调用链。上次相邻的 [v0.2.10 第 1 轮](S6-orchestra-0.2.10-release-independent-audit-round1.md) 无待修复的 P0、P1。HC1 仅标识本次维护审查，没有新增正式工程门。

## 独立复核

| 项目 | 触发条件与证据 |
| --- | --- |
| HANDOFF | `src/service/chat-admission.ts:39–45`、`chat-native.ts:229–274,350–391,580–613` 核对真人来源、指纹、输入哈希和命令。`src/executor/dsh-execution-capabilities.ts:164–179` 最多提供 64 个过滤后的只读名称。`dsh-task-requirements.ts:21–32,62,120` 同时说明命令与表单的清单边界。`src/service/command-handoff.ts:104–129`、`src/core/handoff-evidence-correction.ts:24,35` 保留条件核对，不用纠错清除未决项。 |
| NOTICE | `chat-native.ts:631–644` 先登记阻断及诊断，未进入材料读取、规划、审批或派工。`chat-admission.ts:134–169`、`chat-display.ts:323–324` 区分本次和历史。`src/client/dsh-orchestra-notice.tsx:31–54,69–92,108–122` 读取可见标志并显示条件，给模型的说明不进入通知。 |
| GUARD | `chat-native.ts:301–310,1023–1030,1098–1113` 对单独的待核对回合拒绝执行。编排工具返回原回执，不访问旧运行。连续重试有一次说明机会，之后终止。混合输入的提示另记 P2。 |
| REPLAY | `chat-native.ts:536–578` 复核来源、操作者和原输入，只有进度记录时不推断是否运行。`chat-native.ts:283–298,336–346,381–422,499–504` 保留排队输入与普通聊天。`local-dsh-host.ts:621–631` 只读核对旧记录。 |
| CHECK | 核对 `tests/integration/chat-native.spec.ts:3110–3231` 和 `tests/unit/dsh-task-requirements.spec.ts:36–65,92–99,172–178`。审查者只读复核代码、测试及实施者提供的结果，未独立执行测试。 |

### P2-2026-12-15-01

同一回合有新真人输入或另一运行通知时，`chat-native.ts:283–296` 设置 `deferredInput` 或 `reportOnly`。`chat-admission.ts:124–128` 会正确跳过单一请求回执，但 `chat-native.ts:1033–1035,315–320` 又会提示查询状态。`src/core/communication.ts:18–22` 是通用提示。实际查询仍由 `chat-native.ts:816–818,843–848` 拒绝，新消息保留。影响是重复误导。决定在本次交付内补两种时序并复审。

## 回溯与边界

- `src/service/commands/nodes.ts:130–252`、`commands/apply-report.ts:547–548,682–724,782` 保留状态迁移、动作代次、重新武装代次和证据检查。`clock-recovery.ts:39–78` 与 `commands/recovery.ts:41–93` 延续检查点恢复及不确定态解除。
- `src/core/state-machine.ts`、`src/core/task-controls.ts`、`src/service/sweep.ts:98–125`、`commands/run-close.ts:65–123` 和 `queries/verify_ledger.ts` 继续约束终态、断链隔离和人工核对。交接阻断不创建运行，未触及 `commands/cancel.ts`、`commands/subworkflow.ts`、`commands/compensation.ts` 的围栏、子运行和幂等补偿。未新增外部写列入口。
- CodeGraph 已同步。codebase-memory 的元数据滞后和动态调用漏边以候选文件补查。独立复核比对了 72 个文件与 Git 候选，另读 `src/service/local-management-queries.ts:89–95` 解析缺口。未对外部模型、用户设备或会话执行操作。没有为本次维护重新签发工程门。

## 实施者验证

用虚构报表复现旧版提示。入口退役、463 个文件的结构、类型、构建通过。12 项定向、37 项交接协议、8 项安装与升级通过。首轮全量运行中测试进程缺少 OpenSSL，且修改提示时在途进程仍持有旧模块。已在独立进程补齐环境，原生会话 137 项及配对任务 14 项重测通过。完整最终回归由下一轮记录。未将原始会话、请求编号、私有数据写入仓库。

P0、P1、P3 均为 0，P2 为 1。独立审查建议结束本候选的全面收敛审计。后续修复绑定新候选复审。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "HC1",
  "audit_round": 1,
  "candidate_commit": "28b55eeaaff78f129297349b088c48f95eecd8b8",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "HANDOFF",
    "NOTICE",
    "GUARD",
    "REPLAY",
    "CHECK"
  ],
  "failed_items": [],
  "notes": "同轮插入新输入或其他运行通知时可能再次建议查询状态。保留权限和排队语义，安排本次修复与复审。"
}
```
<!-- audit-verdict:end -->

结论：通过
