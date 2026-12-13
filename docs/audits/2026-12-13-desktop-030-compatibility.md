# Orchestra 0.2.7 桌面兼容性专项审计

2026-12-13，Windows x64。基线 `77c2cf33b7fc3d3285f624f4431586b91e859436`，候选 `e4074a322060a3267eea8943070323c261385be7`。本次为 G5 后的维护版本，沿用现有阶段门。安装包 `dsh-orchestra-0.2.7.tgz` 的 SHA-256 为 `3e88f014cb373b98d8ae53836290899a7c4f42c13cb02dbcf8cc72fceeb6a7cc`。

## 维护范围与自查

| 触发条件 | 原因、入口与处理 | 下游保护和反例 |
| --- | --- | --- |
| 0.3.0-rc.1 拒绝旧包，单改清单后面板仍返回 404 | 旧清单只覆盖 0.2.2。`package.json`、`pnpm-lock.yaml` 与 `src/service/local-dsh-host.ts:180–198` 一并核对。由 Desktop 的 installAnchor 解析本次控制器。接受 0.2.2 从 rc.5 起和 0.3.0 从 rc.1 起的候选版及对应正式版。仅实测表中两个版本。 | `cordis.patch.yml` 经 `src/index.ts` 进入桌面服务。`src/service/chat-native.ts` 保留所有者与新命令检查。核对上游 0.3.0-rc.1 的 `packages/api/session-controller/src/index.ts:297–305`。`tests/integration/chat-native.spec.ts` 覆盖未知版本、禁用、访客和重试。 |
| 已激活的服务缺少侧栏 | `src/client/index.tsx` 至 `src/client/dsh-sidebar.tsx:95–118,162–185`。新版不允许读取未注入的 root，用已注入的 slots 注册、去重和释放入口。 | `tests/client/dsh-local-panel.spec.tsx` 覆盖禁止读取 root、重复挂载、卸载后重连和显式适配。检查实际侧栏与任务页。 |
| 规划或调度只读旧工具列表 | `src/executor/dsh-execution-capabilities.ts:156–210`、`src/executor/dsh-task-requirements.ts`、`src/executor/dsh-host.ts:961–1046` 统一读取来源和执行会话各自的有效工具。优先调用 getAll(scope)，只有接口不存在时才调用 schemas(scope)。 | 空表、异常和撤权均不能恢复旧工具。来源相同定义、执行时权限、审批、取消和隔离策略仍独立生效。`src/index.ts:170–185` 至 `src/service/native-review-receipt.ts:40–82` 核对租约、尝试、代次、身份及节点签名后写入范围记录。`tests/integration/dsh-native-scope.spec.ts:263–282` 和 `tests/integration/dsh-execution-permissions.spec.ts:899–921` 覆盖拒绝路径、异常重读与撤权。 |
| 测试脚本未按当前留验协议提交 | `scripts/dsh-model-routing-probe.mjs` 区分表单准备、流程生成与计划请求，验收提交留验编号、预期修订号和产物摘要。 | 保留返工来源的产物编号、摘要、授权绑定、版本和入账人检查。缺少绑定时返回 FORBIDDEN，绑定测试操作者后拒绝返工，核对账本再确认留验。 |

本次未修改状态机、补偿、时钟、迁移、准入分类、验收规则和历史回执。任务查询、操作核验、取消恢复及旧记录只读路径仍使用原有合同。未启用任何精确版本豁免。

## 复测记录

| 环境 | 证据和结果 |
| --- | --- |
| DSH Desktop 0.2.2-rc.5、0.3.0-rc.1 | 两份隔离桌面分别安装同一包。三个自有插件均激活，入口可点击，Orchestra 引擎 active，角色能保存并读回。旧包组合在同一隔离资料目录升级后无需重新创建角色，核对其原有说明。 |
| 两代宿主的实际执行器 | 用本机回环模拟模型和测试操作者，规划后两个子会话分别采用预期模型，调用固定只读工具，核对结果、留验和审批。使用安装后的代码再以 inherit 模式各跑一次。另让每步通过原生 read 读取独立测试文件，两个版本共四次均返回正确随机内容，节点账本各有工具范围、工具开始与结果、固定命令回执、报告入账，两个步骤均为 done。 |
| 拒绝路径 | 继承模式下沿用旧测试模型的简化输出，缺少 output.completion。真实宿主先收回工具进入报告补交，仍缺字段时记录 execution_report_invalid，停在 blocked_post。补齐模拟模型的完成报告后，以新任务验证通过。未放宽生产验收，也未将旧记录改为成功。 |
| 本地检查 | 旧入口检查、类型检查、构建、安装包专项 6 项通过。全量 299 个文件、2,978 项通过，4 个文件、12 项跳过。专项不与全量相加。G1 至 G5 的当前检查和固定历史核验通过。React act 和 localStorage 警告保留在日志中。 |

## 第 1 轮独立复审

上轮参考 [0.2.6 第三次复审](2026-12-12-lifecycle-026.md)。本轮只读复审核对上述 13 个差异文件、上下游及上一轮三项 P1。停止请求后的多步骤合签、角色编辑时项目授权变化、合并隐藏项目后的 64 项上限均保留原有防护。对应 `src/service/decision/ordinary-recovery.ts`、`src/service/commands/run-close.ts`、`src/service/fixed-roles.ts` 和 `tests/integration/abandon-pause-stop.spec.ts`、`tests/integration/fixed-role-workbench.spec.ts`。

独立复审用 CodeGraph 与 codebase-memory 查调用链，回读缺失、变动和动态注册处源码。核对 95 个迁移、118 个包文件与两份安装副本。计数为 P0、P1、P2、P3 各 0。复审指出固定命令测试没有覆盖原生工具继承。上表中的 inherit、read 与缺字段反例为主审随后另行实测。

**结论为通过。** 结束本轮兼容性维护审计。尚未覆盖日用桌面交互、真实云模型、真实桌面聊天中执行期间的动态撤权、其他操作系统或未来 DSH 版本。撤权检查使用对照测试。未给新阶段签发门记录。
