# DSH Orchestra

[简体中文](README.md) · [English](README.en.md)　|　[Quick start](#quick-start) · [Supervision and teams](#supervision-and-teams) · [Dependency map](#dependency-map) · [Tokens and time](#tokens-and-time) · [Troubleshooting](#troubleshooting)

**Delegate work in DeepSeek Harness (DSH), follow the people and agents responsible for each step, and review the exact files they deliver.**

Suppose a bilingual release guide is almost ready. The Chinese draft omits a migration constraint. The English draft is complete. Who fixes the omission? Which reviewers need to check the change? Can you still open yesterday’s version?

Orchestra keeps assignments, execution sessions, approvals, revisions and files together in one task. The coordinating agent, called the **Brain** (主脑), plans and supervises the work. Each role hands its output to the steps that depend on it. When you return the next day, you can pick up at the step that needs attention.

![An eight-role release task with step 11 selected, its direct predecessor on the left and four handoffs on the right](docs/assets/readme/workflow.png)

*The main branch replaying a recorded run with 15 steps and 35 dependencies. A content editor revised step 11, which feeds steps 12–15. [Replay checks](docs/audits/S6-graphreal-independent-audit-round1.md)*

## Quick start

### Choose a build

| Build | What you get |
| --- | --- |
| [Release v0.2.13](https://github.com/theBeautifulIce/dsh-orchestra/releases/tag/v0.2.13) | Chat delegation, Brain supervision, roles and teams, execution metrics, approvals, file review and revisions. Use a space after `/orc`. |
| [Current main branch](#install-from-main) | Adds the dependency map, local progress queries across tasks, a team picker in the task list and protection against ordinary chat taking over a failed handoff. Screenshots on this page show main. |

> Both builds currently report `0.2.13`. Install from main for the map and the new handoff protection. The in-app release updater only installs published releases.

In DSH Desktop, open **Plugins → Add plugin** (插件 → 添加插件). Paste the [release package URL](https://github.com/theBeautifulIce/dsh-orchestra/releases/download/v0.2.13/dsh-orchestra-0.2.13.tgz) below into the package name or address field, then choose **Install → Enable now**.

```text
https://github.com/theBeautifulIce/dsh-orchestra/releases/download/v0.2.13/dsh-orchestra-0.2.13.tgz
```

You can also paste the absolute path to a downloaded `.tgz`. Keep the archive in place without extracting it. [Verify the checksum](https://github.com/theBeautifulIce/dsh-orchestra/releases/download/v0.2.13/SHA256SUMS.txt). Supported Desktop versions are the `0.2.2` line starting at `rc.5` and the `0.3.0` line starting at `rc.1`. See [package.json](package.json) for exact ranges.

### Run your first task

1. Open **Orchestra → Settings** (设置). Check connectivity, the planner and worker models, and execution permissions. The Brain follows the session model by default. Choose **跟随来源会话** to inherit the source session’s file permissions and approval policy.
2. Open a regular DSH conversation in a workspace. Send the request below. You can start without creating roles, teams or workflows.

   ```text
   /orc Reconcile three sample transactions. Income was 83.25 and 41.75. The refund was 15.50.
   Use only the figures in this message. Calculate the net amount to two decimal places.
   Deliver net.md with the inputs, calculation and result. Leave existing files untouched.
   ```

3. Check **Orchestra → Tasks** (任务) for acceptance. On main, click **查看任务状态** in the chat receipt. An initial acknowledgment means Orchestra received the request. Look for the subsequent acceptance or failure notice.
4. When the task finishes, open `net.md` in the original conversation or the task’s **Results** (结果). Verify `83.25 + 41.75 − 15.50 = 109.50`.

**Want to review the plan first?** Add “Prepare a plan only. Wait for my approval before execution.” Regular discussions stay in DSH. Orchestra manages delegated work without importing your chat history.

**Handoff protection on main.** The command also recognizes pasted Chinese text such as `/orc【发布说明】请核对版本号`. Once the plugin receives a delegation, an ambiguous command, an unverified source or an interrupted planning request stops the handoff with a notice. Ordinary chat cannot take over that work. If there is no Orchestra receipt at all, [check the plugin and existing tasks](#troubleshooting) before submitting again.

### Install from main

<details>
<summary>Windows Desktop · Use the updater included in the repository</summary>

Install Git, Node.js (`^22.19.0 || >=24.0.0`) and pnpm (`12.3.4`). Start Desktop once to initialize it. Wait for active work to settle and fully quit DSH from the tray or application menu.

Run the following in PowerShell. For an existing checkout, run `git pull --ff-only origin main` on local `main` and, if successful, start at the `$Dsh` assignment. Replace the example path with the CLI bundled with the target Desktop installation.

```powershell
git clone --branch main https://github.com/theBeautifulIce/dsh-orchestra.git
if ($LASTEXITCODE -ne 0) { throw 'Clone failed' }
Set-Location dsh-orchestra -ErrorAction Stop
$Dsh = 'D:\Apps\DeepSeekHarness\resources\runtime\cli\bin\dsh.cmd'
.\tools\updater\Update-Orchestra.ps1 -Repo (Get-Location).Path -Dsh $Dsh
```

The updater installs locked dependencies, builds and checks the package, backs up the previous plugin, installs via Desktop’s CLI and verifies every installed file. Pass `-DshHome` for a custom profile root. Reopen DSH after success and look for **依赖全图** on a task with recorded steps. [Updater options and offline recovery](tools/updater/README.md)

</details>

**For routine updates**, open **Settings → Plugin updates** (设置 → 插件更新). Manual checks are the default. Automatic checks are optional. When the update is ready, quit DSH fully and wait for installation to finish before reopening. Backups and receipts live in `DSH_HOME/orchestra-updater/operations/`. If interrupted, inspect the running processes and receipt. Keep the installation lock and data directory intact.

## Supervision and teams

### Find work that needs attention

Open **主脑 → 任务监管** and start with pending items (待处理) and work in progress (执行中). Each row identifies the current work, progress and issues. **主脑记录** shows recorded planning, reviews, checks and revision proposals without another model call.

![Brain dashboard showing 17 of 36 steps complete and a technical editor correcting the migration guide](docs/assets/readme/board.png)

| Goal | Action | What happens |
| --- | --- | --- |
| Find active roles | In 咨询主脑 keep 全部任务 · 本地查询 selected and enter `谁在执行` | A local query checks visible or filtered tasks without calling a model. |
| Check a past decision | Open 主脑记录 and follow the link to the execution | Inspect the action, recorded basis and usage. A past escalation may already be resolved. |
| Ask for advice | Select a task, enter a question and click 发送咨询 · 消耗 Token | Sends this question and the run summary. Usage is recorded separately. The task stays unchanged. |
| Adjust assignments | Open 调整任务草稿, 配置角色 or 团队指令 | Review and confirm changes in the appropriate editor. |

### Create a delivery team

A **role** holds responsibilities, model settings, tools and delivery requirements. A **team** groups roles into a division of work. A role can work alone or belong to several teams.

1. Open **主脑 → 团队指令**, select **创建新团队** and enter the request below. To configure a team by hand, use **角色管理 → 团队管理 → 新建团队**.

   > Create a software delivery team. The product manager defines acceptance criteria, the architect proposes a design, the developer implements it, QA reviews it independently, and the delivery manager summarizes results and limitations. Reuse existing roles where possible.

2. Select **生成方案 → 核对团队**. Check which roles are reused or new, review their outputs and choose **确认创建**. New roles enter the role library. To revise a team, select it first and review the changes before confirming.
3. Under **任务 → 选择团队新建任务**, select **用此团队新建任务**. Choose the workspace and conversation, describe the work, review assignments and dependencies in the draft, then confirm launch.

Team history records changes in assignments. Resolve linked drafts before deleting a team. Roles and historical tasks remain available.

## Dependency map

Go to **任务 → select a task → 依赖全图**. Select the relevant run if there are several. **A team is optional.** The map needs a readable run with recorded steps.

In the release example at the top, the editor has revised one step. Which handoffs should be checked again?

1. Search by number (`11`), range (`10-15`), step or role. **仅返工** restricts matches to revisions while keeping related dependencies visible.
2. Select step 11. The left column shows the technical editor’s step 9. The right column lists steps 12–15. Click **查看上一版** to inspect the earlier attempt.
3. Follow any number of predecessors and successors. Press `Esc` once to close the map. Click **查看步骤详情** to inspect the execution.

Yellow marks the selection, red lines show direct dependencies and dashed lines show revisions. A route through the Brain to a user requires a recorded transfer. A dotted line indicates that no user decision was found. Check **审批中心** for current requests.

**Workflow 管理** lets you design, publish and reuse workflows. The **dependency map** shows what happened in a particular run. A task-specific workflow stays with its task. Publishing a template update leaves the pinned version of active runs intact.

## Tokens and time

Open **执行统计** in a task. [See a 36-step chart](https://github.com/theBeautifulIce/dsh-orchestra/blob/main/docs/media/execution-usage.png). Each row pairs tokens with elapsed time, initially in task order.

- **Find the slowest step.** Choose 耗时从长到短, click a bar and compare the original attempt with retries.
- **Find the highest-usage role.** Select 角色, sort by Token 从高到低, open a role and drill into steps, model calls, context compaction and tool-related records.
- **Inspect Brain usage.** Expand 主脑记录 or open 跨任务记录与用量 on the Brain dashboard. Known step and Brain usage are already combined in the run total.

Overlapping execution intervals count once. Brain time sums individual calls. 未回传 means data is missing. 部分 marks incomplete totals. Tool input estimates are excluded from measured usage.

## Approvals, delivery and revisions

| Decision | Where to handle it |
| --- | --- |
| Can a tool run? | **设置 → 执行权限** defaults to full host permissions. You can inherit the source policy, require user approval per call or choose 主脑审核 · 存疑转用户. The Brain may approve only host-authorized read-only tools. |
| Did recipients read the files? | **主脑 → 交接审批与上报** supports manual decisions, escalation when uncertain and delegated checks based on read receipts. Review 交接委托记录 for requests for further evidence. |
| Can the workflow pass a human gate? | The designated reviewer checks the task, run and request in **审批中心**. Tool permissions and handoff checks leave this decision with the reviewer. |
| Is the deliverable acceptable? | Open the exact version under **结果**. Identify the file, problem and acceptance criteria when requesting a revision. Verify each corrected file. |

For example, if `migration.md` omits an upgrade restriction, request “Add the R6 prerequisites and cite the source. Check the corresponding English paragraph. Retain the other files.” Review the proposed scope before authorizing the revision. Compare the result with the preserved original.

Compatible Desktop browsers preview text and common images. HTML and SVG open as source. Download PDFs and Office files from the conversation card. If a link expires, click the filename again to recheck the source and version.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| A chat reply appears without a receipt | Check 任务 for duplicates. Verify plugin connectivity, `/orc` conflicts and model availability under 设置. Send from a regular workspace conversation. Keep a space after the command on the release build. |
| No task was created | Use **设置 → 运行诊断** to look up intake and planning events by time. Requests can leave diagnostic records before launch. |
| The map is missing or incomplete | Verify the build, selected run and step history. Click 刷新快照. Inspect steps individually if the run exceeds the map’s read limit. Missing links are never inferred. |
| A task is waiting | Inspect the queue, upstream files and 审批中心. If an external action might have completed, check 操作核验 before repeating it. |
| Returning after a shutdown | Local execution depends on DSH running. Reopen the task and inspect run history. Eligible failed tasks can preview 从失败步骤继续 or 从头重跑. Confirmation creates a new run under the same task and preserves the old one. [Recovery conditions](docs/runbook.md#超时复查和恢复失败任务) |

Use **事件日志** for task events and **运行诊断** for intake, dispatch and receipt delivery. Local diagnostics retain up to 14 days or 50,000 records. They exclude conversation text, tool arguments and file contents. Clearing diagnostics preserves tasks, approvals and deliverables.

## Development and validation

DSH supplies models, sessions and tools. Orchestra records tasks, runs, attempts and file versions in SQLite. A supervisor tracks progress, a scheduler dispatches eligible steps within capacity and receipts return to the source conversation. Collaboration messages can carry requests for help and context. Acceptance relies on registered outputs and evidence.

<details>
<summary>Check and package a local build</summary>

Run these commands from the repository root, resolving any failure before continuing.

```powershell
pnpm install --frozen-lockfile
node scripts/check-explicit-task-intake.mjs
pnpm typecheck
pnpm exec vitest run --maxWorkers=2
pnpm build
New-Item -ItemType Directory -Force .tmp/packages | Out-Null
pnpm pack --pack-destination .tmp/packages
```

Explore the [service](src/service/), [execution bridge](src/executor/), [ledger](src/infra/) and [workbench](src/client/). See the [architecture diagram](docs/assets/readme/architecture-en.svg), [supervision and collaboration](docs/implementation/task-supervisor-coordination.md) and [operations guide](docs/runbook.md).

</details>

[Desktop cases](docs/reviews/S6-session-desktop-case-matrix.md) · [Main UI review](docs/audits/S6-deltapack-independent-audit-round1.md) · [Handoff protection review](docs/audits/S6-orcintake-independent-audit-round2.md) · [Audit index](docs/orchestra-audit-ledger.md)

Each report identifies its candidate and scope. The handoff tests used a real Desktop host for interrupted planning and a controlled model for launch and duplicate submissions.

[Report a problem or suggest an improvement](https://github.com/theBeautifulIce/dsh-orchestra/issues/new) with your DSH and plugin versions, installation source, OS, reproduction steps and redacted screenshots. Remove credentials and private task content.

[MIT license](LICENSE)
