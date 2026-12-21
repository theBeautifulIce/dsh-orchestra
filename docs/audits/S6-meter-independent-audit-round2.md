# 任务用量视图 · 独立对照第 2 轮

门：METER
候选提交：ed04c388680e924cef36b3cf0fc078df39fcb64c

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 基准与上轮复验

前轮 meter-review.md，比较 79941eb93278297fd1bb54118bbdd6b85639137a 到本候选。本地 origin/main 为 31d146f4c3a4bf41999f68f6cb346df688c2d739，未联网。差异限 run-usage 客户端、样式、核心类型、查询和集成测试。复查结束时工作区 run-usage-styles.ts 已有候选之后变动，以下结论仅绑定 ed04c388。上轮无 P0、P1，三处 P2 功能复验如下。

- GRAPH。src/client/panel/run-usage.tsx:21、117–119、198–200、220–236 使用独立峰值、按行高亮，区分空值和零值，无执行行允许定位和查看原因。stat1440.png 的第 2、3 步及 uFix 点击第 14 步印证。
- GRAPH。run-usage.tsx:73–80 新增范围选择，保留页码。两种主题均能直接跳到第四组再回第一组。窄屏外观另列。
- DETAIL。run-usage.tsx:30–58 与 src/service/queries/run-usage.ts:30–40、73–95 将当前执行所在的七项窗口逐行展示，调用可按执行、压缩、辅助、含工具定义或结果筛选并保留原调用编号。后者只代表输入来源，不能认作独立工具账单。已验非法参数、工具空结果与执行分行。tools.png 可见第八次调用，工具结果按 76 字节约 19 Token 估算，与汇总分离。
- NAVIGATION。uFix.cjs、uFixc.cjs 及日志含三种宽度、耗时排序、换执行、工具筛选和翻页、Esc 回到原行、切角色与主脑。expanded.png 第 2 次选中执行显示 2,003 而下方第 2 次为 1,900。两套脚本 35–39 行只改选中序号，未改对应状态和计量。此为夹具矛盾，生产查询取同一数组。请下轮同步返回值，不能据该图宣称金额复算。

## 仅余视觉核对

VISUAL，P2。stat360.png 和 second-stat360.png 都显示范围框只剩箭头，「跳转」被拆成上下两行，下一页独占第三行。src/client/panel/run-usage-styles.ts:98–101 仍是五列，新增范围选择后实际为六个操作单元。页面总宽未溢出并不代表文字可读。范围和选择器放第一行，其余五个单元放第二行，核对双主题 360 宽、长页码和键盘导航。

## 证据边界

CodeGraph 指向 readRunUsage，codebase-memory 指向任务详情与流程详情，已对照候选源码并补看 resources.ts 第 40 行。沿旧认证读路径，按指定运行取核验执行与明细，仅过滤内部调用。无写入、审批、执行、签收、恢复或预算行为变动。tu4.log 显示 7 文件 36 通过。tyu4.cjs 按顺序检查准入、结构与 tsc，前两项日志可见，退出码依据实施方记录。审计者检查已有样张与脚本，未运行真实宿主。

结论：未通过。仅保留窄屏视觉体验复核。无工程 P0/P1，不扩大到主脑首页与其它导航。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "METER",
  "audit_round": 2,
  "candidate_commit": "ed04c388680e924cef36b3cf0fc078df39fcb64c",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "GRAPH",
    "DETAIL",
    "NAVIGATION",
    "VISUAL"
  ],
  "failed_items": [
    "VISUAL"
  ],
  "notes": "三处功能已补。窄屏范围不可辨识，要求复验布局；多次尝试夹具只证明交互。"
}
```
<!-- audit-verdict:end -->
