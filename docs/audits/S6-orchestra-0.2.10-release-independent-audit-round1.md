# Orchestra v0.2.10 发布独立审计

门：REL210
候选提交：5c366edc3fe7933a945c48a62f4ba343ba59f79d

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 基准与范围

上一版标签 v0.2.9 为 `469918a3`。发布前主线 `de069e05` 已完成[五轮维护](S6-refactor-R5-independent-audit-round1.md)、[版本修复](S6-receipt-version-independent-audit-round1.md)和[目录专项复审](S6-workflow-catalog-independent-audit-round3.md)，未结 P0、P1 均为 0。本次核对版本、安装指南、GitHub 附件、更新检测和旧库保留。没有新增执行入口、迁移或授权变更。

## 独立审计

| 项目 | 校验与结果 |
| --- | --- |
| VERSION | `package.json`、`README.md` 和 `README.en.md` 仅将版本号改为 0.2.10。对照已审主线的 118 个包文件，只有这三项和两份运行脚本有差异，还原版本字符串后均逐字节一致。 |
| ASSETS | 复算 12 份证据、四份发布附件及三条校验清单记录。单插件更新器 1.1.3、双插件更新器 1.0.1 与上一版归档一致。对应 ZIP 各有 16 和 19 个文件，与源码逐一相符。 |
| UPGRADE | 沿 `src/service/plugin-updates.ts`、`src/service/plugin-releases.ts` 和 `src/core/plugin-update.ts` 核实更新选择。以公开 v0.2.9 内置逻辑模拟 Latest，能识别更高版本并校验新包。拒绝错误摘要、草稿、预发布和重复同名包。两种离线验包均拒绝错误摘要。确认 95 项迁移和 118 个文件。 |
| CHECK | 复核入口退役、463 文件结构、类型、构建、46 项定向和 8 项实包及升级测试。独立核对隔离安装回执与启动、读取和访问拒绝记录。 |

## 实施者验收与边界

- 归档 `dsh-orchestra-0.2.10.tgz` 共 1,732,082 字节，SHA-256 为 `4459f5c48b84fe1adcb7dc4ef3db5d07cd6916c985b62687eebdffb7a7f5d1a8`。
- 从公开 v0.2.9 附件启动隔离 Desktop，在两个工作区各建一份草稿。使用配套 CLI 升级，118 个文件一致。安装前后配置、其他依赖声明和数据库摘要相同。重启时清单及运行版本均为 0.2.10。无活动会话时可访问原有两份草稿，详情 200，错误来源 404，只读入口写入 403。
- 使用打包界面、模拟模块加载器和只读测试桥连接隔离 Desktop 后台。1600×1000 与 1366×900 均可浏览两份草稿、运行记录、工作区和两类流程，无控制台错误或横向溢出。
- 既有节点状态与代次、审批、时钟恢复、断链隔离、证据、终态、补偿和运行权限沿用已审主线，发布差异未触及这些路径。完整回归沿用相同程序的主线证据，本次额外执行发布专项。未在日常配置中运行任务，双插件更新器仅验证验包。发布后另核对在线 Latest 与四份附件。

本次仅审查 G5 后维护版本，无新增工程门。P0、P1、P2、P3 均为 0。可靠性收敛阶段通过，可以进入下一阶段开发。建议结束本次收敛审计并发布正式版。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REL210",
  "audit_round": 1,
  "candidate_commit": "5c366edc3fe7933a945c48a62f4ba343ba59f79d",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "VERSION",
    "ASSETS",
    "UPGRADE",
    "CHECK"
  ],
  "failed_items": [],
  "notes": "独立验证版本、回归、校验清单和旧版升级路径。可发布 v0.2.10，发布后核对线上下载。"
}
```
<!-- audit-verdict:end -->

结论：通过
