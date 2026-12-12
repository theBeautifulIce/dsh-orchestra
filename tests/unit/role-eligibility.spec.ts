import { expect, it } from 'vitest'
import { workflowCommands, roleIneligibility } from '../../src/core/role-eligibility.ts'

it('uses the same fixed command boundary for a candidate, preview and session', () => {
  const commands=workflowCommands(['check','hidden','check'],['hidden'])
  expect(commands).toEqual(['check'])
  const step={commands,development:false,restricted:false,noWorkspaceRead:false,allowsIndependent:false}
  const role={tools:['check','bili_hot'],mcp:[],skills:[],template:{require_attachment:false},endpoint:'local' as const}
  expect(roleIneligibility(role,step)).toBeUndefined()
  const local={...role,skills:['calculator','reader']}
  const offline={...step,commands:[],noWorkspaceRead:true,restricted:true}
  expect(roleIneligibility(local,{...offline,embeddedSkills:['calculator']})).toContain('本机技能')
  expect(roleIneligibility(local,{...offline,embeddedSkills:local.skills})).toBeUndefined()
  expect(roleIneligibility(local,{...offline,noWorkspaceRead:false})).toBeUndefined()
  const author={...role,template:{require_attachment:true}}
  expect(roleIneligibility(author,{...step,attachmentAvailable:false})).toContain('正式附件')
  expect(roleIneligibility(author,{...step,attachmentAvailable:true})).toBeUndefined()
  expect(roleIneligibility({...role,tools:['bili_hot']},step)).toContain('固定命令')
  expect(roleIneligibility({...role,tools:['check','hidden']},{...step,selected:['hidden']})).toContain('未授权')
  expect(roleIneligibility(role,{...step,development:true})).toContain('研发')
  expect(roleIneligibility({...role,endpoint:'independent'},step)).toContain('独立执行端')
  expect(roleIneligibility({...role,endpoint:'independent'},{...step,allowsIndependent:true})).toBeUndefined()
  expect(roleIneligibility({...role,mcp:['mcp__fstools__read_text_file']},step)).toContain('限域')
  expect(roleIneligibility({...role,tools:['orchestra_public_read']},{...step,commands:[],restricted:true})).toContain('访问限制')
})
