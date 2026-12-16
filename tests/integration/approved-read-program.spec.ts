import { mkdtemp, writeFile, readFile, link, rm, copyFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { sha256Hex } from '../../src/core/canonical.ts'
import { registerReadPrograms, readProgramName, type ApprovedReadProgram } from '../../src/executor/approved-read-program.ts'
import { ReadOnlyToolRunner, ToolRegistry } from '../../src/executor/tools.ts'

const windows=process.platform==='win32' && process.env.ORCHESTRA_TEST_WINDOWS_APP_CONTAINER==='1'
const pin=async(path:string)=>({path,sha256:sha256Hex(await readFile(path))})

async function withScript(body:(program:ApprovedReadProgram, root:string)=>Promise<void>, script='process.stdout.write("ready")'){
  const root=await mkdtemp(join(tmpdir(),'Orchestra 只读样例 '))
  try{
    const file=join(root,'读取 表格.cjs')
    const input=join(root,'sample.txt')
    await writeFile(file,'\uFEFF'+script)
    await writeFile(input,'sample')
    const shell=process.execPath
    await body({id:'example',kind:'node-file',main:await pin(file),version:'1',args:[],inputs:[await pin(input)],
      interpreter:await pin(shell),output_sha256:sha256Hex('ready')},root)
  }finally{await rm(root,{recursive:true,force:true})}
}
function execute(p:ApprovedReadProgram,root:string,live:()=>Promise<ApprovedReadProgram[]>=async()=>[p]){
  const registry=new ToolRegistry()
  const programs=registerReadPrograms(registry,root,[p],live)
  const runner=new ReadOnlyToolRunner(registry,{readonlyAvailable:id=>!!id&&programs.has(id),run:input=>programs.get(input.bin)!(input)},root)
  return runner.runTool({command:readProgramName(p),args:['ignored'],workspaceRoot:root,cwd:'.',timeoutMs:15_000})
}

it.runIf(windows)('runs the approved script in an isolated read view without network, workspace writes, or inherited arguments',async()=>{
  let connected=false
  const listener=createServer(socket=>{connected=true;socket.end()})
  await new Promise<void>((ok,fail)=>listener.once('error',fail).listen(0,'127.0.0.1',ok))
  try{
    const port=(listener.address() as {port:number}).port
    await withScript(async(p,root)=>{
      const proof=await execute(p,root)
      expect(proof.evidence).toMatchObject({boundary:'windows_appcontainer_bfs',exitCode:0,tool:readProgramName(p)})
      expect(proof.stdout).toBe('ready')
      expect(connected).toBe(false)
      expect(await readFile(p.inputs[0]!.path,'utf8')).toBe('sample')
    },[
      'const fs=require("node:fs");',
      'if(process.argv.length!==2||fs.readFileSync("sample.txt","utf8")!=="sample")process.exit(2)',
      'try{fs.writeFileSync("sample.txt","changed");process.exit(3)}catch(e){if(!["EPERM","EACCES"].includes(e.code))throw e}',
      'const s=require("node:net").connect('+port+',"127.0.0.1",()=>process.exit(4))',
      's.on("error",()=>process.stdout.write("ready"))',
    ].join('\n'))
  }finally{listener.close()}
},30000)

it.runIf(windows)('blocks withdrawn grants, hard links, version, interpreter, dependency and main substitutions and false success',async()=>{
  await withScript(async(p,root)=>{
    await expect(execute(p,root,async()=>[])).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(execute(p,root,async()=>[{...p,version:'2'}])).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(execute({...p,interpreter:{...p.interpreter!,sha256:'0'.repeat(64)}},root)).rejects.toMatchObject({code:'FORBIDDEN'})
    await expect(execute({...p,output_sha256:sha256Hex('different')},root)).rejects.toMatchObject({code:'EVIDENCE_SOURCE_UNAVAILABLE'})
    expect(readProgramName({...p,args:['extra']})).not.toBe(readProgramName(p))
    await writeFile(p.inputs[0]!.path,'different')
    await expect(execute(p,root)).rejects.toMatchObject({code:'FORBIDDEN'})
    await writeFile(p.inputs[0]!.path,'sample')
    await link(p.inputs[0]!.path,join(root,'copy.txt'))
    await expect(execute(p,root)).rejects.toMatchObject({code:'FORBIDDEN'})
    await writeFile(p.main.path,'replaced')
    await expect(execute({...p,inputs:[]},root)).rejects.toMatchObject({code:'FORBIDDEN'})
  })
},30000)

it.runIf(windows)('runs a pinned portable executable against the supplied read-only input',async()=>{
  await withScript(async(p,root)=>{
    const path=join(root,'搜索 工具.exe')
    await copyFile(join(process.env.SystemRoot!,'System32','findstr.exe'),path)
    await writeFile(p.inputs[0]!.path,'sample\r\n')
    const proof=await execute({id:'search',kind:'portable-exe',main:await pin(path),inputs:[await pin(p.inputs[0]!.path)],
      args:['sample','sample.txt'],version:'1',output_sha256:sha256Hex('sample\r\n')},root)
    expect(proof.stdout).toBe('sample\r\n')
  })
},30000)
