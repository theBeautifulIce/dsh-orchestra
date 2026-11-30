// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { CommandSettings } from '../../src/client/panel/command-settings.tsx'
import { createApiClient } from '../../src/client/api/client.ts'
import { createClientCommandReservations, type DshCommandUi } from '../../src/client/dsh-command-reservations.ts'
import { deferred, renderPanel } from './harness.ts'
const response = (data: unknown) => Response.json({ok:true,schema_version:1,as_of_seq:0,data})
const check = (name:string,conflict=false) => ({name,available:!conflict,conflicts:conflict?[{kind:'host_command',name,label:'已有宿主命令'}]:[]})
const registry = (initial=['model']) => {
  const entries=new Set(initial)
  const service:DshCommandUi={register({name}){if(entries.has(name))throw Error('duplicate');entries.add(name);return()=>{entries.delete(name)}}}
  return {entries,manager:createClientCommandReservations(service)}
}
it('renders fixed read-only /orc and rechecks live host collisions without issuing writes',async()=>{
  const local=registry();let conflict=false;let writes=0
  const client=createApiClient('http://panel.test',async(_input,init)=>{if(init?.method==='POST')writes++;return response({name:'orc',revision:0,check:check('orc',conflict)})})
  const view=await renderPanel(<CommandSettings client={client} clientCommands={local.manager}/>)
  try{
    await view.flush();const input=view.findAll('input')[0] as HTMLInputElement
    expect(input.value).toBe('/orc');expect(input.readOnly).toBe(true)
    expect(view.text()).toContain('/orc 可用');expect(local.entries.has('orc')).toBe(true)
    expect(view.findAll('button').some(b=>b.textContent==='保存命令')).toBe(false)
    conflict=true;await view.click(view.findAll('button')[0]!);await view.flush()
    expect(view.text()).toContain('已有宿主命令');expect(writes).toBe(0)
  }finally{view.unmount();local.manager.dispose()}
  expect([...local.entries]).toEqual(['model'])
})
it('rejects stale alias response and ignores an old in-flight read after remount',async()=>{
  const local=registry();const old=deferred<Response>();let calls=0
  const client=createApiClient('http://panel.test',async()=>++calls===1?old.promise:response({name:'orc',revision:2,check:check('orc')}))
  const view=await renderPanel(<CommandSettings key="first" client={client} clientCommands={local.manager}/>)
  try{
    await view.rerender(<CommandSettings key="second" client={client} clientCommands={local.manager}/>);await view.flush()
    old.resolve(response({name:'orchestra',revision:0,check:check('orchestra')}));await view.flush()
    expect(view.text()).toContain('/orc 可用');expect(local.entries.has('orchestra')).toBe(false)
    const stale=createApiClient('http://panel.test',async()=>response({name:'go',revision:3,check:check('go')}))
    await view.rerender(<CommandSettings key="third" client={stale} clientCommands={local.manager}/>);await view.flush()
    expect(view.text()).toContain('未使用固定任务命令');expect(local.entries.has('go')).toBe(false)
  }finally{view.unmount();local.manager.dispose()}
})
it('surfaces a local client command collision',async()=>{
  const local=registry(['orc']);const client=createApiClient('http://panel.test',async()=>response({name:'orc',revision:0,check:check('orc')}))
  const view=await renderPanel(<CommandSettings client={client} clientCommands={local.manager}/>)
  try{await view.flush();expect(view.text()).toContain('/orc 不可用');expect(view.text()).toContain('客户端命令')}finally{view.unmount();local.manager.dispose()}
})
