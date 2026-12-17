# 版本交接与离开摘要 · 第 2 轮独立复验

门：HANDOFF
候选提交：3fec7a754f88f20088413c34809afcc32923a691

[首轮](S6-handoff-independent-audit-round1.md) `3e4ba318512b9095f722fbf9631b3c5e8ecf4ff8` 之后只复核三项和直接回归。核对双索引与源码，覆盖提示元数据变化时读取提交原文。

- HANDOFF-01 已关闭。`dsh-rework.ts:183`、`input-receipt.ts:13–25` 在取正文前校验非空链、签名和链头。独立复测错误签名、缺链头、缺事件、丢失整链、截断尾部，四类读取共 20 次都被拒绝，未改计数或链头。旧链损坏时新尝试仍可独立读取。
- HANDOFF-02 已关闭。`queries/handoff.ts:53–82`、`queries/run-trace.ts:138–145` 单列返工修改与保留件，独立复测两轮后重开库，首轮完整 2 份，次轮完整 1 份、缺少回执 2 份。双向追溯一致，排除移除件并拒绝旧授权。不改派发依赖。
- HANDOFF-03 已关闭。`panel/run-trace.tsx:74–81,90–92,112–113` 单一恢复点保留最初来源。独立 Chromium 360、768 像素，1120 步从 987 的输入第 2 页转 27 历史，当前执行加载失败后恢复历史并返回原页，焦点在步骤标题，无弹窗。320、1280 像素修改与保留双向可读，缺普通快照仍保留返工证据。

先在原候选确认两条失败测试，再通过 14 文件 202 项、两套主题四档宽度、清退、结构、类型、构建。独立工程 5 文件 32 项和 7 项额外反例。使用隔离环境与合成数据，不代表真实宿主或长期浸泡。没有遗留阻断项。

**可靠性收敛阶段通过，可以进入下一阶段开发。**

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "HANDOFF",
  "audit_round": 2,
  "candidate_commit": "3fec7a754f88f20088413c34809afcc32923a691",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 6,
  "must_pass_passed": 6,
  "must_pass_ids": [
    "AUTH",
    "SIGNATURE",
    "VERSIONS",
    "BOOKMARK",
    "RESTORE",
    "METER"
  ],
  "failed_items": [],
  "notes": "三项全部关闭。"
}
```
<!-- audit-verdict:end -->
