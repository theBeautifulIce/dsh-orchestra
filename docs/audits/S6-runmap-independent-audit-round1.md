# 完整依赖全图独立审计 · 第 1 轮

门：RUNMAP
候选提交：d2b523a610e6b49eadb64acf7d212fdc4ddbd101

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、范围

前轮 journey.md T01–T05，产品基准 859b57858d35961c350f7209ba05d76b9300025c，无遗留 P0/P1。main 的候选为上列提交，审计时本地 origin/main 指向基准。仅核定该提交的 10 个变更文件及读链。审计末尾已有后续未提交改动，不属于本轮。其余任务、主脑对话、审批策略、日志不纳入。按审计要求 §1–6，工程阻断与产品必验项分开。CodeGraph 已查 caller 路径，新增 RunMapButton 未命中，使用 codebase-memory 反向追到两条入口，覆盖显示元数据变化，含 src/client/api/resources.ts 第 40 行局部缺失，已直接读取候选版本相关源码。

## 二、已核实路径和边界

任务中心、流程监控、任务详情从 task-flow-overview.tsx:142–156 和 task-run-steps.tsx:120–127 进入同一 RunMapButton，不依赖团队。src/client/api/resources.ts:64–65 经 execution-reads.ts:35–36 或 local-task-reads.ts:21–32 沿用已有来源检查。src/service/queries/run-trace.ts:49–118、220–239 在同一只读事务中核对运行，按逻辑工作项选择当前尝试，固定依赖合并已正式批准的返工边，缺拓扑或端点时标局部。上限 8000 次节点记录、24000 边。未更改调度、授权、CAS、时钟、代次、终态、补偿或写入白名单。签名链核验继续使用 verifiedReceipts、transferFor，错误签名降为不可核验。仅有用户审批节点不会编造主脑经手。未重签整库历史门。

HISTORY 范围内，task-detail-screen.tsx:205、271、307 改用所选运行或固定版本，编排组件随运行重置，修正旧路径总查最新的问题。run-map.tsx:27、42–55 按任务与运行绑定，换来源取消旧响应，拒绝任务、运行或步数不符。run-map.spec.tsx 验证旧运行入口和异任务拒绝，trace-and-activity.spec.ts 验证 1120 项、局部边、签名失败。历史运行完整切换和真实桌面仍应补截图，不将组件测试外推。

## 三、四项产品差异（P2，均不涉及工程安全事故）

| 项目 | 复现、影响与整改 | 复验 |
|---|---|---|
| GRAPH | src/service/queries/task-flow.ts 递归含子运行，task-flow-overview.tsx:73–86 的大于 40 步子单链标为“见全图”，但第 144 行入口始终查询 task.current_run_id。run-trace.ts:61 只取该次运行。被折叠的子步骤不在根图。 | 以根运行加 41 步子运行复验，折叠提示需能直达相应子图；根图说明范围。切换与详情保持来源。 |
| NAVIGATION | run-map.tsx:104–107 每次重访累加，12→15→12 后上一步仍回 15，违反 03 §3 回环折回要求。u3、u4 注入的第 12 步是迁移说明，detail.png 同编号为译名统一。模拟接口不一致，不能作为详情连贯证据。 | 折回已有路径；统一普通 trace 与 full 数据。断言上传所选 ID、详情的步骤、角色、标题及 Escape 后的焦点，不能只在日志打印。 |
| TRANSFER | run-map.tsx:148–152、166–184、195–198，主脑经手目前只在图外文字与箭头展示。图内 SVG 只画依赖，底部用户和查看步骤详情共用同一回调。与最终原型 P 2050–2140 的可点决策交接线、当时依据和用户决定定位有差距。 | 仅在有已核验转交的节点绘制通向处理主体和用户的连线；查看用户实际判定或转交路径，审批办理仍走既有权限。无证据、只读、宿主或策略路径不得冒充主脑。 |
| VISUAL | selected.png 与 second-selected.png 的 36 步示例底部第 24 步标题被裁，run-map.tsx:86–87、145 的“适应画布”仍使用最低比例 .76。 | 桌面全览保证全部节点文字边界可见，长链保留局部视区与范围选择，验证 360 窄屏、缩放复位、展开依据后的视区。 |

## 四、证据和结论

核对 u3.cjs、u4.cjs，两轮日志均记录 14 次前后跳转后 Esc 一次关闭、焦点文本全图、1120 步渲染 19 项、错误任务拒绝。initial.png 有全图入口，selected.png 有 36 步、52 条依赖、最长 17 步，前置 05/06、去向 15/16。long.png 定位 987，mobile.png 360 宽选中 12、双列关系可见。ty5.cjs 顺序执行入口退役、结构和类型，ty5.log 显示前两项，未独立读取退出码。t5.log 为 13 文件 76 项通过。未启动真实 DSH，未进行真实业务审批，未观察真人首用。

结论：未通过。无新增工程 P0/P1。产品交付需按上列四项及验收脚本差异复核，收窄下一轮到对应修复，不扩大到未涉及的业务写链。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "RUNMAP",
  "audit_round": 1,
  "candidate_commit": "d2b523a610e6b49eadb64acf7d212fdc4ddbd101",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 4,
  "must_pass_total": 5,
  "must_pass_passed": 1,
  "must_pass_ids": [
    "GRAPH",
    "HISTORY",
    "NAVIGATION",
    "TRANSFER",
    "VISUAL"
  ],
  "failed_items": [
    "GRAPH",
    "NAVIGATION",
    "TRANSFER",
    "VISUAL"
  ],
  "notes": "产品全图入口、导航、真实转交连线、适应画布需复验；无新增工程 P0/P1。仅核实本轮提交。"
}
```
<!-- audit-verdict:end -->
