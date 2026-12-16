# 两步派工 · 执行端能力独立审计第 1 轮

门：TOOLS
候选提交：5877f242fa270a049f6ebca3d90713f584c3a6fb

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 范围与结论

相对 bde057b，独立审计员沿角色发布、工作流解析、本机与配对执行、实际工具回执、签名成果、旧版本读取检查。首轮不通过，P0 为 0，P1、P2 各 1。阻断项未关闭前停止本候选的全量回归和放行。即使 125 项专项及 100 次固定交办通过，短报告也覆盖不到本缺陷。

- **P1-01**　src/executor/export-read-proof.ts 第 23–29 行只查行数。真实宿主 dsh-tool-fs 0.3.0-rc.2 的 src/read-render.ts 第 69–93、123–145 行会把长行改为片段加截断标记，仍是原行数。src/service/local-text-export.ts 第 25–29 行按预览算摘要，src/service/dsh-rework.ts 的产物登记链可能接受残缺文档。独立审计由宿主读取实现复现默认 2,000 字和自定 80 字两种上限。实施者用隔离 Desktop 读取 12,004 字单行，实际返回 2,034 字。用原回执重放候选导出函数，错误生成 9,865 字节。未观察到该长行在桌面端完成签名，证据止于导出函数。下一轮要识别宿主标记和明确的截断字段，原长恰好等于阈值时继续支持。
- **P2-01**　src/core/task-access.ts 第 17–21 行对缺乏离线证明的原生 read 保持拒绝。内置离线排版不代表前一步读取已获离线许可。明确记录这一边界，保持权限门。

本轮执行了退役、结构、类型、构建、打包、Windows 隔离程序与两个版本切换。隔离 Desktop 使用固定模型，40 次 read 原件匹配，80 份旧交付逐字节不变，20 份新 PDF 可独立渲染。全量回归在确认阻断后中止，未作通过裁决。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "TOOLS",
  "audit_round": 1,
  "candidate_commit": "5877f242fa270a049f6ebca3d90713f584c3a6fb",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 1,
  "must_pass_total": 9,
  "must_pass_passed": 7,
  "must_pass_ids": [
    "DEFAULT",
    "ROLE",
    "COMMAND",
    "PEER",
    "PROGRAM",
    "SCOPE",
    "RECEIPT",
    "ARTIFACT",
    "HISTORY"
  ],
  "failed_items": [
    "RECEIPT",
    "ARTIFACT"
  ],
  "notes": "P1-01 预览可能被当成完整原件。P2-01 需明确无离线读取授权时的行为。"
}
```
<!-- audit-verdict:end -->
