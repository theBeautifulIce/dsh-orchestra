# 已批准的步骤模型与受控协作 · 第 2 轮独立审计

门：FLEX
候选提交：081df38fd20c008dd9d2d5e2b4c020896670275d

上一轮 `7d0e90b6` 的三项 P1 和三项 P2 均按原路径复验。独立工程比对两套索引、18 个修改文件及 8 条直接关联路径，12 组隔离探测。独立交互复查 32 个文件、真实浏览器和模拟响应。

1. FLEX-01。会话来源、没有创建执行、唯一恢复机会、签名闭合和已批准计划都成立时，`chat-model-recovery.ts` 同事务续记新代次。分别选择备选、改回默认和未手动选择时均只重排一次，实际执行各自的已选模型。
2. FLEX-02。派发、`commands/task-restart.ts` 预览和提交均核对固定默认与备选。只剩其他供应商时不能重跑，普通派发零宿主调用。新运行不继承旧选择。
3. FLEX-03。`executor/run-node.ts` 固定模型保留供应商和模型标识并要求实际请求回执，静态与动态目录错误供应商、漏报均被拒绝，正确回执可以完成。
4. FLEX-04 至 06。切团队后第 7 步选择仍在，取消再进无残留。360 像素第 27 步模型区在纵向 497–605 像素，进入后已聚焦。确认丢回执只写一次，刷新清除本条已解决警告，其他记录无权清除。旧响应恢复不抢焦点。
5. 19 文件 203 项、编译和构建通过。三类失败的测试已单组复跑，后续全仓复查。双包测试首次将新包放在演练目录外，原校验拒绝。复制同 SHA-256 文件到仓库临时演练目录后，独立安装、旧库回退等 8 项通过。隔离 DSH 0.2.2-rc.5，回环模型的原生模型路由、协作通过。没有调用付费模型或写日用目录。

## 新增问题

- FLEX-07 · P1。`service/model-choice.ts:63–68,119–124` 复用了仅限首次选择的判断，拒绝带原尝试编号的合法后继。两组带签名原件的执行均已完成，按当前哈希发起返工，取得第 2 次租约后错误阻塞，宿主零调用。需分离手动选择与按批准范围执行。普通重试、迟报替换及已失效的旧执行也在复验范围。
- FLEX-08 · P2。隔离宿主两次在 B1 已被返工替代且 A2 排队时返回超时。签名链上有 `rework.input_invalidated`，节点为 superseded。检查 `ordinary-supervision.ts` 和 `agent-lifecycle.ts` 到迟报与关闭的错误分类。保持真正超时、取消、失去租约处理。

本轮不通过。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "FLEX",
  "audit_round": 2,
  "candidate_commit": "081df38fd20c008dd9d2d5e2b4c020896670275d",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 1,
  "must_pass_total": 10,
  "must_pass_passed": 8,
  "must_pass_ids": [
    "SOURCE",
    "PLANS",
    "RECOVERY",
    "ROUTING",
    "RECEIPT",
    "COORDINATION",
    "PREVIEW",
    "FOCUS",
    "FEEDBACK",
    "REGRESSION"
  ],
  "failed_items": [
    "RECOVERY",
    "REGRESSION"
  ],
  "notes": "重排原问题已修，新增合法后继误拦和旧执行错误标签。"
}
```
<!-- audit-verdict:end -->
