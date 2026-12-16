# 两步派工 · 接单与恢复独立审计第 3 轮

门：INTAKE
候选提交：cf81114d8e8b3275a0ff5b5fb1c9bbd3e86dd48e

请按照《工程可靠性收敛审计规范》审查我本次提交。

独立只读复核 88 条路径，81 份候选文件和 7 份依赖源码。已关闭前两轮问题，仍不放行。

- P1-04。src/service/engine-v2-cutover.ts:147–149 等待了切换锁和旧库锁，src/index.ts:982 的主库锁只有一次尝试。两把锁各自刷新，主库晚释放时启动停止。用 tests/integration/chat-native.spec.ts 的个人写者夹具，在实际 serveOrchestra 之前单独占用主库 650 毫秒，不用新指令重新触发。临时复现用例在 5 秒内未自动接手。修正后要证明未放松其余入口、旧代次保护与中止。
- 实测。本机回环固定回答，隔离 Windows DSH Desktop 在交接模型返回前终止临时进程，两次重启实验分别用构建产物和解包产物，均得到来源、登记、恢复各一条，无重复运行。要求补充统计时间时保持未派发。两个工作区的可复用流程完整。入口、结构、类型、构建和 14 项专项通过。这两次重启未覆盖两把锁错时释放。
- 主回归 3067 通过，4 个条件跳过，1 处安装包侧栏连接状态失败，单独重跑该文件 6 项通过。改为单独跑此文件和压力组，保留原超时和原断言，下一轮必须重跑全套。

阶段未通过。未触碰日用环境。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "INTAKE",
  "audit_round": 3,
  "candidate_commit": "cf81114d8e8b3275a0ff5b5fb1c9bbd3e86dd48e",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 0,
  "must_pass_total": 6,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "SOURCE",
    "RECEIPT",
    "RESTORE",
    "STOP",
    "BUDGET",
    "COMPAT"
  ],
  "failed_items": [
    "RESTORE",
    "COMPAT"
  ],
  "notes": "主库实际取锁尚缺有界重试。"
}
```
<!-- audit-verdict:end -->
