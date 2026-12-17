# 返工问题与复核 · 第 2 轮独立审计

门：REPAIR
候选提交：bcc58da38979df70e4dc03abee2cccc557ea034c

基线 `7318b3f4acce444fc5583860fc92505f9eb60cd7`，上轮 0 P0、1 P1、4 P2。按上轮清单与修复影响链复验，双索引后复核候选原文。只读审查与实际操作分别独立进行。

1. REPAIR-01 已关闭。`queries/verified-receipts.ts` 共用链头和非空校验，`rework-inspection.ts` 与 `rework-planning.ts` 在调用前和回写时查验。`rework-coordinator.ts` 核对请求、清单、授权、验收及重启恢复的原件和修订件。`rework-runtime.ts` 在替换和解除影响前复核，保留合法的未启动排队。独立模拟断链、整段丢失、仅缺头、连续恢复两轮，无重建、无放行。手造已完成步骤的夹具补入签名事件，另测生产代码在无历史时必须拒绝。
2. REPAIR-02 已关闭。`rework-budget.ts` 按任务及逻辑步骤汇总工作量，`rework-planning.ts` 在请求模型前拒绝无额度的请求。三轮验收后重开、切换同任务运行，再申请两次均被拒，模型零调用。
3. REPAIR-03 已关闭。`rework-observation.ts` 仅为有实测回执的无效调用附加签名用量，无审批或新任务。`queries/brain-journal.ts` 单独标注。独立回放检查失败再成功累计 1,824 Token，方案失败、成功并重放共 642 Token，仅有效方案关联一次批准。缺少宿主计量或无法核实历史时不能还原账单。
4. REPAIR-04、05 已关闭。`panel/rework-panel.tsx` 用选中修订件对应的冻结原件显示版本、影响和比对，A、B 的提交分别命中版本 3、4，最终 2/2。新增附件无原件。故障恢复重读历史与文件，不写入，仍错版时继续禁用。`panel/rework-register.tsx` 清除搜索保留未结或全部。轻微残留为清空搜索后取消切换时原筛选及意见保留，搜索输入已空。

开发侧类型、退役检查和构建通过，专项 16 文件 137 项。独立工程复验 9 文件 64 项、另 9 项隔离反例。真实 Chromium 组件模拟响应，两主题 320、360、768、1280，核对定位、只读影响、意见保护和单详情。未连接日常 DSH 或真实模型。没有新增生产入口、签名例外或新权限。

可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REPAIR",
  "audit_round": 2,
  "candidate_commit": "bcc58da38979df70e4dc03abee2cccc557ea034c",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 7,
  "must_pass_passed": 7,
  "must_pass_ids": [
    "OWNER",
    "SIGNATURE",
    "CAP",
    "REVIEW",
    "PAGING",
    "USAGE",
    "UI"
  ],
  "failed_items": [],
  "notes": "原件、预算、计量及故障恢复复验通过。"
}
```
<!-- audit-verdict:end -->
