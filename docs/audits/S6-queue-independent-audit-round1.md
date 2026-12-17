# 固定负责人动态排队 · 第 1 轮独立审计

门：QUEUE
候选提交：4430bb203b9cc6631062f4d368f2b4db319fb4df

从 `527d65bf7df09d1f8af9cd1cad9d8153bd4ba09b` 检查当前候选。前轮 REPAIR 无遗留 P0 或 P1。双索引后核对候选原文。生产范围为既有 S6 有工作流的执行者步骤。保留既有负责人、角色版本、审批和每次尝试的授权，不引入未经签名的替补。通用回调、发布、工作流控制和人工名额语义保留。

`src/index.ts:619–632` 的直接和流程命令共用带尝试信息的调度接线。`execution-scheduler.ts` 在同来源内防重复，已获名额批次将本运行其余步骤顺延，未获名额不领取租约。`queries/run-queue.ts` 只读当前执行，进程信号缺失时不推断等待名额。通过原任务权限与 `run-trace` 共用入口。

独立工程 9 文件 341 项及 6 个隔离探测，OpenSSL 路径补入测试进程后固定角色全通过。实测暂停后零租约、相同尝试等待、跨来源及失败后释放。独立浏览器 35 次只读请求，320、360、768、1280，121 项 21 页、深链、错组、旧响应、队列清空。开发侧 18 文件 161 项、7 项来源池测试及类型构建通过。旧会话扩展回归原 404 项有 1 个手造完成步骤缺签名，补齐隔离夹具后原断言复跑通过。未连接真实模型或日常 DSH。

- QUEUE-01 · P2。`dispatcher.ts:197–211,227,380–381` 角色首次忙碌后，长分支活动期间另有空位，五次调度仍未重试。
- QUEUE-02 · P2。`src/index.ts:927–932` 过期或未来尝试进入通用队列，占满两个等待位，阻塞正确尝试。开闸后仍被拒，未执行。
- QUEUE-03 · P2。`task-run-steps.tsx:80,124` 当前组把 1 正在执行和 2 正在派发同时算作执行。
- QUEUE-04 · P2。`run-trace.tsx:67–82` 第二次主动选队列中的条目后返回首次选择，窄屏原条目不在可见范围。

独立审查未发现阻断级问题。为满足使用便利性目标，四项均在进入下一阶段前修复复验。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "QUEUE",
  "audit_round": 1,
  "candidate_commit": "4430bb203b9cc6631062f4d368f2b4db319fb4df",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 4,
  "must_pass_total": 8,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "AUTHORITY",
    "FAIR",
    "ATTEMPT",
    "CAPACITY",
    "RETRY",
    "RECEIPT",
    "RETURN",
    "COUNTS"
  ],
  "failed_items": [
    "RETRY",
    "ATTEMPT",
    "RETURN",
    "COUNTS"
  ],
  "notes": "无阻断级问题，先处理四项确定的 P2。"
}
```
<!-- audit-verdict:end -->
