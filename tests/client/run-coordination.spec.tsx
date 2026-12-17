// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { PanelShell } from '../../src/client/panel/shell.tsx'
import { RunCoordination } from '../../src/client/panel/run-coordination.tsx'
import { renderPanel } from './harness.ts'

it('shows literal coordination text, uses the shared buttons, and scopes acknowledgement to the visible run',async()=>{
  const writes:{run:string|null;body:unknown}[]=[]
  const acknowledged=new Set<string>()
  const client=createApiClient('http://panel.test',async(input,init)=>{
    const url=new URL(String(input));expect(url.pathname).toBe('/v1/run-coordination')
    const run=url.searchParams.get('run_id')!
    if(init?.method==='POST'){writes.push({run,body:JSON.parse(String(init.body))});acknowledged.add(run);if(run==='second')throw Error('lost after commit')}
    const data={items:[{id:'row-'+run,kind:'blocker',state:acknowledged.has(run)?'acknowledged':'reported',revision:acknowledged.has(run)?2:1,
      source:'source',target:null,body:run+' <img src=x onerror=alert(1)>',reply:null,reason:null,created_ms:0,expires_ms:120000,evidence_strength:'none'}]}
    return {ok:true,status:200,json:async()=>({ok:true,schema_version:1,as_of_seq:1,data})} as Response
  })
  const panel=(runId:string,connected=true)=><PanelShell activeRoute="tasks" onNavigate={()=>undefined} serviceConnected={connected}><RunCoordination client={client} runId={runId} reloadVersion={0}/></PanelShell>
  const view=await renderPanel(panel('first'))
  const ack=()=>view.findAll('button').find(b=>b.textContent==='标记已知悉') as HTMLButtonElement|undefined
  try{
    await view.flush();expect(view.text()).toContain('first <img src=x onerror=alert(1)>');expect(view.findAll('img')).toHaveLength(0)
    expect(ack()?.classList.contains('ops-button')).toBe(true)
    await view.rerender(panel('first',false));expect(ack()?.disabled).toBe(true);expect(writes).toEqual([])
    await view.rerender(panel('second'));await view.flush();expect(view.text()).not.toContain('first <img');expect(view.text()).toContain('second <img')
    expect(ack()?.disabled).toBe(false);await view.click(ack()!);await view.flush()
    expect(writes).toEqual([{run:'second',body:{id:'row-second',revision:1}}]);expect(view.text()).toContain('操作人已知悉');expect(ack()).toBeUndefined();expect(view.text()).not.toContain('暂未确认知悉结果')
  }finally{view.unmount()}
})

it('keeps one authorized original open, scopes it to the exact attempt and limits long lists',async()=>{
  const {createResourcesApi}=await import('../../src/client/api/resources.ts')
  const items=Array.from({length:12},(_,i)=>({id:'r'+i,kind:'request',state:'answered',created_ms:i,body:'问题 '+i,reply:'答复 '+i,
    from:{actor:'技术编辑',title:'迁移说明',id:'source'+i,attempt:1},to:{actor:'复核员',title:'证据复核',id:'result'+i,attempt:1}}))
  const client=createApiClient('http://panel.test',async(input,init)=>{
    expect(init?.method).not.toBe('POST')
    const url=new URL(String(input)),id=url.searchParams.get('node_run_id')!
    const data=url.pathname.endsWith('coordination')?{run_id:'r',items}:{run_id:'r',selected:id,section:'outputs',page:1,counts:{outputs:1},
      items:[{run_id:'r',node_run_id:id,attempt:1}],links:[{id,evidence:'output',attempt:1,file:{run_id:id.startsWith('source')?'r':'other',artifact_id:id,sha256:'a'.repeat(64),file_name:id+'.md'}}]}
    return {ok:true,status:200,json:async()=>({ok:true,schema_version:1,as_of_seq:1,data})} as Response
  })
  const view=await renderPanel(<RunCoordination api={createResourcesApi(client)} client={client} runId="r" readOnly reloadVersion={0}/>)
  const click=async(text:string)=>{await view.click(view.findAll('button').find(b=>b.textContent===text)!);await view.flush()}
  try{
    await view.flush()
    expect(view.findAll('.ops-run-coordination li')).toHaveLength(4)
    await click('下一页')
    await click('查看迁移说明原件')
    expect(view.text()).toContain('source7.md')
    await click('查看证据复核原件')
    expect(view.text()).not.toContain('source7.md')
    expect(view.text()).not.toContain('result7.md')
    expect(view.text()).toContain('暂时无法核对原件归属')
    await click('待关注 0')
    expect(view.findAll('.ops-run-coordination li')).toHaveLength(0)
    await click('全部 12')
    expect(view.text()).toContain('问题 11')
  }finally{view.unmount()}
})

it('previews before choosing, cancels cleanly and checks an uncertain receipt with the original operation',async()=>{
  const {StepModelChoice}=await import('../../src/client/panel/model-choice.tsx')
  const {createModelEscalationApi}=await import('../../src/client/api/model-escalation.ts')
  const writes:unknown[]=[]
  let selected='primary',wrong=false
  const client=createApiClient('http://panel.test',async(input,init)=>{
    const id=new URL(String(input)).searchParams.get('node_run_id')
    const next=selected==='primary'?'backup':'primary'
    const data=init?.method==='POST'?{run_id:'run',node_run_id:'n',selected:'backup',revision:1}:
      {choice:{state:'available',current:selected,next,provider:'local',preview:{run_id:'run',node_run_id:id,expected_attempt:wrong?2:1,expected_action_generation:0,ref:next,preview_hash:'f'.repeat(64)}}}
    if(init?.method==='POST'){writes.push(JSON.parse(String(init.body)));selected='backup';if(writes.length===1)throw Error('lost')}
    return {ok:true,status:200,json:async()=>({ok:true,schema_version:1,as_of_seq:1,data})} as Response
  })
  const api=createModelEscalationApi(client)
  const panel=(connected=true,id='n',version=0)=><PanelShell activeRoute="tasks" onNavigate={()=>{}} serviceConnected={connected}>
    <StepModelChoice api={api} node={{run_id:'run',node_run_id:id,attempt:1} as import('../../src/client/api/types.ts').NodeRunView} reloadVersion={version}/>
  </PanelShell>
  const view=await renderPanel(panel())
  const btn=(text:string)=>view.findAll('button').find(b=>b.textContent===text) as HTMLButtonElement
  const click=async(text:string)=>{await view.click(btn(text));await view.flush()}
  try{
    await view.flush()
    await click('改用 backup');await click('取消')
    expect(writes).toHaveLength(0)
    await view.rerender(panel(false));await view.flush()
    expect(btn('改用 backup').disabled).toBe(true)
    await view.rerender(panel());await view.flush()
    await click('改用 backup');await click('确认更改模型')
    expect(writes).toHaveLength(1)
    await click('核对原请求 · backup')
    expect(writes[1]).toEqual(writes[0])
    expect(view.text()).toContain('已记录选择')
    await click('改用 primary')
    await view.rerender(panel(true,'other'));await view.flush()
    expect(view.text()).not.toContain('已记录选择')
    expect(btn('确认更改模型')).toBeUndefined()
    wrong=true
    await view.rerender(panel(true,'other',1));await view.flush()
    expect(view.text()).toContain('未能核对模型')
    expect(btn('改用 primary')).toBeUndefined()
    wrong=false
    await view.rerender(panel(true,'other',2));await view.flush()
    expect(view.text()).not.toContain('未能核对模型')
    expect(btn('改用 primary').disabled).toBe(false)
  }finally{view.unmount()}
})
