import { OrchError, okEnvelope } from '../core/errors.ts'
import type { ConsultContext } from './brain-consult.ts'
import { requireProfileActivation } from './engine-v2-cutover.ts'
import { supervise, supervisionInput } from './handoff-supervision.ts'
import { failure } from './local-dsh-protocol.ts'
import { profileReadSources } from './local-profile-reads.ts'

export async function serveSupervision(request:Request,target:URL,c:ConsultContext){
  const query=new URL(request.url).searchParams
  if(request.method!=='POST'||target.pathname!=='/v1/local-supervision'||target.search||
     query.get('scope')!=='brain-supervision'||query.getAll('scope').length!==1||
     query.getAll('path').length!==1||[...query.keys()].some(k=>k!=='scope'&&k!=='path'))
    return failure(403,'FORBIDDEN','需要本机操作人授权。')
  try{
    const input=supervisionInput.safeParse(await request.json().catch(()=>null))
    if(!input.success)return failure(422,'PAYLOAD_SCHEMA_INVALID','请核对审批范围、申请及确认内容。')
    await c.ensureProfile()
    const engine=c.engine(),owner=c.owner
    if(!engine||!owner)return failure(503,'SERVICE_UNAVAILABLE','个人账本暂不可用。')
    const signal=AbortSignal.any([request.signal,c.stop])
    await c.verifyRoleOwner(engine,signal)
    const result=supervise(engine.service.orchestra.db,{
      actor:owner.human,secret:engine.secret,
      sources:tx=>new Map([...profileReadSources({tx,as_of_seq:0},owner,c.host.workspaceRegistry)]
        .filter(([,s])=>s.state==='available').map(([key,s])=>[key,s.origin.identity])),
      guard:tx=>{
        c.assertRoleOwner(engine,signal)
        requireProfileActivation(tx,owner,engine.secret)
      },
    },input.data)
    return Response.json(okEnvelope(0,result),{headers:{'cache-control':'no-store'}})
  }catch(error){
    return error instanceof OrchError?failure(error.httpStatus,error.code,error.message):
      failure(503,'SERVICE_UNAVAILABLE','暂时无法核对审批记录，请刷新后查看。')
  }
}
