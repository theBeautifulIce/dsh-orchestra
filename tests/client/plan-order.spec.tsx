// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { act } from 'react'
import { renderPanel } from './harness.ts'
import type { TaskPlanView } from '../../src/service/task-plan-schema.ts'
import type { TaskCommands } from '../../src/client/api/task-commands.ts'
import { PanelShell } from '../../src/client/panel/shell.tsx'
import { PlanAssignment } from '../../src/client/panel/plan-assignment.tsx'

it('清空与连续撤销覆盖前置、角色，返回预览后只在确认时保存一次',async()=>{
  const plan={brief:{},content_hash:'f'.repeat(64),plan_id:'draft-1'} as TaskPlanView
  const options={kind:'options',...plan,steps:['旧版差异','迁移限制'].map((title,i)=>({
    id:'s'+i,title,ordinal:i+1,current:'资料员',eligible:['r1'],dependencies:[],
  })),roles:[{id:'r1',version:2,name:'技术编辑'}],teams:[],order:{choices:[[1,2],[2,1]]}}
  const onPlan=vi.fn()
  const next={plan_id:'draft-2',content_hash:'e'.repeat(64)}
  const planAssignment=vi.fn(async c=>{
    if(c.action==='options')return options
    if(c.action==='preview')return {kind:'preview',...plan,preview_hash:next.content_hash,changes:[]}
    return {kind:'applied',plan:next}
  })
  const view=await renderPanel(<PanelShell serviceConnected activeRoute="tasks" onNavigate={()=>{}} streamStatus="polling">
    <PlanAssignment plan={plan} commands={{planAssignment} as unknown as TaskCommands}
      disabled={false} onEditing={()=>{}} onPlan={onPlan}/>
  </PanelShell>)
  try {
    const click=(text:string)=>view.click(view.findAll('button').find(e=>e.textContent===text)!)
    const select=async(el:Element,v:string)=>act(async()=>{
      ;(el as HTMLSelectElement).value=v
      el.dispatchEvent(new Event('change',{bubbles:true}))
    })
    await click('选择团队与分工')
    await select(view.findAll('.pa-order select')[0]!,'s0')
    await select(view.findAll('.pa-order select')[1]!,'s1')
    await click('添加前置')
    const role=view.findAll('[aria-label="第 2 步执行角色"]')[0] as HTMLSelectElement
    await select(role,'r1')
    await click('清空本次选择')
    expect(role.value).toBe('')
    expect(view.text()).not.toContain('撤销第 1 项')
    await click('撤销上次调整')
    expect(role.value).toBe('r1')
    await click('撤销上次调整')
    expect(role.value).toBe('')
    expect(view.text()).toContain('撤销第 1 项')
    await select(role,'r1')
    await click('预览变更')
    await click('继续编辑')
    expect(role.value).toBe('r1')
    await click('预览变更')
    expect(onPlan).not.toHaveBeenCalled()
    await click('应用到草稿')
    expect(onPlan).toHaveBeenCalledExactlyOnceWith(next)
    expect(planAssignment.mock.calls.map(([c])=>c.action)).toEqual(['options','preview','preview','apply'])
    expect(planAssignment.mock.calls.at(-1)?.[0]).toMatchObject({order:[{before:'s0',after:'s1'}],
      assignments:[{node_id:'s1',role_id:'r1',version:2}],preview_hash:next.content_hash,confirmed:true})
  }finally{view.unmount()}
})
