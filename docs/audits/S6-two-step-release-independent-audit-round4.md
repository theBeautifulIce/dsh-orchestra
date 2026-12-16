# 两步派工 · 全链路验收独立审计第 4 轮

门：RELEASE
候选提交：a26e194a83c735422d2583431157761c45029c4b

请按照《工程可靠性收敛审计规范》审查我本次提交。

## 上一轮回查和本轮证据

独立审查者按源码复算并比对三份文件的 SHA-256，主审在真实服务、临时 SQLite 和确定性模型替身上复现。上轮“让两名代理”、来自前文的固定人数与“要求一个人且指定固定角色”原题恢复正常。另有两种写法仍可让执行计划偏离用户要求。

1. **P1-03**　task-requirements.ts 第 95–108 行先按冒号分隔，再连同“代理”删去人数，导致 assignment-guard.ts 第 110–132 行看不到“代理：「财务复核员」”中的角色。写成“代理为「财务复核员」”或插入空格也能复现。人数核验允许一个默认节点，task-planning.ts 第 913–914 行无角色绑定直接返回。三个反例均拿到了 started，未发生对外操作。直接紧接引号的人名对照能拦截。
2. **P1-05**　task-requirements.ts 第 124 行只检索到“代理”为止的并行要求。“请让两名代理并行整理材料，不能互相等待”以两人串行计划启动，相同工作改成“两名并行代理”则被拒绝。task-requirement-checks.ts 第 110–119 行收到并行人数 0。需要保留原句的后置修饰，并以来源独立的并行分支验证正常执行。

## 回归和边界

专项 715 项通过。第一批全量 3,183 项通过、2 项失败、4 项条件跳过，另三组未续跑。双包回退时 spawnSync tar UNKNOWN，使用同一候选包单跑原文件两项通过。另一次等写入者超过 5 秒，修复后的定向复跑通过，保留原断言。新候选需单独完成全量。

隔离 Desktop 的省略派工单交接中，23 条有 3 条完成，1 条仅计划，19 条没有运行。两条禁止读写的纯文字任务完成。[升级与回退](S6-two-step-release-round4-ledgers.csv)中既有 297 行与异常库 69 行逐行保留，混合库回退后 556 行不变，断电后仅一次尝试待核实。未试用日常库、线上模型或付费服务。独立审查者未自行运行宿主。

未通过，修复两项组合缺失后复审。

<!-- audit-verdict:begin -->
```json
{
  "schema": "audit-verdict/1",
  "gate": "RELEASE",
  "audit_round": 4,
  "candidate_commit": "a26e194a83c735422d2583431157761c45029c4b",
  "conclusion": "fail",
  "p0": 0,
  "p1": 2,
  "p2": 0,
  "must_pass_total": 12,
  "must_pass_passed": 10,
  "must_pass_ids": [
    "SOURCE",
    "ORDER",
    "APPROVAL",
    "DELIVERY",
    "TOOLS",
    "HISTORY",
    "RESUME",
    "UPGRADE",
    "ROLLBACK",
    "RETIREMENT",
    "REGRESSION",
    "TIMING"
  ],
  "failed_items": [
    "ORDER",
    "REGRESSION"
  ],
  "notes": "角色限定和后置并行修饰仍有遗漏，需再次独立审计。"
}
```
<!-- audit-verdict:end -->
