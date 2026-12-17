# 团队分工与材料 · 第 1 轮独立审计

门：ASSIGN
候选提交：b85cbdf799cefd0c6965fb3ed99ad2f4ad17fa76

本轮从 `f5b67f875004381ca03d6f9d527ae8d256032d78` 核对 19 个候选文件。OBSERVE 未留下阻断项。该记录用于本次优化的独立验收，未签历史发布门。

## 复现与依据

1. ASSIGN-01，P1。先放材料再指定独立端，`src/service/plan-assignment.ts:95–99` 拒绝。先指定独立端再补材料，`src/service/task-planning.ts:203,689,801–803` 将其列为接收方，授权和确认成功。工程审阅人在隔离账本取得租约、推进步骤后，通过 `callDshRework(read_material)` 读到合成正文。转交路径见 `src/service/fixed-role-peers.ts:108` 和 `src/executor/fixed-role-peer.ts:110`。补材料和启动应复用端点限制。
2. ASSIGN-02，P1。先以团队 v1 指定 calc，再移除团队，直接确认受阻。仅将材料从 calc、finish 收窄为 calc，`plan-assignment.ts:127–129,156` 清除了团队版本，原团队标签未变，复核却能启动。原团队失效时，`src/client/panel/plan-assignment.tsx:102` 也将候选切到项目角色库。需保留关联步骤。更换或解除团队须逐项重选并显示差异。
3. ASSIGN-03，P2。旧版计划进入 `task-plan-form.tsx:300,348,354,378` 后，提示选择团队，页面无对应按钮。真实出口为「调整目标并重新规划」。
4. ASSIGN-04，P2。任务目标和要求在收起后仍在。通过 `dsh-task-center.tsx:235–246` 返回主脑或切换来源，未保存输入直接清空。需要离开提示，同时保持不同来源内容隔离。

## 证据与边界

自测 12 文件 204 项、类型和构建通过，未覆盖上述两条复合授权顺序。独立工程审阅人复跑 38 项并补充双序、团队移除、重跑与回执场景。独立操作审阅人以实际任务中心和模拟服务检查 320、360、1280 像素，跨页选择、保存丢回执重试和单独启动通过。原操作身份、跨来源、旧版本只读、重放和同意后启动均列入复验。未接日常 DSH、独立设备或付费模型。

结论为未通过。需修复两项 P1 后复审。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "ASSIGN",
  "audit_round": 1,
  "candidate_commit": "b85cbdf799cefd0c6965fb3ed99ad2f4ad17fa76",
  "conclusion": "fail",
  "p0": 0,
  "p1": 2,
  "p2": 2,
  "must_pass_total": 7,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "ROUTE",
    "SCOPE",
    "TEAM",
    "MATERIALS",
    "REPLAY",
    "LAUNCH",
    "UI"
  ],
  "failed_items": [
    "TEAM",
    "MATERIALS"
  ],
  "notes": "用户只调整材料时应保留团队且不改变允许的执行端。"
}
```
<!-- audit-verdict:end -->
