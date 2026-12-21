# 协作核验与来源 · 第 2 轮独立审计

门：VERIFYORIGIN
候选提交：3282fad1d60122156310d98bc0742bd93952ed24

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

前轮 verifyorigin-review.md 与基准 8e880244640cf97be446c157517fd235db6b4678，本地 main 和候选 3282fad1d60122156310d98bc0742bd93952ed24，远端跟踪主线 ba56b1cf7e0df0a2a65a1e4d844eb6ac00953868。仅改 src/client/panel 下 app.tsx、collaboration-screen.tsx、collaboration-members.tsx。未见后续业务差异。CodeGraph 查 CollaborationScreen 调用，codebase-memory 覆盖三路径，元数据变化处回读差异。

## 二、逐项复核

- SOURCE。服务端和来源网关无变化，保留前轮跨来源拒绝、同源重试及已注册隔离服务证据。两主题先取消切换、继续原会话编辑，最后切到未开启来源，确认原因可见且不遗留旧结论。
- WRITER。VO-01 已修复并验证。collaboration-screen.tsx:24–30,87,144,157 用同一动作计算控制待授权数量、可用表单和失效处理。csP6、csP6c 授权中保持 revision 不变、替换可改派候选，刷新后执行结束编辑，写入仍仅建立范围一次。随后可正常取消再授权、重指派、追溯撤回并采纳，版本依次是 1、2、5。VO-03 已修复并验证。collaboration-members.tsx:71–73,85–94 禁用已知非运行中的任务和不可参与步骤，已选择项仍可移除。两脚本直接检查历史运行原生选项 disabled 和 :disabled，确认已完成步骤禁选，三项跨页选择与保存正常。手动编号、缺失状态及操作中变化仍由服务逐项重核。
- ROUTE。VO-02 已修复并验证。collaboration-screen.tsx:151 传递参与步骤实际标识，app.tsx:314–318 绑定任务、运行和节点。两主题从同一运行先后进入 nr2 中文稿复核和 nr0 技术稿核查，分别核对读取标识及详情标题，Escape 焦点每次返回对应原按钮。
- VISUAL。独立查看双主题 cs-edit、cs-360、cs-result、cs-node-nr0、cs-node-nr2 十图。所选步骤分别为第 1 和第 3 步，执行角色对应技术编辑与主编。360 宽度确认和取消可见，旧请求与替代请求双向定位。终末地 nr0 样图上方辅助信息在截取时部分截断，目标步骤和操作可读，未确认有稳定遮挡。

## 三、可靠性

本轮未发现新的 P0/P1 阻断问题。前轮无此类遗留。未修改实际写入、认证、成员来源、证据签署、版本、代次、审批、过期和恢复约束。

## 四、遗留

前轮三项 P2 已闭合，无新增确认的 P2/P3。

## 五、证据与限制

csT6 四文件 68 项通过，包含协作重启、过期和代次测试。csType5 旧准入清退及 573 文件结构检查通过，实施方报告类型检查退出 0。只读复核脚本、日志与图像，浏览器为受控数据，未在日常桌面启动或提交核验。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束 VERIFYORIGIN 收敛审计，转入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "VERIFYORIGIN",
  "audit_round": 2,
  "candidate_commit": "3282fad1d60122156310d98bc0742bd93952ed24",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "SOURCE",
    "WRITER",
    "ROUTE",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "VO-01、VO-02、VO-03 均已复核。双主题受控验收包含同版本动作失效、禁选和两个不同参与步骤来回。"
}
```
<!-- audit-verdict:end -->
