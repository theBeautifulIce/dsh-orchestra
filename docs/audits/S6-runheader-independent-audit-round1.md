# 任务首屏独立审计 · 第 1 轮

门：RUNHEADER
候选提交：f16faab3dd1f662aa6854db9795c01b5b9e95160

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、范围

journey.md 的 T06、T13，前轮工程 P0/P1 均为零。main 上候选与本地 origin/main 基准 07cf10291337bdf1ca3888dc9e670ce5b0c26bed 相比，7 个改动文件。按审计要求 §1–6 仅查标题、全图、便条、审批导航。CodeGraph 新符号未命中，用 codebase-memory 回查 RunHeading 的双入口，19 项覆盖核对后直接看候选源码。审计期间先核对候选，后续提交另验。

## 二、两处用户操作落差（P2）

| 项目 | 触发和影响 | 复核要求 |
|---|---|---|
| HEADER | src/client/dsh-task-center.tsx:91 与 src/client/panel/task-detail-screen.tsx:109 都走单任务读取。src/service/queries/tasks.ts:504–511 单任务只取摘要和可执行项，359–363 仅列表 flow 查询装入 task.flow。run-heading.tsx:17–18 唯一负责人来源为 task.flow；从普通详情打开，图上有执行角色，标题区不能照 overview.png 显示。 | 以真实单任务契约省略 flow，核校同源同任务同运行的实际人员、状态和跳转；切运行、失败和旧响应不复用上次负责人。 |
| NAVIGATION | flow-inline-detail.tsx:122“查看审批”把 decision_id 放在 action 内。src/client/dsh-task-center.tsx:320、340 未填目标顶层 decisionId。focusLocation:46 只读取顶层，app.tsx:131–138 按 initialLocation.kind 进入审批。结果是有权限的人点指定审批落到普通任务页。 | 同任务多笔待办点第二笔，实查目标审批 ID 和决定正文，覆盖全局列表与只读转办理，保留权限和来源复核。无权不可办理。 |

## 三、通过的局部与证据边界

- NOTE。personal-note.tsx:8–46 的文本只进入当前窗口内存映射。src/service/queries/return-digest.ts:14 的范围绑定操作人、来源、任务与运行，返回错误时无编辑框，个人与共享分开。personal-note.spec.tsx 验证同 ID 换源、错误归属、内容未作请求参数。hu2、hu2c 均验证切页保留、取消删除与确认移除。
- VISUAL。overview.png、header360.png、private.png 在所给数据状态下标题、动作、角色、统计及两个便条范围可辨；hu2 与 hu2c 从顶部全图到步骤标题，焦点为 task-step-head，日志显示 nr12 迁移说明。标题角色依赖上面指出的数据缺口。受控脚本没有覆盖审批目标。th2.log 为 16 文件 101 项，note.log 为 3 文件 12 项，tyh3 包括退役、结构、类型，实施方报告均退出 0。
- 此次客户端改动不新建运行、放行审批、写入账本或改变状态机、时钟、双代次、断链、补偿、终态及写边界。当前未见新增工程 P0/P1；两处落差有既有步骤与审批中心路径可查。未实启日常桌面、未签真实决定。

结论：未通过。首屏与指定审批的可见可办闭环证据仍有缺口，应复验上述两处。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "RUNHEADER",
  "audit_round": 1,
  "candidate_commit": "f16faab3dd1f662aa6854db9795c01b5b9e95160",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 2,
  "must_pass_total": 4,
  "must_pass_passed": 2,
  "must_pass_ids": [
    "HEADER",
    "NOTE",
    "NAVIGATION",
    "VISUAL"
  ],
  "failed_items": [
    "HEADER",
    "NAVIGATION"
  ],
  "notes": "受控脚本没有经过单任务真实数据契约和完整的审批落点。个人便条及对应样张通过局部核对。"
}
```
<!-- audit-verdict:end -->
