# 两步派工 · 接单与恢复独立审计第 1 轮

门：INTAKE
候选提交：8d4f802b9652dccc9690674832726f233ed20e2f

请按照《工程可靠性收敛审计规范》审查我本次提交。

从 9fdefc599793ce257b4f0a11b40c2936fb069790 到本轮候选。上一轮 REL211 无遗留阻断。独立只读评审核对了 75 条路径，其中 72 份项目文件与候选一致，另补读宿主定义。CodeGraph 仍有未解析引用，已用源码补核。此记录属于维护审计，不签发新的 G1–G6 工程门。

## 独立评审

- P1-01（RESTORE）。src/service/local-dsh-host.ts 405–466、477、492、633–635 异步打开账本。src/service/chat-native.ts 273–286 先删除重领记录，账本未就绪就跳过恢复。已完成、过期、取消的已登记重领也可能让原文落入普通会话。原工具守卫在 1011–1026 依赖本轮受管状态。宿主 dsh-agent 的 runtime-types.ts 320–351、types.ts 106–116 说明认领在进入预处理前完成。必须覆盖启动延迟、只读回执以及无二次投递的真实中断事件。
- P1-02（STOP）。src/service/chat-native.ts 623–629、769–789 在诊断写入失败时会回滚停止状态。src/service/chat-intake.ts 33–46、58–62、90、122 可能允许仍处于规划阶段的相同原消息重新交接，进而在取消或澄清后启动。需按原身份与无计划条件独立封存终态，补测拒写并重投。
- P2-01（BUDGET）。src/service/chat-intake.ts 59–62 和 chat-native.ts 602–617 在写回执前计算剩余时间。交接前要再次按原截止时刻核实。
- 身份与快照、旧进度无证明、计划和审批绑定、固定版本、启动去重、下游派工与验收边界未见其他新增阻断。未修改状态机、动作代次、不可逆补偿、哈希链和 HTTP 写列。

## 实施者验证

入口、结构、类型、构建通过。全量 3065 项，3052 通过，12 条条件跳过，G-08 并发压力 60 秒超时。按相同门槛单跑原文件 3 项通过，G-08 用时 44.45 秒。空白 DSH Desktop 从公开旧包启动，两个工作区各建一份流程，切候选后均可见，错来源 404，越界写入 403。未验证真实断电自动恢复。

本轮结论为不通过。修复以上问题并复审后再进入下一阶段。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "INTAKE",
  "audit_round": 1,
  "candidate_commit": "8d4f802b9652dccc9690674832726f233ed20e2f",
  "conclusion": "fail",
  "p0": 0,
  "p1": 2,
  "p2": 1,
  "must_pass_total": 6,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "SOURCE",
    "RECEIPT",
    "RESTORE",
    "STOP",
    "BUDGET",
    "COMPAT"
  ],
  "failed_items": [
    "RESTORE",
    "STOP",
    "BUDGET"
  ],
  "notes": "必须修复重启遗漏与诊断回滚，复查原时限。"
}
```
<!-- audit-verdict:end -->
