# 流程目录与成果返回、列表间距 · 第 2 轮独立审计

门：RETURN
候选提交：e4285b4ef53cb6741f67ec6aabfb82061506c2c7

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、范围和基准

上轮 return-review.md，候选 f138c7f44e80a90dc8e0c5997804e699a8c5a7da，本轮 e4285b4ef53cb6741f67ec6aabfb82061506c2c7，远端跟踪主线 8e986f581719eedca632d2167622f31c92aab3c4。仅 src/client/panel/workflow-canvas.tsx 和 tests/client/global-workflows.spec.tsx 增量，未见本轮文件另改。CodeGraph 报未发现 WorkflowRuns 调用，codebase-memory 查到 WorkflowCanvas，索引元数据变化，已回读源码与差异。

## 二、逐项复核

- CATALOG。原运行离开原页时，workflow-canvas.tsx:219–249 比较任务和运行两项标识，清除定位目标并显示原运行不在本页。选择返回最新运行会重置提示，正常定位、重新进入更早页与目录权限变化均有受控验证。未对其他运行自动聚焦。
- RECORDS。沿用第一轮来源与摘要绑定。nv4、nv4c 再走成果条件筛选、展开、回跳焦点、内容变化后丢弃旧位置。
- PREFERENCES。无新偏好改动，复用上一轮切换、重置与存储检查，浏览器样例仍预设紧凑。
- VISUAL。独立核对 missing-run 与 second-missing-run。两种主题均显示缺失提示和重查入口，首屏可达。发现空态说明冲突，列为非阻断项。

## 三、阻断项

未发现 P0/P1。只读列表与测试改动，未扩大宿主权限，无新增写操作。状态迁移、双代次、检查点、证据、终态、断链、补偿和写入边界均未改。

## 四、可延期项

上轮缺少提示已补。P2 一项，workflow-canvas.tsx:263–265 只要本页无数据，就会同时显示“原运行已不在此页”和“此流程还没有运行记录”。nv4 的最新页已有 R8，旧页空不能推出全流程空。两主题图片均复现。建议有缺失提示时不再显示全局空态，补负断言。仍能直接回到最新运行，无业务副作用。无新增 P3。

## 五、证据和边界

tb3 两个测试文件共 16 项通过，tyb3 有入口退役和 548 文件结构通过记录。nv4 和 nv4c 日志均为 navigation ok。复核方查阅脚本、日志和截图，未独立运行桌面、不签真实宿主或整包验收。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束本轮可靠性审计，视觉空态保留单独复验。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "RETURN",
  "audit_round": 2,
  "candidate_commit": "e4285b4ef53cb6741f67ec6aabfb82061506c2c7",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "CATALOG",
    "RECORDS",
    "PREFERENCES",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "原运行缺失的处理已验证。剩一项 P2，历史页为空时同时显示全局空态。"
}
```
<!-- audit-verdict:end -->
