# 已批准的步骤模型与受控协作 · 第 3 轮独立审计

门：FLEX
候选提交：e4feeb2a1432d496f467f0fcb82d79af9c90d0ad

## 范围与证据

定向复验上一轮 FLEX-07、08。工程和操作审查分别回读 16 和 22 个相关文件，核对两套索引。独立串行 5 文件 165 项与 11 组临时探测通过。开发侧 26 文件 335 项和补充 6 文件 144 项有重合，不相加。退役检查、类型检查、构建通过。

- FLEX-07 已关闭。原始计划、来源及模型目录在派发前重新核对。`src/service/model-choice.ts:63–74,103–104,120–139` 分开判断首轮改选与后继派发。保留默认、选择备选两种情况，从已签名原件提出正式返工，后继均使用批准的默认模型完成。保留原尝试关联的第一轮也不可改选，旧确认不可沿用。目录漂移时不调用宿主，错误供应商、缺失实际使用回执均阻止完成。`src/client/panel/model-choice.tsx:84` 正确显示锁定。
- FLEX-08 已关闭。`src/executor/ordinary-supervision.ts:105–119` 的轮询和迟报在所有者、尝试和代次一致时识别替代。`task-node-status.ts:27–29,52–56` 分清「已由新尝试接替」和普通超时。取消、错误代次和失效所有者无法继续操作。
- `src/executor/dsh-model-session.ts:98–111` 与 `dsh-host.ts:1164,1264–1269` 对停止快照和正常报告去重，每次独立执行单列。隔离 DSH 0.2.2-rc.5，回环模型，普通返工 6 次、需确认的诊断 8 次、自动诊断 8 次。三份日志和 SQLite 由两路独立复核。共 22 个会话对应 22 条实际使用记录，被替代的 B1 都有记录并保留未结清提示。
- `scripts/dsh-rework-probe.mjs:202–242` 核对旧版及其他操作者被拒，原持有人按当前编号、哈希和清单逐件验完后，由 `rework-coordinator.ts:379–405` 同步签收，重复提交不会触发第二次签收。

## 边界

界面本轮未改，沿用上轮窄屏与两主题复核。未使用日常 Desktop 或付费模型。仅允许明确批准的候选及有权会话内的协作，缺少硬预算证明时不开启付费唤醒。全仓、最终双包和长链验收归后续阶段。未发现新增 P0、P1 或遗留必修项。

可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "FLEX",
  "audit_round": 3,
  "candidate_commit": "e4feeb2a1432d496f467f0fcb82d79af9c90d0ad",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 10,
  "must_pass_passed": 10,
  "must_pass_ids": [
    "SOURCE",
    "PLANS",
    "RECOVERY",
    "ROUTING",
    "RECEIPT",
    "COORDINATION",
    "PREVIEW",
    "FOCUS",
    "FEEDBACK",
    "REGRESSION"
  ],
  "failed_items": [],
  "notes": "返工后继、模型使用回执、替代判定和签收均通过。"
}
```
<!-- audit-verdict:end -->
