# 从任务选择团队独立审计 · 第 1 轮

门：TEAMSTART
候选提交：88948ce3c500cd3276eafb0da6b805f6ca9b6559

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 1 本轮审计基准

主线 origin/main 9658d32634868e769753691a271bcaafcf48dc4d，审查时 HEAD 为候选。上阶段 globalask-review.md 无 P0/P1 遗留。依据《审计要求.md》，复核任务选择团队、取消返回、读取中离开、来源与启动限制及页面连接提示。

- src/client/dsh-task-center.tsx
- src/client/panel/shell.tsx
- src/client/panel/team-workbench.tsx
- tests/client/team-workbench.spec.tsx

## 2 本轮修改质量

- PICK 通过。src/client/dsh-task-center.tsx:292–327、346、383–389 以任务页为入口，复用团队目录、指定来源的任务表单。未打开会话时先选来源。src/client/panel/team-records.tsx:117–135 保留团队启用、成员可用条件。实装包内完成开发交付团队选择和五岗草稿分工。
- RETURN 通过主流程。team-workbench.tsx:78–118、233–244、329 与 dsh-task-center.tsx:319–323 初次读目录时可立即返回并中止请求。编辑中保留丢弃确认，双主题放弃编辑后返回原「文档」查询并恢复入口焦点。手动刷新等待见 TS-01。
- GUARD 通过。team-workbench.tsx:194–215 核对后单独提交，保存中仍阻止离开。task-plan-form.tsx:148、259、320、386–388 未应用指定版本、未确认、角色失效时阻止启动。src/service/plan-assignment.ts:72–80、232–267 保留来源、角色和团队版本、预览及幂等校验。无授权、审批、执行与恢复协议变化。
- STATUS 通过。src/client/panel/shell.tsx:126–135、189–197 仅在独立资源区隐藏全局索引的状态和提示，未改变命令可用性。dsh-task-center.tsx:308、350、355、376 仍保留任务区连接提示。tests/client/team-workbench.spec.tsx:79–123 验证索引未完成时目录不报断线、目录真实失败可见、返回任务索引失败仍警告，以及取消未发写操作。
- VISUAL 通过。双主题 320 与桌面下任务页入口可见，空目录提示新建或主脑组队，返回按钮和任务草稿说明能看清。实装截图中可区分当前团队与版本、分工预览、应用后草稿、停用后待处理状态。

## 3 必须阻断开发的问题

本轮未发现新的 P0/P1 阻断问题。上轮无遗留阻断项。

## 4 可延期问题

TS-01，P2，首次在 88948ce 发现，待修，尚无修复提交。初次读取可返回，手动刷新目录或失败重试时 team-workbench.tsx:130–134 未标记纯读取，145–152 首次读取变更记录也同样处理。慢请求期间 114 和 233 行将阻止离开。请求结束可恢复，未产生误写，接受延至交互收尾。建议仅对可中止读取设置目录读取标记，验证延迟响应、返回焦点和搜索条件，保持保存中的限制。

## 5 测试和质量证据

CodeGraph 显示 TeamWorkbench 由 dsh-task-center.tsx 调用，codebase-memory 四路径元数据变化且任务中心解析不全，已读候选源码。独立查看 pick-{start,320,desktop,back}.png 和 second- 共八图，pickP2、pickP2c 脚本及日志用延迟首次读取验证返回，未覆盖 TS-01。pickT2 退役、结构与类型检查据记录退出 0，pickA2 9 文件 94 项、pickPkg 6 项通过。

复核 delivery-pick5-jJD2sk 的 pickLive.cjs、pickSolo.cjs 与 full-00、07–15、live-single 系列截图及对应日志。真实包内服务和模拟宿主、模型，记录为 COMPLETE 66 [] 和 COMPLETE 16 []，前者两次预览一次应用，重开草稿五岗保留，停用再启用仍需核对，未提交启动。后者保存两次，放弃第三次编辑。未独立重跑，未在日常 DSH 验证真实模型执行、其他独立资源页离线状态或有团队数据的窄屏。

## 6 阶段性结论

通过。可靠性收敛阶段通过，可以进入下一阶段开发。上一阶段无遗留阻断，TS-01 为可恢复的等待问题。

## 7 下一步开发建议

建议结束本轮全面收敛审计，转入正常功能开发。TS-01 修订后仅做相关读写保护和返回的增量复验。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "TEAMSTART",
  "audit_round": 1,
  "candidate_commit": "88948ce3c500cd3276eafb0da6b805f6ca9b6559",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "PICK",
    "RETURN",
    "GUARD",
    "STATUS",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "主流程通过。TS-01 手动刷新慢请求暂时阻止返回，未验证真实 DSH。"
}
```
<!-- audit-verdict:end -->
