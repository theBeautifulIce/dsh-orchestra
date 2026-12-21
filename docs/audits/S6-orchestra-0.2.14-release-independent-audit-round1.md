# v0.2.14 正式版发布候选独立审计 · 第 1 轮

门：REL214
候选提交：a7261f537397d898c688ccc813252cc0e0da4154

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 基准与范围

首次审计，无上轮遗留项。审计时本地 main 为候选，本地记录的 origin/main 为 bf0520e4e651220501f5d9360fdd1c7c942ebc6a。独立审计未访问远端。仅 package.json 和两份 README 发生变化，候选后无已跟踪文件改动。CodeGraph 核对更新器调用方，codebase-memory 提示文件元数据变化，已读取候选原文。

## 逐项复核

- **VERSION**。package.json 第 3 行与新旧实包分别对应 0.2.14、0.2.13。两份 README 第 19–31 行的标签、下载地址、可复制链接和摘要地址一致，均已去除旧版限制。第 44、49、143 行更新交办说明。
- **PACKAGE**。独立复算 tmp/release-0214-7g86cv 下 previous、assets 两套清单共六项，全部匹配。新包 1,977,882 字节，旧包摘要为 8dac0ec34b6b1bd5795853fa31f962b34aae3ff0e7660c5092b18abe96550cc1。两套更新工具归档保持逐字节一致。新包内 119 个文件逐一与隔离安装目录核对一致，双语指南与候选一致。
- **UPGRADE**。src/service/local-dsh-host.ts 第 128 行传入当前版本，src/service/plugin-updates.ts 重新核对最新版本及摘要，经 src/service/plugin-releases.ts 校验下载内容，再交给 src/service/desktop-installer.ts。上述更新逻辑与 v0.2.13 一致。独立用模拟发布元数据和真实新包字节执行解析与下载校验，旧版识别新版，同版跳过，草稿、预发布、重复资产及错误摘要均被拒绝。隔离安装日志记录先安装旧包、再变更一个包，新安装锁文件指向 0.2.14。
- **SCOPE**。原有来源、权限、审批、固定版本、证据、状态机、恢复及外部副作用规则未受本轮差异影响。tmp/orc-admit-hSL7DK/pub014.log 记录旧入口退役检查、结构检查、类型检查、构建和打包。focus014.log 记录 9 文件 73 项通过，package014.log 记录实包 6 项通过。isoOld014.log 和 isoNew014.log 为隔离安装记录。

| 文件 | SHA-256 |
| --- | --- |
| dsh-orchestra-0.2.14.tgz | 997a052766fb7bb281bfaf2e848eb22df78cb6fab9aec3e09e78f204f3c5d697 |
| dsh-orchestra-pair-updater-1.0.1.zip | d95d9494af4f59fffbd4bfaa3055422401048211cdb6d82d5aab75a75a00dc91 |
| dsh-orchestra-updater-1.1.3.zip | 4a0d508866d7d22f6ad79ada72f83984d1fd02412eaee675a8daaa86b7541925 |
| SHA256SUMS.txt | e51e49963c79a885df49b2938b78c756c4296af2898c3027ed2f59f0201f6ea6 |

## 问题与证据边界

本轮未发现新的 P0/P1 阻断问题，无新增 P2/P3。该部分当前实现符合预期，无需修改。上述证据覆盖本地发布候选及离线升级。审计时公开发布后的 GitHub Latest 元数据、远端下载内容与真实 Desktop 自动更新全流程尚未实测。

## 阶段性结论

结论：通过

发布候选四项满足退出条件。可靠性收敛阶段通过，可以进入下一阶段开发。建议结束本轮候选审计，按计划发布并复核公开资产及 Latest 元数据。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REL214",
  "audit_round": 1,
  "candidate_commit": "a7261f537397d898c688ccc813252cc0e0da4154",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 4,
  "must_pass_ids": [
    "VERSION",
    "PACKAGE",
    "UPGRADE",
    "SCOPE"
  ],
  "failed_items": [],
  "notes": "已核对双语文档、两套摘要、实包与隔离安装、模拟更新及拒绝路径。远端发布及真实 Desktop 自动更新另行验证。"
}
```
<!-- audit-verdict:end -->
