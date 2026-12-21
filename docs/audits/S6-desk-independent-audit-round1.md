# 主脑跨任务记录与用量 · 独立审计第 1 轮

门：DESK
候选提交：2615df9d83c0e347f3ed94c62f1359d691d24d6c

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 基准与边界

前轮 management.md，范围限 M02 和 M08 的当前运行。无遗留 P0/P1。比较本地 origin/main 记录 2816634b9ded8cce31978c0ec2e8f11fdf97078c 至上述候选，未自行联网。候选变更 src/client/panel/brain-journal.tsx、src/client/panel/desk-receipts.tsx、src/client/panel/desk-scope.ts、src/client/panel/desk-usage.tsx、src/client/panel/mind-desk.tsx、src/client/panel/mind-styles.ts、tests/client/desk-scope.spec.ts。在复核末尾看到后续工作区修改，未算入本轮。CodeGraph 提示最新但缺 DeskReceipts，codebase-memory 追到 MindDesk 调用，元数据变化已按候选比对，补读 src/service/local-management-queries.ts 第 93 行。界面文件以下简记 src/client/panel/。不覆盖新对话、未来委托、独立操作、历史汇总及宿主终验。

## 逐项复核

- SCOPE。src/client/dsh-task-center.tsx:150–153、292–308 用来源账本选择读取服务。mind-desk.tsx 保留分类、查询与页码。desk-scope.ts:29–66 从起始游标按 20 条读取，每批最多 3 项并发；按账本和任务去重，核对所属任务、当前运行、分类、总数、重复游标和取消。src/service/local-task-projection.ts:75–107、201–214 用过滤条件与索引版本检查续页。desk-scope.spec.ts 覆盖跨来源同名、缺行、重复、外来回执和取消。
- METER。usage-totals.ts 和 desk-usage.tsx 对任务与主脑去重。desk-six.png 可见六任务 543,450，含主脑 9,450。未将逐任务读取表述为同时点结算。P2 之一在 desk-receipts.tsx:69–90，desk-totals.png 统计不完整时 89,450 和 450 仍为无修饰的确定数字。按设计 12 第 57 行在不完整的已知总量旁标 ≥，列表同样处理，完全缺失继续写未回传。
- DETAIL。src/service/queries/brain-journal.ts:84–89 按时间倒序。desk-receipts.tsx:80–111 仅列每任务最近处理，按来源、任务与运行选择明细，读取现有 RunUsageChart，含处理结果、依据及完整依赖全图。来源变化时有重新核对和失效提醒。审计未改动账本、审批、派发、时钟、外部动作、状态或权限。
- RETURN。ds2 与 ds2c 脚本及日志覆盖单任务主脑记录、跨任务展开、全图搜索 12、Esc、返回原按钮以及回监管列表。ds3 与 ds3c 覆盖六任务按主脑用量排序，下一组看明细后仍为第 1 项且焦点归位。均为受控响应。
- VISUAL。已逐张比对 desk、desk-totals、desk-detail、desk-map、desk320、desk-six 及 second- 两套样张。P2 之二在 team-styles.ts:19–26、mind-styles.ts:37–38 与 run-map-styles.ts:14、26 的嵌套样式。主脑进入全图后两主题左侧第 3 至 10 步等标题被相邻按钮覆盖，经典主题右上刷新和关闭为白底白字。请隔离弹窗按钮样式，复核两种主题的首屏、文字对比度、同列节点间距及 Esc 回焦。仅检查横向溢出无法识别本问题。

dscheck1.cjs 依次运行准入、结构与类型检查，日志含 556 文件结构通过。dstest1.log 七文件 62 项通过。脚本退出状态依实施方记录。仅审查上述候选和证据，未启动真实客户端。

结论：未通过。无工程 P0/P1。应复核上述两个体验问题后再签本轮产品交付。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "DESK",
  "audit_round": 1,
  "candidate_commit": "2615df9d83c0e347f3ed94c62f1359d691d24d6c",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 2,
  "must_pass_total": 5,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "SCOPE",
    "METER",
    "DETAIL",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "METER",
    "VISUAL"
  ],
  "notes": "限定跨页当前运行监管。还需隔离主脑全图样式，并把计量下限标到数字旁。未复验实机。"
}
```
<!-- audit-verdict:end -->
