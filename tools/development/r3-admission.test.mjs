import {test} from 'node:test'
import assert from 'node:assert/strict'
import {developmentConstraintConflict} from '../../src/core/development-access.ts'
import {isOrdinaryChat} from '../../tests/fixtures/legacy-admission/chat-task-intent.ts'
import {chatDeliveryPreference} from '../../src/core/chat-delivery-preference.ts'
const p={editor:{a:['a.mjs'],b:['b.mjs']},repair_files:['a.mjs'],checks:[{bin:'D:\\NodeJs\\node.exe',args:['check-a.mjs'],cwd:'.'},{bin:'D:\\NodeJs\\node.exe',args:['check-b.mjs'],cwd:'.'}]}
const c={kind:'preserve_input',quote:'不要修改测试脚本或原工作区',target:'测试脚本或原工作区'}
test('R01 exact protection clause coexists with approved isolated edits, not unrestricted writes',()=>{
 assert.equal(developmentConstraintConflict(c,p),null)
 assert.equal(developmentConstraintConflict({...c,kind:'no_workspace_files'},p),'conflict')
 for(const kind of ['no_network','no_workspace_read','read_only','no_external_send','chat_only'])assert.equal(developmentConstraintConflict({...c,kind},p),'conflict')
 assert.equal(developmentConstraintConflict(c,{...p,repair_files:['CHECK-A.MJS']}),'unproven')
 assert.equal(developmentConstraintConflict(c,{...p,checks:[{bin:'pnpm.exe',args:['test'],cwd:'.'}]}),'unproven')
 assert.equal(developmentConstraintConflict({...c,quote:'不要修改其他输入',target:'其他输入'},p),'unproven')
 assert.equal(developmentConstraintConflict({...c,quote:'不得修改任何文件',target:'原工作区'},p),'unproven')
})
test('direct arithmetic answer is ordinary chat; explicit task clauses and commands are not',()=>{
 for(const s of ['7+8等于多少？请只给出结果。','25×16等于多少？','你好'])assert.equal(isOrdinaryChat(s),true,s)
 for(const s of ['/orchestra 7+8等于多少？请只给出结果。','7+8等于多少？请执行测试并给出报告。','请编排一个算术报告：7+8等于多少？'])assert.equal(isOrdinaryChat(s),false,s)
})
test('original report delivery request binds one named original and no body paste',()=>{
 const prompt='请主动用 Orchestra 编排一个简短的普通报告：用模拟数据计算 25×16 和 48×12，核对后登记一份《算术核对报告》，只回复简短结果和完整成果链接。'
 assert.deepEqual(chatDeliveryPreference([prompt]),{names:['算术核对报告'],linksOnly:true,singleNamed:'算术核对报告'})
 assert.equal(chatDeliveryPreference([prompt,'请直接粘贴完整正文']).linksOnly,false)
 assert.equal(chatDeliveryPreference(['登记一份《A》，然后登记一份《B》，只回复简短结果和完整成果链接。']).singleNamed,undefined)
})

test('R3-03 original protection wording is accepted without losing either protected object',()=>{
 const q={...c,quote:'不得改动检查脚本和原工作区',target:'原工作区'}
 assert.equal(developmentConstraintConflict(q,p),null)
 assert.equal(developmentConstraintConflict({...q,target:'检查脚本'},p),null)
 assert.equal(developmentConstraintConflict({...q,target:'检查脚本和原工作区'},p),null)
 assert.equal(developmentConstraintConflict(q,{...p,editor:{a:['check-a.mjs']}}),'unproven')
 assert.equal(developmentConstraintConflict(q,{...p,repair_files:['CHECK-B.MJS']}),'unproven')
 for(const quote of ['不得改动检查脚本和原工作区外的文件','不得改动检查脚本和原工作区，禁止所有写入','不得修改任何文件'])assert.equal(developmentConstraintConflict({...q,quote},p),'unproven')
 assert.equal(developmentConstraintConflict({...q,kind:'read_only'},p),'conflict')
})
test('preserving first failure is compatible only with a preapproved zero repair budget',()=>{
 const q={kind:'preserve_input',quote:'实际首次验证失败即保留失败证据并收口',target:'失败证据'}
 assert.equal(developmentConstraintConflict(q,{...p,max_repair_rounds:0}),null)
 assert.equal(developmentConstraintConflict(q,{...p,max_repair_rounds:1}),'unproven')
 assert.equal(developmentConstraintConflict(q,p),'unproven')
})

test('typed repair budget is exact, not a permission grant or a free-form risk waiver',()=>{
 const c={kind:'development_repair_budget',quote:'本轮已批准的修复预算为零；实际首次验证失败即保留失败证据并收口，不得再修改或请求追加权限。',max_repair_rounds:0}
 assert.equal(developmentConstraintConflict(c,{...p,repair_files:[],max_repair_rounds:0}),null)
 for(const v of [undefined,1,2,-1,3,0.5])assert.equal(developmentConstraintConflict({...c,max_repair_rounds:v},{...p,repair_files:[],max_repair_rounds:0}),'unproven')
 assert.equal(developmentConstraintConflict(c,{...p,max_repair_rounds:0}),'unproven')
 assert.equal(developmentConstraintConflict(c,{...p,max_repair_rounds:1}),'unproven')
 assert.equal(developmentConstraintConflict({...c,max_repair_rounds:1},{...p,max_repair_rounds:1}),null)
})
