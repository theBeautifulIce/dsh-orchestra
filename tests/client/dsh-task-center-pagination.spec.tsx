// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DshTaskCenter } from '../../src/client/dsh-task-center.tsx'
import type { GlobalTaskPage, TaskLedgerOrigin } from '../../src/core/local-task-center.ts'
import { renderPanel, taskSummary } from './harness.ts'
const origin:TaskLedgerOrigin={ledger_id:'a'.repeat(64),workspace_id:'w',session_id:'s',source_state:'available'}
function response(data:GlobalTaskPage){return Response.json({ok:true,schema_version:1,as_of_seq:0,data})}
function result(p:URLSearchParams):GlobalTaskPage{
 const offset=p.has('cursor')?2:1
 const task=taskSummary({task_id:'t'+offset,title:'任务 '+offset,lane:'running',current_run_id:null})
 return {items:p.get('view')==='decisions'?[]:[{origin,task_id:task.task_id,task}],decisions:[{origin,decision_id:'d1',task_id:'t1',run_id:'r1',title:'审批任务',kind:'pre_execution',target_summary:'请核对本次采购数据并批准',workflow_approval:true,confirm_required:true,status:'pending',created_at:'2026-11-27T00:00:00Z'}],next_cursor:offset===1&&p.get('view')!=='decisions'?'task-2':null,decision_next_cursor:'decision-2',lane_counts:{running:2,attention:0,upcoming:0,finished:0},total:2,pending_decisions:2,workspaces:[{id:'w',label:'研发'}],ledger_count:1,unavailable_ledgers:0,captured_at:'2026-11-27T00:00:00Z'}
}
it('keeps task and approval cursors separate and resets them on switching lists',async()=>{
 const calls:URLSearchParams[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{const u=new URL(String(input),'http://dsh.test');const p=new URL(u.searchParams.get('path')!,'http://local').searchParams;calls.push(p);return response(result(p))}))
 const view=await renderPanel(<DshTaskCenter/>)
 try{await view.flush();await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.at(-1)?.get('cursor')).toBe('task-2');expect(view.text()).toContain('任务 2')
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(b=>b.textContent==='审批中心')!);await view.flush();expect(calls.at(-1)?.get('view')).toBe('decisions');expect(calls.at(-1)?.has('cursor')).toBe(false);expect(view.text()).toContain('请核对本次采购数据并批准');expect(view.text()).toContain('需要二次确认');expect(view.findAll('button').some(b=>b.textContent==='办理审批')).toBe(true)
  await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.at(-1)?.get('decision_cursor')).toBe('decision-2');expect(calls.at(-1)?.has('cursor')).toBe(false)
  await view.click(view.findAll('nav[aria-label="主菜单"] button').find(b=>b.textContent==='任务')!);await view.flush();expect(calls.at(-1)?.get('view')).toBe('tasks');expect(calls.at(-1)?.has('decision_cursor')).toBe(false);expect(view.text()).toContain('任务 1')
 }finally{view.unmount();vi.unstubAllGlobals()}
})
it('returns to first page once after a real cursor expiration and keeps the notice visible',async()=>{
 const calls:URLSearchParams[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{const u=new URL(String(input),'http://dsh.test');const p=new URL(u.searchParams.get('path')!,'http://local').searchParams;calls.push(p);if(p.has('cursor'))return Response.json({ok:false,schema_version:1,as_of_seq:0,error:{code:'CURSOR_EXPIRED',message:'changed',retryable:false}},{status:410});return response(result(p))}))
 const view=await renderPanel(<DshTaskCenter/>)
 try{await view.flush();await view.click(view.findAll('button').find(b=>b.textContent==='下一页')!);await view.flush();expect(calls.filter(p=>p.has('cursor'))).toHaveLength(1);expect(calls.at(-1)?.has('cursor')).toBe(false);expect(view.text()).toContain('列表已变化，已返回第一页。');expect(view.text()).toContain('任务 1')
 }finally{view.unmount();vi.unstubAllGlobals()}
})

it('reads archived plans on demand, keeps them read only, and returns to all tasks',async()=>{
 const calls:{path:string;method:string}[]=[]
 vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const u=new URL(String(input),'http://dsh.test'),path=u.searchParams.get('path')!,p=new URL(path,'http://local');calls.push({path,method:init?.method??'GET'})
  if(p.pathname!=='/v1/local-task-center/legacy-archive')return response({...result(p.searchParams),engine_state:'active',engine_message:'旧草案已保留为历史'})
  const data=!u.searchParams.has('ledgerId')?{items:[{origin:{...origin,read_only:true},notices:[{code:'UNSTARTED_PLAN',count:1}]}],next_offset:null,unavailable:1}:p.searchParams.has('id')?{title:'旧计划',content:'原始需求，只读'}:{items:[{id:'p1',title:'旧计划',created_at:'2026-11-27T00:00:00Z'}],next_offset:null}
  return Response.json({ok:true,schema_version:1,as_of_seq:0,data})
 }))
 const view=await renderPanel(<DshTaskCenter/>),button=(text:string)=>view.findAll('button').find(b=>b.textContent===text)!
 try{await view.flush();expect(calls.filter(c=>c.path.includes('legacy-archive'))).toHaveLength(0);await view.click(button('查看历史迁移记录'));await view.flush();expect(view.text()).toContain('未启动计划 1');await view.click(button('查看'));await view.flush();expect(view.text()).toContain('旧计划');await view.click(button('查看原内容'));await view.flush();expect(view.text()).toContain('原始需求，只读');await view.click(button('返回记录列表'));await view.flush();expect(view.text()).not.toContain('原始需求，只读');await view.click(button('返回全部任务'));await view.flush();expect(view.text()).toContain('任务 1');expect(calls.every(c=>c.method==='GET')).toBe(true)}finally{view.unmount();vi.unstubAllGlobals()}
})
