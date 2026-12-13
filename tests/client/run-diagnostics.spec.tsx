// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { RunDiagnostics } from '../../src/client/panel/run-diagnostics.tsx'
import { diagnosticsPath } from '../../src/core/run-diagnostics.ts'
import { renderPanel } from './harness.ts'

it('starts compact, drills into a run, filters problems and requires explicit confirmation before clearing', async()=>{
  const actions:unknown[]=[]
  const trace='0123456789abcdef'
  let enabled=true,revision=1
  vi.stubGlobal('fetch',async(input:RequestInfo|URL, init:RequestInit)=>{
    const query=new URL(String(input),'http://localhost').searchParams
    expect(query.get('scope')).toBe('plugin-diagnostics')
    expect(query.get('path')).toBe(diagnosticsPath)
    expect(new Headers(init.headers).get('x-orchestra-request')).toBe('1')
    const action=JSON.parse(String(init.body))
    actions.push(action)
    if(action.action==='set'){enabled=action.enabled;revision++}
    const clear=action.action==='clear'
    return Response.json({ok:true,schema_version:1,as_of_seq:0,data:{
      enabled,revision,retained:clear?0:1,dropped:0,more:false,groups:[],
      counts:{success:0,runs:0,problems:clear?0:1,slow:0,memory:0,reused:0},
      rows:clear?[]:[{id:9,at:Date.now(),kind:'progress',outcome:'wait',trace,step:null,subject:null,
        reason:'no_progress',detail:'observe',ms:6000,completed:1,failed:3,nextMs:null,amount:1}],
    }})
  })
  const view=await renderPanel(<RunDiagnostics/>)
  try{
    const click=async(t:string)=>{await view.click(view.findAll('button').find(el=>el.textContent?.includes(t))!);await view.flush()}
    await view.flush()
    expect(view.text()).not.toContain('主脑进度复查')
    await click('查看运行记录')
    expect(view.text()).toContain('没有新进展 · 停止新操作并核验')
    await click('运行 01234567')
    expect(actions.at(-1)).toMatchObject({action:'query',query:{trace}})
    await view.click(view.findAll('[type=checkbox]')[0]!)
    await view.flush()
    expect(actions.at(-1)).toMatchObject({query:{trouble:true}})
    await click('记录中')
    expect(actions.at(-1)).toEqual({action:'set',enabled:false,revision:1})
    const n=actions.length
    await click('清理记录')
    await click('取消清理')
    expect(actions).toHaveLength(n)
    await click('清理记录')
    await click('确认清除诊断')
    expect(actions.at(-1)).toEqual({action:'clear',revision:2})
    expect(view.text()).toContain('当前范围还没有记录')
  } finally {view.unmount();vi.unstubAllGlobals()}
})
