import { classifyDevelopmentCheck } from './development-contract.ts'
/** Presentation derived from host execution facts. Never use skipped rows as tool evidence. */
export type DevelopmentPhase = 'ready_edit'|'ready_analysis'|'ready_verify'|'repair_required'|'sealed'|'blocked'
export function developmentPhase(role:'analysis'|'edit'|'verify',state:{sealed:boolean;repair:boolean;blocked:boolean}):DevelopmentPhase{
  if(state.sealed)return 'sealed'
  if(state.blocked)return 'blocked'
  if(role==='verify')return state.repair?'repair_required':'ready_verify'
  return role==='edit'?'ready_edit':'ready_analysis'
}
export function developmentActions(phase:DevelopmentPhase,role:'analysis'|'edit'|'verify',hasEvidence:boolean):string[]{
  const actions=['info']
  if(phase==='ready_edit')actions.push('list','read','write','seal')
  if(phase==='ready_analysis')actions.push('list','read')
  if(phase==='ready_verify')actions.push('list','verify')
  if(phase==='repair_required')actions.push('list','read','write','verify')
  if(phase==='sealed'&&role!=='analysis')actions.push(role==='edit'?'seal':'verify') // idempotent replay only
  if(hasEvidence)actions.push('read_evidence')
  return actions
}
export function developmentCheckStatuses<T extends {id:string;command_sha256:string;exit_code:number|null;signal:string|null;timed_out:boolean;truncated:boolean;unchanged:boolean}>(expected:readonly {id:string;command_sha256:string}[],actual:readonly T[],terminal:boolean){
  // If evidence identity is inconsistent, do not paint unrelated checks green.
  const bound=actual.length<=expected.length&&actual.every((r,i)=>r.id===expected[i]?.id&&r.command_sha256===expected[i]?.command_sha256)
  const failFast=bound&&actual.length>0&&actual.slice(0,-1).every(r=>classifyDevelopmentCheck(r)==='passed')&&classifyDevelopmentCheck(actual.at(-1))==='failed'
  return expected.map((c,i)=>{
    const r=bound?actual[i]:undefined
    if(!r){
      const status=!bound?'unknown':!terminal?'pending':failFast?'skipped':'unknown'
      return {...c,status,reason:status==='skipped'?'前序真实检查失败':status==='unknown'?'没有可靠的当前检查执行记录':null}
    }
    const status=classifyDevelopmentCheck(r)
    return {...r,status,reason:status==='unknown'?'验证未获得确定结果（停止、超时、启动异常、输出超限或候选漂移）':null}
  })
}
