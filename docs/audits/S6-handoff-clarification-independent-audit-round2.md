# Orchestra 交接待核对专项独立审计 · 第 2 轮

门：HC1
候选提交：816b83329e0320c53fd42552f179cbcd2bc366a8

2026-12-15，S6 维护复审。上一轮为 [第 1 轮](S6-handoff-clarification-independent-audit-round1.md)，无遗留 P0、P1。本轮对比 `c64673f19bb36a7062ff66282b5fed06be32f7b0` 的三个变更文件，并从 `20015123d9d53faabd9323c1482d13ed8ee6bae0` 复核完整修复。HC1 仅为维护审计编号，没有签发新的工程门。

## 独立审计结果

| 检查项 | 证据 |
| --- | --- |
| HANDOFF | `src/service/chat-native.ts:232,357–392,583–584` 核对真人来源、请求键和快照。`src/executor/dsh-task-requirements.ts:21–32,62,120` 对会话与表单说明只读名称清单的局限。`src/service/command-handoff.ts:104–129`、`src/core/handoff-evidence-correction.ts:24,35` 保持未决项阻断。 |
| NOTICE | `chat-native.ts:632–644` 在规划、审批和启动之前登记阻断原因。`chat-admission.ts:134–176`、`chat-display.ts:323–324`、`src/client/dsh-orchestra-notice.tsx:31–54,69–92,108–122` 分开显示本次和历史回执，内部指令不进入用户卡片。 |
| GUARD | `chat-native.ts:302–311,1024–1036,1104–1114` 保留原回执和重试限制。混合回合只对 `clarification_required` 选用专用提醒。普通运行、审批、工具许可和历史查询规则不变。 |
| REPLAY | `chat-native.ts:537–580,1192–1242` 保留来源及输入哈希校验、登记回执和其他运行的独立投递。`tests/integration/chat-native.spec.ts:3166–3220,3255–3262` 覆盖重开、拒绝、无重复派工和下一轮普通输入。 |
| CHECK | 独立审查者复核两个新增回归和实施者提供的重现、定向测试、结构、构建及隔离安装结果。独立审查者没有运行模型或代替实施者执行全量测试。 |

### P2-2026-12-15-01 已修复并复核

- 同轮有用户新消息时，`src/service/chat-native.ts:284–297` 仍将它送入下一轮。`chat-admission.ts:146–149` 和 `chat-native.ts:316–321,1034–1036` 统一拒绝理由及后续提醒。请求启动仍得到排队回执，查询原有运行仍被拒绝。新消息仅入队一次，下一轮正常交还宿主处理。
- 同轮有其他任务的终态通知时，`chat-native.ts:295,817–819` 保留只可说明结果的限制，禁止借用其他运行。`tests/integration/chat-native.spec.ts:3222–3267` 使用临时账本与模拟通知测试两种时序。旧候选在两种时序均提示查询状态，修复后两次提示一致，不新增运行。

### 逆向核验

对照第 1 轮已实查的 `src/service/commands/nodes.ts`、`commands/apply-report.ts`、`clock-recovery.ts`、`commands/recovery.ts`、`sweep.ts`、`commands/run-close.ts`、`commands/cancel.ts`、`commands/subworkflow.ts`、`commands/compensation.ts` 和 `server.ts`。状态迁移、代次、跨启动预算与恢复、断链隔离、终态证据、围栏、补偿幂等和外部写入边界均无改动。报告绑定规则对照 `scripts/gate-check.ts:2838–2908`。CodeGraph 已同步。codebase-memory 发现元数据变化，独立审查将 77 个文件逐项与候选比对，并读 `local-management-queries.ts:89–95` 补足解析缺口。

## 实施者验证

- 显式入口检查、463 文件结构、TypeScript 类型检查和构建均通过。7 项回合测试、37 项交接协议测试通过。额外用同一份合成报表回执经过交接编译、消息构造、客户端投影和渲染，在进行中、完成、取消和受阻四种状态各显示一次条件，没有模型指令泄露。
- 候选完整回归覆盖 314 个文件、3,061 项。带已签旧包及实装候选运行，3,050 项通过、8 项条件跳过、3 项超时。保持断言和时限不变，单进程重跑 `fault-clock-stream.spec.ts`、`g5-history.spec.ts`、`fault-s6.spec.ts` 共 14 项通过。原超时项各用 50.655 秒、4.525 秒、4.702 秒。另在 Windows 临时目录补测受限读取、重解析点、硬链接和控制管道 4 项通过。去重后 3,057 项通过，4 项条件跳过，覆盖 139 项原生会话及 8 项安装和双包升级。剩余 4 项分别需要未签门状态、专用性能采样目录、固定历史升级演练归档或记忆恢复面板上下文。并发负载下的时限波动仍需留意。
- 候选包共 118 个文件，1,731,187 字节，SHA-256 为 `f706b713467c0fc381ddd4b169a1e51f1515a711f04ae7e3249fe15338c9b002`。仅在新建的隔离 Desktop 0.3.0-rc.2 后台测试。以已核验的 0.2.10 发行包为对照，CLI 复用同名、同版本、同路径时保留了旧文件。改用新包的独立路径后逐文件校验一致，安装前后的空配置、其他依赖声明和诊断库指纹一致，只有插件依赖路径改变。重启后确认插件注册。合法只读诊断请求返回 200，缺失请求标记返回 403。仅在换包前后比较诊断库，重新启动和新诊断请求会追加记录。

测试仅使用合成数据。没有对用户的实际会话执行任何指令，未接入外部模型、修改日常配置、升级他人的设备或发布新版本。真实用户环境的模型判断、运行账本、客户端显示及后续任务均未验证。候选仍使用 0.2.10 版本号。

本轮 P0、P1、P2、P3 均为 0。独立审查建议结束本次收敛审计，进入下一阶段。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "HC1",
  "audit_round": 2,
  "candidate_commit": "816b83329e0320c53fd42552f179cbcd2bc366a8",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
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
  "notes": "P2-2026-12-15-01 已修复并复核。混合回合仍隔离新输入和其他运行。3 项并发超时按原时限复测通过，4 项条件跳过。"
}
```
<!-- audit-verdict:end -->

结论：通过
