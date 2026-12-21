import { createApiClient, type FetchLike } from './api/client.ts'
import { taskDetailRead } from './api/task-detail-read.ts'
import type { TaskLedgerOrigin } from '../core/local-task-center.ts'
import type { PanelReceiptLocation } from '../core/receipt-location.ts'
export const localPanelBase='http://orchestra.invalid/'
export function createCenterFetcher(scope:'brain-supervision'|'brain-consult'|'task-center'|'task-manage'|'task-library'|'role-manager'|'plugin-update'|'plugin-diagnostics'='task-center',ledgerId?:string,source?:{workspaceId:string;sessionId:string}):FetchLike{
 return async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url)
  if(url.origin!==new URL(localPanelBase).origin||!(url.pathname==='/health'||url.pathname.startsWith('/v1/'))||!['GET','POST'].includes(req.method))throw new TypeError('Invalid Orchestra task request')
  const query=new URLSearchParams({scope,path:url.pathname+url.search,...(ledgerId?{ledgerId}:{}),...source})
  const headers=new Headers({'x-orchestra-request':'1'});const accept=req.headers.get('accept');if(accept)headers.set('accept',accept)
  if(req.method==='POST')headers.set('content-type','application/json')
  return window.fetch('/api/orchestra.request?'+query,{method:req.method,headers,body:req.method==='POST'?await req.text():undefined,signal:init?.signal??req.signal,credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error'})
 }
}
export const centerClient=(ledgerId?:string)=>createApiClient(localPanelBase,createCenterFetcher('task-center',ledgerId))
export async function resolveCenterOrigin(location:PanelReceiptLocation,signal?:AbortSignal){
 const client=createApiClient(localPanelBase,createCenterFetcher('task-center',undefined,{workspaceId:location.workspaceId,sessionId:location.sessionId}))
 return (await taskDetailRead('通知来源', active => client.get<TaskLedgerOrigin>('/v1/local-task-center/origin',
   {task_id:location.taskId,run_id:location.runId,decision_id:location.kind==='decision'?location.decisionId:undefined},active),signal)).data
}
