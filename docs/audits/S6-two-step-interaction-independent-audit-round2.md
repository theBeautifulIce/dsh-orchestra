# 两步派工 · 补充与审批独立审计第 2 轮

门：INTERACTION
候选提交：de0723aed9e7c84d5100a7adb7f01de5514a65df

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 审计与放行分开记录

相对 daecbb94，独立代码复审关闭三项 P1 和两项 P2。交办到补充、审批链未见新 P0 或 P1。全量回归的面板字号硬门未过，本轮整体验收未通过。新增 P2-03，继续收敛。

1. **P1-01**　src/service/chat-answer.ts 第 81–97 行、src/service/command-handoff.ts 第 135–159 行、src/core/task-requirements.ts 第 256–266 行分别核对原命令、采纳原文和补充。少引真实上一条仍拒绝，正确引用时三份原文均保留。
2. **P1-02**　src/core/command-handoff.ts 第 47–54、245–277 行在历史筛选之外保留回答。独立方重放 31,602 字节的两页，筛选为空、模型引用或省略回答均不丢失，16 条历史加原命令与补充共 18 份来源并存。
3. **P1-03**　src/service/command-handoff.ts 第 181–182 行、src/service/task-plan-quality.ts 第 143–162 行将补充原文纳入文件要求及启动前质量核验。准确引用和漏报两条路径在仅有正文、无 result.txt 读写凭据时均拒绝。
4. **P2-01、02**　src/service/chat-questions.ts 对有冲突的文件要求保留原范围澄清。src/service/task-planning.ts 第 454、651 行与 chat-planning-progress.ts 第 54–60 行使质量未过的计划在同一事务显示为待调整。未就绪、取消与可确认状态分别核对。
5. **P2-03**　tests/client/panel-visual.spec.tsx 硬门检查到 src/client/panel/planning-progress.tsx 新增固定字号。应改用统一字号，不增加例外。真实原生审批窗口首屏有多处重复说明，下一轮同时移除冗余，保留完整原文、风险、对象、授权层级和截止时限。

## 证据

独立方核验 64 份候选文件和 11 份隔离记录，重放八项来源反例和五表内存事务副本。实施者核对 152 条路径，两个图谱的元数据差异及缺口用源码补核。8 项定向和 19 个文件 179 项通过。全量首批 3,131 通过，1 失败，4 跳过。后续分批未启动。门禁、类型、构建与打包均通过。

隔离 Desktop 使用真实原生前端和面板。392 像素宽度可见问题卡，回车后一个回答、一份计划，无运行。重启后仍能回答，第三次启动再次提交返回 409。原生审批中拒绝后保留计划，运行数为零。100 条固定交办全数有结果，旧 80 份成果内容一致，20 份 PDF 经独立渲染。未触碰日用配置和资料。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "INTERACTION",
  "audit_round": 2,
  "candidate_commit": "de0723aed9e7c84d5100a7adb7f01de5514a65df",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 10,
  "must_pass_passed": 9,
  "must_pass_ids": [
    "QUESTION",
    "OWNER",
    "VERSION",
    "ATOMIC",
    "DISTINCT",
    "REVIEW",
    "DENIAL",
    "LATE",
    "RECOVERY",
    "PANEL"
  ],
  "failed_items": [
    "PANEL"
  ],
  "notes": "独立复审关闭 3 个 P1 及 2 个 P2，全量发现视觉门槛未过，不能放行。"
}
```
<!-- audit-verdict:end -->
