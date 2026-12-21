# 事件日志与事项 · 第 2 轮独立审计

门：ACTIVITY
候选提交：6868b6c173e5e2b4c241eae9436f74737a70a173

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

前轮 activity-review.md 候选 d642588b5d95f5c98d6c26e8a5c2b7110a17b404，本地 main 与本轮候选 6868b6c173e5e2b4c241eae9436f74737a70a173，远端跟踪 origin/main 29b7685ec5cd3bbb7c8be5f7cf1a6693f876c7e9。仅改 src/client/panel/activity-issues.tsx 与 tests/client/trace-activity-journey.spec.tsx，检查时无后续业务差异。CodeGraph 核查 ActivityIssues 调用方，codebase-memory 覆盖核对 5 路径，元数据变化处回读差异和源码。

## 二、逐项复核

- GROUP。未改服务端分组、分页、实时待审批优先级或客户端逐条模式，沿用首轮结果。
- SCOPE。未改来源、任务、运行、决定标识、过滤与权限，固定阅读位置不改变审批对象，不会自动提交。
- RETURN。ACTIVITY-P2-01 已修复并验证。activity-issues.tsx:60–64 点击默认首条的查看审批、查看执行步骤或打开任务，均在离开前选择该事件。activity-explorer.tsx 同时固定 through 和 selected，刷新移出页时只提示记录不在当前页，用户明确选择浏览本页才能继续。activity-screen.tsx 保留触发点失效时回落至页标题的机制。新增测试直接打开 d99，刷新后首项变为 E7，断言 through 仍是 101，未出现相邻审批按钮。
- VISUAL。两主题 ev4、ev4c 均断言直接打开审批再返回显示已固定阅读位置，完整经过返回聚焦 E1012，逐条模式能切换到 E1012。复核 issue320、second-issue360 样图，选中信息及操作可读，未改样式和布局。

## 三、可靠性

本轮未发现新的 P0/P1 阻断问题。前轮无此类遗留。仅改变页面选择，未涉及执行授权、状态机、版本签署、持久化、恢复或终态。

## 四、遗留

前轮 P2 已闭合，未见新增 P2/P3。

## 五、证据与限制

ag7 日志记录旧准入清退和 554 文件结构检查通过，ag8 五文件 40 测试通过。浏览器脚本与日志验证正常返回，首项被替换由组件回归覆盖。审计只读复核，未启动真实宿主。批次来源、主脑和跨模块终验仍属其他阶段。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束 ACTIVITY 收敛审计，转入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "ACTIVITY",
  "audit_round": 2,
  "candidate_commit": "6868b6c173e5e2b4c241eae9436f74737a70a173",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "GROUP",
    "SCOPE",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "首条直接打开审批及任务步骤前固定事件与快照，移出当前页不再静默换项。"
}
```
<!-- audit-verdict:end -->
