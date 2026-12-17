# 执行用量与耗时 · 独立审计第 1 轮

## 范围与基准

- 本地 main 候选 `4e907802659c47d13a16dd1c8a2c65ee19234967`。抓取并清理失效远端引用后 origin/main 为 `8b223b4239a34b72f52273c37465a5d699831e64`。仅核对两者之间的 19 个文件。上一阶段 [TEAM 第三轮](S6-team-management-independent-audit-round3.md) 无未结 P0、P1。本轮结论只对应上述候选。
- 对照需求、设计、流程规格、术语、ADR 0001–0003、测试约定和《审计要求》§2.1、4–6。两位未参与实现的独立审阅人分别覆盖可靠性和操作体验。CodeGraph 与 codebase-memory 均核对过，元数据变化的文件回读源码。

## 从入口到退出

- `src/index.ts` 和 `src/service/{server,execution-reads}.ts` 接入已认证查询。`local-dsh-protocol.ts` 只放行 GET，`local-task-center-read.ts` 按来源只读，`local-task-reads.ts`、`local-profile-http.ts` 校验运行、角色定位和明细节点。`queries/run-usage.ts` 使用单次快照和 `nodes.ts` 的固定角色解析。`queries/attempt-metrics.ts` 与角色详情共同验签，错误密钥、损坏回执和不可见来源被拒绝。没有新写操作、审批、派发、补偿、预算或恢复入口，计时不决定超时。回执载荷与链头参与验签，旧状态事件的墙钟只作展示。
- `src/client/panel/{flow-inline-detail,task-detail-screen}.tsx` 都经 `api/resources.ts` 进入 `run-usage.tsx`。任务顺序、Token 与耗时并列、换页、重试、角色、执行次数、模型调用和一次关闭经过复核。迟到的旧运行结果未串入下一次运行。
- 守卫、类型、构建、差异检查通过。13 个测试文件共 132 项通过。真实 SQLite 夹具涵盖 1120 步、零值、重复上报、旧编号重试、返工换号、时间重叠、错误权限与损坏链。另以 1120 步的密集回执在本机顺次读取六种排序，结果均为 738267 Token 和 560800 毫秒，单页响应 1295–1365 字节，单次 157–285 毫秒。仅为合成样本，未推断生产性能。
- 浏览器使用打包组件和合成数据，320、360、768、1280 像素两种主题均无统计区横向溢出。独立审阅另测 360 像素内嵌页、320 像素弹窗、角色第 2 页、步骤第 224 页、调用第 5 条、503、旧运行与 Esc。

## 问题清单

| 编号 | 等级 | 触发条件与结果 | 状态 |
|---|---|---|---|
| USAGE-01 | P2 | `attempt-metrics.ts:87` 把派发前取消或未选中的分支算作执行。`applyCancel`、`persistBranchSelection` 实测 80 Token / 1000 毫秒数值不变，次数由 1 变 2，误标部分 | 待按签名记录区分未执行与历史缺口 |
| USAGE-02 | P2 | `run-usage.tsx:115,128,135–137` 角色第 2 页进入明细再返回会到第 1 页，503 重试丢失角色和步骤 | 待保留来源、焦点与请求 |
| USAGE-03 | P2 | `run-usage.tsx:76–88,106,118–145` 延迟角色查询 650 毫秒，80 毫秒点击旧步骤被用作角色标识，可能查询不到 | 待冻结旧行 |
| USAGE-04 | P2 | 对照操作表 L23，调用次数排序未显示对应次数和比例 | 待同屏增加调用条 |

## 结论

有条件通过。无 P0/P1。四项均可恢复，未改变执行或授权，本阶段主动修复并复核后再继续。主脑单独用量、工具级估算扩展和实机验收不计入本轮。未触达日常桌面或付费模型，未签发历史阶段门。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "USAGE",
  "audit_round": 1,
  "candidate_commit": "4e907802659c47d13a16dd1c8a2c65ee19234967",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 4,
  "must_pass_total": 6,
  "must_pass_passed": 6,
  "must_pass_ids": [
    "SCOPE",
    "CHAIN",
    "RETRIES",
    "TIMING",
    "UI",
    "RECOVERY"
  ],
  "failed_items": [],
  "notes": "专项无阻断项，四项 P2 纳入下一轮复核。"
}
```
<!-- audit-verdict:end -->
