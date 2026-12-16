# 两步派工 · 补充与审批独立审计第 1 轮

门：INTERACTION
候选提交：daecbb94cf40e5f0a7b8ec062b390c6f1c2e86bb

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 结论与范围

相对 720feea 审查本人原命令、工作区、问题登记、受信面板、交接编译、计划质量、审批展示、确认与恢复。独立复现 P1 三项，P2 两项，无 P0。第一轮未通过。门禁、结构、类型、构建及 17 组 371 项专项通过。全量回归发现阻断后中止。隔离 Desktop 固定模型跑完 100 条，普通任务成功不能代替以下反例。

1. **P1-01**　src/service/chat-answer.ts 第 80–85 行把补充追加成用户历史。对“按上一条要求办”，src/core/task-requirements.ts 第 257 行与 src/service/command-handoff.ts 第 134–142 行的原文核验冲突，引用正确时也无法生成计划。
2. **P1-02**　31,687 字节两页的交接，src/executor/dsh-task-requirements.ts 第 43–53 行筛选历史时会丢掉答案，导致强制引用落空。应将回答作为独立的来源，保留历史先后和严格预算。
3. **P1-03**　要求在工作区创建 result.txt 并读回时，src/service/command-handoff.ts 第 175 行、src/service/task-plan-quality.ts 第 143–161 行未将回答放进必查来源。模型漏报时，仅回复文字也可通过质量检查。模型正确引用时反而不能交接。须同时修复两处，保留原命令和采纳原文检查。
4. **P2-01**　src/service/chat-questions.ts 第 28 行把有矛盾的创建或读回要求误问成文件夹。需要明确保留冲突。
5. **P2-02**　src/service/chat-planning-progress.ts 第 54–60 行把质量未通过的补充计划也显示成等待确认。后续启动依然拒绝，显示应与未就绪状态一致。

独立审计对照 56 条路径，图谱缺口用源码补核。实施者另在真实 Desktop 的隔离前端复现入口不清楚、提交后输入框持续到下一轮刷新的问题。实机单次提交后数据库仅有一份计划、一条答复回执、无运行。复测要验证用户能辨认补充入口，提交成功立即消除旧问题并防止双击，确认审批内容、长名单和期限仍完整。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "INTERACTION",
  "audit_round": 1,
  "candidate_commit": "daecbb94cf40e5f0a7b8ec062b390c6f1c2e86bb",
  "conclusion": "fail",
  "p0": 0,
  "p1": 3,
  "p2": 2,
  "must_pass_total": 10,
  "must_pass_passed": 6,
  "must_pass_ids": [
    "QUESTION",
    "OWNER",
    "VERSION",
    "ATOMIC",
    "DISTINCT",
    "REVIEW",
    "DENIAL",
    "LATE",
    "RECOVERY",
    "PANEL"
  ],
  "failed_items": [
    "QUESTION",
    "VERSION",
    "REVIEW",
    "PANEL"
  ],
  "notes": "上一条原文、长历史、回答中的文件交付均有反例，待修复并独立复审。"
}
```
<!-- audit-verdict:end -->
