# Orchestra v0.2.12 发布独立审计 · 第 1 轮

门：REL212
候选提交：698a62d697d5123511048f6844026ed16d9973fa

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 范围

2026-12-16，发布维护。相对 `3dc012a6` 仅修改 package.json、README.md、README.en.md 中的版本号和下载链接。发布包与[第七轮独立复审](S6-two-step-release-independent-audit-round7.md)的候选包均为 118 个文件。清单、两份指南和两个构建入口各有版本号变化，替换旧版本号后五个文件逐字节相同。其余 113 个文件未变。与上个公开正式包相比，95 份迁移文件全部相同。

## 独立复审

独立方对照先前的交接、人员、流程人数、权限与恢复审查。复算两份指南、两个更新器源文件、三项附件校验清单的摘要。独立运行版本比较、包名和 URL 生成、依赖检查与安装清单检查。无未解决的 P0、P1、P2 或 P3。建议结束本次可靠性收敛审计。该记录不代替全项目历史门签署。

| 检查点 | 核验范围和结果 |
| --- | --- |
| HANDOFF | [交接](../../src/service/command-handoff.ts)和[派工](../../src/service/worker-assignment.ts)逻辑不变。普通任务由受信命令发起，执行端核实工具。交接模型不授予权限。受限任务仍须核对原话与上文。 |
| PLAN | [角色与范围](../../src/service/assignment-guard.ts)、[参与人数](../../src/core/task-requirements.ts)及[并行要求](../../src/service/task-requirement-checks.ts)保留前轮修复。带人数和人名、无引号、要求并行、询问名称与编号不可替换的测试继续适用。 |
| WORKER | 上一候选 318 份测试文件共 3,235 项通过，4 项按条件跳过，另补跑严格读取性能测试通过。本版重新执行包安装、升级、回退和更新入口 24 项，以及实包导出的固定角色、默认代理、缺工具和缺权限合成验收 5 项，均通过。 |
| GUARD | 版本、来源、许可、审批、执行者回执与重开恢复边界不变。版本识别允许从 0.2.11 升级，同版、降级和预发布均不作为新正式版。更新器校验拒绝缺声明、缺迁移、重复项和清单外文件。 |
| PACKAGE | [更新查询](../../src/service/plugin-releases.ts)和[版本比较](../../src/core/plugin-update.ts)与双语链接匹配。包入口、12 项客户端依赖及 MIT 许可未变。两个 ZIP 按 0.2.11 的 GitHub 附件摘要复核，原样沿用。 |

独立方检查 154 条路径并补读迁移文件。因本机命令钩子限制，独立方没有直接读取临时包、原始 package.json 或 Git 对象，也没有执行发布。实施者另行用 CodeGraph 和 codebase-memory 对照入口、调用方与更新器，按提交复查 129 份源码、配置和文档，补读索引解析不完整的 SQL。代码、包和宿主证据分别核对。

## 主审实测与限制

- 先运行退役入口、结构和类型检查，再构建与打包。两份指南各 9 处版本号均已更新。Node 更新器指定实际归档后通过 40 项，3 项限 POSIX 跳过。Python 双更新器 3 项通过。首次运行时两项离线安装用例检测到隔离 Desktop 仍在运行，按原规则拒绝，宿主正常退出后全组复跑通过。
- 在独立 Desktop 测试资料里，用宿主 CLI 安装公开 0.2.11，产生五条原始任务，再原地升级 0.2.12。前后安装目录分别与各自归档的 118 个文件逐字节一致。17 张表的原 299 行在升级及重开后逐一保留。承载真实任务的日常资料未参与。
- 测试环境有两次配置偏差。自行初始化的空目录未采用 Desktop 的依赖布局，旧版在规划时返回 FORBIDDEN，未用它证明升级成功。改用 Desktop 标准工作区配置后建立旧版对照。升级后的首次重复实验生成的两份输入计数与固定模型预期相差一项，均保留待核实状态且没有假成果。修正测试数据生成器后重开同一宿主，待办、表格、读报告、PDF 和清单五条新任务全部完成。原始记录保留，未更改产品代码、放宽权限或删除历史。
- 测试在 Windows 上使用真实 Desktop 与本机固定模型。纯文字保留交接和执行两次调用。未验证线上模型、不同操作系统上的本机程序适配或任意外部操作。具体测量、条件跳过与速度波动见[两步派工验收](S6-two-step-release-independent-audit-round7.md)。

## 发布附件

| 文件 | SHA-256 |
| --- | --- |
| `dsh-orchestra-0.2.12.tgz` | `372f337fb695d9a93a186e8c95f4610d796c982ee1f8a6f92a2a535bcc379c3b` |
| `dsh-orchestra-pair-updater-1.0.1.zip` | `d95d9494af4f59fffbd4bfaa3055422401048211cdb6d82d5aab75a75a00dc91` |
| `dsh-orchestra-updater-1.1.3.zip` | `4a0d508866d7d22f6ad79ada72f83984d1fd02412eaee675a8daaa86b7541925` |
| `SHA256SUMS.txt` | `d108b38e0f9fc7a5f5383696b43c9a86d9bcda9a1d1f71890c05658d03c427ef` |

本次发布维护复审通过。公开后另行复核 Latest、标签、四个下载件与插件更新器实际下载。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REL212",
  "audit_round": 1,
  "candidate_commit": "698a62d697d5123511048f6844026ed16d9973fa",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "HANDOFF",
    "PLAN",
    "WORKER",
    "GUARD",
    "PACKAGE"
  ],
  "failed_items": [],
  "notes": "版本维护独立复审及隔离升级验证通过。公开下载及 Latest 须在正式发布后复核。"
}
```
<!-- audit-verdict:end -->
