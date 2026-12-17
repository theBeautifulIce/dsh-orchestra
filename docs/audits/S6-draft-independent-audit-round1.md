# 主脑分工建议与关联草稿 · 第 1 轮独立审计

门：DRAFT
候选提交：658b0aac026f6992912fce6c80890c474be66c82

## 范围与复现

对照 d989560，检查任务、团队、主脑三个入口。工程与操作独立核对两套索引、29 份差异原文和直接依赖。开发侧 11 文件 195 项、类型和构建通过。独立 2 文件 49 项及 9 个隔离探测，操作侧 Chromium 模拟后端，11 份按 5、5、1 分页。原团队搜索、跨页建议、撤销最后一次、延迟取消、重新手调、回执丢失原号重试、另行启动、解除引用并删除团队均走通。窄屏、宽屏两主题无溢出。

- DRAFT-01 · P2。独立复核岗位在两个步骤都具备单步资格。`service/plan-advice.ts:50–81` 将同一岗位的两条建议交给界面，`service/plan-assignment.ts:193–197` 到预览才拒绝。独立复演双采集和汇总。未越权保存。需合并初始绑定、未保存选择和本次建议核对。
- DRAFT-02 · P2。`client/panel/plan-assignment.tsx:153–180` 在预览时卸载建议组件。360 像素实点连续两条后输入第三条，预览返回时指令空白，`plan-advice.tsx:14–16,77–80` 中的计量和撤销记录都消失。开发侧同样复现。
- DRAFT-03 · P2。`client/panel/tasks-screen.tsx:209–211,231–232` 切到归档箱直接卸载草稿，遗漏 `task-plan-form.tsx:162–169` 的离开确认。第二页第八份草稿第七步丢失。返回主脑按钮本身已有保护。

## 已保留的约束

模型只接收用户输入、步骤及角色展示名和候选序号。主脑无法覆盖材料、模型或固定审批。换来源、角色更新、弃稿、迟到、重复执行与提前启动已独立复演。授权、预览以及启动仍各自复核。隔离数据，无日用 Desktop、付费模型和正式发布结论。完整回归留待终验。本轮未见 P0、P1，三项体验与一致性问题列入必修。

本轮不通过。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "DRAFT",
  "audit_round": 1,
  "candidate_commit": "658b0aac026f6992912fce6c80890c474be66c82",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 3,
  "must_pass_total": 10,
  "must_pass_passed": 7,
  "must_pass_ids": [
    "ORIGIN",
    "DRAFT",
    "REFERENCE",
    "ADVICE",
    "CONSISTENCY",
    "ATTRIBUTION",
    "RETURN",
    "NAVIGATION",
    "PERSISTENCE",
    "REGRESSION"
  ],
  "failed_items": [
    "CONSISTENCY",
    "RETURN",
    "NAVIGATION"
  ],
  "notes": "建议组合检查和两项未保存输入恢复需要复验。"
}
```
<!-- audit-verdict:end -->
