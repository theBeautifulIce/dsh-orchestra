# 流程入口与窄屏布局独立审计 · 第 1 轮

门：MAPENTRY
候选提交：2ef919c3df021cd57c2f4923ba406585b51958f9

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

上一阶段 graphreal-review.md 无 P0/P1，GR-01 为入口命名 P2。比较 ebb8c6e79d7afda0e4149295e2920ac3d2641e2d 至本地 main 候选 12 文件。远端跟踪引用读取时为 3b068f4541ea53b602d6956c59c5bb7a15c4e299，不作为本轮增量基准。CodeGraph 定位全局与单来源调用，codebase-memory 显示元数据变化，已回读候选源码并检索全部 RunMapButton 入口。

## 逐项验证

- ENTRY。GR-01 已修复并验证。src/client/panel/task-flow-overview.tsx:144–156、run-map.tsx:34 分离“展开详情”和“依赖全图”，多运行时区分根、子流程。任务标题、执行步骤、主脑、时间线、回执、概览沿用同一按钮。enR、enRc 实际点击展开无弹窗，收起再打开全图得到 15 步、35 条依赖。
- LAYOUT。task-workspace-styles.ts:119 将长图限制在内部滚动容器。两主题在 1440、320、1440 宽度下内容宽均 2288，容器宽 813、253、813，右边界 1373、279、1373。task-flow-overview.tsx:43–44 与 run-map-layout.ts:59–62 共用角色前缀去重，首节点角色出现一次，步骤及运行 ID 不变。
- RETURN。两主题验证第 11 步返工、交接第二页及 priorId 对应第 1 次历史执行。enR36 的 36 步样例前后跳转 14 次，一次 Escape 关闭且焦点回“依赖全图”，错任务拒绝。enR1120 核对第 987 步历史、重开筛选、区间及空匹配。源码保留来源、任务、运行及审批定位，未改授权、写入、哈希版本、派发、代次、恢复与补偿。
- VISUAL。实查 find-entry、find-phone、find-map、find-link320、find-revision 和 second- 共十图。两入口分开可见，320 宽能读到角色及交接分页，长标题在选中区完整显示。run-map-styles.ts:29、45 改用字号常量。历史投影回放特意令用量接口返回 503，图中重试提示不构成统计实测。

## 证据边界

suiteF 日志为 3395 通过、3 失败、15 跳过，运行期间有代码变更。逐项比对后，角色重复与字号规则分别由 run-map 和 panel-visual 专项复测覆盖，testEn2 八文件共 73 项通过。fault-s6 第 120 行原 5 秒超时，faultFresh 六项通过，该例 3350 毫秒。typeEn2 含退役、结构、类型检查，实施方报告退出 0。未将专项复测计作全量通过，冻结候选后的完整重跑及日常 DSH 验收仍待后续执行。无新增 P0/P1。

结论：通过。建议结束本轮收敛审计。可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "MAPENTRY",
  "audit_round": 1,
  "candidate_commit": "2ef919c3df021cd57c2f4923ba406585b51958f9",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "ENTRY",
    "LAYOUT",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [],
  "notes": "GR-01 已关闭。双主题入口及历史定位验证通过。三处初测失败已定向复测，未签全量或日常桌面。"
}
```
<!-- audit-verdict:end -->
