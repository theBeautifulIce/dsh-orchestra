# 总览重点任务与交接 · 第 1 轮独立审计

门：OVERVIEW
候选提交：1d111c1a35d8dfc161cbb1d2c687c31bbccdfe8d

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

本轮以 984015e3073a4b2b80e12c0e8a336c936dd84438 为远端跟踪主线，候选 1d111c1a35d8dfc161cbb1d2c687c31bbccdfe8d。九个产品文件和一个测试文件。核验时无后续产品改动。上一轮 shell.md 的 B01 重点任务与交接、全图、主脑记录、历史回看，无已知 P0/P1。沿用用户习惯的默认入口，待办、签收、主脑中心另行复核。CodeGraph 未查到新增 FocusRun，codebase-memory 查到全局和来源两处调用，核对 20 个文件的覆盖，直接回读变动和 src/client/api/resources.ts:40。下文组件相对 src/client/panel/。

## 二、交付与反例

| 目标 | 上游到入口与实际操作 |
|---|---|
| HOME | local-task-projection.ts 在总览每栏取至多 4 条，local-task-index.ts:47–55 在授权来源根据当前运行合并流程。global-overview.tsx:28–31 从可读的待处理、运行中项目选首个有有效摘要的重点任务。来源入口 overview-screen.tsx:40–64 请求 flow，queries/tasks.ts:359–363 提供，旧来源数据不沿用，失败清快照。重点任务不重复列出，标题、阻塞原因、步骤数和操作同屏。 |
| HANDOFF | overview-focus.tsx:44–82 过滤同名子运行，依据 depends_on 仅展示后续依赖，不推断接手或验收事实。执行角色、用户审批、再次执行可见。overview-workbench.spec.tsx 新增子运行排除、后续步骤定位和未打开前不读用量的断言。全图按钮复用 run-map.tsx:18–52 校验任务和运行身份、总数，调用 local-task-reads.ts:32 的 run-trace，退出后回按钮或定位步骤。 |
| HISTORY | 首屏可点主脑记录，点击后读取既有用量并展开主脑依据和时间，run-usage.tsx:109 拒绝错任务或错运行。运行历史每页 5 项，校验归属，取消旧请求，异常提供重试。oh3 与 oh3c 点开历史行和角色后均可回到总览，历史栏与游标的保留仍有一项 P2。 |
| VISUAL | 对照 home、home-brain、home360、home360-actions 与 second- 对应八图，1440 能直接读出技术编辑和两名后续角色，用户审批单列；360 工具换行、下游缩排，状态和分工可辨，脚本有页面宽度断言。字体改为 tokens.ts 的 body 14、diagram 15，实际数值保持。 |

## 三、可靠性

P0、P1 均为零。没有变更业务写路径。查询绑定来源、任务和运行，读取历史不派发动作。没有改动执行状态机、代次、检查点、门证据、终态、断链、补偿或可写边界。此处不重新签署这些历史门。

## 四、非阻断问题

P2 一项。全局 dsh-task-center.tsx 在 readTarget 打开期间卸载 GlobalOverview，overview-focus.tsx:15、46 分别维护游标和展开状态。用户从更早页点开某次运行，回总览会收起历史、丢失原位置。建议仅按来源、任务、运行与权限一致的条件保存和恢复页、展开状态、焦点；变化时丢弃，不能重开失权内容。未见新增 P3。

## 五、验证边界

htu3 记录 8 个文件 74 项通过，ht3 入口退役与结构检查通过。oh3、oh3c 为受控数据无头浏览器，均记录 home ok；只点主脑记录、当前运行与角色返回，未直接走总览全图按钮至详情，也未从更早页回跳。run-map.spec.tsx 为单独组件测试。建议补这两条完整路径后关闭对应体验验收。未启动日常桌面。

## 六、结论

可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束本轮可靠性审计，单列补验记录返回和总览到全图。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "OVERVIEW",
  "audit_round": 1,
  "candidate_commit": "1d111c1a35d8dfc161cbb1d2c687c31bbccdfe8d",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "HOME",
    "HANDOFF",
    "HISTORY",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "仅总览增量，历史展开位置回跳为一项 P2。全图组件已测，总览全图直达需补浏览器贯穿测试。"
}
```
<!-- audit-verdict:end -->
