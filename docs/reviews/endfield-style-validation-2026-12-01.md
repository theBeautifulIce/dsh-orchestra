# Orchestra 双样式验证记录

## 交付范围与版本

用户要求保留现有界面，并按 [endfield-ui-skill](https://github.com/hhikr/endfield-ui-skill) 增加可切换的第二套外观。本轮实现经典 / 终末地两套样式，共用现有 React 页面、数据与业务状态。经典继续默认。

| 角色 | 提交或树 |
| --- | --- |
| 本轮基线 | `824190dc0c588a89388c80be8114ecc41c2d22e2` |
| 首轮本地实现及完整检查 | `26e4cde41c465576f287aa21489f0bd83aea1d22` |
| 首轮 GitHub 传输对象 | `e02e06ba31164f06b9816e557f470b924ff4d331` |
| 首轮共同完整树 | `8eb4cf8986ab7a166dd4ea46e847ada0a923d446` |
| 最终本地验证候选 | `3d47db7b7200d92c656f2863b81544f474960136` |
| 最终审查 / GitHub 候选 | `fc2cfa483171d217ec0b504ed1c80ad94a612950` |
| 最终共同完整树 | `61be13db3afd0b5ed2d0c651787b39e05d079199` |

GitHub 对象由已连接的仓库工具创建，作者与提交者为仓库所有者 `lovestokill`。本地和传输候选的完整树及父树逐对一致，`git diff --exit-code` 均为 0；区别是提交元数据。运行证据保留其真实本地 SHA，不宣称在传输 SHA 上重新运行。证明见 [candidate-tree-equivalence.json](endfield-style-evidence/candidate-tree-equivalence.json)。

最终候选相对首轮实现只调整 `tests/client/panel-status.spec.tsx`：状态颜色断言从固定 RGB 改为主题色声明契约，同时更新两条用例名和注释。状态独立性、角标数量和不折叠为其他状态的断言全部保留。`src`、依赖、锁文件及构建配置的差异为空。

## 实现与边界

- 顶栏增加“经典 / 终末地”按钮，设置的“显示偏好”追加“界面样式”。原任务视图与分页偏好保留。
- 使用原本机偏好键，增加 `panelStyle` 白名单枚举；旧值、损坏 JSON 和未知样式回退经典。读取不重写存储，拒绝写入时保留本页选择并提示。
- 同页不同面板和跨标签页同步；只改变根节点样式属性，不把样式加入 React key，不重新挂载任务、路由或表单。
- 保留 `COLOR` 原始经典值及对比度检查；生产展示使用具有相同 fallback 的 `THEMED_COLOR`。34 个生产文件只有该 import 别名变化。
- 新 CSS 限定在 Orchestra 的 `.ops-panel-viewport`，全局来源 / 办理返回栏使用 `.local-center-focus` 边界。宿主文档、业务 API、服务、核心状态机和数据库迁移均未修改。
- 终末地样式采用纸灰、墨色与少量亮黄，直角静态容器、切角操作块、宽体英文与真实计数。完成、当前、等待仍显示原状态文字和符号。168×36 流程节点和 Workflow 画布坐标不变。
- Saira 拉丁子集为 112,812 字节 WOFF，内嵌数据 URL；完整 SIL OFL 同时保存在源码及分发 CSS 字符串中。中文继续使用系统黑体，不增加字体网络请求。

设计与使用约定见 [展示规范](../design/orchestra-presentation.md)。

## 命令验证

| 验证 | 实际执行版本 | 结果 | 原件 |
| --- | --- | --- | --- |
| `pnpm check` | `26e4cde…` | 类型检查及显式准入退役门通过；全量 Vitest 2588 通过、9 失败、12 跳过；测试阶段退出 1，未继续构建 | [full-check-initial.txt](endfield-style-evidence/full-check-initial.txt) |
| `pnpm build` | `26e4cde…` | 退出 0，客户端 CJS 与服务端 ESM / 类型产物构建完成 | [build.txt](endfield-style-evidence/build.txt) |
| 首轮全部客户端 | `26e4cde…` | 357 通过、2 失败、1 跳过；两项均为下面的颜色声明适配 | [client-tests-initial.txt](endfield-style-evidence/client-tests-initial.txt) |
| 最终 `pnpm typecheck` | `3d47db7…` | 退出 0，含显式准入退役门 | [typecheck-final.txt](endfield-style-evidence/typecheck-final.txt) |
| 最终全部客户端 | `3d47db7…` | 54 文件通过、1 文件跳过；359 测试通过、1 测试跳过，24.89 秒 | [client-tests-final.txt](endfield-style-evidence/client-tests-final.txt) |

构建复用首轮同一生产源码的成功结果；最终修订只改测试文件，源码 / 依赖 / 构建配置一致性有完整树差异证明。未为测试契约修订重复整套后端测试。客户端唯一跳过项需要 `G5_MEMORY_PANEL_CONTEXT`，没有构造真实宿主上下文冒充实测。

入库日志副本仅规范行末空白和文件尾空行，运行内容未改；临时原始文件与入库副本的 SHA-256 对照保存在 [log-copy-manifest.json](endfield-style-evidence/log-copy-manifest.json)。

新增验证覆盖：旧偏好及坏值回退、刷新重挂持久化、同页及跨标签同步、存储不可用、原位保留搜索 / 选中任务 / 手选视图 / 滚动 / 焦点、切换不增加业务请求，以及连接正常 / 断开 / 过期 / 协议不兼容的原写入约束。新色板的正文、辅助文字、黄底文字和完成态反白对比度均通过 4.5:1 门槛。

### 首轮全量失败如何处置

| 项目 | 首轮数量 | 解释与处置 |
| --- | --- | --- |
| `panel-status` Q-05 / Q-06 | 2 | 本轮新增的测试契约缺口：`style.color` 现在是带经典回退的 `var(...)`，旧测试期望直接 RGB。保留全部状态语义与数量断言后修正，最终完整客户端已通过。 |
| `g5-history` | 3 | 与上轮相同，缺失改写前历史对象 `8abbf0f0bc14c0a9e006625528d38e7288ccefba`。 |
| `task-supervisor` | 1 | 与上轮相同，测试固定预期 83 条迁移，实际目录为 87 条。 |
| `lifecycle-audit-hardening` permission | 1 | 与上轮相同，测试假时钟仅推进 8000ms，而生产有界超时为 30000ms。 |
| `fault-s6` 参数拒绝 | 1 | 与上轮相同，多个 Node 子进程用例触及默认 5000ms 测试时限。 |
| `fault-clock-stream` G-08 | 1 | 本轮完整运行新增观测到 `read_budgets` 汇总检查失败。相关代码未改，随后用原案例、原阈值在候选和旧基线顺序隔离运行，两者均通过；细节如下。 |

既有六项的前轮基线复现见 [前轮验证记录](ui-presentation-validation-2026-12-01.md)。本轮关联源码、测试与依赖 blob 对照见 [baseline-blobs.json](endfield-style-evidence/baseline-blobs.json)。本轮没有修改历史门记录、迁移、超时阈值或测试时限来制造全量通过。

### G-08 诊断

完整运行的 Vitest helper 在 `finally` 删除临时明细，原件只保留 `read_budgets` 汇总失败；无法断言那一轮具体哪条路由、成功数或 p95 不满足要求。

随后使用既有 fault-inject CLI，保持同一 `caseG08S6`、reconciliation、阈值及超时，顺序运行候选 `3d47db7…` 和干净旧基线 `8a24413…`。两者均退出 0、`failures=[]`，两阶段 × 四路由的八组请求都成功 30/30 并在原预算内。七个关联 blob 在旧基线、本轮基线和最终候选中完全相同。

| 路由 | 原预算 | 候选两阶段最大 p95 | 基线两阶段最大 p95 |
| --- | --- | --- | --- |
| 任务列表 | <100ms | 29.47ms | 19.73ms |
| 运行详情 | <150ms | 9.60ms | 10.45ms |
| 节点列表 | <80ms | 35.47ms | 24.99ms |
| 事件列表 | <50ms | 9.15ms | 5.69ms |

该结果与共享全量负载敏感的解释一致，不能倒推原失败的精确原因，也不等于全套测试通过。CLI 报告中的 `candidateDirty=true` 原样保留（未跟踪依赖 / 证据）；这些记录只作诊断，不签正式门。比较及原始报告见 [g08-comparison.json](endfield-style-evidence/g08-comparison.json)、[候选报告](endfield-style-evidence/g08-candidate-report.json)、[基线报告](endfield-style-evidence/g08-baseline-report.json)。

## 浏览器布局与切换验证

预览直接打包实际生产 React 组件，显式标注示例数据，拦截全部非 GET 请求，没有执行真实业务写入。已查看经典 / 终末地任务中心、工作区总览、审批、记忆、设置、窄面板详情和来源工具返回栏。

| 预览目标宽度 | 主内容 clientWidth / scrollWidth | 补充 |
| --- | --- | --- |
| 1366px（当前浏览器实际容器 1363px） | 1134 / 1134 | 任务、审批、设置 |
| 768px | 569 / 569 | 顶栏 584 / 584 |
| 390px | 375 / 375 | 展开详情 317 / 317，顶栏 390 / 390 |
| 320px | 305 / 305 | 记忆页，顶栏 320 / 320 |

实看确认：经典主画布仍为白色；切换后未提交搜索与已展开详情保留；刷新记住终末地选择；来源工具外层返回栏与内部页面同步切换。完成节点实测 168×36，背景 `rgb(22,22,22)`，主文字与小字均为白色。Orchestra 外的检查按钮仍保持白底、monospace 字体。

截图是在最终补齐 `.ops-review-button` 切角样式之前取得的阶段证据，任务中心主体随后没有变化。最终刷新回看时，浏览器 URL 权限策略拒绝授予页面观察权限；已停止操作，没有重试或换通道绕过。最后这处按钮样式仅作源码检查与客户端回归，不能声称已经完成最终浏览器复核。

来源工具的阶段预览另观测到一项未匹配 GET，来自未配置的事件流夹具。临时预览已将它显式改为拒绝事件流并沿用生产轮询回退；该夹具调整也未能在浏览器重新核对。它不在生产源代码中，交付预览继续明确标注示例数据和业务写入禁用。

完整观察、阶段标签及截图 SHA-256 见 [browser-observations.json](endfield-style-evidence/browser-observations.json)。可切换的独立 HTML 预览为 `orchestra-style-switch-preview.html`，默认仍为经典。

## 审计与适用限制

独立专项审计见 [S6-endfield-style-independent-audit-round1.md](../audits/S6-endfield-style-independent-audit-round1.md)。正式候选不得因报告收口再次改变生产 / 测试文件；报告与验证记录另行随提交保存。

`git diff --check base..candidate` 对原样复制的 `fonts/Saira-OFL.txt:22` 行末空格有一项提示。许可证与参考来源逐字一致，保留该第三方文本，不声称此命令全绿。

本轮没有运行 Windows DSH 实机、真实业务写入、完整 G5 / G6 或正式发布验收。通过的是本次双样式范围的实现与客户端回归；完整 `pnpm check` 仍未全绿，所有失败及复核范围如上保留。
