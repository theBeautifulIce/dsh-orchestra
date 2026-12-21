# 任务用量视图 · 独立对照第 1 轮

门：METER
候选提交：79941eb93278297fd1bb54118bbdd6b85639137a

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围和基准

只读复核首轮 journey.md 的 T09、T10。上一轮无工程 P0/P1。主线本地远端跟踪记录 31d146f4c3a4bf41999f68f6cb346df688c2d739，候选为本地 HEAD；未自行联网。差异限 src/client/panel/run-usage.tsx、run-usage-styles.ts，src/core/run-usage.ts，src/service/queries/run-usage.ts，tests/client/run-usage.spec.tsx 和 tests/integration/run-usage.spec.ts。复核时上述候选与关联源码逐项匹配。对照设计 12 第 53–57、78、94 行，含用户后续耗时并排要求。跨任务主脑首页不在本次范围。

CodeGraph 指向 TaskDetailScreen、FlowInlineDetailContent 两处，codebase-memory 同样追到这两个入边。索引标元数据变化，按候选原文补查，resources.ts:40 为其它业务读取。任务详情 192、流程详情 77 以选定运行挂载共用组件，经 resources.ts:66–67 和 execution-reads.ts:15、31–32 到 readRunUsage，一次读取事务按运行、节点、角色与已核验的执行记录汇总。attempt-metrics.ts:105–110 和 brain-journal.ts:24–92 仍用既有回执。usage-totals.ts:12–19 未对分组二次累加。无新增写入、状态迁移、权限、审批、预算、重启或外部动作。旧查询缺 size 时仍为 5，传入参数只收 4、8、12。前后端真实宿主未由独审者运行。

## 体验证据

- VISUAL 已看 stat1440.png、stat360.png、expanded.png。宽屏同见 36 个概览按钮、12 行双条，窄屏 4 行，标题、角色、数值和翻页可读，无明显遮挡或超宽。展开图能识别耗时最长第 14 步、3.1% 占比、执行状态、缓存、缺失及收起入口。该图没有真实调用行。
- NAVIGATION 已核 us3、us3c、us4 的脚本与完成输出。含 1440、840、360 三宽度、按耗时排序、单步展开 Esc 回原行、角色组点主脑、角色下钻跨宽度返回焦点。us4 对执行使用 available_calls 0，角色集合高亮为空，不能据此证明多次重试、工具、真实峰值和明细筛选。
- tyu2 脚本依次执行准入、结构及 tsc，日志含准入和 546 文件结构通过，退出码依据实施方记录。tu2.log 为 7 文件 36 通过。集成测试覆盖 1120 步、非法分组、缺失与真零、重试、断链及未授权来源。未把本地样例认定为日常实机。

## 产品差异

1. GRAPH，P2。run-usage.tsx:173–184 对未回传和真零均强制画 1px 正条。点击时只按序号定位。200–201 无尝试行禁用，且 styles:4、40–41 仅有当前页下划线与悬停、键盘焦点或已展开状态。鼠标点页内某峰值后难以辨认命中行。设计要求最高值独立标注，黄色目前仅指耗时。请区分空、零和正值，显示独立峰值和选中态，无记录行可定位并解释但不得制造执行详情。
2. GRAPH，P2。run-usage.tsx:49–65 已能输入页码跳转，缺设计范围选择。用户知道第 201 步时需先计算当前页大小。按实际序号或排序范围直达并保留键盘跳转。复验 1120 项末项、换宽度和角色组。
3. DETAIL，P2。run-usage.tsx:27–46 和 queries/run-usage.ts:70–79 以一个执行的上次／下次切换，未展示各执行分行索引。七项分页仅对单次执行调用生效。role-metrics.tsx:61–68 可展开用途及输入来源，但未见按操作、执行、调用及工具继续筛选。按设计补核中止加重试、跨页工具及返回估算、退回原角色与顺序，勿把工具估算再算入总量。已有模型调用明细保留。

## 判定

结论：未通过。仅指本次约定的产品对照。没有将体验差异升格为 P0/P1。工程可靠性本轮未发现阻断，建议补核上述指定范围后结束本阶段。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "METER",
  "audit_round": 1,
  "candidate_commit": "79941eb93278297fd1bb54118bbdd6b85639137a",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 3,
  "must_pass_total": 4,
  "must_pass_passed": 2,
  "must_pass_ids": [
    "GRAPH",
    "DETAIL",
    "NAVIGATION",
    "VISUAL"
  ],
  "failed_items": [
    "GRAPH",
    "DETAIL"
  ],
  "notes": "工程未见 P0/P1。产品核验仍缺峰值选择和完整明细路径。现有宽窄屏及已测返回链可用，未签实机。"
}
```
<!-- audit-verdict:end -->
