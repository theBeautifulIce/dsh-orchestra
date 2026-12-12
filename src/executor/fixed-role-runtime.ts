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
  /** List identifiers already embedded for this project. This never authorizes execution. */
  embeddedSkills?(project:string):readonly string[]
  acquire?(parent:Agent,job:RoleJob,assertCurrent:()=>void,signal?:AbortSignal,source?:RolePeerSource):BridgeTransport|undefined|Promise<BridgeTransport|undefined>
}
export function installedRoleRuntime(ctx:Context){const port=ctx.get?.('orchestraRoleRuntime') as RoleRuntime|undefined;return port?.protocol===1&&typeof port.capabilities==='function'?port:undefined}
export function roleCapabilities(ctx:Context,parent:Agent,role:BoundRole){
  const runtime=installedRoleRuntime(ctx)
  if(!runtime)return {tools:[] as string[],skills:{} as Record<string,string>,plugins:[] as string[],mcp:[] as string[]}
  try{return permissions.parse(runtime.capabilities(parent,role))}catch{roleWait('执行端的当前项目能力尚未核验')}
}
export { genericRoleTool } from '../core/role-eligibility.ts'
export function roleWait(message:string):never{throw new OrchError('RESOLUTION_NOT_AVAILABLE',message,{reason:'fixed_role_wait'})}
