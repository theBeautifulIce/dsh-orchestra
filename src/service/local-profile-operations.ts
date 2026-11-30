import { AsyncLocalStorage } from 'node:async_hooks'
import { OrchError } from '../core/errors.ts'
import type { Db, Tx } from '../infra/sqlite/driver.ts'
import { localAuthorityScope } from './local-task-authority.ts'
import { isProfileLedger } from './local-profile-authority.ts'

// The context belongs to one authenticated request, one writer connection and
// one operation ID. Background work spawned during a command must not inherit
// authorization for a different command or database.
type OperationContext = { raw:Db['raw']; operationId:string; sourceScope:string; assertCurrent?:()=>void; active:boolean }
const operationContext=new AsyncLocalStorage<OperationContext>()
export function withLocalProfileOperation<T>(db:Pick<Db,'raw'>,sourceScope:string,operationId:string|undefined,fn:()=>T,assertCurrent?:()=>void):T {
  if(!operationId)return fn()
  const ctx:OperationContext={raw:db.raw,operationId,sourceScope,assertCurrent,active:true}
  return operationContext.run(ctx,()=>{
    try{
      const result=fn()
      if(result instanceof Promise){
        // Return the original value type; deactivate only after the async command
        // has settled, including a rejected promise. Detached jobs cannot reuse it.
        return result.finally(()=>{ctx.active=false}) as T
      }
      ctx.active=false
      return result
    }catch(error){ctx.active=false;throw error}
  })
}
export function currentProfileOperationScope(tx:Tx,operationId:string,explicit?:string):string|undefined {
  if(!isProfileLedger(tx))return undefined
  const current=operationContext.getStore()
  const matching=current?.raw===tx.raw&&current.operationId===operationId
  if(matching&&!current.active)throw new OrchError('FORBIDDEN','认证命令上下文已结束')
  if(matching)current.assertCurrent?.()
  const inherited=matching?current.sourceScope:undefined
  if(explicit&&inherited&&explicit!==inherited)throw new OrchError('FORBIDDEN','命令来源与认证请求不一致')
  const scope=explicit??inherited
  return scope===undefined?undefined:localAuthorityScope(tx,scope)
}
export function assertProfileOperationAccess(tx:Pick<Tx,'get'>,operationId:string,scope:string):void {
  const actual=tx.get<{source_scope:string}>('SELECT source_scope FROM local_operation_sources WHERE operation_id=?',[operationId])
  if(!actual||actual.source_scope!==scope)throw new OrchError('FORBIDDEN','操作回执不属于当前获准来源')
}
export function assertProfileReceiptNotScoped(tx:Pick<Tx,'get'>,operationId:string):void {
  if(isProfileLedger(tx)&&tx.get('SELECT 1 FROM local_operation_sources WHERE operation_id=?',[operationId]))throw new OrchError('FORBIDDEN','读取认证操作回执需要受信来源')
}
export function bindProfileOperation(tx:Tx,operationId:string,scope:string):void {
  localAuthorityScope(tx,scope)
  tx.run('INSERT INTO local_operation_sources(operation_id,source_scope) VALUES(?,?)',[operationId,scope])
}
