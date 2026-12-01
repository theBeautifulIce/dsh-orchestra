# Orchestra 展示优化验证记录

## 范围与版本

- 基线及本轮开始时的远端主线：`8a24413fe4eab031bc7b8eccbe154f09b9b336bd`。
- 最终生产代码候选：`1ca452333ca95d07a460204fe399d12c9c4b6dd1`。
- 本地执行验证时的候选：`0106e2c9a0ecd5c6dff5a38efab67073502a1982`。通过已连接的 GitHub 通道同步后，提交元数据改变；两者完整 Git tree 均为 `879b11479fec130f5a29ff963fa5c4a1b143751e`，`git diff --exit-code` 无差异。测试和截图对应这份完全相同的内容，没有宣称为元数据重绑定重复执行测试。
- 变更范围：全局任务中心、面板导航、流程详情、审批卡片、记忆分区及服务状态行；11 个生产文件、1 个既有客户端测试和1份展示规范。
- 最终修订仅移除选中菜单的左侧彩条，遵循既有无菜单彩条规格。
- 无后端、迁移、依赖版本、任务准入、业务状态机或命令契约变更。

## 最终候选验证

| 检查 | 实际结果 | 原始记录 |
| --- | --- | --- |
| `pnpm typecheck` | 通过；包含显式任务准入退役检查 | [类型检查](ui-presentation-evidence/final-typecheck.txt) |
| `pnpm vitest run tests/client` | 53 文件通过、1 文件跳过；347 项通过、1 项跳过 | [客户端回归](ui-presentation-evidence/final-client-tests.txt) |
| `pnpm build` | 通过；服务端及宿主客户端均成功构建 | [生产构建](ui-presentation-evidence/final-build.txt) |
| `git diff --check` | 通过 | 冻结候选前后核对 |

跳过项为缺少 `G5_MEMORY_PANEL_CONTEXT` 的真实记忆验收上下文；不计入通过项。

## 全量检查与基线对照

首轮变更树执行 `pnpm check`，类型检查通过，全量 Vitest 为 **2578 通过、7 失败、12 跳过**。由于测试退出码为1，该命令没有进入构建阶段；之后单独执行并通过生产构建。最终候选没有宣称全量 `pnpm check` 通过。

随后补齐当前 `main` 历史，并在候选和未修改的基线分别运行同样的5个失败文件。两处均为 **60 通过、6 失败**。基线使用独立本地克隆，固定于上述基线提交；跟踪文件无修改，依赖与候选相同。关联的11个测试、夹具和生产文件在候选与基线中内容相同。

| 原失败 | 对照结果 | 分类 |
| --- | --- | --- |
| `gate-g5.spec.ts` 1 项 | 补齐历史后，两处均25/25通过 | 初始浅克隆缺少 `6d4ca1a` |
| `g5-history.spec.ts` 3 项 | 两处均缺少 `8abbf0f0bc14c0a9e006625528d38e7288ccefba` | 原签门历史对象缺失；当前仓库已非浅克隆 |
| `task-supervisor.spec.ts` 1 项 | 两处均为实际87、固定期望83 | 基线夹具中陈旧的迁移条数断言 |
| `lifecycle-audit-hardening.spec.ts` 1 项 | permission 用例只推进8000ms假时钟，而生产时限为30000ms | 基线测试与生产常量不一致，不能归为单纯机器慢 |
| `fault-s6.spec.ts` 1 项 | 组合执行超过默认5000ms；保持原配置单项重跑通过，4927ms | 六个子进程的总耗时接近预算，存在负载敏感性 |

日志记录：[全量检查](ui-presentation-evidence/full-check.txt)、[候选重跑](ui-presentation-evidence/candidate-baseline-comparison.txt)、[未修改基线重跑](ui-presentation-evidence/unchanged-baseline-comparison.txt)、[故障用例单项重跑](ui-presentation-evidence/fault-isolated.txt)。入库副本仅清理行末空白和文件尾空行，测试输出内容未改。未修改这些测试或后端实现来消除失败。

对照命令：

```bash
node_modules/.bin/vitest run \
  tests/unit/task-supervisor.spec.ts \
  tests/integration/fault-s6.spec.ts \
  tests/gate/gate-g5.spec.ts \
  tests/gate/g5-history.spec.ts \
  tests/unit/lifecycle-audit-hardening.spec.ts \
  --reporter=verbose

node_modules/.bin/vitest run tests/integration/fault-s6.spec.ts \
  --testNamePattern 'rejects missing arguments and S6 variants' \
  --reporter=verbose
```

## 浏览器布局检查

预览使用最终候选的实际 `PanelApp`、`DshTaskCenter` 和子组件。所有数据为明确标注的示例，所有非GET请求返回403，CSP禁止网络连接；未连接生产服务，也未执行审批、写记忆或其他业务操作。

| 场景 | 实际观察 |
| --- | --- |
| 1366px预览容器，全局任务中心 | 主内容 `clientWidth=scrollWidth=1134`；搜索、来源与流程布局正常 |
| 宽屏审批 | 依据可见一次，操作后果与按钮相邻；无横向溢出 |
| 宽屏记忆，展开全文与来源 | 主列内容与侧列状态清楚；无横向溢出 |
| 设置 | `/orc` 样本返回通过当前真实验证器，分区布局及状态正常 |
| 390px，全局任务展开详情 | 主内容375/375；详情317/317；步骤改为带字段标签的纵向布局 |
| 390px，长标题与长阻塞原因 | 原因完整自然换行；主内容375/375，详情317/317 |
| 390px，审批与记忆展开 | 两页均为343px单列；主内容375/375 |

以上页面均观察到 JavaScript 错误0、未匹配读取0、业务写入0。流程图在自己的滚动区域内横向移动，不要求把完整依赖图压缩至窄幅正文。

## 审查边界

本记录是实现方验证记录；独立审查另见 [S6 展示专项独立审计](../audits/S6-ui-presentation-independent-audit-round1.md)。

本轮未调用 Stitch 服务，没有安装新的设计运行时。Windows DSH Desktop 的真实宿主加载、完整会话链、实际授权与写入操作未执行。本轮不重签 G5/G6，不将示例预览或本地回归作为真实宿主发布验收。
