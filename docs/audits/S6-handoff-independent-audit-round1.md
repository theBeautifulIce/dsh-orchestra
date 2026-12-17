# 版本交接与离开摘要 · 第 1 轮独立审计

门：HANDOFF
候选提交：3e4ba318512b9095f722fbf9631b3c5e8ecf4ff8

从 `04254173bf0915666cd6da6d7e84c5fb4bf26a6f` 审至 `3e4ba318512b9095f722fbf9631b3c5e8ecf4ff8`。项目双索引、候选源文件及原始设计对照。

1. `src/index.ts:242–247` 的现有 S6 服务提供签名密钥。`dsh-rework.ts:181–211`、`input-receipt.ts` 在原事务中重查运行、执行、代次、租约、撤销和返工围栏，以原件编号和哈希验证 UTF-8 正文。分段回执只记引用和范围，重复请求不重复计数，非标准偏移保守显示，512 条后不再追加。没有新会话继承、权限扩大或额外派发。
2. `queries/verified-receipts.ts` 抽取原计量校验，`queries/handoff.ts` 按执行、文件和代次核实本页范围。旧的绑定记录不能证明读取，校验失败不提供完整结论。`queries/run-trace.ts:166–178` 保持历史和当前版本分开。
3. `server.ts:953`、`execution-reads.ts`、`local-task-reads.ts` 沿用原访问检查。`queries/return-digest.ts` 仅查本次运行的 events，不合并其他运行、节点内部链或私有消息。已读位置绑定来源、用户、任务、运行和锚点。`panel/run-trace.tsx`、`return-digest.tsx` 按用户点击仅保存签名位置。存储不可写时提示并保留定位。

自测通过 14 文件 199 项、旧入口检查、结构、类型、构建。隔离 SQLite 覆盖 1120 步、1013 事件、重复与缺段、错签名、切换代次、过期、取消、暂停、未授权版本和跨主体书签。Chromium 实测 320、360、768、1280 像素两种主题，987 → 986 → 987，只有一处详情，无横向溢出。额外拒绝本地存储后仍可定位第 989 步。未连接日常宿主或计费模型，交接不能证明执行者采纳原件。

独立工程审计另跑 10 文件 71 项。独立 Chromium 核对 1120 步、历史与当前切换、两处账本、禁用存储与重试、标记失效、四档回执和窄屏。发现以下问题。

- HANDOFF-01 · P1。`input-receipt.ts:12–20,37` 校验执行但未复核已有签名。首段后追加错误签名，仍能取 8192 字且写入第二条回执，违反 `infra/db/ledger.ts:105–109`。须在正文读取、去重或写入前校验。
- HANDOFF-02 · P2。`rework-execution.ts:73–84` 单列返工清单，`queries/run-trace.ts:122–137` 只读普通输入。实际修改、保留件有两条回执仍显示 0 份。须沿本轮冻结的旧版对应关系单独显示。
- HANDOFF-03 · P2。`panel/run-trace.tsx:74–76,87–90,109–110` 从第 987 步输入第 2 页打开 27 步历史版本，查看当前执行失败后恢复，根来源丢失。

本轮未通过。仅复核三项及直接回归。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "HANDOFF",
  "audit_round": 1,
  "candidate_commit": "3e4ba318512b9095f722fbf9631b3c5e8ecf4ff8",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 2,
  "must_pass_total": 6,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "AUTH",
    "SIGNATURE",
    "VERSIONS",
    "BOOKMARK",
    "RESTORE",
    "METER"
  ],
  "failed_items": [
    "SIGNATURE",
    "VERSIONS",
    "RESTORE"
  ],
  "notes": "已有签名损坏仍可继续读取，需修复并独立复验。"
}
```
<!-- audit-verdict:end -->
