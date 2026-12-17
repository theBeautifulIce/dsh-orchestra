# 主脑记录与监管 · 第 1 轮独立审计

门：MIND
候选提交：a7ea57e5b38e37c61b9aec630cdd18d612062a7a

审查范围为 `db84353b84424a3e45d12adb1b3aec0399c925a8..a7ea57e5b38e37c61b9aec630cdd18d612062a7a`。核对双索引及相关源码。上游从原始规划、原生工具决策、进度复查的已知用量开始，沿方案修订、启动映射、节点签名和执行代次，到本次运行的主脑记录与消耗。监管列表按授权账本和分组筛选后分页，审批和写入仍走原入口。只读查询不发起模型调用。

独立工程审计运行 6 个测试文件 110 项，并检查 26 个任务分 6 页、两份旧版隔离账本只读、错误账本 404、31 Token 的原规划在人工修订后只计一次。独立操作审计用 Chromium 复核跨账本同编号、归档只读、不可管理、待处理与审批交接、过期分页、未保存指令、历史运行和第 7 步第 2 次执行。自测另覆盖 15 文件 148 项、5 项规划证据测试、结构、类型和构建。

- MIND-01 · P2。`src/executor/dsh-host.ts` 和 `progress-review.ts` 进度复查计量依赖有效结论。工具审核 51 Token、复查也有 51 Token 但响应格式不合格时只报 51 且未标明缺口。应保留有效计量，拒绝用无效结果作授权依据。
- MIND-02 · P2。`src/client/dsh-task-center.tsx:203,214–221,259,286` 从待处理进入审批设置，360 像素窗口选项在首屏以下，返回跳到全部任务。应直达权限选择并保留主脑来源。
- MIND-03 · P2。`src/client/panel/mind-desk.tsx:77–91,118–119`、`approval-register.tsx:47–61` 工具审核第 2 页再筛 1 条，查看所属运行后，页内筛选与焦点丢失。应按账本与记录编号恢复。

结论为有条件通过。三项纳入本阶段修复和复审。未验证真实宿主或计费，未改写日常数据，未签发布门。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "MIND",
  "audit_round": 1,
  "candidate_commit": "a7ea57e5b38e37c61b9aec630cdd18d612062a7a",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 3,
  "must_pass_total": 6,
  "must_pass_passed": 6,
  "must_pass_ids": [
    "SCOPE",
    "PLANNING",
    "REVIEW",
    "METER",
    "RETURN",
    "UI"
  ],
  "failed_items": [],
  "notes": "三项 P2 当轮修正后复核。"
}
```
<!-- audit-verdict:end -->
