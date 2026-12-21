# 事件日志与事项 · 第 1 轮独立审计

门：ACTIVITY
候选提交：d642588b5d95f5c98d6c26e8a5c2b7110a17b404

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

本地 main 及候选 d642588b5d95f5c98d6c26e8a5c2b7110a17b404，远端跟踪 origin/main 与本轮起点 29b7685ec5cd3bbb7c8be5f7cf1a6693f876c7e9。仅审 14 个改动文件与其调用链，检查时无后续业务差异。首轮无遗留 P0/P1。参考 shell.md 的 I01/I02/L13 和设计 10 §2–5。CodeGraph 及 codebase-memory 核对 listEventHistory 到 browseEvents，16 路径作覆盖检查，有元数据变化处直接阅读源码和差异。

## 二、逐项检查

- GROUP。src/service/queries/activity-groups.ts:6–40 以运行内决定、请求、步骤尝试和独立事件形成分组，先聚合再切页，当前收件箱待审批优先。activity-explorer.tsx 控制 6 项或 7 条切换，历史“需关注”和当前审批分开。集成验证同一请求三条记录、另一请求独立，第二页无重叠。批次与主脑全量关联不在此轮。
- SCOPE。list_events.ts:27–67 和 activity-browse.ts:54–88 先限定来源、任务、运行、快照再查锚点和关联。activity-filters.ts:13–47 仅在候选运行查角色和逻辑步骤，按 8000 节点设上限，非法时间拒绝。tests/integration/trace-and-activity.spec.ts 验证其他来源、其他任务和未来锚点查不到，987 步与 E987 不混。app.tsx:306–307 复用实际 DecisionInbox，查看无自动提交，未改原有审批权限及版本。
- RETURN。两主题均能查看 d1 和返回、方向键换项、读同一事项完整经过后回原选 E1012。task-event-timeline.tsx:162 进入 activity-step.tsx 按原任务和运行校验步骤。默认首项未经选择直接进入后遇到更新仍有一处缺口，见第四节。
- VISUAL。独立查看 issue、issue360、issue320 和 second- 对应六图。双栏选中位置清楚，事项数、事件数及分页分开；窄屏优先读内容，切项、详细经过和回步骤不需横滚。320 宽两主题脚本还确认逐条时文档宽度无溢出。

## 三、阻断项

本轮未发现新的 P0/P1 阻断问题。既有认证、真实来源、任务归属、决定版本、执行及签署不变量未见放宽。无新调度、预算、时钟、终态、补偿、权限或模型写入。

## 四、体验问题

ACTIVITY-P2-01，首次见本候选，未闭合。activity-issues.tsx:16–25,58–63 首条通过 Math.max(0, …) 显示，直接“查看审批”或打开步骤未执行 select。activity-explorer.tsx 的 selected 和 anchor 此时仍空。app.tsx:152–156 事件到达会增加 reloadVersion，activity-screen.tsx 隐藏但保持检索器挂载。若审核后首项让位给另一项，返回时静默读到新的首项，旧按钮可能也已被复用。按代码路径判断，未在宿主重放。该问题影响连续阅读，不会直接审批相邻记录。建议离开读者前固定事件与 through；原项移出页时给出明确提示和可聚焦的返回位置。

## 五、证据和边界

ag5 记录旧准入清退及 554 文件结构检查，ag6 五文件 39 项通过。ev3/ev3c 脚本、请求日志及图片为受控样本，浏览器验证选择与回跳，真实查询语义由集成测试覆盖。tests/client/trace-activity-journey.spec.tsx:247 起在“查看完整经过”后才模拟数据变化，无法覆盖上述直返。未启动用户桌面，未测真实审批写入、跨模块、后续批次来源和主脑。

## 六、结论

工程可靠性未见阻断。用户操作验收未通过，RETURN 需单独复验。

## 七、建议

补直接打开默认首条审批、后台换序、返回的回归，复查同机制步骤入口。无需扩大工程审计。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "ACTIVITY",
  "audit_round": 1,
  "candidate_commit": "d642588b5d95f5c98d6c26e8a5c2b7110a17b404",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "GROUP",
    "SCOPE",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "RETURN"
  ],
  "notes": "工程无阻断，默认首项直接打开审批后发生更新可能无提示换项，RETURN 体验需复验。"
}
```
<!-- audit-verdict:end -->
