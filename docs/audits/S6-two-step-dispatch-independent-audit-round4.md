# 两步派工 · 派工与分工独立审计第 4 轮

门：DISPATCH
候选提交：2b7b35b9dd67661d523f749c67d73982fc9922ab

请按照《工程可靠性收敛审计规范》审查我本次提交。

第 4 轮不放行。独立评审按相同输入重放 51e73b9 和本候选。主审通过两套索引、补读和候选归档比对核实 84 份路径。前三轮原例已修复，新增三项直接差异。

- P1-01。src/service/assignment-guard.ts:90–100、command-handoff.ts:175–181。前文同时有“下一条”和“后续”的指令，第二次交办时把长期审批也漏掉。
- P1-02。assignment-guard.ts:10–11,72–76、task-planning.ts:249,568–570,913–914。普通说明题误拦修复误伤“请分配给角色「财务复核员」核对金额”“请在已有工作流「财务复核」中生成报告”及“请走工作流……”。
- P1-03。assignment-guard.ts:52–55,65–66、worker-assignment.ts:59、commands/run-acceptance.ts:177–189,219–237。生成成本.csv 或交付成果清单.md 的首字被当成连接词，错误名称反获准。
- 另记非本轮新增局限。“做成 PDF”覆盖不全，问算式时“确认”以及“之前的准备事项”可能保守要求核对。

入口、结构、类型、打包、42 条专项和隔离跨空间重启、中断恢复通过。真实宿主固定模型 100 条，80 条成功、20 条 PDF 未完成，首次接收 P95 1314 毫秒。另加 13 个测试，旧候选 9 失败、4 通过。因反例已确认，停止旧候选专属回归，不计入下一版成绩。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "DISPATCH",
  "audit_round": 4,
  "candidate_commit": "2b7b35b9dd67661d523f749c67d73982fc9922ab",
  "conclusion": "fail",
  "p0": 0,
  "p1": 3,
  "p2": 0,
  "must_pass_total": 8,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "SOURCE",
    "ROLE",
    "SINGLE",
    "TOOLS",
    "HISTORY",
    "GATES",
    "DELIVERY",
    "COMPAT"
  ],
  "failed_items": [
    "HISTORY",
    "ROLE",
    "DELIVERY"
  ],
  "notes": "长期要求、引用对象位置、交付名称需要修正。"
}
```
<!-- audit-verdict:end -->
