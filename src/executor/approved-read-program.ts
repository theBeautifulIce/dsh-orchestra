import { createHash } from 'node:crypto'
import { lstat, open, realpath, writeFile } from 'node:fs/promises'
import { basename, join, normalize, relative } from 'node:path'
import { z } from 'zod'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { OrchError } from '../core/errors.ts'
import type { HostRunner, ToolRegistry } from './tools.ts'
import { createWindowsReadOnlyHost } from './windows-readonly-host.ts'

const digest = z.string().regex(/^[0-9a-f]{64}$/u)
const pinned = z.strictObject({path:z.string().max(1024),sha256:digest})
const program = z.strictObject({
  id:z.string().regex(/^[a-z][a-z0-9_]{0,23}$/u),
  version:z.string().trim().min(1).max(48),
  kind:z.enum(['portable-exe','node-file']),
  main:pinned, interpreter:pinned.optional(),
  inputs:z.array(pinned).max(16),
  args:z.array(z.string().max(256).regex(/^[^\0\r\n]*$/u)).max(12),
  // A zero exit status alone is not a successful result.
  output_sha256:digest,
})
export type ApprovedReadProgram=z.infer<typeof program>
type Run=HostRunner['run']
type Authority=()=>Promise<readonly ApprovedReadProgram[]|undefined>

function refused():never {throw new OrchError('FORBIDDEN','本机程序、输入或授权已变化，未采信该程序的结果')}
const fingerprint=(p:ApprovedReadProgram)=>sha256Hex(canonicalJson(p))
export function readProgramName(p:ApprovedReadProgram) {
  return 'local_'+p.id+'_'+fingerprint(program.parse(p)).slice(0,32)
}

async function checkedCopy(pin:ApprovedReadProgram['main'],signal:AbortSignal,system=false) {
  const path=pin.path
  signal.throwIfAborted()
  if(!/^[a-z]:\\[^:\0]+$/iu.test(path)||normalize(path)!==path||/[. ](?:\\|$)/u.test(path)
    ||(await realpath(path)).toLowerCase()!==path.toLowerCase())refused()
  const before=await lstat(path)
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>(system?128:16)*1024*1024)refused()
  const file=await open(path,'r')
  try {
    const info=await file.stat()
    if(info.dev!==before.dev||info.ino!==before.ino||info.size!==before.size||info.nlink!==before.nlink)refused()
    const bytes=Buffer.alloc(info.size)
    const read=await file.read(bytes,0,bytes.length,0)
    if(read.bytesRead!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==pin.sha256)refused()
    return bytes
  }finally{await file.close()}
}

// The host supplies an authenticated, workspace-specific allowlist. Discovery
// reads descriptors only. A task, model, or document cannot register a path.
export function registerReadPrograms(registry:ToolRegistry,root:string,pins:readonly ApprovedReadProgram[],current:Authority) {
  const programs=new Map<string,Run>()
  if(process.platform!=='win32')return programs
  for(const pin of pins.slice(0,32)){
    const result=program.safeParse(pin)
    if(!result.success)continue
    const p=result.data,script=p.kind==='node-file'
    if(!p.main.path.toLowerCase().endsWith(script?'.cjs':'.exe')||script!==Boolean(p.interpreter)
      ||(p.interpreter&&basename(p.interpreter.path).toLowerCase()!=='node.exe'))continue
    const id=readProgramName(p),hash=fingerprint(p),bin='orchestra:local/'+hash
    if(registry.lookup(id))continue
    registry.register({name:id,capability:'read_only',command:{bin,args:[]}})
    programs.set(bin,async input=>{
      if(input.bin!==bin||input.args.length||relative(root,input.cwd)!==''
        ||!Number.isSafeInteger(input.timeoutMs)||input.timeoutMs<1||input.timeoutMs>3_600_000)refused()
      const timeout=AbortSignal.timeout(input.timeoutMs)
      const signal=input.signal?AbortSignal.any([timeout,input.signal]):timeout
      const check=async()=>{
        signal.throwIfAborted()
        let stop:()=>void=()=>{}
        const aborted=new Promise<never>((_,fail)=>{
          stop=()=>fail(signal.reason)
          signal.addEventListener('abort',stop,{once:true})
        })
        const list=await Promise.race([current(),aborted]).finally(()=>signal.removeEventListener('abort',stop))
        signal.throwIfAborted()
        if(!list||list.filter(v=>v.id===p.id).length!==1||!list.some(v=>v.id===p.id&&fingerprint(program.parse(v))===hash))refused()
      }
      await check()
      let command='',interpreter=''
      const host=await createWindowsReadOnlyHost(root,async view=>{
        if(p.interpreter){
          interpreter=join(view,'node.exe')
          await writeFile(interpreter,await checkedCopy(p.interpreter,signal,true),{flag:'wx',signal})
        }
        let size=0
        for(const file of [p.main,...p.inputs]){
          const bytes=await checkedCopy(file,signal)
          size+=bytes.length
          if(size>32*1024*1024)refused()
          const filename=basename(file.path)
          if(!filename||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(filename))refused()
          const dest=join(view,filename)
          await writeFile(dest,bytes,{flag:'wx',signal})
          if(file===p.main)command=dest
        }
      })
      if(!host)refused()
      try {
        await check()
        // Node normally walks ancestors of the main module. The container
        // may read only the staged regular files, never their parent profile.
        const result=await host.run({bin:script?interpreter:command,cwd:root,timeoutMs:input.timeoutMs,signal,
          args:script?['--no-addons','--preserve-symlinks-main','--max-old-space-size=96',command,...p.args]:p.args})
        await check()
        if(result.boundary!=='windows_appcontainer_bfs'||result.exitCode!==0||result.stderr
          ||!result.stdout.trim()||sha256Hex(result.stdout)!==p.output_sha256){
          throw new OrchError('EVIDENCE_SOURCE_UNAVAILABLE','本机工具未返回匹配的核验结果')
        }
        return result
      }finally{await host.close()}
    })
  }
  return programs
}
