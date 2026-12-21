# 协作核验与来源 · 第 1 轮独立审计

门：VERIFYORIGIN
候选提交：8e880244640cf97be446c157517fd235db6b4678

请按照《工程可靠性收敛审计规范》审查我本次提交。优先验证上一轮问题是否真正修复，然后检查本轮修改是否引入回归。严格控制审计范围，只有有充分证据的 P0/P1 才作为阻断项。不要为了找问题而找问题，并重新判断当前阶段是否已经满足退出条件。如果已通过，请明确建议结束收敛审计，转入下一阶段开发。

## 一、基准

远端跟踪主线和审核起点 ba56b1cf7e0df0a2a65a1e4d844eb6ac00953868，本地 main 与候选 8e880244640cf97be446c157517fd235db6b4678。前一阶段 revfind-review2.md 无 P0/P1。围绕 shell.md I05–08 检查 15 个改动文件与直接上下游，初查无后续业务差异。CodeGraph 查 createCollaborationHost，codebase-memory 核对 checkScopeSource 和 15 路径，任务中心索引部分缺失和变化处回看源码及差异。

## 二、逐项复核

- SOURCE。src/service/local-dsh-service.ts:416–426 开启服务并核绑定会话，src/index.ts:249–252 衔接执行步骤。local-profile-http.ts:39–43,96–125 审核成员、请求所属范围、目标和操作回执。collaboration-source.ts:7–21 要求成员来源完整且一致，collaboration.ts:193–205 在分页前限定所有者和来源，历史混合成员拒读。fixed-role-workbench.spec.ts:810 起覆盖同一用户两个来源、混合成员回滚、重复参数拒绝、隔离注册服务下跨来源创建和读取被拒、同操作重试不重复。
- WRITER。server.ts:619–645 写入按原认证与单写通道，collaboration.ts:282–358 重核所有者、版本、时限、目标独立性、重指派条件和旧请求撤回。csP3 和 csP3c 三步跨页建范围，切换会话可继续编辑，取消授权不写，授权、重指派、采纳依次使用 1、2、5 版。重复提交和过期仍由服务裁决。动作失效退出和候选有效性待补。
- ROUTE。dsh-task-center.tsx:233–244,332–345、global-workflows.tsx:87 与 app.tsx:267–274,309–314 已接全局及原面板菜单，PanelHost 按健康能力检查，嵌入无双层标题。关闭能力显示原因且不读旧来源；两主题均在撤回请求与替代请求间双向定位。参与步骤跳转遗漏节点标识。
- VISUAL。独立查看两主题 cs-edit、cs-360、cs-result 六图。宽屏显示跨页选择和角色，360 宽度重指派有新接收方、理由、确认及取消，无横向溢出。采纳、原请求状态与指派前后角色可辨识。

## 三、可靠性

本轮未发现新的 P0/P1 阻断问题。未见放宽身份、来源、证据、版本、独立审批或实际执行门槛。下述问题是界面操作缺口，服务仍拒绝不合法选择。

## 四、待补的产品体验

均首次见本候选，按代码路径判断，均为 P2，不作为 P0/P1 工程阻断。

1. VO-01。collaboration-screen.tsx:79,149–178 仅以 id 和 revision 识别编辑失效。collaboration.ts:103–107,220–230 的重新指派候选随节点状态变化。授权表单打开时原接收方结束，刷新后请求仍 proposed 同版本，授权动作消失，继续编辑和取消表单均不可见，范围选择及其他动作仍被锁。应共享判断动作是否可用，失效后可明确结束编辑，无旧意见写入。
2. VO-02。collaboration-screen.tsx:141 和 app.tsx:312–313 点击不同参与步骤只传任务与运行，同运行三项到同一默认步骤。应带 node_run_id 定位，关闭后核对返回原按钮。
3. VO-03。collaboration-members.tsx:63–89 仅按 agent 提供勾选，已结束也能入选；collaboration.ts:173–180 对个人账本明确拒绝。建议对已知不可用运行及步骤标注、禁选并保留后端复核，兼顾旧资料状态缺失情形。

## 五、证据边界

csT5 十六文件 227 测试通过；csType4 旧准入清退和 573 文件结构检查通过，实施方报告类型检查退出 0。浏览器模拟已独立核查，隔离注册服务实测创建和读取，后续送达、接手及结论由样例提供，未在日常宿主启动或写操作。

## 六、结论

操作验收未通过，需复验 WRITER 与 ROUTE，工程未发现新增阻断。

## 七、建议

补同版本候选变化、不可选成员及指定步骤往返断言。保持现有来源及版本检查。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "VERIFYORIGIN",
  "audit_round": 1,
  "candidate_commit": "8e880244640cf97be446c157517fd235db6b4678",
  "conclusion": "fail",
  "p0": 0,
  "p1": 0,
  "p2": 3,
  "must_pass_total": 4,
  "must_pass_passed": 2,
  "must_pass_ids": [
    "SOURCE",
    "WRITER",
    "ROUTE",
    "VISUAL"
  ],
  "failed_items": [
    "WRITER",
    "ROUTE"
  ],
  "notes": "来源和视觉已核对，操作链尚需处理同版本动作失效、无效成员与指定步骤定位。"
}
```
<!-- audit-verdict:end -->
