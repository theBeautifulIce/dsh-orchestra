// @vitest-environment jsdom
import {expect,it} from 'vitest'
import {act} from 'react'
import {PersonalNote} from '../../src/client/panel/personal-note.tsx'
import {createApiClient} from '../../src/client/api/client.ts'
import {createResourcesApi} from '../../src/client/api/resources.ts'
import {createFakeService,renderPanel} from './harness.ts'

it('keeps the personal draft local and scoped, including across a same-id source change',async()=>{
  const create=(scope:string,task_id='task')=>{
    const host=createFakeService(()=>({ok:true,data:{task_id,run_id:'run',digest:{scope}}}))
    return {host,api:createResourcesApi(createApiClient('http://panel.test',host.fetcher))}
  }
  const a=create('a'.repeat(64)),b=create('b'.repeat(64)),wrong=create('a'.repeat(64),'other')
  const editor=(client:typeof a)=><PersonalNote api={client.api} runId="run" taskId="task"/>
  const v=await renderPanel(editor(a))
  const field=()=>v.container.querySelector('textarea')!
  try {
    await v.flush()
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),'本机核对')
      field().dispatchEvent(new Event('input',{bubbles:true}))
    })
    await v.rerender(editor(b));await v.flush()
    expect(field().value).toBe('')
    await v.rerender(editor(wrong));await v.flush()
    expect(field()).toBeNull()
    await v.rerender(editor(a));await v.flush()
    expect(field().value).toBe('本机核对')
    await v.click(v.findAll('button')[0]!)
    await v.click(v.findAll('button')[0]!)
    expect(field().value).toBe('')
    expect(a.host.calls.every(c=>c.path==='/v1/run-trace'&&!c.params.toString().includes('本机核对'))).toBe(true)
  } finally {v.unmount()}
})
