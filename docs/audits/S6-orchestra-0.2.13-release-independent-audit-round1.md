# Orchestra v0.2.13 发布独立审计 · 第 1 轮

门：REL213
候选提交：dbb7f96770b0180feca87bcb44022ec260b83be1

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

2026-12-18，离线审查。核对时本地主线 main 为候选提交，本地 origin/main 记录为 0e26f5153c5a5964f6ceb3ec288c264ad0e8d39c。未联网核实远端。相对该基准仅改 package.json、README.md、README.en.md 的版本和下载链接，工作区对应文件及 src、tools 无后续变动。按审计要求.md，参照 docs/audits/S6-orchestra-0.2.12-release-independent-audit-round1.md 及操作、交接与发布复核记录。此前无遗留阻断项。

CodeGraph 和 codebase-memory 跟踪 parseRelease、newerRelease 的调用及更新安排。10 条路径有元数据变化，相关范围结果已查完。CodeGraph 六个代码文件哈希一致，文档、清单和 SQL 直接核对源码。已补看部分解析的 096_role_teams.sql。

## 二、独立复核

1. **版本与来源。** 已验收候选 170b3611493b15e74096abcc8c247b3fbad31844 与本次候选的 src 树均为 c72e57fb67cc996843fc1d6e6a94fde89abc6584。验收包 SHA-256 为 c198e27505767ddf880b9d5d9d8ca218f169f5c9c671f8b7eacb338bdfc3998e，区别于上一个公开发行包 372f337fb695d9a93a186e8c95f4610d796c982ee1f8a6f92a2a535bcc379c3b。前轮冷启动、正文误交拦截、并行合流、审批和证据检查均无生产改动。
2. **实包。** 在内存逐项读取新包与验收包，均为 119 个普通文件。114 项逐字节相同。README.md、README.en.md、package.json、lib/index.js 和 lib/client.js 仅有版本号替换，替换后全部逐字节相同。每份说明各 9 处为 0.2.13，包含发布页、实际包名、校验清单及本地示例。归档清单相对仓库仅省略开发环境的 packageManager，验收包亦如此。MIT、入口、依赖与配置保留。实际调用 tools/updater/package-contract.mjs 的 assertClientInject，12 项客户端注入按 workbench/v1 通过。
3. **升级数据。** 与 上一版存档 对照，旧公开包四项摘要匹配上版审计记录。上版 95 份迁移都与新包逐字节一致。唯一增加的 096_role_teams.sql 新建团队、历史版本、成员表和成员索引。新包 96 份迁移亦与 src/infra/sqlite/migrations 一致。两个 ZIP 与上版直接比较字节相同。新 SHA256SUMS.txt 恰好覆盖三份归档，均复算一致。
4. **更新链。** src/core/plugin-update.ts:23–31、src/client/panel/plugin-updates.tsx:23、61 和 src/service/plugin-updates.ts:93–123、161–165 保持正式新版、许可和取消检查，安排前复查版本与摘要，下载校验合格后才交给安装阶段。src/service/plugin-releases.ts:18–32、69–80 只接受正式标签、唯一匹配且已上传的指定包及固定地址。tools/updater/inspect-package.mjs:129–190、219–257 保留摘要、清单、文件类型和安装树核验。未更改原权限、配置、工作流版本、审批、状态迁移、账本或恢复路径。

## 三、阻断项

本轮未发现新的 P0/P1 阻断问题。

## 四、可延期项

未发现新增 P2/P3。

## 五、证据与边界

独立使用本地模拟响应调用真实新版比较、解析和下载校验函数。0.2.12 至 0.2.13 正确识别，实际归档 1,883,929 字节通过。拒绝同版、降级、预发布、草稿、重复包、无摘要、错误地址、未完成上传、错误摘要和截断数据。未发出网络请求。

实施方 pub-type、pub-build、pub-verify、pub-roles、pub-updater、pub-pair、pub-data 日志分别显示退役检查、结构、类型及构建通过，归档摘要相同，实包角色 5 项通过，更新器 40 项通过、3 项 POSIX 条件跳过，双更新器 3 项通过，数据核验 44 项通过。独立方未运行安装、发布、全量或真实桌面。上述结果不签署公开下载、标签、Latest 或真实宿主跨日验收。

实施方补充验证了从公开的 0.2.12 隔离升级。安装、模型路由兼容和插件更新共 25 项通过。此前的[操作与协作审计](S6-journeys-independent-audit-round1.md)记录了 64 项操作、隔夜恢复及八角色协作的验证边界。未在本轮重复签署历史阶段门。

| 文件 | SHA-256 |
| --- | --- |
| dsh-orchestra-0.2.13.tgz | 8dac0ec34b6b1bd5795853fa31f962b34aae3ff0e7660c5092b18abe96550cc1 |
| dsh-orchestra-pair-updater-1.0.1.zip | d95d9494af4f59fffbd4bfaa3055422401048211cdb6d82d5aab75a75a00dc91 |
| dsh-orchestra-updater-1.1.3.zip | 4a0d508866d7d22f6ad79ada72f83984d1fd02412eaee675a8daaa86b7541925 |
| SHA256SUMS.txt | 5445cf0ede388233774d70bd6d87d980097f30ef1ce18dc747b30af40f6d65ab |

## 六、阶段结论

通过。限 0.2.13 发布差异及本地资产。可靠性收敛阶段通过，可以进入下一阶段开发。

## 七、建议

结束本轮代码收敛审计。公开后复核标签指向、Latest、四项附件和更新入口实际下载。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "REL213",
  "audit_round": 1,
  "candidate_commit": "dbb7f96770b0180feca87bcb44022ec260b83be1",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 5,
  "must_pass_passed": 5,
  "must_pass_ids": [
    "VERSION",
    "PAYLOAD",
    "MIGRATION",
    "UPDATERS",
    "RELEASE"
  ],
  "failed_items": [],
  "notes": "独立离线核对版本维护及实包，未执行安装、联网或发布。公开链接须另行核实。"
}
```
<!-- audit-verdict:end -->
