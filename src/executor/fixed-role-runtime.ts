import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { ResolvedRole } from '../service/fixed-roles.ts'
import { OrchError } from '../core/errors.ts'
import type { BridgeTransport } from './bridge.ts'

type Agent=AgentHandle['agent']
export type BoundRole=ResolvedRole & {task_id:string;run_id:string}
export type RoleJob={role:BoundRole;node_run_id:string;attempt:number;action_generation:number}
const permissions=z.strictObject({tools:z.array(z.string()).max(128),skills:z.record(z.string(),z.string().max(8000)),plugins:z.array(z.string()).max(32),mcp:z.array(z.string()).max(32)})
/** Host-installed adapter. Only returns business capabilities verified for this
 * project and free of raw access to the memory store, shell, and host credentials.
 * The native DSH tool guard independently checks the original agent's definition.
 * A remote transport implements the existing executor RPC and signed evidence lifecycle. */
export type RolePeerSource={reviewCall?:(input:unknown,context:import('./fixed-role-review.ts').RoleCallContext)=>Promise<boolean>;scope?:(receipt:unknown)=>unknown;rework?:(input:unknown)=>unknown; readMemory?:(query:unknown,session:string,live:()=>void)=>Promise<unknown>; policy?:()=>unknown}
export type RoleRuntime={
  protocol:1
  capabilities(parent:Agent,role:BoundRole):unknown
  acquire?(parent:Agent,job:RoleJob,assertCurrent:()=>void,signal?:AbortSignal,source?:RolePeerSource):BridgeTransport|undefined|Promise<BridgeTransport|undefined>
}
export function installedRoleRuntime(ctx:Context){const port=ctx.get?.('orchestraRoleRuntime') as RoleRuntime|undefined;return port?.protocol===1&&typeof port.capabilities==='function'?port:undefined}
export function roleCapabilities(ctx:Context,parent:Agent,role:BoundRole){
  const runtime=installedRoleRuntime(ctx)
  if(!runtime)return {tools:[] as string[],skills:{} as Record<string,string>,plugins:[] as string[],mcp:[] as string[]}
  try{return permissions.parse(runtime.capabilities(parent,role))}catch{roleWait('执行端的当前项目能力尚未核验')}
}
// These host facilities can reach arbitrary files, other sessions or the memory
// database. A named project capability cannot turn them into scoped business tools.
export function genericRoleTool(name:string){
  return ['run_code','bash','shell','terminal','read','write','edit','glob','grep','read_image','skill','search_context','list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'].includes(name)
    || name.startsWith('memory_') || name.startsWith('mcp__fstools__') || name.startsWith('mcp_connector_')
}
export function roleWait(message:string):never{throw new OrchError('RESOLUTION_NOT_AVAILABLE',message,{reason:'fixed_role_wait'})}
