# 审批路径与本机跟进 · 第 1 轮独立审计

门：FLOW
候选提交：d5deb22d2cb62d714fc0c5cbca2d26a96643271b

## 范围与核验

从 37f047b8 起，独立工程和操作两路核对双索引与源码，沿签名逐次审核、返工清单、下游发放与阅读、任务关系、主脑返回追溯。开发侧 12 文件 114 项、类型检查与构建通过。独立侧 17 项和隔离账本探测，Chromium 实际面板、模拟端点，两主题抽查 320、360、1280 像素。DRAFT 同文件夹连续点击不再误报，离开仍有保护。

## 跨轮问题

- FLOW-01 · P2。用固定角色审核回调写入六笔真实签名。主脑转交批准后，宿主和无模型策略分别转交拒绝。`src/service/queries/brain-journal.ts:67,82` 只在计量集合取最近转交，`trace-review.ts:15–20` 和界面仍显示第一笔批准。另有宿主没有审批能力直接拒绝，不能断言用户亲自拒绝。授权实际未放行。
- FLOW-02 · P2。按 `tests/integration/rework-manifest.spec.ts:59–102` 验收三份，另登记晚到的同名文件。发放只授三份，全部签名读取后 `src/service/queries/run-trace.ts:124–127,204–206` 仍按全部四份核对，版本改变并永久缺一。隔离夹具模拟晚件，未证明日用工具会重复发布。
- FLOW-03 · P2。主脑点第 987 步交接，请求正确。360×832 像素下焦点停在页面主体，跟进区距视口顶约 2485 像素，1280 宽仍约 1391。`src/client/dsh-task-center.tsx:269–274` 和 `src/client/panel/run-trace.tsx:67–80` 未带首次落点。
- FLOW-04 · P2。相同来源两窗口，另一窗口停止后原窗口旧开启回执与新状态并存，主脑仍暂留旧链接。换版也会残留。`src/client/panel/trace-review.tsx:75–81,96,118–150`。
- FLOW-05 · P3。一名接收方已请求停止，`src/service/queries/trace-review.ts:38` 在进入终态前仍可新建本机跟进。并入本轮修复。

跟进仅存本机选择，未新增审批、派发、收费、工具权限或外部动作。未用日用 Desktop 或付费模型。无 P0、P1。

本轮不通过。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "FLOW",
  "audit_round": 1,
  "candidate_commit": "d5deb22d2cb62d714fc0c5cbca2d26a96643271b",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 4,
  "must_pass_total": 10,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "SOURCE",
    "SIGNATURE",
    "PROJECTION",
    "MANIFEST",
    "RECEIPTS",
    "STOP",
    "RESTORE",
    "SYNC",
    "PRIVACY",
    "REGRESSION"
  ],
  "failed_items": [
    "PROJECTION",
    "MANIFEST",
    "RESTORE",
    "SYNC",
    "STOP"
  ],
  "notes": "最新转交、实际清单、首次落点、跨窗口与停止状态需复验。"
}
```
<!-- audit-verdict:end -->
