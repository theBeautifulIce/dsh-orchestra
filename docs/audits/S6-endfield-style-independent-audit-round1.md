# S6 Endfield 样式切换独立审计 · round 1

审计范围：ENDFIELD-STYLE-SCOPE

候选提交：fc2cfa483171d217ec0b504ed1c80ad94a612950

基线提交：824190dc0c588a89388c80be8114ecc41c2d22e2

## 1. 范围、角色与效力

本报告审查用户要求的“保留现有界面，增加终末地风格及样式切换”。审计者未参与实现，以只读方式审阅候选代码、业务调用链、前轮报告、运行日志和阶段截图；仅在完成审查后写入本报告。

本轮按《审计要求》§1 的原文指令开展，先验证前轮问题，再检查本轮回归，并按 §5 只将有明确位置、触发条件、实际影响和可靠证据的 P0/P1 作为阻断项。最终运行检查由实现主线程及测试代理执行；审计者直接核对 Git 对象、差异、源文件、证据原件和截图，没有将阅读日志写成独立重跑，也没有独立操作浏览器或真实 DSH 宿主。

`ENDFIELD-STYLE-SCOPE` 是有界专项标识，**不是 `GATE_SPECS` 中注册的正式门**。下面使用 `scoped-audit-summary/1`，不使用正式 `audit-verdict` schema 或其保留标记，不用于 G1–G6 签门。本报告不宣称全量检查、正式 G5/G6 或 Windows DSH 发布验收已经完成。

### 专项结构化摘要

```json
{
  "schema": "scoped-audit-summary/1",
  "scope": "ENDFIELD-STYLE-SCOPE",
  "audit_round": 1,
  "candidate_commit": "fc2cfa483171d217ec0b504ed1c80ad94a612950",
  "local_validation_commit": "3d47db7b7200d92c656f2863b81544f474960136",
  "candidate_tree": "61be13db3afd0b5ed2d0c651787b39e05d079199",
  "baseline_commit": "824190dc0c588a89388c80be8114ecc41c2d22e2",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "p3": 1,
  "eligible_for_gate_signing": false,
  "notes": "仅本轮可选样式及切换专项。最终客户端回归359通过、1跳过，类型检查完成；构建在生产源码完全相同的初始本地候选完成。两条颜色声明断言兼容问题已修复且保留状态语义断言。全量检查初始9项失败按正文分别保留及解释，未宣称最终全量通过。阶段截图不包含最后ops-review-button切角覆盖，最终浏览器回看被URL policy拒绝；此项仅源码及客户端验证。许可证原样保留的行末空格为接受的非阻断P3。正式候选与实际本地验证提交完整同树，没有伪称在正式SHA重新执行测试。建议结束本轮有界收敛审计，转入下一阶段开发。"
}
```

## 2. 候选冻结与传输同树核对

审计目录为 `/workspace/scratch/ab82f6119cab/orchestra-ui`。审计者执行 `git fetch origin --prune` 后核对，远端主线记录仍为基线 `824190dc…`；最终本地 HEAD 为 `3d47db7…`，受审生产和测试文件没有提交后的修改。未跟踪的验证材料及本地依赖入口不属于候选代码差异。

GitHub 同步通道创建了新的提交对象。审计者直接读取对象并执行两组 `git diff --exit-code`，确认以下完整树相同：

| 对象 | 提交 SHA | 完整树 SHA | 直接父提交 |
| --- | --- | --- | --- |
| 初始本地候选及构建来源 | `26e4cde41c465576f287aa21489f0bd83aea1d22` | `8eb4cf8986ab7a166dd4ea46e847ada0a923d446` | `824190dc0c588a89388c80be8114ecc41c2d22e2` |
| 初始传输对象 | `e02e06ba31164f06b9816e557f470b924ff4d331` | `8eb4cf8986ab7a166dd4ea46e847ada0a923d446` | `824190dc0c588a89388c80be8114ecc41c2d22e2` |
| 最终本地验证候选 | `3d47db7b7200d92c656f2863b81544f474960136` | `61be13db3afd0b5ed2d0c651787b39e05d079199` | `26e4cde41c465576f287aa21489f0bd83aea1d22` |
| 正式受审候选 | `fc2cfa483171d217ec0b504ed1c80ad94a612950` | `61be13db3afd0b5ed2d0c651787b39e05d079199` | `e02e06ba31164f06b9816e557f470b924ff4d331` |

上述两对提交分别无文件差异，退出码均为 0。author 与 committer 均保留实际仓库用户 `lovestokill` 及其相同 GitHub noreply 地址。直接父提交的对象身份不同，但对应父树也相同，基线相同；没有压入其他生产改动。

初始至最终本地候选仅修改 `tests/client/panel-status.spec.tsx` 的颜色声明契约及说明文字。`git diff --exit-code 26e4cde… 3d47db7… -- src package.json pnpm-lock.yaml tsdown.config.ts` 无输出且退出 0。因此初始候选的生产构建适用于最终候选相同的生产输入；测试修订后仍重新执行了类型检查及完整客户端测试。正式 GitHub SHA 上没有重新运行这些命令，证据保留其真实执行 SHA。对应记录见 [同树证明](../reviews/endfield-style-evidence/candidate-tree-equivalence.json)。

### 2.1 完整差异范围

基线至正式候选共 **50 个文件，765 行新增、67 行删除**：45 个 `src/client/` 路径、4 个客户端测试文件、1 份展示规范。其中 34 个既有生产文件仅将颜色 import 改为 `THEMED_COLOR as COLOR`；审计者将别名归一后逐字比较，这些文件与基线相同。

| 范围 | 主要文件或变化 |
| --- | --- |
| 偏好及入口 | `display-preferences.ts`、`display-preference-settings.tsx`、新增 `panel-style-switch.tsx` |
| 主题边界 | `shell.tsx`、`dsh-task-center.tsx` 的正常面板、来源工具及办理返回栏 |
| 视觉实现 | `tokens.ts`、新增 `panel-theme.ts`、`endfield-detail-theme.ts`；既有组件改用带经典 fallback 的颜色引用 |
| 字体及许可 | `fonts/saira.ts`、`fonts/Saira-OFL.txt`、`fonts/README.md` |
| 回归与规范 | `display-preferences.spec.tsx`、`panel-style-switch.spec.tsx`、`panel-visual.spec.tsx`、`panel-status.spec.tsx`、`docs/design/orchestra-presentation.md` |

没有修改服务端、核心状态机、迁移、来源认证、API 命令协议、运行依赖或构建配置。

## 3. 前序问题与本轮问题处理

上一轮报告为 [S6 UI presentation round 1](S6-ui-presentation-independent-audit-round1.md)，没有遗留同专项 P0/P1。本轮未无证据重开已关闭问题。

| 编号 | 等级与状态 | 证据及处置 |
| --- | --- | --- |
| UI-P2-01 | 前轮 P2，保持关闭 | 经典菜单仍只有蓝字和浅蓝背景；`panel-layout.ts` 没有重新引入选中菜单左侧 inset 彩条，经典截图与此一致。新样式的黑黄语言由本次用户明确指定，属于可选外观，不修改经典默认规范。 |
| EF-P2-01 | 本轮测试契约兼容问题，已修复并验证 | 初始 Q-05/Q-06 将内联 `style.color` 固定比较为 `rgb()`，迁移后实际是含原色 fallback 的 CSS 变量声明，导致两项失败。最终候选改为比较主题色声明，并完整保留独立状态文案、未验证数量和“不折叠成已完成/未成功”的断言；完整客户端359项通过。没有删除安全断言或改变状态枚举来消除失败。 |
| EF-P3-01 | P3，接受保留，非阻断 | `fonts/Saira-OFL.txt:22` 保留上游许可证原文的一个行末空格，使基线至候选的 `git diff --check` 退出 2。审计者确认许可证与参考仓库逐字一致，且不影响运行代码或构建。为维持原文和冻结候选，本轮不作排版改写。不得把该命令描述为全部通过。 |

最终无未关闭 P0/P1/P2；保留的 P3 仅为第三方许可证排版，接受理由如上。

## 4. 受影响完整调用链

### 4.1 输入、持久化与跨面板同步

入口为共享顶栏两个普通按钮及设置页第三个 select。`PANEL_STYLES` 限定 `classic|endfield`，默认值为经典；`decode()` 对旧记录、未知值及损坏 JSON 回退经典，并继续读取原 `taskView`、`eventPageSize`。读取不会写回存储。

用户切换调用 `updateDisplayPreferences({ panelStyle })`，合并当前显示偏好后写入原 `dsh-orchestra:display-preferences` 键；没有新建服务端设置或业务状态。写入异常时保留当前页面状态并显示作用范围，其他本页面板通过 listener 同步；跨标签页由原 storage 订阅通知，未保存的本页更改不会被外部事件覆盖。

`useDisplayPreferences()` 在组件挂载时订阅，卸载时移除 listener 和事件处理器。此链路没有 API 请求、审批、执行或消息发送调用。对应测试覆盖旧值/坏值回退、重挂持久化、多面板/设置同步、storage 更新与清除、存储拒绝和未保存选择保留。

### 4.2 渲染身份、输入与来源边界

`PanelShell` 仅更新 `data-orchestra-style` 和 CSS，没有按样式增加 key 或替换业务 children。滚动重置仍只依赖路由。全局 `DshTaskCenter` 的来源、搜索、工作区、归档、游标和读取 effect 依赖未改变。

`ManageTarget` 的主题订阅会造成就地重渲染，但 API fetcher 继续按 ledger memoize；`focusLocation()` 只传入 `PanelApp` 的初始状态，样式未进入任务、运行或审批身份。来源工具的 `PanelHost` key 仍为原路由，办理 key 仍由 ledger/task/run/decision 组成。未新增跨账本复用或主题导致的重新定位路径。

自动测试实际挂载任务列表，验证切换后手选视图、任务选择、未提交搜索、相同 input 元素、焦点及滚动值保留，任务读取数未增加。阶段浏览器操作另确认展开详情和刷新后的样式持久化，限制见 §7。

### 4.3 审批、调度、权限、结果及恢复

共享 shell 的 `commandsEnabled = serviceConnected && !isStale` 保持不变。`PanelCommandButton` 的统一禁用逻辑及无 shell 时默认拒写仍在；协议不兼容分支仍不挂载业务内容。连接正常、断连及过期三种状态下的样式切换测试均保留原命令启用状态，并验证切换自身不触发执行或导航。

全局中心仍沿 `centerClient` / `createCenterFetcher` 的 `task-center`、`task-manage` 范围读取或办理，保留来源可用性、只读标识和错误状态检查。来源解析中的 workspace/session/task/run/decision 校验与 HTTP 代理没有变化。

审批组件仅调整颜色 import；认领 `current_revision`、裁决 `content_hash`、`allowed_resolutions`、分支与证据选择、二次确认的同 decision/revision/hash 绑定均原样保留。`decision-commands.ts` 的 challenge、operation ID、未知结果查回执且不换 ID 重发路径未改。

记忆组件同样只有颜色 import 变化；API/恢复对象变化时的来源隔离、读请求代际、只读保护及 proof 清除仍在。恢复继续绑定 batch、decision、revision、stopped_at、evidence，结果不明时查原 operation 回执；没有以样式状态代替恢复授权。

任务准入 `/orc`、编译器、审批与宿主权限、派发、依赖推进、成果验收、取消、围栏、补偿及重启恢复实现均不在本次差异内。显式准入退役检查仍通过，没有恢复语义或正则业务分类器。

### 4.4 经典兼容、样式作用域及字体

原 `COLOR` 十六进制值保留，`THEMED_COLOR` 从同一对象生成带原值 fallback 的变量引用；对比度检查仍使用实际色值。新色板只在选择 Endfield 的 `.ops-panel-viewport` 或 `.local-center-focus` 边界生效。没有修改宿主 html/body、宿主数据或全局通用按钮；来源工具外层返回栏也有相同边界。

节点、端口、连接线布局与业务 tone 判定保留。完成节点改为墨底白字，当前/待处理使用黄色填充，等待使用灰底虚线，同时保留文字和符号。键盘焦点向内绘制，减少动态效果和强制颜色模式有明确规则。新增对比度测试覆盖正文、辅助字、灰底、黄底及完成态。

Saira 拉丁子集内嵌112,812字节，SHA-256为 `b4d97babecf7408a4ab01106de316ec402f729a1bac16bc160fff857d29b896a`。审计者解码并核对该值，确认与字体 README 一致；完整许可证与参考仓库原文一致，并在 CSS 字符串及构建后的 `lib/client.js` 中存在。字体使用独立 family 名称，不发起外部字体请求；中文保留系统黑体 fallback。宿主 CSP 下实际字体加载仍属于真实宿主未验证范围。

## 5. 八项不变量影响检查

| 不变量 | 本轮检查及边界 |
| --- | --- |
| 状态机仅经 CAS；非法、迟到 attempt 和旧 revision 被拒 | 状态机及服务写路径未改；前端 revision/hash 与失效响应约束保留。主题没有新的状态推进入口。 |
| 动作代次与重新武装代次独立 | 两类字段及其调用方不在差异范围内，未新增混用。 |
| 跨 boot 预算按检查点续算；不确定状态可恢复 | 时钟、检查点和恢复实现未改，相关前端恢复门控保留；本轮不声称重新完成跨 boot 宿主验证。 |
| 门记录、哈希、证据、裁决与正文一致 | 最终报告绑定正式完整 SHA，并独立核对实际执行候选同树关系；初始失败和阶段截图未改标为最终全量或正式门证据。 |
| 终态单源；证据先于收口；特殊终态仅系统判定 | 终态集合和收口实现未改；Q-05/Q-06 仍明确保留含未验证结果的独立状态。 |
| 断链节点不能推进或收口，且不阻断其他节点并可处置 | 断链处理和守卫未改；显示偏好不参与判定，相关源身份与只读入口保留。 |
| 取消、围栏、补偿顺序及幂等 | 未新增或修改这些命令；审批/恢复未知结果仍查原回执，不由主题切换重放。 |
| 内部列白名单不向 HTTP 自由写暴露 | HTTP、服务、数据库及持久化字段未改；新增持久化只有本机显示偏好。 |

以上是受影响链路审查，不等同于重新执行八项不变量的全部故障注入或正式宿主验收。

## 6. 执行证据及失败归因

### 6.1 实际命令与结果

| 检查 | 实际执行版本 | 结果及原件 |
| --- | --- | --- |
| 初始 `pnpm check` | 本地 `26e4cde…` | 类型及退役检查完成；Vitest 2588通过、9失败、12跳过，命令退出1，未进入链式构建。[原始日志](../reviews/endfield-style-evidence/full-check-initial.txt) |
| 初始完整客户端测试 | 本地 `26e4cde…` | 357通过、2失败、1跳过；两项为 Q-05/Q-06 声明比较。[原始日志](../reviews/endfield-style-evidence/client-tests-initial.txt) |
| 最终类型检查 | 本地 `3d47db7…` | `tsc --noEmit` 与显式准入退役检查完成，主线程记录退出0。[原始日志](../reviews/endfield-style-evidence/typecheck-final.txt) |
| 最终完整客户端测试 | 本地 `3d47db7…` | **359通过、1跳过；54文件通过、1文件跳过**，24.89秒。[原始日志](../reviews/endfield-style-evidence/client-tests-final.txt) |
| 生产构建 | 本地 `26e4cde…` | 独立 `pnpm build` 退出0，服务端及宿主客户端构建完成；最终生产输入相同。[原始日志](../reviews/endfield-style-evidence/build.txt) |
| G-08原参数隔离执行 | 本地 `3d47db7…`、干净旧基线 `8a24413…` | 两次顺序执行均退出0，`failures=[]`，各8组30/30样本成功且在原预算内。[对照](../reviews/endfield-style-evidence/g08-comparison.json) |
| 同树与冻结检查 | 正式 `fc2cfa48…`及对应本地对象 | 两对完整树相同，差异退出0；受审代码没有冻结后修改。 |
| 差异排版检查 | 基线至正式候选 | 仅上游OFL原文行末空格，退出2；按 EF-P3-01 接受，不宣称全绿。 |

客户端跳过项依赖缺失的 `G5_MEMORY_PANEL_CONTEXT` 真实记忆验收上下文，不计为已执行通过。最终没有重跑全量 `pnpm check`，也不从客户端修复推算新的全量成功数。

### 6.2 初始九项失败的分别处理

| 类别 | 数量 | 证据与处置 |
| --- | --- | --- |
| 本轮颜色声明测试兼容 | 2 | 正式候选已修正预期声明，同时保留状态及未验证数量等原断言，最终客户端回归完成。 |
| G5固定历史对象缺失 | 3 | 与前轮同样缺少原 `8abbf0f0bc14c0a9e006625528d38e7288ccefba`；仓库已非浅克隆，关联源码未改。不伪造历史或正式门证据。 |
| Supervisor迁移数固定断言 | 1 | 前轮已在干净基线复现实际87、固定期望83；关联夹具及迁移实现未变。本轮没有修改此断言。 |
| Permission计时测试 | 1 | 前轮已证实8000ms假时钟与30000ms生产期限不匹配；关联源码与测试未改，不归为本轮UI回归。 |
| S6 fault CLI组合超时 | 1 | 同一用例六个子进程超过默认5000ms限制；前轮原参数单项曾通过，现行相关文件相同。本轮不把这项记录成通过。 |
| G-08 `read_budgets` 汇总不匹配 | 1 | 本轮全量运行的新观测，不能直接说前轮已复现。按下述有界对照保留解释及限制。 |

既有六项的原始基线材料见前轮[验证记录](../reviews/ui-presentation-validation-2026-12-01.md)；本轮 [blob对照](../reviews/endfield-style-evidence/baseline-blobs.json)确认相关源码及测试没有变化。

G-08的初始 Vitest helper 在 finally 中删除临时目录，故完整运行的原始分路由指标没有保留，无法确定当时究竟哪条路由、计数或时延条件偏离，不能断言只是某一路“慢了”。测试代理随后用原脚本、原阈值在最终候选和前轮干净基线顺序隔离执行，两次分别33.10秒和32.558秒完成，8组读预算均符合预期，所有采样成功。审计者核对7个关联文件在 `8a24413…`、当前基线 `824190dc…`、最终本地及正式候选之间 blob 相同。

该结果与共享全量负载敏感性相容，但不是原始失败精确原因的证明，也不构成完整性能门通过。原始失败保留；没有修改阈值、服务实现或案例来获得通过。CLI 报告的 `candidateDirty=true` 原样保留，存在未跟踪的依赖入口及证据材料；受审代码无修改不等于满足正式签门的全部洁净要求。这些执行只作诊断，不签正式门。候选及基线的 [原件与计时摘要](../reviews/endfield-style-evidence/g08-comparison.json)可复核，完整实现方记录见 [双样式验证记录](../reviews/endfield-style-validation-2026-12-01.md)。

## 7. 阶段视觉证据与未验证项

### 7.1 已观测内容

预览加载真实React组件，数据明确标为示例，非GET请求被拒绝；没有真实业务写入。主线程记录的阶段测量如下，审计者阅读记录并查看六张截图，未将其表述为自己的浏览器测量：

| 场景 | 已记录结果 |
| --- | --- |
| 1366px全局任务中心 | 主内容 clientWidth/scrollWidth 为1134/1134 |
| 768px面板 | 主内容569/569 |
| 390px任务及展开详情 | 主内容375/375，详情317/317 |
| 320px记忆页面 | 主内容305/305 |
| 样式切换 | 未提交搜索和展开详情保留；刷新后样式持久化；来源工具外层返回栏同步；切回经典画布为纯白 |
| 流程节点 | 168×36几何不变；完成节点背景为墨色，正文及时间小字均为白色 |
| 宿主隔离 | 根外检查元素保持白底、monospace字体 |

已查看的阶段截图为 `/workspace/shared/orchestra-endfield/` 下的 `orchestra-classic.jpg`、`orchestra-endfield-tasks.jpg`、`orchestra-endfield-overview.jpg`、`orchestra-endfield-approvals.jpg`、`orchestra-endfield-memory.jpg`、`orchestra-endfield-narrow.jpg`。审计者重新计算六个文件的大小及SHA-256，与[浏览器记录](../reviews/endfield-style-evidence/browser-observations.json)全部一致。

### 7.2 最终浏览器回看限制

**这些是阶段截图，不是最终候选完整浏览器验收。** 截图先于最后将 `.ops-review-button` 加入切角覆盖的修订。该修订只有明确类选择器及外观规则，未改变控件处理器、权限、字段或图形几何；审计者已经阅读最终源码，但其最终像素效果仅有源码及客户端验证，未重新截图确认。

来源工具预览曾出现1次事件流端点未匹配GET；临时预览夹具随后改为显式返回 `QA_STREAM_UNAVAILABLE` 并使用生产轮询回退，该夹具调整也没有重新进行浏览器检查。因此不把本轮所有场景笼统记成“未匹配读取0”。

主线程尝试最终回看时，浏览器 URL policy 拒绝授予页面内容观察权限。主线程记录已停止重试，没有使用其他页面、替代环境或绕过方式。该限制不应写成已完成检查，也没有被静态测试替代成正式浏览器验收。

**Windows DSH真实宿主、真实审批或其他业务写入、完整G5/G6：NOT RUN。** 字体在宿主CSP下的实际加载、真实跨工作区切换、任务执行、取消、补偿及恢复闭环未在本轮重新执行。这里只证明受审源码及明确条件下的客户端和阶段展示结果。

## 8. 退出条件及后续边界

本轮已完成可选样式、经典默认及偏好兼容的完整相关链路审查，没有新增授权、状态推进、来源身份或副作用路径。测试契约回归已在最终候选修复，最终类型检查、完整客户端测试及相同生产输入的构建有可追溯记录；初始全量失败、G-08隔离对照、阶段截图与最后回看限制均明确保留。唯一未关闭P3为第三方许可证原样排版，不影响下一阶段。

后续正式宿主验收应确认最终按钮外观、字体加载和真实操作链，并在各自范围处理历史对象、陈旧断言、计时及性能证据问题；这些事项不得由本次有界专项摘要代签。

**结论：通过（仅本轮S6可选Endfield样式及切换专项）。可靠性收敛阶段在本有界范围内通过，可以进入下一阶段开发；建议结束本轮有界收敛审计，将正式候选及本报告同步main。**

本结论不等于全量检查通过，不重签G5/G6，也不宣称已完成Windows DSH发布验收。若后续修改受审生产或测试文件，须重新确定候选并复核受影响范围。
