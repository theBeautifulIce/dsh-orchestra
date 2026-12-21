# 全图返工与区间定位独立审计 · 第 1 轮

门：REVFIND
候选提交：4f1b1bd22def538756fb5dd8111f3b73b9e70d18

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

按审计要求 §1–6，前一阶段 planorder-review2.md 无 P0/P1。本轮只读核对 origin/main b0d3a0cfdecbde92d2a1fd07a07d617f09eeeff0 至本地 main 候选 8 文件。CodeGraph 定位 RunMapButton 调用方，codebase-memory 的索引覆盖含 metadata_changed，逐处以候选源码为准。仅核查全图返工、区间、上次执行和同一入口重开。未写生产仓库、未操作日常 DSH。

## 逐项复核

- RECEIPT。src/service/queries/run-trace.ts:48–103、234–239 在同一运行按逻辑节点收集执行记录，以 rework_attempts.new_node_run_id 认定返工，当前返工与曾返工分开，完整全图提供前次执行 ID。原 revT 失败因直接替换未落正式返工记录。tests/integration/rework-runtime.spec.ts:127–132 把它作为反例，允许查看前次执行且不误报返工。tests/integration/rework-coordinator.spec.ts:69–72 经正式协调器核对返工和旧 ID 再查。未增加审批、派发或持久化写入，原有权限、代次、终态、补偿、超时及恢复边界不变。
- RETURN。src/client/panel/run-map.tsx:21–78、116–120、257 区分查看步骤、查看上一版和直接退出。按接口实例、任务、运行保存同一在场入口的原节点、关键词、筛选。仅从详情重开恢复定位，直接关闭清空，跨页面重挂及缩放位置不在承诺内。tests/client/run-map.spec.tsx:61–81 验证旧 ID 回调、筛选恢复、换运行和异任务拒绝。任务步骤、标题、概览、根及子流程、主脑和回执沿用原 inspect 跳转。revA2 与 revA2c 反复前后跳 14 次，单次 Escape 关闭并还焦，错任务不绘制。
- RANGE。src/client/panel/run-map-layout.ts:44 起，run-map.tsx:112–116、165–191，tests/client/run-map.spec.tsx:22–26。区间搜索与仅返工取交集，保留前后连线和单独的区间跳转。revP2 和 revP2c 在 1120 步中由独立复核员命中第 987 步，查看当前详情再打开保留筛选。951–1000 往返 990 和 987，1001–1100 空匹配，取消仅返工后可定位 1001。
- VISUAL。核看 rev-long、rev-open、rev-320、repair-selected 及 second- 同名图。320 宽控件换行，无整窗横向溢出，返工与曾返工有文字，底部保留角色及上下游。36 步 52 边样例选中第 12 步时有主脑到用户的连线。1120 步长图按视口渲染，revA2 记录 19 个节点。

## 证据与边界

实施方 revT2.log 六文件 73 项通过，revType2.log 退役检查、结构及类型检查，实施方报告退出 0。两主题脚本与日志逐份对照。revP2 的受控图和详情数据不完全一致，rev-long 第 3 次、rev-open 第 1 次，后者执行者与交接角色亦不同。该场景只证明当前步骤定位及重开，未点击上一版。上一版由组件与隔离账本分段验证，不能据图片签署跨版本连续实机验收。建议补齐相同数据的连续点击断言。未发现可归因于本次改动的 P0/P1。

结论：通过。建议结束本轮收敛审计。可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REVFIND",
  "audit_round": 1,
  "candidate_commit": "4f1b1bd22def538756fb5dd8111f3b73b9e70d18",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "RECEIPT",
    "RETURN",
    "RANGE",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "上次执行为组件与隔离账本分段验证，双主题演示数据存在差异，未签真实桌面。"
}
```
<!-- audit-verdict:end -->
