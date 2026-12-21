# 交接委托 · 第 2 轮独立审计

门：WATCH
候选提交：aa91c958155eb2245ce649f3ae05e79e8b11efac

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

前轮 3d32b1024671490ec22823768a56ea90967c1eb7 至 aa91c958155eb2245ce649f3ae05e79e8b11efac，限五文件变更。前轮 watch-review.md 保留，截图已被同名第二轮证据覆盖。CodeGraph 跟踪 FutureGate 到 handoff-supervision.tsx，codebase-memory 发现 metadata_changed，已读五文件实际增量。

## 二、逐项复核

- OWNER。登记与撤回仍沿 handoff-supervision.ts、handoff-authority.ts 重核任务、来源、角色、凭据及预览。新增 expires 来自服务查询的签名审批卡，无客户端指定时限入口。取消、登记和撤回累计写入分别 0、1、2 次。
- GATE。W-02 已修复。src/service/delivery-watch.ts:28–53 只收开放且未过期的正式用户审批，源步骤可达且全部直接接收者受其约束。src/core/handoff-supervision.ts:18 增加截止值，src/client/panel/delivery-watch.tsx:16 预览提前截止时间。src/service/delivery-watch.ts:110–130 待批取审批截止与登记后七日中更早者，正式批准后独立按批准时刻计算核对时限。
- RECOVERY。tests/integration/trace-and-activity.spec.ts:552 起固定时钟到截止时刻，已过期、无新登记入口、撤回拒绝。前轮审批前读取、迟到回执、已撤回重放、重开账本及两接收人读齐测试继续覆盖。无修改签名读取、版本或代次检查。
- VISUAL。W-01 已修复。src/client/panel/handoff-supervision-styles.ts:14 独立限定顶部关闭按钮。核对 wt-preview、wt-global、wt-320 及 second- 六图。两主题 320 宽无横溢，关闭深色字白底，wtP7 与 wtP7c 日志实测文字 RGB 23/23/26、背景 255/255/255。实际点击关闭及撤回后 Escape 均返回主脑“交接委托记录”，任务入口 Escape 返回“申请交接核对”。

## 三、可靠性

本轮未发现新的 P0/P1 阻断问题。前轮无此类遗留。审批、执行状态、回执核对、取消和调度权限无扩张。

## 四、遗留

前轮两项 P2 已闭合，无新增确认的产品缺陷。

## 五、证据与限制

wtT7.log 11 文件 135 项通过，wtType7.log 旧准入清退及 576 文件结构检查通过，实施方报告类型检查退出 0。wtP7 双主题受控样例已核对 12→17、12→18/19、17→18/19，接收人及文件计数与委托一致。脚本中摘要与 graph() 尚有部分步骤状态差异，待批列表截止值使用模拟数据，仅用于验证交互与展示。截止、授权和重启以隔离服务测试为据，不代表日常宿主实际调度。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束 WATCH 收敛审计，转入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "WATCH",
  "audit_round": 2,
  "candidate_commit": "aa91c958155eb2245ce649f3ae05e79e8b11efac",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "OWNER",
    "GATE",
    "RECOVERY",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "W-01、W-02 已核验。待批与获批窗口分离，双主题关闭可见并能返回原入口。浏览器受控样例与隔离服务测试分别取证。"
}
```
<!-- audit-verdict:end -->
