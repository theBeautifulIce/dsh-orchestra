# 整包阅读 · 第 1 轮独立审计

门：PACKAGE
候选提交：3c421f361d39d4e4184eab32ab97c03c2d5f943d

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

本地主线与候选 3c421f361d39d4e4184eab32ab97c03c2d5f943d，远端跟踪主线与基准 5240c350530965b2788439033ca712e550bab6c4。核对 7 文件改动，无后续业务差异。首轮无前轮 P0/P1。参考 shell.md E01–E07 的同运行跨页整包阅读范围。CodeGraph 查 listRunArtifacts，新增入口未入其索引，codebase-memory 核对十路径，增量与漏项直接回读源码。

## 二、逐项核对

- IDENTITY。src/client/panel/operator-records.tsx:89、flow-inline-detail.tsx:112、task-detail-screen.tsx:710 分别从记录、流程和任务进入。package-index.ts:8–30 复查任务与运行，按 src/service/queries/artifacts.ts:50–83 的 50 件分页读取，同一序号快照，拒绝来源运行不符、重复项、跨快照或反复游标。已指定版本不在时不默读新版。artifact-content.tsx 仍核对文件名、摘要和保留期。
- READ。两主题 pk4、pk4c 均从结果管理进入，完整预览后显式核对第 1 份，方向键到截断的第 2 份无法核对，搜索并读到配套文件 52。换版后明确提示且不显示原正文。仍有一处筛选后核对链路缺口，详见第四节。
- RETURN。Escape 后焦点回整包阅读，源码按触发按钮 ref 恢复。重进时已核对数 1/53，记录入口优先打开所点的那份，另两入口在相同 API 和运行下查窗口内有效版本位置。按来源对象、任务和运行隔离，无跨窗口承诺。
- VISUAL。独立查看 package、package320 与 second- 两套主题共四图。桌面六件一组，选中文件、当前顺序、总量、本窗口计数和不提交签收提示可读。320 宽度可选文件、选择后清单收起，框内无横向溢出。

## 三、工程可靠性

本轮未发现新的 P0/P1 阻断问题。操作只更改窗口内阅读标记，无审批、签署、归档、发布或替代验收。未涉及任务派发、状态迁移、来源授权、恢复及版本门禁。

## 四、体验问题

PACKAGE-P2-01，首次见此候选，未闭合。package-reader.tsx:103–110 的文本筛选和“尚未核对”均清空 acquired。若已经完整预览一份待核对文件，输入仍匹配该份的标题或勾选“尚未核对”，依旧展示该正文，组件版本键未变，artifact-content.tsx:97,106 只在读取成功时上报，自动读取不会重新执行。此时 package-reader.tsx:132 的按钮错误禁用，再选同一份也无法恢复，必须重新收起再预览。此为静态可追踪路径，现有脚本未走。建议仅在当前版本离开时失效，并检查同版筛选后标记可用、待核对模式能推进及异版不复用。

## 五、验证与限制

pkg4 旧准入及 559 文件结构检查通过，pkg5 十一文件 113 测试通过，ArtifactContent 测试有 React act 警告。tests/client/package-reader.spec.tsx 六例覆盖分页及拒绝分支。独立只读复核脚本、日志和截图，未启动桌面。浏览器证据来自受控数据的结果管理，流程与任务入口为静态核对，不代表宿主或真实签收。

## 六、结论

本阶段操作验收未通过，仅 READ 需补验。工程无新增阻断。

## 七、建议

修正同版筛选后核对状态并复验该交互。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "PACKAGE",
  "audit_round": 1,
  "candidate_commit": "3c421f361d39d4e4184eab32ab97c03c2d5f943d",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 1,
  "must_pass_total": 4,
  "must_pass_passed": 3,
  "must_pass_ids": [
    "IDENTITY",
    "READ",
    "RETURN",
    "VISUAL"
  ],
  "failed_items": [
    "READ"
  ],
  "notes": "完整预览后筛选仍命中当前文件时，核对按钮错误禁用，READ 需复验。"
}
```
<!-- audit-verdict:end -->
