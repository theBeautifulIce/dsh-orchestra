# 依赖图状态与审批连线独立审计 · 第 1 轮

门：MAPSTATE
候选提交：b81daf120bb9ee83623799954e06e9ea78eaa63f

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

上一阶段 teamstart-review2.md 无 P0/P1。只读核对 b09461abf10faa137a0a6e7715ae4d2cd86ba25d 至本候选。复查预审 T01、T05 中依赖图读取失败和审批路径的客户端表现。CodeGraph 核查 RunMapButton 调用，codebase-memory 定位 MapDialog、DecisionRecord，索引元数据变动处已核候选原文。

## 逐项复核

- SOURCE。src/service/queries/trace-review.ts:11–21、run-trace.ts:235–239 提供转交信息。src/client/panel/run-map.tsx:41–112 核对任务、运行、总数和详情对应节点及来源。错源不展示，旧响应不可覆盖当前请求。
- TRANSFER。run-map.tsx:193、231–234、258–260、279–281 仅在有转交依据时绘制转交路径，未查到用户决定时末段用点线并说明含义，不据此宣称有待办。批准和拒绝均实线加文字，返工另用虚线。edgeP3、edgeP3c 覆盖未知至批准，补验 edgeP4、edgeP4c 两主题在第 12 步刷新至拒绝，断言转交点线消失，点击“用户 · 拒绝”可见“用户已拒绝”及原因。对应脚本日志均为 ok。
- FAILURE。src/client/api/client.ts:55–72、run-map.tsx:41–93 依据错误码区分未找到、超限和其他错误，隐藏底层错误文字。仅当接口明确返回零步、零边且完整时，客户端显示“尚无步骤记录”。tests/client/run-map.spec.tsx:89–109 覆盖错源、错误信息隐藏、重新读取等情形。
- RECOVERY。edgeP4 双主题依次刷新为空、未找到、超限，超限后确认不留旧节点和内部错误。再次刷新恢复原第 12 步与审批连线，图中入口恢复可用。不涉及审批写入或重试执行。
- VISUAL。独立核看 edge-pending、approved、rejected、empty、missing、over、reset 和 second- 共 14 图。36 步 52 依赖例中，决定、连线、详情互相印证。320 宽错误提示紧凑，刷新和关闭可见，恢复后全窗无横向溢出。

## 边界与结论

src/service/queries/run-trace.ts:55–96 当前服务在无可读步骤时返回 NOT_FOUND。空图专用提示仅有受控明确空响应证据。不得据此宣称真实零步骤运行已能与未找到区分，不放宽服务权限。以上截图基于受控接口，不是日常宿主或真实审批写入验收。edgeTests3.log 8 文件 104 项通过，edgeT3 为退役、结构及类型检查，实施方报告退出 0。未改变签名、权限、状态机、派发、代次、超时、补偿、账本和恢复机制。无 P0/P1。

结论：通过。建议结束本轮收敛审计。可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "MAPSTATE",
  "audit_round": 1,
  "candidate_commit": "b81daf120bb9ee83623799954e06e9ea78eaa63f",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "SOURCE",
    "TRANSFER",
    "FAILURE",
    "RECOVERY",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "双主题客户端受控回放。服务零步骤仍返回未找到，未验实机。"
}
```
<!-- audit-verdict:end -->
