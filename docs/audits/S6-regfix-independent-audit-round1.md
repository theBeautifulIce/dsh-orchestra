# 事件流、显示偏好和字号回归 · 第 1 轮独立审计

门：REGFIX
候选提交：5847b7684b65336e9564a8f89430da0b4866bcbf

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

远端跟踪主线和审计起点 78dff658196a6aeb9695e9e67b048af7d8697aea，本地 main 与本轮候选 5847b7684b65336e9564a8f89430da0b4866bcbf。上一阶段 runreview-review.md 无 P0/P1。候选仅改 4 个客户端生产文件，原测试及阈值未改，检查时无后续业务差异。CodeGraph 查 readDisplayPreferences 调用，codebase-memory 核对 activityTitle 使用和 9 路径覆盖，元数据变化处直接回读。

## 二、逐项复核

- STREAM。suiteD.log 指向 tests/client/panel-stream-contract.spec.tsx:219，补读时断号遗漏项的类型在事项列表不可辨识。src/client/panel/activity-issues.tsx:8–11,47,59 给未知类型补现有事件标识，已知类型仍沿用中文标签。未改数据源、订阅或去重。原测试同时检查迟到快照不倒退、断号续接位置、遗漏项可见、重复项一行且不会重读，定向复测通过。evfix、evfixc 验证未知项可见、审批回跳、完整经过回到 E1012、逐条键盘切换仍可用。
- PREF。panel-style-switch.spec.tsx:54,77 原有两处精确存储断言均已通过。display-preferences.ts:32,55 保存时省略默认间距，旧值和缺省值仍读为标准，紧凑仍写入 compact。display-preferences.spec.tsx 覆盖紧凑、复位、外部同步与拒绝存储；未改偏好键或本页降级。
- VISUAL。panel-visual.spec.tsx:116 字号清单未放宽。package-reader-styles.ts:3 与 run-review.tsx:121 采用 tokens.ts 的 FONT_PX.body，仍为 14 像素。复核 issue-fix、issue-fix320 和 second- 对应四图，未知类型在列表和详情可辨识，无横向溢出，已知审批等标题和主要操作正常。

## 三、可靠性

本轮未发现新的 P0/P1 阻断问题。前轮无此类遗留。没有放宽来源、权限、版本、幂等、业务状态、恢复和签署约束，未变更服务协议或引入写接口。

## 四、遗留

四个原始失败已逐项定向验证，无新增 P2/P3。

## 五、证据与限制

suiteD 原始整库 4 失败、3388 通过、15 跳过。fixTest 原七文件 61 项通过，涵盖三个原失败文件。fixType 有旧准入清理和 563 文件结构通过记录，实施方报告类型检查退出 0。审阅脚本、截图及日志，浏览器为受控数据，未在日常桌面运行。未以本阶段定向测试代替新候选整库结果。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束 REGFIX 收敛审计，转入后续整库和交付验证。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REGFIX",
  "audit_round": 1,
  "candidate_commit": "5847b7684b65336e9564a8f89430da0b4866bcbf",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 3,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "STREAM",
    "PREF",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "整库原四处失败均经原测试定向通过。本裁决不替代新候选整库复跑。"
}
```
<!-- audit-verdict:end -->
