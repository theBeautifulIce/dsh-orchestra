# 交接读取核对独立审计 · 第 1 轮

门：SUPERVISION
候选提交：5e9ba720f454431b951daac41acb21a913ff1989

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 基准

本地 origin/main 对照实施方 fetch 为 793e7602fbb76ff938115ff0492baa3f22225d47。核查开始时 HEAD 为候选且受跟踪工作区无其他修改。前阶段 regfix-review.md 无遗留 P0/P1。依审计要求、主脑规格、ADR 0003 和 M06/M07，限单项附加交接文件读取核对。CodeGraph 状态最新但遗漏 JSX 引用且 supervise 同名，codebase-memory 识别新增符号但标记元数据变化和部分解析，已直读候选调用处与服务逻辑。

- src/client/dsh-task-center-api.ts
- src/client/dsh-task-center.tsx
- src/client/panel/activity-title.ts
- src/client/panel/handoff-supervision-styles.ts
- src/client/panel/handoff-supervision.tsx
- src/client/panel/mind-desk.tsx
- src/client/panel/run-heading.tsx
- src/client/panel/run-trace.tsx
- src/core/handoff-supervision.ts
- src/service/brain-consult.ts
- src/service/handoff-supervision.ts
- src/service/local-dsh-host.ts
- src/service/local-dsh-protocol.ts
- src/service/local-supervision.ts
- src/service/queries/run-trace.ts
- tests/integration/fixed-role-workbench.spec.ts
- tests/integration/trace-and-activity.spec.ts

## 修改质量与不变量

- OWNER。local-dsh-host.ts:683–703、local-supervision.ts:8–35 复用本机监听、来源身份及个人账本启用检查。限定请求类型、路由、参数、当前可用来源与操作人。签名数据、命令摘要和事件同事务处理，旧角色咨询仍走原路径。
- PROOF。service/handoff-supervision.ts:55–78 与 queries/run-trace.ts:203–220、queries/trace-review.ts:31–55 读取当前运行、节点、接收方和文件读取回执，把文件标识、摘要、尝试及动作代次绑定到申请。无效来源、证据不全及已取消执行无法取得有效核对。签名记录和服务端重新核对避免把版本变化后的读数当作原凭据。
- DECISION。service/handoff-supervision.ts:102–155 复核版本、有效期和状态，保持流程审批、执行授权、工具权限、签收、返工和成果验收原规则。附加记录写 service_meta 和事件，不驱动实际调度。全局入口见下。
- VISUAL。逐张查看 sup、sup320、sup-apply、sup-record 及 second- 对应四张。宽屏能辨识两名接收者、读取数量、规则、状态和期限，320 宽控件自然换行，样张仅覆盖首屏。处理前有独立确认，文案明确附加核对的边界。建议后续为同名任务增加易辨来源。

## 阻断项

SUP-01，P1，首次发现于本候选，影响 DECISION。全局审批入口的三种用户处理均无法提交。dsh-task-center.tsx:333、345、360 以及 mind-desk.tsx:118 使用无目标的全局 Supervision。panel/handoff-supervision.tsx:89–91 的行按钮只放入动作、编号和结果，:74 提交时使用弹窗的空 target，JSON 省略该字段。service/handoff-supervision.ts:21 规定 resolve 必须包含 target，local-supervision.ts:15–16 返回 422。可从主脑、审批中心或日志选待办，点退回补证或撤回后确认触发，完整回执的核对通过同样受影响。任务页外层有目标，故 su2 任务页成功且全局回看正常。请按所选记录传 c.target，保留服务端归属检查，补全局操作发包断言和严格契约联测。未接受延期。

## 可延期

SUP-02，P2，首次发现于本候选。完整证据的待办过期后只能撤回，panel/handoff-supervision.tsx:96–102、142–145 仍显示原记录，service/handoff-supervision.ts:144 拒绝同一指纹再次申请。原任务仍可运行，附加核对有记录可查。可延期至恢复体验改进时明确终态和再次申请边界，若支持重开需保留原历史、防并发和重放保护。

## 证据及限制

supTest2.log 显示 8 文件共 110 项通过。fixed-role-workbench.spec.ts:603–618 验证本机路由和策略，trace-and-activity.spec.ts:348–428 的辅助函数默认注入 target，覆盖重放、错来源、策略变更、到期、篡改和代次。su2、su2c:104–130 仅在任务页作决定，之后看全局结果。su4、su4c:96–105 验证步骤申请、确认前无写入和 Esc 回焦。supType3.cjs 包含准入、结构及完整类型检查，日志显示旧准入退役和 568 个文件结构通过。退出码据实施方。此次核对脚本、受控交互截图、日志和源码，未对日常 DSH 操作。

结论：未通过。修复 SUP-01 后增量复核全局处理、任务页处理及回查，保留拒绝错目标的测试。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "SUPERVISION",
  "audit_round": 1,
  "candidate_commit": "5e9ba720f454431b951daac41acb21a913ff1989",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "OWNER",
    "PROOF",
    "DECISION",
    "VISUAL"
  ],
  "failed_items": [
    "DECISION"
  ],
  "notes": "全局记录的处理请求缺目标，任务页操作和全局回看成功未覆盖这一分支。附加读取核对，不替代工作流审批。"
}
```
<!-- audit-verdict:end -->
