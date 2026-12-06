import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'

export type DelegationBinding={task_id:string;run_id:string;node_run_id:string;attempt:number;action_generation:number;executor_session_id:string;role_id:string}
type Grant=DelegationBinding & {mode:'project';workspace:string;project_id:string;profile:string;expires_at_ms:number}
type Reader={protocol:1;isolate(agent:Agent):void;read(agent:Agent,binding:DelegationBinding,query:unknown):Promise<unknown>;readOrigin?(agent:Agent,binding:DelegationBinding,query:unknown,ticket:object):Promise<unknown>}
const approvals=new WeakMap<object,{binding:DelegationBinding;grant:()=>Grant|Promise<Grant>}>()
const originReads = new WeakMap<object, { parent: Agent; binding: DelegationBinding; grant: () => Grant }>()
export async function readOriginMemory(ctx: Context, parent: Agent, binding: DelegationBinding, query: unknown, grant: () => Grant) {
  const reader = roleMemoryReader(ctx)
  if (!reader?.readOrigin) return { status: 'unavailable' }
  const ticket = {}
  originReads.set(ticket, { parent, binding, grant })
  try { return await reader.readOrigin(parent, binding, query, ticket) }
  finally { originReads.delete(ticket) }
}
export function registerMemoryDelegation(agent:Agent,binding:DelegationBinding,grant:()=>Grant|Promise<Grant>){
  approvals.set(agent,{binding,grant})
}
export function installMemoryDelegation(ctx:Context){
  ctx.provide('orchestraMemoryDelegation',{protocol:1,authorize(agent:Agent,binding:DelegationBinding){
    const entry=approvals.get(agent)
    if(!entry||canonicalJson(entry.binding)!==canonicalJson(binding))throw new OrchError('FORBIDDEN','项目记忆委派身份不符')
    return entry.grant()
  }, authorizeOrigin(parent:Agent,binding:DelegationBinding,ticket:object){
    const entry=originReads.get(ticket)
    if(!entry||parent!==entry.parent||canonicalJson(binding)!==canonicalJson(entry.binding))throw new OrchError('FORBIDDEN','原项目记忆请求已失效')
    return entry.grant()
  }})
}
export function roleMemoryReader(ctx:Context):Reader|undefined{
  const service=ctx.get?.('orchestraMemoryReader') as Reader|undefined
  return service?.protocol===1&&typeof service.isolate==='function'&&typeof service.read==='function'?service:undefined
}
