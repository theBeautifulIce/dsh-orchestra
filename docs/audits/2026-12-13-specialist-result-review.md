# 自动分工、成果复用和角色项目记忆

2026-12-13，Windows x64，G5 后维护，不重签阶段门。[上轮真实模型审计](2026-12-13-real-model-role-lifecycle.md) 第 1 轮未结 P0、P1 均为 0。

| 仓库 | fetch 后 origin/main | 本轮起点 | 复审候选 |
| --- | --- | --- | --- |
| Orchestra | 4e219a49640bec345c8278a1c009261f10e9c1cb | 293a880665fde953df0030560b28249904e6b685 | 67090f345b022c6d543b8411ee24561d0feeda65 |
| 记忆 | 495009e3f5137da6f21e426c37037637207c148f | d6db29a6daf611226d5e82186317ef1458954e34 | d3d1a9eb2d4c11726512397dd23310f690cd195e |

## 受影响的路径

1. 综合角色因通用主题词和可选手段覆盖专员。src/core/role-fit-hints.ts 仅在可用候选中给出建议，src/service/task-planning.ts 的 askPlanner 和 assertRoleAssignments 仍核对项目、版本、工具、流程与交付。src/executor/dsh-host.ts 保留主脑决策和默认智能体。单测覆盖无匹配、同分、工具不足和审批。
2. 汇总曾重复采集。src/executor/run-node.ts、src/executor/dsh-host.ts、src/service/dsh-rework.ts 引导按偏移读完上游原件，继续校验同一运行、输入范围、原件哈希、授权和租约。冲突、过期、缺项和独立复核可补查。
3. 旧报告在 Top 10 中引用第 11 和 12 项。src/core/result-review.ts 与 src/service/dsh-rework.ts 在事务内核对新会话正文及 md、markdown、txt 文件。保留算式核验、研发回执、重放和最终验收。多份交付不把整步要求套到每件。src/service/server.ts、local-profile-http.ts、result-review-settings.ts 保留本机操作者身份、版本和幂等控制。tests/client/settings-navigation.spec.tsx 发现并复验设置焦点问题。tests/integration/fixed-role-native-flow.spec.ts 覆盖退回、修正和欠费不重试。
4. 首次实测在规划后两个子会话返回 402。src/executor/dsh-host.ts、src/executor/run-node.ts、src/core/operator-language.ts 区分执行额度不足和未知失败，保留核验状态。未自动切换模型。账户恢复后重新发起原任务。
5. src/executor/fixed-role-memory.ts、src/executor/dsh-host.ts 与记忆插件 packages/memory-plugin/lib/orchestra-reader.js 校验子会话、尝试、代次和原项目，多词须匹配同一条已核验事实。返回前复查来源和权限。tests/orchestra-reader.test.mjs 覆盖异项目、过期、撤权、变更和两代工具目录。

## 证据和范围

- 隔离的 DSH Desktop 0.3.0-rc.1 开启两个角色的项目记忆。原请求未指定角色或检索词。工作流、规划和三个步骤均为真实 DeepSeek 账户 Flash。AIHOT 汇总角色和 B 站视频专员各命中一次原项目事实。同题异项目标记未返回，未见普通记忆工具。汇总未再次查记忆。
- AIHOT 读取 3 次、B 站搜索 5 次、视频详情 8 次均有成功回执。汇总读两份原件，未再次采集。在原尝试内禁用工具补交一次完成报告。三个步骤各执行一次，验收三份成果。核对 72 条节点事件的连续性、前后哈希和链头，原会话一次投递，终态成功且无待结算。重启后原件一致，错误哈希拒绝 409。普通会话请求全库验签被拒绝 403，未执行全库验签。
- 真实执行后修正界面焦点及出处否定词。用最终规则重放三份原件，两档均接受，旧 Top 10 越界报告被退回。最终包在隔离桌面共 167 个文件逐字节比对，重启后仍可从原回执下载。未重复消费模型额度。两版桌面 0.2.2-rc.5 和 0.3.0-rc.1 组件分别验证角色工具与提示隔离。没有验证旧版云端任务、独立端实时撤权、其他操作系统或新闻事实。
- 最初的并行测试交错加载了旧规则和新用例，冻结提交后重新全量通过 2,990 项、跳过 12 项。保留 React act、localStorage 测试环境提示。退役入口、构建、类型检查、G1 至 G5 现行及固定历史通过。记忆 scripts/check.mjs 含宿主提示、写入找回和资产测试通过。两个大小写敏感文件系统用例在 Windows 跳过。私有会话、原始账本、角色和记忆留在本机。

## 独立复审

首轮查 21 和 7 个文件，CodeGraph、codebase-memory 核对 73 和 23 条路径，按源码复查元数据提示和动态注册。独立重算 6 份导出和 3 份原件 SHA-256。首轮候选 6c06f0b37f5c18117b2cea538f327fc65d75e439 发现“禁止编造来源”误免查，P2，修复于 b01e368b29e48a3a569dbeb42a8d4beb8e1eead4。第二轮发现“不需要提供来源和出处”误拒，P2，修复于 67090f345b022c6d543b8411ee24561d0feeda65。第三轮复核两处修改和登记入口，包括禁止提供来源不明消息的反例。未结 P0、P1、P2、P3 均为 0。

**复审通过，结束本轮维护审计。**
