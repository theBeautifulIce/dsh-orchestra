# 人工待办与执行队列独立审计 · 第 1 轮

门：QUEUE
候选提交：e9f35d2574dc155866f9a2f9260dcce3d8ae8fe2

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

首轮，基准与审计开始时本地 origin/main 为 ca966f8f819950b7bdd1b185e04738846556d06d，main 为上述候选，无上轮 P0/P1。按审计要求 §1–6 审查六个变动文件与上下游。CodeGraph 显示索引为最新，但同名 WorkQueue 只命中 run-trace。codebase-memory 找到两个同名组件，覆盖检查有 metadata_changed，按候选正文核实。只审当前页每任务首要待办、切换、目标与返回，答疑和签收协议不在此门。

## 逐项复核

- ROUTE。src/service/local-task-index.ts:42–60 验来源，src/service/queries/tasks.ts:358、449–470、496–500 生成验收、审批、返工首项。src/client/panel/work-queue.tsx:17–29 排除进度，保留运行、决定、请求、节点和文件哈希。global-task-views.tsx:29–37、61–65 用账本和任务联合键。dsh-task-center.tsx:211–222 校验运行并分流，task-detail-screen.tsx:70–71、210 绑定验收和返工目标。task-flow-view.tsx:51 独立显示执行排队。
- READONLY。全局来源按引擎与来源判断，dsh-task-center.tsx:56–92 可只读查指定审批。单来源存在 Q01。
- RETURN。全局入口 dsh-task-center.tsx:164、368 和 work-queue.tsx:23–28、54–59 重读后依原键还原焦点。单来源审批存在 Q02。
- VISUAL。独立查看 queue、queue360 及 second- 同名四张截图。桌面按来源、标题、分类、原因及项次显示。360 宽主操作在前，终末地的下一项随换行稍向下滚动可达。两主题均能辨认当前项，未见横向溢出。

## 用户链路差异

- Q01，P2，本轮首次发现，待修。单来源首次成功后刷新普通失败，src/client/panel/tasks-screen.tsx:151–165 保留旧项，306–307 将 action 清空。work-queue.tsx:57 仍提供「查看审批记录」，但 app.tsx:241–247 只能打开普通任务详情。已有重试可恢复，建议在降级时暂停打开并指引重试。
- Q02，P2，本轮首次发现，待修。单来源第 2 项审批经 app.tsx:237–243、285–300 切换审批路由并卸载列表，tasks-screen.tsx:306 没有提供记忆和恢复键。回到任务队列时 work-queue.tsx:23–28 默认第一项。可手动重新定位，建议保留原来源的待办键并在返回时恢复。两项均限单来源，静态路径证据，非实机重现。工程上可延期，产品验收不能将全局结果外推到这两条路径。

## 证据与限制

实施方 qt2.log 8 文件 80 项，dispatch-flow-queue.spec.tsx:199–223 验同名不同来源和翻项无写入。qtyp 退役、架构、类型检查报告退出 0。qv5 和 qv5c 两主题模拟全局接口，实查脚本和日志均有 queue ok，断言两项进入、返回、第二项焦点及 360 宽度。未覆盖单来源审批退出、旧页失败、真实宿主和实际签署决定。此轮客户端导航未改变服务端核权、正式写入、哈希版本、幂等、状态机、双代次、时钟、断链恢复、补偿或终态。本轮未发现新的 P0/P1 阻断问题。

结论：未通过。全局队列可继续，完整产品验收仍需补单来源降级和审批返回两条操作路径。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "QUEUE",
  "audit_round": 1,
  "candidate_commit": "e9f35d2574dc155866f9a2f9260dcce3d8ae8fe2",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 2,
  "must_pass_total": 4,
  "must_pass_passed": 2,
  "must_pass_ids": [
    "ROUTE",
    "READONLY",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "READONLY",
    "RETURN"
  ],
  "notes": "受控全局队列两主题通过，单来源列表降级与审批返回存在两处体验差异，未签真实桌面。"
}
```
<!-- audit-verdict:end -->
