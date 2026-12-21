# 团队执行记录与解绑独立审计 · 第 1 轮

门：TEAMRUN
候选提交：0adc7fe2636554ebef05a13f3b12b3583f18032a

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

前轮 directory-review2.md 已关闭 D01，无 P0/P1。本轮基准 origin/main 为 2f851a4e3991c344e06bac3a971dda1fca3afb14，main 为上述候选。按审计要求 §1–6 检查 14 个变动文件及上下游。CodeGraph 核对 TeamRuns 调用者，codebase-memory 定位 TeamRuns、PlanAssignment、editPlanAssignment。索引部分元数据变化，dsh-task-center.tsx 第 130 行解析不完整，按候选正文核实。

## 逐项复核

- OWNER。src/service/local-dsh-host.ts:704–748 在角色管理入口验证操作人、引擎和工作区，以当前来源映射构造授权范围。role-team-chat.ts:135–139 只读查询，缺来源拒绝。tests/integration/fixed-role-workbench.spec.ts:642–648 验证调用、负页与错误入口。未放宽主脑模型、执行、审批和写入授权。
- HISTORY。src/service/role-teams.ts:174–213 按当前团队版本和可读历史版本限定，同源连接计划、启动操作、运行和任务。task-plan-snapshot.ts:123–136 复核签署流程。tests/contract/r11-source-bound-planning.spec.ts:1070–1097 覆盖未启动、异来源、改名停用、旧版本拒绝及保留启动时角色。列表每页五项。
- DRAFT。src/client/panel/team-workbench.tsx:265–267 提供核对入口，plan-assignment.tsx:65–77、117–140、195–220 仅预填原版合格人选，版本变化需重选。src/service/plan-assignment.ts:142–204、206–248 验原团队全部步骤、角色、来源及预览哈希，应用按原幂等事务创建后继草稿。尚缺 TR01。
- RETURN。team-records.tsx:118–145、team-runs.tsx:17–57、dsh-task-center.tsx:229、298–299 关联账本、任务、运行，返回恢复筛选、页码与焦点。trv2、trv2c 均验证已停用筛选、第 2 页、焦点。样例跨页重复使用 r1，未独立证明不同运行详情内容。
- VISUAL。独立查看 team-runs、team-runs320、detached、detached360 及 second- 共八图。两主题显示历史团队与角色版本、分页、待指定步骤、禁用预览及新旧角色变更。窄屏无横向溢出。

## 待补证据

TR01，首轮发现的产品验收缺口，非已证 P0/P1。de1、de1c 和 tests/client/task-plan-drafts.spec.tsx:335–388 到预览后均取消。r11-source-bound-planning.spec.ts:806–809 只验证解除预览，1040–1068 通过丢弃草稿释放删除保护。尚未证明对同团队两份草稿逐份应用后，第一份解除仍保护第二份，最后一份解除才允许删除，且无额外启动。建议补上述契约测试。src/service/queries/plan-drafts.ts:7–13 的现行删除保护未修改。

实施方 tr6 退役、结构和类型检查报告退出 0，tr7 为 7 文件 116 项通过，四份受控客户端日志均正常。此轮未修改运行状态、双代次、时钟、恢复、终态和补偿。未实启真实桌面，未签生产操作。本轮未发现新的 P0/P1 阻断问题。

结论：未通过。工程未见阻断，逐份应用解除关联的产品验收待补 TR01。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "TEAMRUN",
  "audit_round": 1,
  "candidate_commit": "0adc7fe2636554ebef05a13f3b12b3583f18032a",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 5,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "OWNER",
    "HISTORY",
    "DRAFT",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "DRAFT"
  ],
  "notes": "TR01 为逐份确认解绑和删除保护的测试证据缺口，无已确认工程阻断。未签真实桌面。"
}
```
<!-- audit-verdict:end -->
