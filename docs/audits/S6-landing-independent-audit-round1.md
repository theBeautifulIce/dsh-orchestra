# 桌面启动页独立审计 · 第 1 轮

门：LANDING
候选提交：57eb065fdfc672939a5582eab24f5e4992ac42c4

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 范围与基准

上一阶段 timeline-review2.md 无 P0/P1。本轮核对 origin/main d07c4a06de476e634bb936e596328b71dc8856c7 至 main 候选 7 文件。CodeGraph 找到 DshLocalPanel 的桌面注册，未列出任务中心调用方。codebase-memory 报元数据变化及任务中心第 133 行局部解析，已直接比对候选源码及入口。范围仅限桌面启动、优先路由、切回和展示。

## LAND-01 · P1 · ROUTING

首次索引可读且引擎活跃，src/client/dsh-task-center.tsx:171–178、307–318 自动挂载主脑。src/client/panel/team-workbench.tsx:71–76、94–111 对首次 team-list 只读请求也设置 request.current。此时无编辑、无写入，若通知位置随后送达，src/client/dsh-task-center.tsx:190–208 的退出守卫立即调用 keep，src/client/dsh-sidebar.tsx:48–55、78–84 清空本次定位，未解析来源、未进入任务，加载完成也不会自动重放。在相同窗口手点“任务”，第 251–255 行也直接返回。旧版默认任务页不经过该团队读取守卫。此处丢失本次导航，未改变审批状态或任务记录。

独立最小复现从候选原样提取 team-workbench.tsx:106–109 与 dsh-task-center.tsx:206–207、253–254，dirty=false、directory=mind、next=tasks，分别记录通知、消费及导航回调。请求在途只执行 consume，清空控制器再试执行 follow、navigate。此为原代码分支复现，未将其计为整机测试。建议只允许无草稿的首次目录只读加载被导航中止，保留编辑、提交及已过期请求保护。延迟 team-list，分别验证通知原来源、任务及运行精确打开和手动导航，释放延迟响应后仍在目标页。

## 其余复核与证据

- START。src/client/dsh-local-panel.tsx:208、228 读取首次偏好，直接 DshTaskCenter 仍默认任务。已有初始通知、索引错误或引擎未激活不自动抢占。团队目录异常有错误与刷新入口。
- RETURN。src/client/panel/display-preferences.ts:30–65 与 display-preference-settings.tsx:18–26 保存任务、总览或清除启动偏好。landP2、landP2c 第 68–98 行重载落在所选页面，慢任务索引下手动搜索仍保留。常规主脑切回任务由 dsh-task-center-lifecycle.spec.tsx 覆盖。慢团队目录属 LAND-01。
- VISUAL。实查 land-mind、land-pref、land-320 及 second- 同名图。两主题主脑、任务均可辨，启动项及下次生效说明可读，320 宽设置页无横向溢出。
- landT3.log 四文件 49 项，landType3.log 退役、结构及类型门禁，实施方报告退出 0。两主题脚本日志均 ok，只延迟任务索引，团队目录即回。分页测试第 364–391 行从总览验证延迟通知，未触发主脑启动守卫。本轮仅客户端，未改权限、审批、哈希版本、派发、代次、恢复或补偿。未签日常宿主验收。

结论：未通过。先修复启动期间通知被消耗及手动选择失效，再对该窗口复验。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "LANDING",
  "audit_round": 1,
  "candidate_commit": "57eb065fdfc672939a5582eab24f5e4992ac42c4",
  "conclusion": "fail",
  "p0": 0,
  "p1": 1,
  "p2": 0,
  "must_pass_total": 4,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "START",
    "ROUTING",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "ROUTING"
  ],
  "notes": "LAND-01 首次团队目录只读加载中会消耗通知且不打开目标，同时忽略手动任务入口。"
}
```
<!-- audit-verdict:end -->
