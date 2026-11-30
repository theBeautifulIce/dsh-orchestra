import { relative } from 'node:path'
import { ledgerIdentity, type LedgerOrigin, type RegistryWorkspace, type LocalRegistry } from './local-task-ownership.ts'

export type LiveSourceRegistry = LocalRegistry & { get(id:string): RegistryWorkspace | undefined }
export type LiveSourceAgent = { session: { id:string; header: { cwd?: string | null; origin?: unknown; parentSession?: unknown } } }

/** Resolve the current registry, not an old selection. In particular, a
 * duplicated session association is ambiguous even when the requested workspace
 * still contains it. Never let the caller choose between those associations. */
export function liveSourceWorkspace(registry:LiveSourceRegistry, sessionId:string, workspaceId?:string):RegistryWorkspace|undefined {
  if(!sessionId || registry.archivedSessionIds.includes(sessionId))return
  const owners=registry.list().filter(w=>w.sessionIds.includes(sessionId))
  if(owners.length!==1)return
  const owner=owners[0]!
  if(workspaceId!==undefined&&owner.id!==workspaceId)return
  const fresh=registry.get(owner.id)
  if(!fresh||fresh.id!==owner.id||fresh.path!==owner.path||!fresh.sessionIds.includes(sessionId)||!fresh.path)return
  return fresh
}

/** This produces the execution origin, not an authenticated human grant. The
 * live host must provide object identity for the current Agent. */
export function liveSourceBinding<A extends LiveSourceAgent>(registry:LiveSourceRegistry,human:string,agent:A,current:A|undefined):LedgerOrigin|undefined {
  const {id,header}=agent.session
  if(agent!==current||header.origin==='subagent'||header.parentSession||!header.cwd)return
  const workspace=liveSourceWorkspace(registry,id)
  if(!workspace||relative(workspace.path,header.cwd)!=='')return
  return {identity:ledgerIdentity(workspace,id,human),workspaceId:workspace.id,workspacePath:workspace.path,sessionId:id}
}

/** Persisted ownership is necessary but not sufficient. Each execution or
 * planning call must agree with the live native host; no default Agent and no
 * implicit workspace selection are allowed here. */
export function resolveLiveLocalSource<A extends LiveSourceAgent>(registry:LiveSourceRegistry,human:string,expected:LedgerOrigin,agent:A|undefined):A|undefined {
  if(!agent||agent.session.id!==expected.sessionId)return
  const binding=liveSourceBinding(registry,human,agent,agent)
  return binding?.identity===expected.identity&&binding.workspaceId===expected.workspaceId&&binding.workspacePath===expected.workspacePath&&binding.sessionId===expected.sessionId?agent:undefined
}
