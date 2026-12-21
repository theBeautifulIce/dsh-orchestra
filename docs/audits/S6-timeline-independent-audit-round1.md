# 主脑任务处理时间线独立审计 · 第 1 轮

门：TIMELINE
候选提交：4c53d9b5e736ed6a9845580c1d3202610f713c2f

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 基准

本地 origin/main 为 dde8df752f58fd46bb1ccc63afb40cd2f951c50e，HEAD 为候选，核查时受跟踪工作区无追加修改。上阶段 watch-review2.md 无遗留 P0/P1。按审计要求核对跨运行任务回执时间线，团队及角色配置独立留档。CodeGraph 状态最新但未匹配新增函数，codebase-memory 定位到 readDeskHistory 和 DeskTimeline，存在元数据变化及任务中心局部解析，已直读候选源码和服务端读路径。

- src/client/dsh-task-center.tsx
- src/client/panel/desk-history.ts
- src/client/panel/desk-receipts.tsx
- src/client/panel/desk-timeline.tsx
- src/client/panel/mind-desk.tsx
- tests/client/desk-history.spec.ts

## 本轮质量与回归

- SCOPE。desk-scope.ts 先按栏目、查询、来源和游标核对所有可读任务。dsh-task-center.tsx:154–159 按 ledger_id 创建读取客户端。desk-receipts.tsx:73–82 保留当前运行统计说明。时间线另行读回执，默认只读当前，历史须显式选择。未将单独的团队与角色操作混入。
- HISTORY。desk-history.ts:10–82 按任务遍历历史并合并当前运行，核对来源对应任务、运行编号、每页数量、总数和单次运行的快照序号。底层 resources.ts:60、queries/runs.ts:159–190、queries/run-usage.ts:99–183 和 queries/brain-journal.ts:84–89 对应来源筛选、运行、已核回执和分页。限制 320 次请求，三任务一组。超限、来源不可读或快照变化会标记不完整。不同运行按次获取，不承诺全局同一快照。
- RETURN。desk-timeline.tsx:15–87、mind-desk.tsx:140、dsh-task-center.tsx:321–326 传指定运行与节点。tlP2 和 tlP2c 的当前 6 条翻组、含历史 7 条、筛选后 1 条、查看旧运行全图、Esc、定位旧步骤、返回原筛选和焦点、再回任务汇总均有脚本与日志。导航只读，不改变执行、审批、回执、恢复、权限和版本。旧回执被替换的情况另见 TL-01。
- VISUAL。逐张核对 tl-old、tl-map、tl-320、tl-jump 及 second- 八张图。可辨来源、历史运行、决定与依据，320 宽能操作关联步骤和完整依赖全图。图示 36 步、52 条依赖，第 12 步连主脑和用户，详情可见技术编辑与尝试次数。

## 阻断及延期事项

本轮未发现新的 P0/P1 阻断问题。

- TL-01，P2，首见本候选。旧回执所在节点若因返工被替换，desk-timeline.tsx:75 传旧节点。queries/run-usage.ts:125–133 对每版读取回执，但 queries/run-trace.ts:66–77、232–240 的全图只列各步最新节点。run-map.tsx:56–60 请求未指定原节点，找不到旧编号时改用默认选中步骤，可能落在另一阻塞步或首步。仍在同次运行且行内精确定位可用，故可延期。建议请求全图时携带原节点，按服务返回的步骤序号定位，并提示当前版和旧回执的区别。用旧编号和图中编号不同、默认选中其他步骤的夹具验证。
- TL-02，P3，首见本候选。desk-timeline.tsx:68–71 在主脑审核行展示决定和依据时未带已有工具名称。可沿用 brain-journal.tsx:66 的工具标签，便于区分同一步多个工具的决定。

## 证据和限制

tlT.log 共 6 文件 48 项通过，含同名跨来源、错运行、快照变化、异常游标、取消和原用量回归。tlType2.cjs 含旧准入退役、结构和完整类型检查，日志显示退役及 578 文件结构通过。退出码依实施方。受控脚本历史列表写 done，详情和图复用了当前样例及节点编号。两份日志均证实请求运行 before，仅作路由与展示验证。未在真实 DSH 执行，未额外验证大量历史的延时。

结论：通过。可靠性收敛阶段通过，可以进入下一阶段开发。建议结束本轮全面收敛审计，针对返工旧版回执定位增量复核。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "TIMELINE",
  "audit_round": 1,
  "candidate_commit": "4c53d9b5e736ed6a9845580c1d3202610f713c2f",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "SCOPE",
    "HISTORY",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "限任务回执历史。旧版节点经返工替换时全图定位有 P2，行内精确定位可用。受控样张与测试不替代真实宿主。"
}
```
<!-- audit-verdict:end -->
