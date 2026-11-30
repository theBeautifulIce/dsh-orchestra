import { ApiError } from './client.ts'

/** Read-only deadline even when a host fetcher ignores AbortSignal. Late
 * responses cannot replace a newer scope. Never apply this to writes. */
export async function taskDetailRead<T>(label: string, read: (signal: AbortSignal)=>Promise<T>, parent?: AbortSignal, timeoutMs=15000): Promise<T> {
  const local=new AbortController()
  const signal=parent?AbortSignal.any([parent,local.signal]):local.signal
  signal.throwIfAborted()
  const timeoutError=new ApiError('OPERATION_TIMEOUT',`${label}读取超时，请重试。`,true)
  const timer=setTimeout(()=>local.abort(timeoutError),timeoutMs)
  let onAbort:()=>void=()=>{}
  const ended=new Promise<never>((_resolve,reject)=>{
    onAbort=()=>reject(signal.reason)
    signal.addEventListener('abort',onAbort,{once:true})
  })
  try { return await Promise.race([Promise.resolve().then(()=>{signal.throwIfAborted();return read(signal)}),ended]) }
  finally {clearTimeout(timer);signal.removeEventListener('abort',onAbort)}
}
