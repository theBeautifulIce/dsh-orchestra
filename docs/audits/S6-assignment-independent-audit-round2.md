# 团队分工与材料 · 第 2 轮独立复验

门：ASSIGN
候选提交：53e27d1bc5cf10573f7316f62324d85101cd5603

核对 [首轮候选](S6-assignment-independent-audit-round1.md) `b85cbdf799cefd0c6965fb3ed99ad2f4ad17fa76` 的增量和原业务链。首轮 2 条 P1、2 条 P2，未调整任务准入、材料时效、来源验证和审批规则。

## 工程独立复验

- ASSIGN-01 已关闭。见 `src/service/task-plan-roles.ts:29–49` 与 `src/service/task-planning.ts:203–205,691,801–806`。两个操作顺序都拒绝向独立端新增授权，混合申请整笔回滚。仅向本地 finish 授权时，calc 实际获得有效租约后调用 read_material 仍无权读取。
- ASSIGN-02 已关闭。见 `src/service/plan-assignment.ts:42–59,113–143,170–172`。仅缩小材料会保留原团队与步骤集合。团队移除后，直接确认、增减材料、调整无关步骤均不能解除绑定。重选原团队全部步骤后，预览明确提示解绑。重复应用与确认只有一次启动。
- 独立跑两文件 42 项，另补五个业务场景及四个跨版场景。用前一版生成的缺少负责步骤或独立端持有材料的草稿仍可查看，无法直接启动。既有运行可重放确认回执，派发按旧快照执行，删除团队后不接受新重跑。**已启动的老任务不会自动撤销旧材料授权**，验证了过期前可读、撤销后拒绝。

## 用户操作及视觉独立复验

- ASSIGN-03 已关闭。`src/client/panel/task-plan-form.tsx:140,326,380,403`。旧版计划不再展示无效提示或启动，320 像素下重规划可回填原目标和要求。
- ASSIGN-04 已关闭。`task-plan-form.tsx:163–173,301–309`、`dsh-task-center.tsx:209,235–247`。Esc 或继续编辑保留文本，显式放弃才离开。360 像素 A 到 B，取消留在 A，放弃后 B 和返回 A 都无原文。1280 像素下原团队步骤 1 和 7 跨页重选，缺一步禁止预览，可定位剩余步骤。见 `plan-assignment.tsx:39–42,166–167,175,205`。

## 自测与边界

入口清退、架构、类型检查、构建及 12 文件 208 项回归通过。Chromium 在 320、360、768、1280 四种宽度、两组外层样式下通过跨页、选人、预览、返回和焦点恢复，保留截图。第一次复测的模拟保存回执缺少真实接口必带的团队 ID，补齐模拟字段后重跑。仅在独立账本和模拟响应上校验，未连接日常 DSH、独立设备或付费模型，未签历史发布门。

补充问题 ASSIGN-05，P2。在 360 像素同页编辑「新发布包」及「保留脚注」时，打开另一份未启动计划会直接覆盖输入。见 `task-plan-form.tsx:215–222,310–312,339–341`，两个入口共用 resume。应在切换前复用离开确认。

结论为有条件通过。首轮四项已复验，继续关闭 ASSIGN-05。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "ASSIGN",
  "audit_round": 2,
  "candidate_commit": "53e27d1bc5cf10573f7316f62324d85101cd5603",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 7,
  "must_pass_passed": 7,
  "must_pass_ids": [
    "ROUTE",
    "SCOPE",
    "TEAM",
    "MATERIALS",
    "REPLAY",
    "LAUNCH",
    "UI"
  ],
  "failed_items": [],
  "notes": "两项 P1 和两项 P2 均关闭。同页改开草稿需确认。"
}
```
<!-- audit-verdict:end -->
