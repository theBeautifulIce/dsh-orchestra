# 审批路径与本机跟进 · 第 2 轮独立审计

门：FLOW
候选提交：9ab1f8131c76490b01b535de8ce202831849224e

## 独立复验

保留 [首轮记录](S6-flow-independent-audit-round1.md)。工程侧核对双索引及 20 份文件，三份专项 24 项及 10 个隔离复演通过。操作侧独立核对 17 份差异原文并在 Chromium 实点。

| 项目 | 条件、结果与依据 |
|---|---|
| FLOW-01 | 固定角色回调写入六条签名，先批准再由宿主、无模型策略分别转交拒绝。最新来源分别为宿主、审核策略，均显示未获批准。主脑仍计 1 次、31 Token。错误密钥返回无法核验。`src/service/queries/brain-journal.ts` 按尝试、代次、会话、调用、工具、参数和策略配对，转交与收费分开。`queries/trace-review.ts` 仅展示可证明路径，固定审批保留流程来源。 |
| FLOW-02 | `src/service/rework-manifest.ts` 的 approvedOutputFiles 同时服务于 `rework-runtime.ts` 和 `queries/run-trace.ts`。三份获准，晚到同名件仍在历史。核实三份签名读取后 3/3，版本不变。文件名不符时拒发，不创建快照，不允许新增跟进。 |
| FLOW-03 | `src/client/dsh-task-center.tsx` 经 `flow-inline-detail.tsx`、`task-run-steps.tsx`、`run-trace.tsx` 传递一次定位，`trace-review.tsx` 核对当前记录。点击第 987 步后，360 宽纵向 355–643，1280 宽 369–532。320 宽失败重试、新版定位均通过，没有重复滚动。 |
| FLOW-04 | 同来源两窗口启停再开启，storage 事件清旧提示并使对应主脑检查失效。旧请求不能覆盖新状态。版本变更后提示重新核对。 |
| FLOW-05 | 用实际取消命令核对四种停止回执，全部禁新建、拒再读，即便已完整返回也先标待核实。 |

## 自查与边界

12 文件 114 项通过，旧入口清退、架构、类型与构建通过。两主题各 320、360、768、1280 的 24 幅图无横向溢出，实测首次焦点。仅同机同源同身份运行可查看本机标记，每运行一条。已有原件和直接接收方各至多八个。没有后台唤醒、另行审批或模型请求。完整返回不等于采纳。未验日用 Desktop 和付费模型。没有改动判权、执行和签名格式。

可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "FLOW",
  "audit_round": 2,
  "candidate_commit": "9ab1f8131c76490b01b535de8ce202831849224e",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 10,
  "must_pass_passed": 10,
  "must_pass_ids": [
    "SOURCE",
    "SIGNATURE",
    "PROJECTION",
    "MANIFEST",
    "RECEIPTS",
    "STOP",
    "RESTORE",
    "SYNC",
    "PRIVACY",
    "REGRESSION"
  ],
  "failed_items": [],
  "notes": "转交、封存清单、停止与双窗口、落点均通过。"
}
```
<!-- audit-verdict:end -->
