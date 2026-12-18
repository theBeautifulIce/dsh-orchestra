import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { AI_HOT_ROLE_TOOL } from '../core/role-options.ts'
import { isLocalRoleReadTool } from './fixed-role-tools.ts'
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

export async function readRoleSource<T>(
  read: (signal: AbortSignal) => Promise<T>, unavailable: string, cancel?: AbortSignal,
): Promise<T> {
  const deadline = AbortSignal.timeout(5000)
  const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline
  try {
    const result = await read(signal)
    signal.throwIfAborted()
    return result
  } catch {
    cancel?.throwIfAborted()
    roleWait(unavailable)
  }
}

/** An optional entry tolerates absence. It never supplies a grant. Fixed
 * workflow commands and the dedicated skill-backed reader remain mandatory. */
export function optionalTool(role: Pick<BoundRole,'optional_tools'|'optional_mcp'>,
  channel: 'tools'|'mcp', name:string, commands:readonly string[]) {
  return !commands.includes(name) && name !== AI_HOT_ROLE_TOOL
    && (channel === 'tools' ? role.optional_tools : role.optional_mcp)?.includes(name) === true
}

export function roleToolsReady(job:RoleJob, live:BoundRole, grants:ReturnType<typeof roleCapabilities>,
    commands:readonly string[], local:boolean, present:(name:string)=>boolean) {
  return (['tools','mcp'] as const).every(channel => job.role[channel].every(name => {
    if (optionalTool(job.role,channel,name,commands)) return true
    if (!live[channel].includes(name)) return false
    if (channel==='tools' && commands.includes(name)) return true
    if (local && !(channel==='tools' && name===AI_HOT_ROLE_TOOL) && !present(name)) return false
    return grants[channel].includes(name)
      || (channel==='tools' && live.endpoint==='local' && isLocalRoleReadTool(name))
  }))
}

// A paired worker sees only the intersection, even for optional entries.
// Recalculate at call review and again when consuming the review ticket.
export function peerRoleGrants<T extends {role?:BoundRole}>(policy:T|undefined, grants:ReturnType<typeof roleCapabilities>) {
  if (!policy?.role) return policy
  const role = policy.role
  return {...policy,role:{...role, tools:role.tools.filter(name=>grants.tools.includes(name)),
    mcp:role.mcp.filter(name=>grants.mcp.includes(name))}}
}
