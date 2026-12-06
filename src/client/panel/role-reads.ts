import { ApiError,type ApiClient } from '../api/client.ts'

function delay(ms:number,signal:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted()
    const cancel=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},ms)
    signal.addEventListener('abort',cancel,{once:true})
  })
}

export async function roleRead<T>(read:()=>Promise<T>,client:ApiClient,signal:AbortSignal):Promise<T>{
  const delays=[200,400,800,1500,2500]
  for(let attempt=0;;attempt++){
    signal.throwIfAborted()
    try{return await read()}catch(error){
      if(!(error instanceof ApiError)||error.code!=='SERVICE_UNAVAILABLE'||attempt>=delays.length)throw error
      const status=await client.get<{engine_state?:string}>('/health',undefined,signal)
      if(status.data.engine_state!=='starting')throw error
      await delay(delays[attempt]!,signal)
    }
  }
}
