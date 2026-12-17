# 执行步骤与事件日志 · 第 1 轮独立审计

基线 main `888f7aab86ce8aeeae30a9927a0a67d3cf175a6f`，候选 `a9cebd55c7b05a8607f6bec778005aaa80192db6`。上阶段 [用量第 2 轮](S6-run-usage-independent-audit-round2.md) 无 P0/P1。本轮仅检查观察路径，不批准任何执行、授权或派发变更。

## 依据

- 自测检查账本来源、运行绑定、流程版本、交付件元数据、消费者、重试、控制节点及未记录状态。1,120 步、1,013 条事件、跨来源、哈希不符、迟到响应与连续跳转。10 个文件共 53 项通过，入口清退、结构检查、类型检查和构建通过。在两套主题、320 至 1280 像素的四种宽度执行检索、返回与聚焦。此时用例直接调用本地读取函数或模拟界面响应，漏测全局读取层。
- 工程独立审阅人在源码中指出首项后会话中断。实现方使用隔离 Cordis Connection 在未修复的候选上复现了 403，见新增回归 `tests/integration/local-task-center-host.spec.ts` 的 cold global route。本轮工程审阅不完整，下一轮必须复核全部路径。
- 另一位独立审阅人实点 Chromium 的任务与日志入口，1,013 条日志，E987 回原筛选和焦点，历史运行 r1 与当前 r2 隔离。320 像素无横向溢出。发现两项 P2。

| 编号 | 级别 | 位置、条件与影响 | 处理 |
| --- | --- | --- | --- |
| OBSERVE-01 | P1 | `src/service/local-task-reads.ts:18,31` 漏登记。中心 `local-task-center-read.ts:227,243` 在请求进入查询函数前返回 403。用户从全局任务中心无法使用步骤追溯 | 阻断，补登记并复验两类账本 |
| OBSERVE-02 | P2 | `src/client/panel/run-trace.tsx:49–80` 第 1116 步连续查至 1110，返回只到 1111。切交接分类后丢查询序号，越界后丢原位置 | 记住首次来源、查询命中和失败前位置 |
| OBSERVE-03 | P2 | `activity-explorer.tsx:9,60` 事件 E986 打开了正确运行，却停在 987，需再次搜索 | 有执行编号时带入精确步骤 |

**结论为未通过。** 原查询未写入账本，未触碰日常 DSH 和付费模型。保留原阻断证据，修复后重新独立审计。


<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "OBSERVE",
  "audit_round": 1,
  "candidate_commit": "a9cebd55c7b05a8607f6bec778005aaa80192db6",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 2,
  "must_pass_total": 6,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "CENTER",
    "SCOPE",
    "LINKS",
    "EVENTS",
    "UI",
    "RECOVERY"
  ],
  "failed_items": [
    "CENTER",
    "RECOVERY"
  ],
  "notes": "OBSERVE-01 阻断，同轮修复两项定位体验问题。"
}
```
<!-- audit-verdict:end -->
