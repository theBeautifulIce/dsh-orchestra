import { expect, it } from 'vitest'
import { workflowCommands, roleIneligibility } from '../../src/core/role-eligibility.ts'

it('uses the same fixed command boundary for a candidate, preview and session', () => {
  const commands=workflowCommands(['check','hidden','check'],['hidden'])
  expect(commands).toEqual(['check'])
  const step={commands,development:false,restricted:false,allowsIndependent:false}
  const role={tools:['check','bili_hot'],mcp:[],endpoint:'local' as const}
  expect(roleIneligibility(role,step)).toBeUndefined()
  expect(roleIneligibility({...role,tools:['bili_hot']},step)).toContain('固定命令')
  expect(roleIneligibility({...role,tools:['check','hidden']},{...step,selected:['hidden']})).toContain('未授权')
  expect(roleIneligibility(role,{...step,development:true})).toContain('研发')
  expect(roleIneligibility({...role,endpoint:'independent'},step)).toContain('独立执行端')
  expect(roleIneligibility({...role,endpoint:'independent'},{...step,allowsIndependent:true})).toBeUndefined()
  expect(roleIneligibility({...role,mcp:['mcp__fstools__read_text_file']},step)).toContain('限域')
  expect(roleIneligibility({...role,tools:['orchestra_public_read']},{...step,commands:[],restricted:true})).toContain('访问限制')
})
