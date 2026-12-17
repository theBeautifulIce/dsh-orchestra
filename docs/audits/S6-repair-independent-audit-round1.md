# 返工问题与复核 · 第 1 轮独立审计

门：REPAIR
候选提交：7318b3f4acce444fc5583860fc92505f9eb60cd7

从 `5fd06c9b678882bed6503b1ca9b95460315dde63` 至此候选。上轮 HANDOFF 无未结 P0 或 P1。核对双索引及原文。按当前操作人、来源、运行和具体执行查找问题，审批以既有版本、方案哈希及清单约束，复用原派发、复核和恢复入口。人类清单按六条分页，旧代理范围保持。耗用上限跨请求、跨运行按同任务同逻辑步骤归集。

工程侧独立回放 8 个文件 71 项及 8 个临时库探测。操作与视觉侧使用真实组件和模拟响应，覆盖 320、360、1280 像素，1,013 项、深链、换版、意见保护、逐份验收。开发侧 16 文件 132 项、类型检查及构建通过，仍有以下问题。

- REPAIR-01 · P1。已完成的目标同时缺少历史和链头时，`rework-observation.ts:21` 接受空链。经 `rework-inspection.ts:81–109` 或 `rework-planning.ts:193–195`、`rework-coordinator.ts:173,285` 和 `rework-runtime.ts:77–81` 可以重新记账并派发。需在调用前、事务内、审批、替换和恢复校验。未启动的排队执行允许空历史。
- REPAIR-02 · P2。`rework-planning.ts:172–179` 已用满 3 次仍调用模型，两次请求均在返回后拒绝。
- REPAIR-03 · P2。检查和方案仅记录有效意见，第一次无效、第二次成功共 1,824 Token，仅显示 912。
- REPAIR-04 · P2。`rework-panel.tsx:179–182,243,254,266–269` 验收 A 后选 B，提交与比较正确，详情原件及影响标记仍指向 A。
- REPAIR-05 · P2。同文件 153–166、276 行，读取历史失败后重载清单两次，详情没有重试入口。
- 便利性。`rework-register.tsx:89` 清除搜索时丢失未结筛选。

本轮未通过。仅复核上述问题及直接回归，未连接日常宿主或真实模型。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REPAIR",
  "audit_round": 1,
  "candidate_commit": "7318b3f4acce444fc5583860fc92505f9eb60cd7",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 4,
  "must_pass_total": 7,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "OWNER",
    "SIGNATURE",
    "CAP",
    "REVIEW",
    "PAGING",
    "USAGE",
    "UI"
  ],
  "failed_items": [
    "SIGNATURE",
    "CAP",
    "USAGE",
    "UI"
  ],
  "notes": "完成历史缺失可重建，须修复后复验。"
}
```
<!-- audit-verdict:end -->
