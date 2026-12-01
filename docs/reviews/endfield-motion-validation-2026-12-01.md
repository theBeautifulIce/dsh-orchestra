# Orchestra 终末地动效实现与验证

## 1. 交付范围

用户在“保留现有经典样式，新增终末地样式及切换”的基础上追加要求：将参考项目中适合展示页的丝滑动效一并实现。

本轮将动效接入实际 Orchestra React 面板。经典仍为首次打开的默认样式；切换入口和原显示偏好持久化继续使用前轮实现。页面标题、总览、任务卡片与列表、审批、记忆、设置、详情和 Workflow 容器使用统一的局部动作语言。没有新增运行依赖。

参考为 `hhikr/endfield-ui-skill` 的 `references/motion.md`、`assets/endfield.css`、`assets/fx.js` 和实际模板，读取版本为 `96702a36317b4c76538d1a20ed6beaae4e6067e2`。上游会直接改写 DOM 和宿主主题的脚本没有被执行或引入。

| 场景 | 实现 |
| --- | --- |
| 品牌字标 | 装饰副本首次 600ms、细指针悬停/品牌区域焦点 360ms 逐位落定；真实可访问名称不变 |
| 标题及看板 | 标题机械擦入 620ms、块展开 520ms；已聚焦区域不裁剪，新关键提示可取消祖先动画 |
| 可见记录 | 320ms 入场，38ms 错开，最多 6 行、延迟封顶 180ms；轮询文字和滚动不重播 |
| 按钮 | 黄色擦入 280ms、亮边 300ms、按下 100ms；保持真实点击及禁用行为 |
| 导航与标签 | 面板内部的当前色块 280ms 滑动；原按钮、焦点及选中语义不变 |
| 总览统计 | 真实数字的黄底填充 220ms，不生成虚构统计或进度 |
| 详情与提示 | 详情进入 360ms、提示 280ms；任务原生对话框明确关闭时 180ms 退出，最多 230ms 兜底 |
| 处理中与回执 | 仅真实加载时显示分段条；已有便条/设置成功回执可作一次 600ms 强调 |

所有选择器限定在可选 Endfield 面板内。系统减少动态效果、文档隐藏、经典模式、组件卸载和浏览器能力缺失都有降级或清理路径。没有宿主整页快照、随机业务数字、装饰性持续循环、强制重挂业务组件或延迟业务命令。参考中的圆盘、ticker、整页主题揭幕和直接 DOM 删除没有当前工作台对应，未原样添加；普通列表及内联详情收起仍立即反映 React 状态。

## 2. 候选及传输同树

| 阶段 | 实际本地提交 | GitHub 对应对象 | 共同完整树 |
| --- | --- | --- | --- |
| 前轮双样式候选 | `3d47db7b7200d92c656f2863b81544f474960136` | `fc2cfa483171d217ec0b504ed1c80ad94a612950` | `61be13db3afd0b5ed2d0c651787b39e05d079199` |
| 初始动效候选 | `f253a303e837953a4ba2b0904a100fa795e3300a` | `e9f6fcd44cb7ff579258dea5f234218c84c99cb2` | `80960458f527963dfc7a629d7552a0916979105a` |
| 最终动效候选 | `025a1592c4fbf3966009c6479ed86facf5d34554` | `930314432f2ba8b6ead074ba49278dc46f0979d2` | `2306c35493aac9cebbdac33678eb43a07bb5b5cc` |

各对完整树及对应父树直接比较无差异。测试在表中本地 SHA 执行，不声称在仅元数据不同的 GitHub SHA 重新执行。最终候选较初始动效候选只修改 `endfield-motion.ts` 和其测试：处理原生 dialog 在首次帧后才打开的情况，补 Endfield、经典和减少动态效果三种回归。

相对前轮样式，增量为 50 个文件，1719 行新增、145 行删除。40 个修改的 TSX 中，38 个剥离动效展示属性后与前轮逐字一致；只有 `shell.tsx` 的局部 hook/品牌接入、`task-detail-screen.tsx` 的明确关闭接入为结构变化。新增五个动效模块及三个客户端测试文件。核心、服务、基础设施、桥接、客户端 API、业务测试夹具、脚本、依赖和构建配置不变。

证据：[同树证明](endfield-motion-evidence/candidate-tree-equivalence.json)、[TSX 归一比较](endfield-motion-evidence/markup-normalization.json)。

## 3. 最终有效验证

以下全部绑定 `025a1592c4fbf3966009c6479ed86facf5d34554`，按顺序执行，没有其他测试并发。环境仅将临时目录设为任务专用的 `/workspace/scratch/ab82f6119cab/motion-test-tmp`；源码、命令参数、断言、门槛和超时保持不变。

| 验证 | 实际结果 | 耗时及退出码 |
| --- | --- | --- |
| 显式任务准入退役门及 typecheck | 通过；`pnpm check` 完成前置检查后进入 Vitest | 位于全量命令前置阶段 |
| `pnpm check` | **2629 通过、6 失败、12 跳过**；275 文件中 267 通过、4 失败、4 跳过 | 命令 208.830s，Vitest 182.93s；exit 1 |
| `pnpm build` | 客户端、服务端及声明构建通过 | 6.742s；exit 0 |
| 全部客户端 | **397 通过、1 跳过**；57 文件通过、1 文件跳过 | 命令 24.185s，Vitest 23.19s；exit 0 |
| 生产组件示例预览打包 | 自包含 HTML 生成成功，1,640,409 字节 | 0.346s；exit 0 |

新增动效测试共 38 项，覆盖可见区域、有限错开、轮询隔离、输入/焦点/原按钮身份保留、原生详情延迟打开、退出防重、运行中切换减少动态效果、隐藏及卸载清理、API 缺失或抛错降级，以及业务命令和回执不等待动画。它们是 DOM/API 模拟验证，不等同于浏览器帧率或真实宿主验收。

客户端唯一跳过项需要外部 `G5_MEMORY_PANEL_CONTEXT`。日志仍有既有 `act(...)` 警告，未将其抹除。验证脚本整体 exit 0 仅表示依次记录完成，不能用来替代各子命令的真实退出码。

原件副本：[最终运行元数据](endfield-motion-evidence/final-validation.json)、[全量检查](endfield-motion-evidence/final-full-check.txt)、[客户端](endfield-motion-evidence/final-client-tests.txt)、[构建](endfield-motion-evidence/final-build.txt)。

### 3.1 全量的六个既有失败

| 类别 | 数量 | 核对结果 |
| --- | --- | --- |
| `g5-history` | 3 | 原历史对象 `8abbf0f0bc14c0a9e006625528d38e7288ccefba` 缺失 |
| `task-supervisor` | 1 | 固定期望 83 与实际 87 个迁移不一致 |
| `lifecycle-audit-hardening` permission | 1 | 假时钟推进预算与生产时限不一致，原 5000ms 用例超时 |
| `fault-s6` | 1 | 原子进程组合用例超过默认 5000ms |

这六条精确失败名称与此前干净未修改基线的定向对照完全一致；13 个关联源码/夹具/依赖 blob 在旧基线和最终候选间相同。原始断言和时限都未放宽。本轮没有新增失败名称，也没有 `ENOSPC`。前轮曾观测的 G-08 本轮全量未失败；不把前轮观测复制为当前失败，也不因此宣称正式 G6 已验收。

见[精确失败与 blob 对照](endfield-motion-evidence/final-baseline-comparison.json)，对应此前[干净基线原件](ui-presentation-evidence/unchanged-baseline-comparison.txt)。**最终全量检查并非全部通过。**

## 4. 保留的初始运行及环境纠正

初始动效候选 `f253a303…` 的首个后台验证句柄丢失，日志止于 Vitest 启动且没有退出码，记为 **INCOMPLETE**，不记作通过或失败。后续同候选完整运行遇到共享 `/tmp` 约 4.9GiB 已满、仅余 20,004,864 字节；工作区卷约有 17GiB 空闲。

该次全量出现 `ENOSPC`、`database or disk is full` 及 worker 退出：236 文件失败、38 文件通过（275 文件），已执行用例为 72 失败、1041 通过、2 跳过；大量 suite 未完成，不能据此推断候选有 236 个代码回归。该次客户端为 390 通过、4 失败、1 跳过，4 项均在 `panel-stream-contract` 的 SQLite bootstrap 失败；生产及预览构建仍成功。

没有删除共享临时目录或他人的文件。最终运行使用任务专用 TMPDIR，完整有效结果单列于上一节。初始日志、元数据及[空间快照](endfield-motion-evidence/temporary-storage-observation.json)全部保留，不将重跑结果倒填到初始运行。

证据目录中的文本副本只清理行末空白及尾部空行，原件仍在 `tmp/`；[初始复制清单](endfield-motion-evidence/initial-log-copy-manifest.json)和[最终复制清单](endfield-motion-evidence/final-log-copy-manifest.json)记录两者 SHA-256。

## 5. 预览与验证边界

最终预览使用实际生产组件和明确标注的示例数据，包含两种样式、内嵌字体及本轮动效。CSP 禁止网络连接，示例 fetcher 拒绝业务写入。文件默认经典，右上角切换终末地后可体验；系统减少动态效果时直接显示最终状态。

HTML SHA-256 为 `7525f7ee68da3ad09e4ea834894f19fb9404bfca9baae18d6a07cba0c4b31bb2`，完整信息见[预览清单](endfield-motion-evidence/preview-artifact.json)。

前轮浏览器访问已被 URL policy 拒绝，本轮未重试或通过其他浏览器表面绕过。因此本轮新的动态视觉观感、帧率、动画中窄屏溢出和实机输入体验为 **NOT RUN**。旧截图仅能说明前轮静态风格，不能作为最终动效已验收的证据。Windows DSH、真实业务写入及完整 G5/G6 仍为 **NOT RUN**。

本轮动效增量 `git diff --check` 通过。前轮第三方 OFL 原文行末空格接受保留，完整双样式范围仍存在该已记录 P3；不宣称跨前轮的全部 whitespace 检查通过。

独立审查见 [S6 Endfield motion round 1](../audits/S6-endfield-motion-independent-audit-round1.md)。本记录与该审查属于有界 UI 专项，不用于正式 G1–G6 签门。
