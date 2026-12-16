# 两步派工 · 接单与恢复独立审计第 2 轮

门：INTAKE
候选提交：778898a12b0acb0e40e245ebfc0ed7d4401ca265

请按照《工程可靠性收敛审计规范》审查我本次提交。

只读独立复核对照 80 项路径、候选 75 文件及宿主源码 5 份，核查身份、所有入口、预算、取消、规划、回执、审批和恢复。未见原 P1-01、02 与 P2-01 复发。专项 11 项、旧库双工作区升级、入口、结构、类型、打包均通过。随后主审实测发现两处问题，本轮不放行。

- P1-03。隔离 Windows DSH Desktop 加本机固定模型。接单写入后在交接模型返回前杀掉临时子进程，重启并打开原会话。宿主事件 4 插入、5 开始、6 取走、7 中断、8 结束恢复、9 原样放回。src/service/chat-intake-recovery.ts 的 wake 一见有排队输入就离开，17 秒后仍是 planning，未唤醒、未派发。须只唤醒已核实的唯一原消息，异源和取消保持拒绝。
- P2-02。全量首组 3063 通过、4 条条件跳过、1 失败。tests/integration/chat-native.spec.ts:548 无插入证明的命令导致服务启动 1 次，原断言要求 0，单跑稳定复现。src/service/chat-native.ts:393 误用新建准入等待。未执行压力组，待修复重跑。

阶段未通过。保留原测试、原预算和失败记录，不使用生产配置。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "INTAKE",
  "audit_round": 2,
  "candidate_commit": "778898a12b0acb0e40e245ebfc0ed7d4401ca265",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 1,
  "must_pass_total": 6,
  "must_pass_passed": 4,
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
    "COMPAT"
  ],
  "notes": "实机恢复遗漏和新服务误启，须重审。"
}
```
<!-- audit-verdict:end -->
