# 逐份原件验收独立审计 · 第 1 轮

门：FILESIGN
候选提交：6b4a7fb83aa8f5a57f43d2905ee853eb9351011f

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

按审计要求 §1–6 核对 T12 当前运行留验原件、结果页归档及前轮 supervision-review2.md 的 SUP-03，无前轮 P0/P1。审计开始时本地 origin/main 为 b8cce501ec441f2e0aa68f21e58b180eb6eebfdb，main 为上列候选。核对 11 个变动文件及读取、权限、签收和归档路径。CodeGraph 查到 PackageButton 三处调用者，codebase-memory 检查覆盖显示元数据变化，已核对候选原文。

## 逐项核查

- EDITION。src/client/panel/file-review.ts:9–17、rework-panel.tsx:354–389 与 src/service/delivery-review.ts:81–105 依据运行、当前尝试、文件编号、哈希和留验版本显示签收。tests/integration/rework-manifest.spec.ts:146–167 确认同名旧件不替代清单。tests/client/rework-panel.spec.tsx:628–652 覆盖换代、跨运行、保留未提交内容。新发起留验后的交互见 FS01。
- WRITER。flow-inline-detail.tsx:112–120、package-reader.tsx:132–147、task-detail-screen.tsx:197–218 限制办理入口，阅读标记不传递为签收。delivery-review.ts:109–190 和 review-cas.ts 核实操作人、当前运行、当前已完成节点、留验身份和代次、内容字节、文件清单及返工状态。sg9/sg9c 断言首屏零写入、两次提交不同文件与哈希、版本 1 和 2、最终 2/2。未更改执行权限、状态机、幂等、双代次、时钟、终态、断链恢复及不可逆补偿。
- RETURN。整包阅读 Escape 关闭已验证。task-detail-screen.tsx:217–218、480–504 在成功的当前运行复用二次确认归档。sg9/sg9c 保持运行中，停在 2/2，尚未覆盖由结果页进入归档、取消和确认后的页面反馈。旧归档组件测试不能证明新入口实际可达。
- VISUAL。独立查看 sign-open、sign-form、sign-next、sign-small 和 second- 同名共八图。双主题明确区分已核对、已签收、下一份，320 宽签收按钮和文件摘要完整。主脑提示另见 SUP-03。

## 待复验事项与限制

- FS01，P2，首次发现。已经完整预览的未留验原件再点「等待人工验收后结束」。rework-panel.tsx:389、409、428 在新 hold_id 到达时清空 acquired，但 artifact-content.tsx:65、106 的文件键及自动预览标志未变。预览仍可见，验收却保持禁用，必须收起再预览。静态路径可证，已有留验起步的界面脚本未覆盖。建议按留验身份重新读取原件并明确等待状态，保留不同代次不可沿用阅读凭据。
- SUP-03，前轮 P3，部分修复。handoff-supervision.tsx:76 先把「已记录」与 proof 相加，非空字符串恒真。任务标题完整，但成功提示丢失「已记录」，策略也原样回显预览。建议独立构造成功摘要并验证任务名含中点和无 proof 的策略两类操作。
- 实施方 pkgTest9 10 文件 110 项通过，pkgType9 退役、架构和类型检查报告退出 0。浏览器使用受控响应，未签真实宿主。未发现新的 P0/P1 阻断问题。当前缺口限于界面操作和产品验收，未证实错误签收或越权。

结论：未通过。需补查新发起留验后的重核和结果页归档入口，复核成功提示修正。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "FILESIGN",
  "audit_round": 1,
  "candidate_commit": "6b4a7fb83aa8f5a57f43d2905ee853eb9351011f",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 2,
  "must_pass_ids": [
    "EDITION",
    "WRITER",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "EDITION",
    "RETURN"
  ],
  "notes": "已有留验逐件签收证据完整，新发起留验的阅读凭据刷新与结果页归档入口待核。SUP-03 文案部分修复。未签真实宿主。"
}
```
<!-- audit-verdict:end -->
