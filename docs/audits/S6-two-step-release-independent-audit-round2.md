# 两步派工 · 全链路验收独立审计第 2 轮

门：RELEASE
候选提交：85369b1506c1fd7afe1c4f95f5e6a1088e09dc25

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 范围与裁决

对 85369b15 复审 73f16a85 的 P1-01。原题已通过，两路都不会跳过上文仅计划、等待确认、指定角色或工作流、禁止联网和交付检查。无关天气闲聊仍可执行。独立复审查出了三项 P1 和一项 P2，本轮未通过，已中断全量，新候选需重验。

## 证据和修复方向

1. **P1-02**　src/service/assignment-guard.ts 第 18–19 行只核一半“不读写”限制。只返回 no_workspace_files 时，实际的执行合同和 nativeToolConstraint 仍允许 read。src/core/task-access.ts 第 7–22 行、src/executor/dsh-host.ts 第 524、684 行依赖两项约束。应按同一真实原话补全拒绝，不能新增授权。
2. **P1-03**　assignment-guard.ts 第 89–105 行保留旧式行首提及后，“仅限该角色”却失去强制含义，生成一个无绑定的默认节点。明确限制应独立生效，仍须保留 [原角色测试](../../tests/integration/fixed-role-native-flow.spec.ts)中只提及的旧行为。
3. **P1-04**　assignment-guard.ts 第 55–59 行和 src/core/workspace-file-directive.ts 第 36–41 行对首句示例豁免整段。示例数据后明确导出 PDF 或交付 first.md 的命令得到纯文字合同并启动。只可对示例动作本身消歧，后面的交付仍须核对。
4. **P2-01**　assignment-guard.ts 对“请生成一份审核报告”在审核者识别时误报。应与确认请求共用经消歧的动作说明。全量时另见 tests/integration/task-session-scenarios.spec.ts 的销售核算、协作、同库重开和当前来源 4 项回退，应原样保留测试并修正来源识别。

独立方对比两版提交的原件及 SQL，核验 606 条路径，用生产接单、交接、计划及启动逻辑在内存 SQLite 中复现，并检查到执行规格和工具权限。未实际读取文件。主审核对 207 条候选路径，624 项专项通过。真实隔离 Desktop 固定模型 12 条漏交提示的例子只启动了第 9、11 条正常指令，其余均安全停留。普通组 100 条均完成，80 条已有成果字节相同，20 个 PDF 可渲染。共同 80 条接收 P95 1072 毫秒。40 条纯文字仍各有一次交接和一次执行。

[本轮升级对照](S6-two-step-release-round2-ledgers.csv)记录原 297 行、69 行及在途中断库。混合资料的 556 行在升级、回退、重装后全部保留，10 个流程详情可打开。未核实的中断实例没有重派。日用资料、线上模型和真实外发未参与。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "RELEASE",
  "audit_round": 2,
  "candidate_commit": "85369b1506c1fd7afe1c4f95f5e6a1088e09dc25",
  "conclusion": "fail",
  "p0": 0,
  "p1": 3,
  "p2": 1,
  "must_pass_total": 12,
  "must_pass_passed": 8,
  "must_pass_ids": [
    "SOURCE",
    "ORDER",
    "APPROVAL",
    "DELIVERY",
    "TOOLS",
    "HISTORY",
    "RESUME",
    "UPGRADE",
    "ROLLBACK",
    "RETIREMENT",
    "REGRESSION",
    "TIMING"
  ],
  "failed_items": [
    "ORDER",
    "TOOLS",
    "DELIVERY",
    "REGRESSION"
  ],
  "notes": "首轮原题关闭。读写、角色、示例后交付三项 P1 及一项误挡，保留原测试继续复审。"
}
```
<!-- audit-verdict:end -->
