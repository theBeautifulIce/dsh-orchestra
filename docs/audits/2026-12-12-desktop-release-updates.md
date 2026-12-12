# Orchestra 0.2.5 桌面安装、正式版更新与角色编辑专项审计

基准为 v0.2.4 的 `4d798e1d632c6c57e630108bd1ad94a60a922e5e`。发布源码为 `fa552052d75955590c7447c240edd6e504283238`。安装包 `dsh-orchestra-0.2.5.tgz` 的 SHA-256 为 `bebe3c0afd8081e2f0a85feb4e288a3d4b801e770231b6ceca445cde70bbb510`。

## 独立复审

第一轮检查 `e24a679`，第二轮复核 `73341cc`。用户在验收期间追加角色详情体验，第三轮增量检查 `aaa7423`，第四轮复核 `fa55205`。共记录 2 项 P1、2 项 P2，均已修复并复核。专项代码审查通过，结束本次收敛审计。不新增或改签 G1 至 G5。独立审查仅针对代码和测试覆盖，以下运行结果由实施方取得。

| 触发条件及影响 | 改动与证据 |
| --- | --- |
| 第一轮 P1 · 先后取消两个版本，前一个重新成为 Latest 时自动排队 | `src/service/plugin-updates.ts:12–19,87–96,107–114` 保留多个已取消包的摘要，兼容旧的单值。显式安排可再次选择。见 `tests/unit/plugin-updates.spec.ts:165–214` |
| 第一轮 P1 · 进度文件异常时普通检查或关闭开关可能遗失待安装记录，退出后仍安装 | `src/service/plugin-updates.ts:59–69,107–128` 和 `src/service/desktop-installer.ts:84–103` 要求撤销实际许可，无法撤销时提示失败。`tools/updater/exit-install.mjs` 重新读取版本、摘要、票据、开关、安装来源。在备份前及实际替换前复验。单测覆盖读异常和撤销失败 |
| 第一轮 P2 · 用户在后台等待时重开了 macOS 或 Linux Desktop | `tools/updater/exit-install.mjs:23–38,66–70` 检查进程，无法判定时停止安装。`tools/updater/test/exit-install.test.mjs` 覆盖 macOS 路径和 Linux 短进程名 |
| 第三轮 P2 · 从其他分区点缺少项目的提示，焦点仍在页底 | `src/client/panel/role-manager.tsx:297–303` 展示适用范围后聚焦项目选择框。保留必选限制。`tests/client/fixed-role-workbench.spec.tsx:274–277` 和隔离 Desktop 复核 |

## 边界和上下游

- 桌面设置从 `src/client/panel/settings-screen.tsx`、`plugin-updates.tsx` 经过 `src/client/dsh-task-center.tsx` 和 `dsh-task-center-api.ts` 到 `src/service/local-dsh-host.ts:531–562`。验证桌面来源、当前本机权限、请求标记、范围、路径、参数个数、操作类型及内容类型。关闭、权限变化或请求失效时中止写入。更新不依赖工作区、任务引擎或账本可用性。集成测试见 `tests/integration/plugin-updates.spec.ts`。
- `src/core/plugin-update.ts` 和 `src/service/plugin-releases.ts` 仅接受固定仓库 Latest 的唯一同名正式包。下载有超时和大小限制，只跟随一次指定资产域的跳转，不发送宿主凭据。手动检查仅取元数据，安装安排时复核版本和摘要。默认不开自动更新，主动开启后立即检查，后续按天检查。`tests/unit/plugin-updates.spec.ts` 覆盖换包、截断、重定向、版本倒退、取消、重启及网络失败。
- `src/service/desktop-installer.ts` 校验配置目录、当前安装和随 Desktop 提供的运行时。后台工作进程由 `tsdown.config.ts` 随包交付。先持久化许可记录，再允许安装。关闭前等待，退出后竞争领取许可。`tools/updater/update-dsh-orchestra.mjs` 以同一归档协议检查、备份、调用官方 CLI、核对文件并保留操作回执。失败时保留恢复依据，不回滚已迁移的用户数据。离线安装与在线安装共用校验逻辑。
- `src/client/panel/role-settings.tsx` 保留单一草稿。已有角色先打开工作说明，新建先打开基本资料。全局和项目分别生效，按字段可以恢复继承。隐藏分区的必填项缺失时切回并聚焦。搜索回车不提交，保存仍带角色标识、基础版本及完整定义。`role-choice-picker.tsx` 与 `src/core/role-options.ts:50–67` 按项目、环境和工具来源展示可选范围。已有但当前不可见的工具保留并标识。服务端 `src/service/local-dsh-host.ts:1057–1080,1122–1128` 和 `src/service/fixed-roles.ts:100–120` 继续检查授权、版本和隐藏的项目成员。未改任务准入、主脑分派、审批、记忆读写或数据库结构。

## 验证范围

- 显式任务准入检查、类型检查、构建、npm 打包及 G1 至 G5 现有证据哈希复核均通过。完整回归 297 个文件通过，4 个文件按条件跳过。2,943 项通过，12 项按配置跳过，0 项失败。角色与更新专项 38 项通过。另提供实际安装目录、归档和摘要后，`tests/e2e/package-install.spec.ts` 的 6 项全部通过，包括常规运行跳过的 2 项。未将跳过项计作通过。
- Windows 隔离 Desktop 0.2.2-rc.5 使用官方插件入口验证 GitHub v0.2.4 直链、本地 .tgz、新安装和已启用旧版替换。替换前读取原角色标识，替换后和重启后核对完整角色记录。旧版加载期间的热刷新行为取决于宿主。候选包使用 Desktop 自带命令全新安装，DevKit 0.1.12+rev4 的 doctor 返回 0，插件为 active，118 个文件与归档一致。另用独立测试目录只下调候选版本号，走真实 GitHub Latest 手动检查、下载、取消、再次确认、退出后升级到当时的 v0.2.4，保留原角色。该模拟验证不代表历史版本已经具备在线更新功能。
- 经典、终末地两套主题各验证 540、760、1040、1400、1650 像素窗口。六个分区在 1400、760、540 像素下无横向溢出或越界控件。1400 像素下放大编辑使正文区域由约 563 × 333 增至 731 × 580 像素。输入 3850 字符后切换分区、保存、回读，按去除首尾空白后的内容核对，三个工具仍在。隐藏渲染器暂停动画帧，模拟前台焦点后确认选择框获得焦点。画面使用该窗口的 DOM 和样式离线复现。空白测试配置没有外部插件，验证了原工具缺失时的展示和保留。可用目录中的勾选、筛选、项目覆盖与还原另由面板用例验证。
- 离线更新器 1.1.2 使用相同候选归档在 Windows 的 Git tar、系统 tar 下各通过 40 项，各跳过 3 个仅适用于 POSIX 的脚本用例。在 Ubuntu WSL 中带仓库清单运行全部 43 项并通过，含 3 个源码构建用例。安装失败有恢复包和操作回执，退出码正常但内容不匹配仍判定失败。
- 未在 macOS 或 Linux 桌面应用实机验收。未等待真实 24 小时或耗用模型调用。未用日用配置启动测试。安装前应先让任务停稳并正常退出，后台更新不代替宿主关闭或重启。
