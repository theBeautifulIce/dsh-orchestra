# 两步派工 · 派工与分工独立审计第 2 轮

门：DISPATCH
候选提交：97bd4f6be74f5f64b8722a368ca8009aad61bc07

请按照《工程可靠性收敛审计规范》审查我本次提交。

复审前一轮 9 个误派样本和默认代理清单，原例已经通过。独立评审在保持输入来源、工作流和权限不变的前提下变换了说法。第 2 轮不放行。

- P1-01。src/service/assignment-guard.ts:7,10–11、command-handoff.ts:175–180 漏掉“先经我审批”“先经财务小林审批”“按照刚刚约定”，缺失的身份或限制会导致误派。
- P1-02。assignment-guard.ts:8–9、task-planning.ts:249,568–570,913–914。引号、角色名称在前的情况失去绑定。
- P1-03。assignment-guard.ts:19–34、task-plan-quality.ts:163–165,196–215。在带有完整禁止外发引文时，前置的 PDF 格式和含点的文件名仍可能被替换。
- P1-04。local-dsh-host.ts:494–497、local-dsh-service.ts:346–362、chat-native.ts:1253、src/index.ts:1081、task-trigger-dispatch.ts:69–81、dispatcher.ts:428–442。重连后空注册表会使等待审批的固定命令被误判为已撤权。评审使用相同工具的有效和空清单复现质量差异，未声称真机批准。
- P2-01。明确只回复文字的 Markdown 表格和 JSON 被错误要求文件。模板丢失禁止外发的旧测试同时纠正。

主审用真实来源路由、聊天交办、计划编译重放，另加 11 条，10 条如期失败，1 条正例原本通过。入口、结构、类型、打包和前 20 条专项通过。隔离 Desktop 成功 80/100，20 条 PDF 仍未交付，收到工作 P95 为 1431 毫秒。全量首批 3082 通过、4 条条件跳过，G5 逐文件 git show 哈希用例并发耗时 132 秒超过原 120 秒上限，其余两组尚未运行。下轮保持原超时、样本和断言，改为串行核对哈希。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "DISPATCH",
  "audit_round": 2,
  "candidate_commit": "97bd4f6be74f5f64b8722a368ca8009aad61bc07",
  "conclusion": "fail",
  "p0": 0,
  "p1": 4,
  "p2": 1,
  "must_pass_total": 8,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "SOURCE",
    "ROLE",
    "SINGLE",
    "TOOLS",
    "HISTORY",
    "GATES",
    "DELIVERY",
    "COMPAT"
  ],
  "failed_items": [
    "ROLE",
    "HISTORY",
    "GATES",
    "DELIVERY",
    "COMPAT"
  ],
  "notes": "阻断，补查原文反例与重连恢复。"
}
```
<!-- audit-verdict:end -->
