// @vitest-environment jsdom
import { expect,it } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { createResourcesApi } from '../../src/client/api/resources.ts'
import { TaskRunSteps } from '../../src/client/panel/task-run-steps.tsx'
import { ExecutionHistory } from '../../src/client/panel/execution-history.tsx'
import { renderPanel,nodeRunView,createFakeService } from './harness.ts'

it('follows the selected branch and shows real model and tool outcomes without opening a disclosure',async()=>{
  const make=(id:string,title:string,deps:string[])=>nodeRunView({node_id:id,node_run_id:'n-'+id,title,status:'done',depends_on:deps})
  const nodes=[make('a','提取材料',[]),make('b','独立核对',[]),make('c','汇总结果',['a','b'])]
  const host=createFakeService(({params})=>{
    const id=params.get('node_run_id')!
    const event=(n:number,type:string,title:string,label:string,value:string)=>({id:n,type,title,node_run_id:id,node_id:id.slice(2),run_id:'r1',
      created_at:'2026-11-01T00:00:00Z',details:[{label,value}],attention:false})
    return {ok:true,data:params.get('before')?{items:[event(1,'executor.model_selected','选择执行模型','选定模型','起始模型')],next_before:null}:
      {items:[event(4,'bridge.tool.result','宿主返回工具结果','工具结果','成功'),event(3,'executor.model_used','实际执行模型','实际模型','model-'+id)],next_before:3}}
  })
  const api=createResourcesApi(createApiClient('http://panel.test',host.fetcher))
  const view=await renderPanel(<TaskRunSteps nodes={nodes} renderEvidence={n=><ExecutionHistory api={api} nodeId={n.node_run_id} reloadVersion={0}/>}/>)
  try{
    await view.flush()
    expect(view.container.querySelectorAll('.task-step-edges path')).toHaveLength(2)
    await view.click(view.findAll('button').find(b=>b.textContent?.includes('汇总结果'))!);await view.flush()
    expect(view.text()).toContain('model-n-c')
    expect(view.text()).not.toContain('model-n-a')
    expect(view.container.querySelector('.execution-result')?.textContent).toBe('成功')
    expect(view.container.querySelector('.execution-chain')?.closest('details')).toBeNull()
    await view.click(view.findAll('button').find(b=>b.textContent==='读取完整时间线')!);await view.flush()
    const titles=[...view.container.querySelectorAll('.execution-entry header strong')].map(e=>e.textContent)
    expect(titles).toEqual(['选择执行模型','实际执行模型','宿主返回工具结果'])
  }finally{view.unmount()}
})
