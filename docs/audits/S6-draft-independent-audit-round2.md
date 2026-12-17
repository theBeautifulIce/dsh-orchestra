# 主脑分工建议与关联草稿 · 第 2 轮独立审计

门：DRAFT
候选提交：30710f6d7c5fa4b555b804744f757f9d2eb3b63c

## 独立复验

上一轮三项 P2 已闭合。双索引及差异原文复核，无新增 P0/P1。工程侧两文件 50 项及另 9 项隔离复演。操作侧真实浏览器组件、模拟接口。开发侧退役与结构检查、类型、构建、17 文件 252 项通过。运行环境有测试组件异步更新与 Node 本地存储实验性提示，未出现失败断言。两主题、四宽度、三状态共 24 张截图，无横向溢出。另实点 320、360、1280 像素的离开确认。

- DRAFT-01。`src/service/independent-assignment.ts` 的同一规则覆盖 `plan-advice.ts` 的建议和 `plan-assignment.ts` 的预览、保存。模型只看到候选序号、名称、独立复核的数量限制及占用。合并原角色、未保存选择与新建议之后检查岗位冲突。两份新建议相互冲突、与手动选择冲突、与已保存分工冲突都被拦截。独立实测合法移岗可以应用并单独启动。旧版不能启动，四次模拟调用合计 124 Token，没有重复计入。
- DRAFT-02。`src/client/panel/plan-assignment.tsx` 在同一份草稿和同一候选范围保留建议组件，预览时隐藏编辑器。360 像素主脑入口第二页第八份草稿与 320 像素任务页验证未发送的指令、31 Token 回执和撤销都在。撤销只还原第 7 步，第 2 步仍保留。
- DRAFT-03。`team-plan-context.ts`、`app.tsx`、`tasks-screen.tsx`、`task-plan-form.tsx` 统一离开保护。点击归档或回收站先聚焦继续编辑，Esc 保留输入，明确离开回到指定文件夹。未调用应用或启动，原稿可找回。

轻微问题 P3。已在当前任务时重按同一文件夹仍会询问离开，确认后也留在原稿，没有写入或丢失。列入流程导航体验检查。仍未使用日常 Desktop 或付费模型，当前结论限本链。

可靠性收敛阶段通过，可以进入下一阶段开发。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "DRAFT",
  "audit_round": 2,
  "candidate_commit": "30710f6d7c5fa4b555b804744f757f9d2eb3b63c",
  "conclusion": "pass",
  "p0": 0,
  "p1": 0,
  "p2": 0,
  "must_pass_total": 10,
  "must_pass_passed": 10,
  "must_pass_ids": [
    "ORIGIN",
    "DRAFT",
    "REFERENCE",
    "ADVICE",
    "CONSISTENCY",
    "ATTRIBUTION",
    "RETURN",
    "NAVIGATION",
    "PERSISTENCE",
    "REGRESSION"
  ],
  "failed_items": [],
  "notes": "岗位冲突、预览恢复与文件夹导航三项通过。"
}
```
<!-- audit-verdict:end -->
