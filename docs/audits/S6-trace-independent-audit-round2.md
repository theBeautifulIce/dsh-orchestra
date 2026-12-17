# 步骤与日志 · 第 2 轮独立审计

在 main 核对上一轮 [a9cebd55](S6-trace-independent-audit-round1.md) 至 `a928cf2f0d95fd58b77ccc59abf189b3fa952625` 的差异。两位独立审阅人复测。工程范围另回溯至 `888f7aab86ce8aeeae30a9927a0a67d3cf175a6f`。

- OBSERVE-01 已修复。在 `src/service/local-task-reads.ts:18` 将步骤追溯登记为任务中心的 GET 读取路径。此前未登记时，隔离 Connection 调用返回 403。现在获授权旧任务 200，错账本 404，撤权后 403，统一账本只可读取同来源任务。原操作人、账本归属、来源与运行校验均保留。独立工程审阅人另跑 3 文件 29 项通过。
- OBSERVE-02 已修复。`src/client/panel/run-trace.tsx:28–31,60–95` 只存起始位置和上次有效定位。独立 Chromium 从 1116 连查至 1110 一次返回。越界 1121 无旧详情，可复位至 1116。切换交接去向后保留第 2 次命中，回车进入第 3 次，返回保留分类和关键词。
- OBSERVE-03 已修复。`activity-explorer.tsx:63–64` 通过 `app.tsx:217–223` 打开 `task-detail-screen.tsx:195,573`。当前运行 r2，事件 E986 打开历史 r1 的 nr986。退出恢复原筛选和焦点。每页 7 条，1,013 条末页第 145 页余 5 条。320 像素下内嵌日志区 230 像素、步骤区 258 像素，无横向溢出。独立浏览器 48 次请求均为读取。
- OBSERVE-04 为本轮新增 P2。`src/service/rework-execution.ts:73` 与 `rework-runtime.ts:59–60` 写入输入快照后，`src/executor/run-node.ts:404–409,429,439` 仍可能在调用前取消。独立内存账本仅生成快照即可复现「已接收此版本」。应改为「已绑定此版本」，避免暗示执行者实际读过。

自测已通过入口清退、架构、类型、构建和 14 个文件的 109 项相关测试。两种主题、四种宽度下，连续跳转与同页返回均保留焦点。使用隔离数据和模拟响应，未执行生产安装及付费调用。本阶段不改变任何调度、授权、审批、返工写入或恢复机制。

**结论为有条件通过。** OBSERVE-01 至 03 均复测通过。无 P0/P1，另行复核 OBSERVE-04 文案。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "OBSERVE",
  "audit_round": 2,
  "candidate_commit": "a928cf2f0d95fd58b77ccc59abf189b3fa952625",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 6,
  "must_pass_passed": 6,
  "must_pass_ids": [
    "CENTER",
    "SCOPE",
    "LINKS",
    "EVENTS",
    "UI",
    "RECOVERY"
  ],
  "failed_items": [],
  "notes": "三项已关闭，输入证据措辞继续跟踪。"
}
```
<!-- audit-verdict:end -->
