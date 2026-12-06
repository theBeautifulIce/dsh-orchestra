import { connect,createServer,type TLSSocket } from 'node:tls'
import { z } from 'zod'
import { ARTIFACT_MAX_BYTES } from '../core/artifact-limits.ts'
import { roleBindingSchema,roleSettingsSchema } from '../core/fixed-role.ts'
import { OrchError } from '../core/errors.ts'
import type { RoleJob,RolePeerSource } from './fixed-role-runtime.ts'
import type { BridgeTransport,BridgeEvent,SpawnResult } from './bridge.ts'

type Certificates={key:Buffer|string;cert:Buffer|string;ca:Buffer|string}
const id=z.string().min(1).max(256)
const jobSchema=z.strictObject({node_run_id:id,attempt:z.number().int().positive(),action_generation:z.number().int().positive(),
  role:roleSettingsSchema.extend({...roleBindingSchema.shape,name:id,task_id:id,run_id:id})})
const methods=new Set(['executor.spawn','executor.subscribe','executor.send','executor.page','executor.state','executor.cancel','executor.whenIdle','executor.toolResult','executor.dispose'])
// Lifecycle observation is still needed after the tool fence closes, to prove
// the very same actor stopped. These RPCs cannot start work or read a result.
const cleanup=new Set(['executor.cancel','executor.dispose','executor.whenIdle','executor.state'])
const limit=6*ARTIFACT_MAX_BYTES+65536
const frameSchema=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('request'),id:z.number().int().positive(),method:id,body:z.unknown()}),
  z.strictObject({type:z.literal('response'),id:z.number().int().positive(),body:z.unknown().optional(),failed:z.literal(true).optional()}),
])
function refused(message:string){return new OrchError('FORBIDDEN',message)}
function matchPin(socket:TLSSocket,pin:string) {
  return socket.authorized && /^([0-9a-f]{2}:){31}[0-9a-f]{2}$/iu.test(pin) && socket.getPeerCertificate().fingerprint256===pin.toUpperCase()
}

/** One authenticated stream per attempt. Both ends can ask for a live grant,
 * including while the opposite end is waiting for a tool or model to finish. */
function channel(socket:TLSSocket,handle:(method:string,body:unknown)=>Promise<unknown>){
  const lifetime=new AbortController()
  const pending=new Map<number,{resolve(v:unknown):void;reject(e:Error):void;timer:ReturnType<typeof setTimeout>}>()
  let chunks:Buffer[]=[],buffered=0,serial=0,lastInbound=0,inflight=0
  function send(value:unknown){
    const bytes=Buffer.from(JSON.stringify(value)+'\n')
    if(lifetime.signal.aborted||bytes.length>limit||socket.writableLength>limit*2)throw refused('独立端消息不可用')
    socket.write(bytes)
  }
  function close(){
    if(lifetime.signal.aborted)return
    lifetime.abort()
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(refused('独立端连接已关闭'))}
    pending.clear();socket.destroy()
  }
  function consume(raw:Buffer){
    const frame=frameSchema.parse(JSON.parse(raw.toString('utf8')))
    if(frame.type==='response'){
      const p=pending.get(frame.id)
      if(!p)throw refused('独立端收到未知响应')
      pending.delete(frame.id);clearTimeout(p.timer)
      if(frame.failed)p.reject(refused('独立端拒绝本次请求'));else p.resolve(frame.body)
      return
    }
    if(frame.id<=lastInbound||inflight>=24)throw refused('独立端请求无效')
    lastInbound=frame.id;inflight++
    void Promise.resolve().then(()=>handle(frame.method,frame.body)).then(
      body=>send({type:'response',id:frame.id,body:body??null}),
      ()=>send({type:'response',id:frame.id,failed:true}),
    ).catch(close).finally(()=>inflight--)
  }
  socket.on('error',close).on('close',close).on('data',(chunk:Buffer)=>{
    try{
      let offset=0
      while(offset<chunk.length){
        const end=chunk.indexOf(10,offset),piece=chunk.subarray(offset,end<0?chunk.length:end)
        buffered+=piece.length
        if(buffered>limit)throw refused('独立端消息超限')
        chunks.push(piece)
        if(end<0)break
        consume(chunks.length===1?piece:Buffer.concat(chunks,buffered))
        chunks=[];buffered=0;offset=end+1
      }
    }catch{close()}
  })
  function request(method:string,body:unknown,timeout=30000){
    return new Promise<unknown>((resolve,reject)=>{
      if(lifetime.signal.aborted||pending.size>=24){reject(refused('独立端当前不可用'));return}
      const id=++serial,timer=setTimeout(close,timeout)
      pending.set(id,{resolve,reject,timer})
      try{send({type:'request',id,method,body})}catch{close()}
    })
  }
  return {request,close,signal:lifetime.signal}
}
type Connection=ReturnType<typeof channel>
export type PeerAddress={tls:Certificates;host:string;port:number;servername:string;serverFingerprint:string}
export async function connectRolePeer(address:PeerAddress,job:RoleJob,assertCurrent:()=>void,signal?:AbortSignal,source?:RolePeerSource):Promise<BridgeTransport&{close():void}> {
  assertCurrent();signal?.throwIfAborted()
  const socket=connect({...address.tls,host:address.host,port:address.port,servername:address.servername,rejectUnauthorized:true,minVersion:'TLSv1.3'})
  const close=()=>socket.destroy()
  signal?.addEventListener('abort',close,{once:true})
  socket.once('close',()=>signal?.removeEventListener('abort',close))
  const deadline=setTimeout(close,5000)
  try{
    await new Promise<void>((resolve,reject)=>{socket.once('secureConnect',resolve);socket.once('error',reject);socket.once('close',()=>reject(refused('独立端握手未完成')))})
    if(!matchPin(socket,address.serverFingerprint))throw refused('独立端证书身份不匹配')
    let instruction:string|undefined
    let fence:(()=>boolean)|undefined
    let session:string|undefined,agent:string|undefined,closed=false
    const live=()=>{assertCurrent();signal?.throwIfAborted();if(closed||fence&&!fence())throw refused('角色尝试的权限已结束')}
    const peer=channel(socket,async(method,body)=>{
      live()
      if(method==='authorize')return true
      if(method==='policy'&&source?.policy)return source.policy()
      if(!agent)throw refused('执行端子会话尚未登记')
      if(method==='scope'&&source?.scope){const receipt=body as {node_run_id?:unknown;attempt?:unknown;action_generation?:unknown;executor_session_id?:unknown}|null;if(receipt?.node_run_id!==job.node_run_id||receipt.attempt!==job.attempt||receipt.action_generation!==job.action_generation||receipt.executor_session_id!==session)throw refused('执行端能力回执身份不符');return source.scope(body)}
      if(method==='reviewCall'&&session&&fence&&instruction!==undefined&&source?.reviewCall){
        const value=await source.reviewCall(body,{session,instruction,live,signal:peer.signal});live();return value
      }
      if(method==='memoryRead'&&session&&fence&&job.role.memory==='project'&&source?.readMemory){const result=await source.readMemory(body,session,live);live();return result}
      if(method==='rework'&&source?.rework){const r=await source.rework(body);live();return r}
      throw refused('不支持的委派请求')
    })
    const bound=await peer.request('bind',{protocol:2,job},5000)
    if(bound!==2)throw refused('独立端需要支持逐次审核和母端记忆的版本')
    live()
    return {
      close(){closed=true;peer.close()},
      fenceAttemptTools(b,mayUseTools,stop){
        if(!agent||b.executorAgentId!==agent||b.executorSessionId!==session||b.nodeRunId!==job.node_run_id||b.attempt!==job.attempt||b.actionGeneration!==job.action_generation)return false
        fence=()=>!stop.aborted&&mayUseTools();return true
      },
      async request<T>(method:string,params:unknown){
        if(!methods.has(method))throw refused('不支持的执行桥方法')
        if(!cleanup.has(method))live()
        if(method==='executor.send'){const p=params as {executorAgentId:string;attempt:number;instruction:string};if(p.executorAgentId!==agent||p.attempt!==job.attempt||typeof p.instruction!=='string')throw refused('审核任务身份不符');instruction=p.instruction}
        const value=await peer.request(method,params)
        if(method==='executor.spawn'){const r=value as SpawnResult;session=r.sessionId;agent=r.agentId}
        if(!cleanup.has(method)){try{live()}catch(e){peer.close();throw e}}
        if(method==='executor.dispose'){closed=true;peer.close()}
        return value as T
      },
      async *listen(params,stop){
        let fromSeq=params.fromSeq
        while(!stop.aborted&&!peer.signal.aborted){
          live()
          const event=await peer.request('next',{...params,fromSeq}) as BridgeEvent|null
          if(stop.aborted)return
          live()
          if(event){if(!Number.isSafeInteger(event.seq)||event.seq<=fromSeq)throw refused('独立端事件次序错误');fromSeq=event.seq;yield event}
        }
      },
    }
  }catch(e){socket.destroy();throw e}finally{clearTimeout(deadline)}
}
export type RolePeerOptions={
  tls:Certificates;host:string;port:number;clientFingerprint:string
  /** Must independently authorize the project and capabilities. Each business
   * tool checks authorize() before execution and before returning its result. */
  open:(job:RoleJob,authorize:()=>Promise<void>,signal:AbortSignal,origin:(method:'policy'|'rework'|'memoryRead'|'scope'|'reviewCall',body?:unknown)=>Promise<unknown>)=>Promise<BridgeTransport>
}
export async function startRolePeer(options:RolePeerOptions){
  const sockets=new Set<TLSSocket>()
  const server=createServer({...options.tls,requestCert:true,rejectUnauthorized:true,minVersion:'TLSv1.3',handshakeTimeout:5000},socket=>{
    if(!matchPin(socket,options.clientFingerprint)||sockets.size>=16){socket.destroy();return}
    sockets.add(socket)
    let job:RoleJob|undefined,bridge:BridgeTransport|undefined,actor:SpawnResult|undefined,spawned=false,disposed=false
    const authorize=async()=>{if(await peer.request('authorize',{},5000)!==true)throw refused('原项目授权已撤回')}
    const release=async()=>{
      if(!bridge||!actor||disposed)return
      disposed=true
      const params={executorAgentId:actor.agentId,attempt:job!.attempt}
      try{await bridge.request('executor.cancel',params)}finally{await bridge.request('executor.dispose',params)}
    }
    const peer:Connection=channel(socket,async(method,raw)=>{
      if(method==='bind'){
        if(job)throw refused('同一连接只能绑定一个尝试')
        job=z.strictObject({protocol:z.literal(2),job:jobSchema}).parse(raw).job
        if(job.role.endpoint!=='independent')throw refused('任务未批准独立执行端')
        await authorize();bridge=await options.open(job,authorize,peer.signal,(method,body)=>peer.request(method,body??{},method==='reviewCall'?15*60_000:30_000));await authorize();return 2
      }
      if(!job||!bridge||!raw||typeof raw!=='object')throw refused('独立端未绑定')
      const p=raw as Record<string,unknown>
      if(!cleanup.has(method))await authorize()
      if(method==='executor.spawn'){
        if(spawned||p.nodeRunId!==job.node_run_id||p.attempt!==job.attempt||p.actionGeneration!==job.action_generation||p.inheritHistory!==false)throw refused('独立端尝试身份不符')
        spawned=true;actor=await bridge.request<SpawnResult>(method,p)
        if(peer.signal.aborted){await release();throw refused('连接已结束')}
        try{await authorize()}catch(e){await release();throw e}
        return actor
      }
      if(!actor||p.executorAgentId!==actor.agentId||p.attempt!==undefined&&p.attempt!==job.attempt)throw refused('执行子会话不属于本尝试')
      if(method==='next'){
        if(!Number.isSafeInteger(p.fromSeq)||(p.fromSeq as number)<0)throw refused('事件游标无效')
        const timeout=AbortSignal.timeout(750),cancel=AbortSignal.any([timeout,peer.signal])
        try{for await(const e of bridge.listen({executorAgentId:actor.agentId,attempt:job.attempt,fromSeq:p.fromSeq as number},cancel)){await authorize();return e}}
        catch(e){if(!timeout.aborted)throw e}
        return null
      }
      if(!methods.has(method))throw refused('不支持的执行桥方法')
      const result=await bridge.request(method,p)
      if(method==='executor.dispose')disposed=true
      if(!cleanup.has(method))await authorize()
      return result
    })
    const bindDeadline=setTimeout(()=>{if(!bridge)peer.close()},5000)
    socket.once('close',()=>{clearTimeout(bindDeadline);sockets.delete(socket);void release().catch(()=>{})})
  })
  server.maxConnections=32
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port,options.host,resolve)})
  const address=server.address()
  if(!address||typeof address==='string')throw refused('独立端未能监听')
  return {port:address.port,close:async()=>{for(const socket of sockets)socket.destroy();await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))}}
}
