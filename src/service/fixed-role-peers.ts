import { existsSync,lstatSync,readFileSync,realpathSync } from 'node:fs'
import { join,relative,resolve,sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentHandle } from '@deepseek-ai/dsh-agent'
import { z } from 'zod'
import { storedRequirementsContractSchema } from '../core/task-requirements.ts'
import { canonicalJson } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import { createDshExecutor } from '../executor/dsh-host.ts'
import { startRolePeer,connectRolePeer } from '../executor/fixed-role-peer.ts'
import { genericRoleTool,roleWait,optionalTool,type RoleRuntime,type RoleJob } from '../executor/fixed-role-runtime.ts'
import type { NativeExecutionPolicy } from '../executor/dsh-execution-capabilities.ts'

type Agent=AgentHandle['agent']
type ModelLoader=NonNullable<Parameters<typeof createDshExecutor>[0]['loadModelCatalog']>
const label=z.string().trim().min(1).max(256)
const cert=z.strictObject({key:label,cert:label,ca:label})
const fingerprint=z.string().regex(/^(?:[a-f0-9]{2}:){31}[a-f0-9]{2}$/iu)
const caps=z.strictObject({tools:z.array(label).max(64),skills:z.record(label,z.string().max(8000)),plugins:z.array(label).max(32),mcp:z.array(label).max(32)})
const address=z.strictObject({host:label,port:z.number().int().min(1).max(65535),servername:label,serverFingerprint:fingerprint,tls:cert})
const project=z.strictObject({capabilities:caps,peer:address.optional(),worker_session:label.optional()})
const schema=z.strictObject({projects:z.record(z.string().regex(/^[a-f0-9]{64}$/u),project),worker:z.strictObject({host:label,port:z.number().int().min(1).max(65535),tls:cert,clientFingerprint:fingerprint}).optional()})
const empty={tools:[],plugins:[],skills:{},mcp:[]}
function denied(){return new OrchError('FORBIDDEN','独立执行端与项目授权不符')}
export function mountRolePeers(ctx:Context,profile:string,lookup:(id:string)=>Agent|undefined,models:ModelLoader,signal:AbortSignal){
  const directory=join(profile,'orchestra'),path=join(directory,'role-peers.json')
  function resource(file:string,maximum:number){
    const target=resolve(directory,file)
    const inside=relative(realpathSync(directory),realpathSync(target))
    if(!inside||inside==='..'||inside.startsWith('..'+sep)||resolve(directory,inside)!==target)throw denied()
    const stat=lstatSync(target)
    if(!stat.isFile()||stat.size>maximum)throw denied()
    return readFileSync(target)
  }
  function settings(){
    if(!existsSync(path))return {projects:{}} as z.infer<typeof schema>
    try{return schema.parse(JSON.parse(resource('role-peers.json',256*1024).toString('utf8')))}
    catch{roleWait('独立端配对文件不可读取或未通过校验')}
  }
  const tls=(files:z.infer<typeof cert>)=>({key:resource(files.key,32768),cert:resource(files.cert,131072),ca:resource(files.ca,131072)})
  const runtime:RoleRuntime={
    protocol:1,
    embeddedSkills:project=>Object.keys(settings().projects[project]?.capabilities.skills??{}),
    capabilities:(_parent,role)=>{
      try{return settings().projects[role.project]?.capabilities??empty}
      catch(error){
        if(role.endpoint!=='local')throw error
        return empty
      }
    },
    async acquire(_parent,job,live,cancel,source){
      const conf=settings().projects[job.role.project]?.peer
      if(!conf)roleWait('原项目尚未配对独立执行端')
      const signature=canonicalJson(conf)
      const current=()=>{live();signal.throwIfAborted();if(canonicalJson(settings().projects[job.role.project]?.peer??null)!==signature)throw denied()}
      return connectRolePeer({...conf,tls:tls(conf.tls)},job,current,cancel,source)
    },
  }
  ctx.provide('orchestraRoleRuntime',runtime)
  const optionsFor=(keys:readonly string[])=>{
    const registered=settings().projects
    return Object.fromEntries(keys.map(key=>{
      const c=registered[key]?.capabilities??empty
      return [key,{paired:Boolean(registered[key]?.peer),tools:c.tools.filter(t=>!genericRoleTool(t)),plugins:c.plugins,skills:Object.keys(c.skills),mcp:c.mcp.filter(t=>!genericRoleTool(t))}]
    }))
  }
  let worker:z.infer<typeof schema>['worker']
  try{worker=settings().worker}catch{return optionsFor}
  if(!worker)return optionsFor
  const workerSignature=canonicalJson(worker)
  const open=async(job:RoleJob,authorize:()=>Promise<void>,session:AbortSignal,origin:(method:'policy'|'memoryRead'|'rework'|'scope'|'reviewCall',body?:unknown)=>Promise<unknown>)=>{
    const grant=settings().projects[job.role.project]
    const parent=grant?.worker_session&&lookup(grant.worker_session)
    if(!parent||!grant?.worker_session)throw denied()
    let sourceMode:string|undefined
    let sourceModel:string|undefined
    let policy:NativeExecutionPolicy={sideEffectPolicy:'pure',role:job.role}
    async function check(){
      session.throwIfAborted();signal.throwIfAborted()
      const registered=settings()
      if(canonicalJson(registered.worker??null)!==workerSignature||registered.projects[job.role.project]?.worker_session!==grant!.worker_session||lookup(grant!.worker_session!)!==parent)throw denied()
      await authorize()
      const raw=await origin('policy') as (NativeExecutionPolicy & {permission_mode?:string;session_model_ref?:string|null})|undefined
      if(!raw?.role||raw.role.digest!==job.role.digest||raw.role.role_id!==job.role.role_id||raw.role.version!==job.role.version||raw.role.project!==job.role.project||raw.role.task_id!==job.role.task_id||raw.role.run_id!==job.role.run_id||raw.sideEffectPolicy!=='pure')throw denied()
      if(!raw.permission_mode||!['full','inherit','brain','user'].includes(raw.permission_mode)||sourceMode!==undefined&&sourceMode!==raw.permission_mode)throw denied()
      sourceMode=raw.permission_mode
      sourceModel=raw.session_model_ref??undefined
      const requirements=raw.requirementsContract&&storedRequirementsContractSchema.parse(raw.requirementsContract)
      const current=registered.projects[job.role.project]!.capabilities
      const source=raw.role
      if (job.role.plugins.some(id=>!current.plugins.includes(id)||!source.plugins.includes(id))
        ||job.role.skills.some(id=>!Object.hasOwn(current.skills,id)||!source.skills.includes(id)))throw denied()
      const intersection=(channel:'tools'|'mcp')=>job.role[channel].filter(id=>{
        if (source[channel].includes(id)&&current[channel].includes(id))return true
        if (!optionalTool(job.role,channel,id,[]) || !optionalTool(source,channel,id,[]))throw denied()
        return false
      })
      policy={sideEffectPolicy:'pure',requirementsContract:requirements,role:{...job.role,
        tools:intersection('tools'),mcp:intersection('mcp'),
        memory:job.role.memory==='project'&&source.memory==='project'?'project':'off'}}
      session.throwIfAborted()
    }
    await check()
    const host=createDshExecutor({context:ctx,models:[],loadModelCatalog:models,parentForNode:id=>id===job.node_run_id&&lookup(grant.worker_session!)===parent?parent:undefined,
      sessionExecutionModelRefForNode:()=>sourceModel,executionPermissionMode:()=> 'inherit',nativeToolPolicyForNode:()=>policy,recommend:()=>({complexity:'routine',reason:'沿用母端已批准的节点分配'}),
      pairedAttempt:{job,authorize:check,readOriginMemory:query=>origin('memoryRead',query),mode:()=>sourceMode as import('../core/execution-permissions.ts').ExecutionPermissionMode,
        reviewCall:async raw=>await origin('reviewCall',raw)===true},
      onToolScope:async receipt=>{await origin('scope',receipt)},rework:(_binding,input)=>origin('rework',input),
    })
    const close=()=>{void host.close().catch(()=>{})}
    session.addEventListener('abort',close,{once:true})
    try{await host.modelRouting.refresh?.(session);session.throwIfAborted();return host.transport}catch(e){await host.close();throw e}
  }
  // Certificate loading can fail synchronously. The entire listener setup is
  // optional and must settle separately from the host's task and role routes.
  const workerOptions=worker
  const listening=Promise.resolve().then(()=>{
    signal.throwIfAborted()
    return startRolePeer({...workerOptions,tls:tls(workerOptions.tls),open})
  })
  void listening.catch(()=>{
    if(!signal.aborted)process.emitWarning('Orchestra 独立端监听失败。请核对配对证书和监听地址。')
  })
  signal.addEventListener('abort',()=>void listening.then(s=>s.close()).catch(()=>{}),{once:true})
  return optionsFor
}
