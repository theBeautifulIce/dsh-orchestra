import { spawn } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { canonicalJson, sha256Hex } from '../core/canonical.ts'
import { classifyDevelopmentCheck, developmentRule, isDevelopmentId, isDigest, isGitId, safeDevelopmentPath, reservedDevelopmentArtifact, type DevelopmentRule } from '../core/development-contract.ts'

import { runTrustedLocalCheck } from './trusted-local-check.ts'

const LIMIT = 8 * 1024 * 1024
const FILE_LIMIT = 256 * 1024
const CHECK_OUTPUT_LIMIT = 90 * 1024 // Bounded base64 logs and metadata fit one 8 MiB artifact
export function requireDevelopment(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message) }
function inside(root: string, path: string) { const rel = relative(root,path); return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep)) }
function rootPath(path: unknown) { requireDevelopment(typeof path === 'string' && isAbsolute(path), '需要绝对目录'); const p=realpathSync(path); requireDevelopment(statSync(p).isDirectory(),'需要有效目录'); return p }
function executable(path: unknown) { requireDevelopment(typeof path === 'string' && isAbsolute(path) && !/\.(?:cmd|bat|ps1)$/iu.test(path),'需要绝对可执行文件（非 shell 脚本）'); const p=realpathSync(path); requireDevelopment(statSync(p).isFile(),'可执行文件不存在'); return p }
export type Check = { id: string; bin: string; bin_sha256: string; args: string[]; cwd: string; timeout_ms: number }
export type DevelopmentProfile = { digest: string; repo: string; jobs: string; git: string; lab: string; dsh_home: string; base: string; workflow_id: string; workflow_version: string; workflow_hash: string; editor: Record<string,string[]>; verifier: string; checks: Check[]; max_repair_rounds: number; repair_files: string[]; author_name: string; author_email: string; extra_artifacts?: Record<string,string[]> }
/** Explicit operator policy, outside the source checkout. Read each time; revocation/changes invalidate pinned rules. */
export function loadDevelopmentProfile(file: string, workspace: string, env: NodeJS.ProcessEnv = process.env): DevelopmentProfile {
  const repo=rootPath(workspace), profile=realpathSync(file)
  requireDevelopment(isAbsolute(file) && !inside(repo,profile) && statSync(profile).size<=128*1024,'开发策略必须由操作者放在工作区之外')
  const bytes=readFileSync(profile), p=JSON.parse(bytes.toString('utf8')) as Record<string,unknown>
  requireDevelopment(p && p.version===2 && p.allow_execute_candidate_code===true && p.execution_environment==='trusted-local-test' && p.accept_same_user_risk===true,'仅允许操作者显式批准的受信本机测试（不是 OS 沙箱）；旧策略必须重新确认')
  requireDevelopment(rootPath(p.repo)===repo,'策略不属于当前工作区')
  const lab=rootPath(p.lab), jobs=rootPath(p.jobs), git=executable(p.git)
  const dshHome=rootPath(env.DSH_HOME), appData=rootPath(env.APPDATA), localAppData=rootPath(env.LOCALAPPDATA)
  requireDevelopment(rootPath(env.DSH_ORCHESTRA_TEST_LAB)===lab && rootPath(p.dsh_home)===dshHome && basename(dshHome).toLowerCase()==='dsh-home','研发仅在本轮显式指定的独立 DSH_HOME 测试环境开放')
  const dirs=[repo,jobs,dshHome,appData,localAppData]
  requireDevelopment(dirs.every(d=>d!==lab&&inside(lab,d))&&inside(lab,profile)&&!dirs.some(d=>inside(d,profile))&&dirs.every((d,i)=>dirs.every((other,j)=>i===j||!inside(d,other))),'测试工作区、任务目录、DSH_HOME、APPDATA、LOCALAPPDATA 须位于本轮测试根内且彼此隔离；策略独立存放')
  requireDevelopment(!inside(lab,git),'Git 必须来自测试根外的已安装工具')
  requireDevelopment(isGitId(p.base) && typeof p.workflow_id==='string' && p.workflow_id.length>0 && p.workflow_id.length<=128
    && typeof p.workflow_version==='string' && /^[1-9]\d{0,14}$/u.test(p.workflow_version)
    && typeof p.workflow_hash==='string' && /^[a-f0-9]{64}$/u.test(p.workflow_hash),'缺少固定流程版本或代码基线')
  requireDevelopment(typeof p.author_name==='string' && p.author_name.trim().length>0 && p.author_name.length<=120 && !/[\r\n<>\0]/u.test(p.author_name)
    && typeof p.author_email==='string' && /^[^\s<>\0]+@[^\s<>\0]+$/u.test(p.author_email),'需要操作者实际 Git 身份')
  requireDevelopment(p.editor && typeof p.editor==='object' && !Array.isArray(p.editor) && isDevelopmentId(p.verifier),'需要编辑及验证节点')
  const editor: Record<string,string[]> = Object.create(null) as Record<string,string[]>
  const entries=Object.entries(p.editor), owned=new Set<string>()
  requireDevelopment(entries.length>0 && entries.length<=16,'编辑节点数量必须为 1–16')
  for(const [node,files] of entries){
    requireDevelopment(isDevelopmentId(node) && node!==p.verifier && Array.isArray(files) && files.length>0 && files.length<=128 && files.every(safeDevelopmentPath),'编辑节点仅接受明确、无通配的相对文件范围')
    for(const f of files as string[]){const key=f.toLowerCase();requireDevelopment(![...owned].some(other=>key===other||key.startsWith(other+'/')||other.startsWith(key+'/')),'编辑节点文件范围冲突');owned.add(key)}
    editor[node]=files as string[]
  }
  const extra_artifacts: Record<string,string[]> = Object.create(null) as Record<string,string[]>
  if(p.extra_artifacts!==undefined){
    requireDevelopment(p.extra_artifacts && typeof p.extra_artifacts==='object' && !Array.isArray(p.extra_artifacts),'额外交付授权须为节点到精确文件名的映射')
    for(const [id,files] of Object.entries(p.extra_artifacts)){
      requireDevelopment((id===p.verifier||Object.hasOwn(editor,id))&&Array.isArray(files)&&files.length<=8&&files.every(f=>safeDevelopmentPath(f)&&!f.includes('/')&&!reservedDevelopmentArtifact(f))&&new Set(files.map(f=>f.toLowerCase())).size===files.length,'额外交付仅允许已批准节点及非保留的精确普通文件名')
      extra_artifacts[id]=files as string[]
    }
  }
  requireDevelopment(Array.isArray(p.checks) && p.checks.length>0 && p.checks.length<=32,'至少一项固定验证命令')
  const ids=new Set<string>(), checks: Check[]=[]
  for(const item of p.checks as Record<string,unknown>[]){
    requireDevelopment(item && isDevelopmentId(item.id) && !ids.has(item.id),'验证 ID 无效或重复');ids.add(item.id)
    const bin=executable(item.bin)
    requireDevelopment(!inside(lab,bin) && (process.platform!=='win32'||bin.toLowerCase().endsWith('.exe')) && isDigest(item.bin_sha256),'验证程序须为测试根外的已安装绝对可执行文件，且固定 SHA-256')
    requireDevelopment(Array.isArray(item.args) && item.args.length<=128 && item.args.every(a=>typeof a==='string' && a.length<=8192 && !a.includes('\0'))
      && (item.cwd==='.' || safeDevelopmentPath(item.cwd)) && typeof item.timeout_ms==='number' && Number.isSafeInteger(item.timeout_ms) && item.timeout_ms>=100 && item.timeout_ms<=1_800_000,'验证参数非法')
    checks.push({id:item.id,bin,bin_sha256:item.bin_sha256,args:item.args as string[],cwd:item.cwd as string,timeout_ms:item.timeout_ms})
  }
  requireDevelopment(typeof p.max_repair_rounds==='number'&&Number.isSafeInteger(p.max_repair_rounds)&&p.max_repair_rounds>=0&&p.max_repair_rounds<=2,'自动修复最多批准两轮')
  requireDevelopment(Array.isArray(p.repair_files)&&p.repair_files.length<=128&&p.repair_files.every(f=>typeof f==='string'&&Object.values(editor).some(files=>files.includes(f)))&&new Set(p.repair_files).size===p.repair_files.length&&(p.max_repair_rounds===0)===(p.repair_files.length===0),'修复路径必须是已经明确批准的编辑路径；零轮不得授权修复文件')
  requireDevelopment(checks.reduce((sum,c)=>sum+c.timeout_ms,0)*(1+p.max_repair_rounds)<=1_200_000,'含所有批准修复轮的固定测试时限合计不可超过20分钟；仍受节点总期限约束')
  return {digest:sha256Hex(bytes),repo,jobs,git,lab,dsh_home:dshHome,base:p.base,workflow_id:p.workflow_id,workflow_version:p.workflow_version,workflow_hash:p.workflow_hash,editor,verifier:p.verifier,checks,max_repair_rounds:p.max_repair_rounds,repair_files:p.repair_files as string[],author_name:p.author_name,author_email:p.author_email,extra_artifacts}
}
export function ruleForProfile(p: DevelopmentProfile, node: string): DevelopmentRule | null {
  const role = node===p.verifier ? 'verify' : Object.hasOwn(p.editor,node) ? 'edit' : null
  return role ? developmentRule({role,execution_environment:'trusted-local-test',max_repair_rounds:role==='verify'?p.max_repair_rounds:0,repair_files:role==='verify'?p.repair_files:[],profile_sha256:p.digest,base:p.base,edit_nodes:Object.keys(p.editor).sort(),checks:role==='verify'?p.checks.map(c=>({...c,command_sha256:sha256Hex(canonicalJson(c))})):[],files:role==='edit'?p.editor[node]:[]}) : null
}

type CommandResult={exit_code:number|null; signal:string|null; stdout:Buffer; stderr:Buffer; timed_out:boolean; truncated:boolean}
async function command(bin:string,args:string[],cwd:string,env:NodeJS.ProcessEnv,signal:AbortSignal,timeout:number,maxBytes=LIMIT):Promise<CommandResult>{
  signal.throwIfAborted()
  return new Promise((accept,reject)=>{
    const child=spawn(bin,args,{cwd,env,shell:false,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']})
    const stdout:Buffer[]=[],stderr:Buffer[]=[]; let out=0,err=0,timedOut=false,truncated=false,settled=false
    let killer: ReturnType<typeof setTimeout> | undefined
    const stop=()=>{try{if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL')}catch{/* isolated checkout remains untrusted */}}
    const clean=()=>{clearTimeout(timer);clearTimeout(killer);signal.removeEventListener('abort',abort)}
    const fail=(error:unknown)=>{if(settled)return;settled=true;clean();stop();reject(error)}
    const abort=()=>fail(signal.reason ?? new Error('研发操作取消'))
    const timer=setTimeout(()=>{timedOut=true;stop();killer=setTimeout(()=>fail(new Error('验证进程停止未经确认')),2000)},timeout)
    signal.addEventListener('abort',abort,{once:true})
    child.stdout.on('data',(chunk:Buffer)=>{out+=chunk.length;if(out<=maxBytes)stdout.push(chunk);else{truncated=true;stop()}})
    child.stderr.on('data',(chunk:Buffer)=>{err+=chunk.length;if(err<=maxBytes)stderr.push(chunk);else{truncated=true;stop()}})
    child.once('error',fail)
    child.once('close',(code,sig)=>{if(settled)return;settled=true;clean();if(process.platform!=='win32'&&child.pid){try{process.kill(-child.pid,0);stop();timedOut=true}catch{/* process group gone */}}accept({exit_code:code,signal:sig,stdout:Buffer.concat(stdout),stderr:Buffer.concat(stderr),timed_out:timedOut,truncated})})
    if(signal.aborted)abort()
  })
}
export type Job = { profile:DevelopmentProfile; directory:string; checkout:string; env:NodeJS.ProcessEnv }
function environment(home:string):NodeJS.ProcessEnv {
  const env:NodeJS.ProcessEnv={}
  for(const k of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','LANG','LC_ALL'])if(process.env[k]!==undefined)env[k]=process.env[k]
  return {...env,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:home,TMP:home,TMPDIR:home,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0'}
}
async function git(job:Job,args:string[],signal:AbortSignal,cwd=job.checkout):Promise<Buffer>{
  const p=job.profile
  const r=await command(p.git,['-c',`core.hooksPath=${join(job.directory,'hooks')}`,'-c','core.autocrlf=false','-c','core.fsmonitor=false','-c','submodule.recurse=false','-c','commit.gpgsign=false','-c',`user.name=${p.author_name}`,'-c',`user.email=${p.author_email}`,'--no-replace-objects','--literal-pathspecs',...args],cwd,job.env,signal,120_000)
  requireDevelopment(r.exit_code===0&&!r.signal&&!r.timed_out&&!r.truncated,`Git ${args[0]} 失败：${r.stderr.toString('utf8').slice(0,500)}`);return r.stdout
}
const txt=async(job:Job,args:string[],signal:AbortSignal)=> (await git(job,args,signal)).toString('utf8').trim()
/** Read-only preflight before opening a child session. Deliberately use the same
 * restricted Git environment as clone; never grant safe.directory implicitly. */
export async function preflightDevelopment(p:DevelopmentProfile,signal:AbortSignal):Promise<void>{
  const env=environment(p.jobs)
  const run=async(args:string[])=>{
    const r=await command(p.git,['-c','core.fsmonitor=false','--no-replace-objects',...args],p.repo,env,signal,5000,64*1024)
    requireDevelopment(r.exit_code===0&&!r.signal&&!r.timed_out&&!r.truncated,`研发前置检查 Git ${args[0]} 失败：${r.stderr.toString('utf8').slice(0,500)}`)
    return r.stdout.toString('utf8').trim()
  }
  const top=await run(['rev-parse','--show-toplevel'])
  requireDevelopment(realpathSync(top)===p.repo,'研发策略必须绑定 Git 仓库根目录')
  requireDevelopment(await run(['rev-parse','--verify',p.base+'^{commit}'])===p.base,'批准的 Git 提交不可用')
  const digests=new Map<string,string>()
  for(const c of p.checks){
    signal.throwIfAborted()
    if(!digests.has(c.bin)){requireDevelopment(executable(c.bin)===c.bin,'验证程序路径发生变化');digests.set(c.bin,sha256Hex(readFileSync(c.bin)))}
    requireDevelopment(digests.get(c.bin)===c.bin_sha256,'已批准的验证程序发生变化')
  }
}
export async function openDevelopmentJob(p:DevelopmentProfile,signal:AbortSignal):Promise<Job>{
  signal.throwIfAborted()
  const directory=join(p.jobs,'orchestra-'+randomUUID());mkdirSync(directory);mkdirSync(join(directory,'hooks'));mkdirSync(join(directory,'home'))
  const job={profile:p,directory,checkout:join(directory,'checkout'),env:environment(join(directory,'home'))}
  // Do not share .git, object alternates, branch refs or hooks with the source checkout.
  await git(job,['clone','--no-local','--no-hardlinks','--no-checkout','--',p.repo,job.checkout],signal,directory)
  requireDevelopment(realpathSync(job.checkout)===job.checkout,'研发 checkout 发生重定向')
  await git(job,['checkout','--detach',p.base],signal)
  requireDevelopment(await txt(job,['rev-parse','HEAD'],signal)===p.base,'无法检出批准基线')
  return job
}
function fileAt(job:Job,path:string,create=false,missing=false){
  requireDevelopment(safeDevelopmentPath(path),'非法研发路径')
  const root=realpathSync(job.checkout);requireDevelopment(root===job.checkout,'研发目录改变')
  const parts=path.split('/');let current=root
  for(const [index,part] of parts.entries()){
    current=join(current,part);const final=index===parts.length-1
    let exists=true;try{lstatSync(current)}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;exists=false}
    if(!exists){requireDevelopment(create||missing,'文件不存在');if(create&&!final)mkdirSync(current);continue}
    const st=lstatSync(current);requireDevelopment(!st.isSymbolicLink() && (final?st.isFile():st.isDirectory()) && realpathSync(current)===current,'不允许链接、重定向或非普通文件')
    if(final)requireDevelopment(st.nlink===1 && st.size<=FILE_LIMIT,'不允许硬链接或超大文件')
  }
  requireDevelopment(inside(root,current),'路径越界');return current
}
export async function listDevelopmentFiles(job:Job,prefix:string,after:string|null,signal:AbortSignal){
  requireDevelopment(prefix===''||safeDevelopmentPath(prefix),'非法目录前缀')
  const all=(await git(job,['ls-files','-z'],signal)).toString('utf8').split('\0').filter(safeDevelopmentPath).filter(f=>!prefix||f===prefix||f.startsWith(prefix+'/')).sort()
  const rest=all.filter(f=>after===null||f>after),files=rest.slice(0,200)
  return {files,next_after:rest.length>files.length?files.at(-1):null,total:all.length}
}
export function readDevelopmentFile(job:Job,path:string){const file=fileAt(job,path);const bytes=readFileSync(file);const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);requireDevelopment(!text.includes('\0'),'只支持 UTF-8 文本代码');return {path,text,sha256:sha256Hex(bytes)}}
export class DevelopmentWriteRejected extends Error {}
export function writeDevelopmentFile(job:Job,allowed:readonly string[],path:string,expected:string|null,text:string|null){
  if(!allowed.includes(path))throw new DevelopmentWriteRejected('文件不在已授权写入范围')
  const file=fileAt(job,path,false,true);const previous=existsSync(file)?sha256Hex(readFileSync(file)):null
  const bytes=text===null?null:Buffer.from(text,'utf8');requireDevelopment(bytes===null||bytes.length<=FILE_LIMIT && !text!.includes('\0') && bytes.toString('utf8')===text,'仅允许有界 UTF-8 文本')
  const next=bytes===null?null:sha256Hex(bytes)
  if(previous===next)return {path,sha256:next,replayed:true}
  if(previous!==expected)throw new DevelopmentWriteRejected('文件内容已变化，请重新读取')
  if(bytes===null)unlinkSync(file);else{fileAt(job,path,true);const tmp=join(job.directory,'write-'+randomUUID());writeFileSync(tmp,bytes,{flag:'wx',mode:previous===null?0o644:statSync(file).mode&0o777});renameSync(tmp,file)}
  return {path,sha256:next,replayed:false}
}
async function changed(job:Job,signal:AbortSignal,base=job.profile.base){
  const raw=(await git(job,['diff','--cached','--raw','--no-renames','--no-abbrev','-z',base],signal)).toString('utf8').split('\0');const files:string[]=[]
  for(let i=0;i<raw.length-1;i+=2){const header=raw[i]!,file=raw[i+1]!;const [a,b]=header.slice(1).split(' ');requireDevelopment(header.startsWith(':')&&safeDevelopmentPath(file)&&['000000','100644','100755'].includes(a!)&&['000000','100644','100755'].includes(b!),'拒绝链接、子模块、异常路径');files.push(file)}
  return files
}
export async function sealDevelopment(job:Job,allowed:readonly string[],signal:AbortSignal){
  requireDevelopment(await txt(job,['rev-parse','HEAD'],signal)===job.profile.base,'编辑基线改变')
  // Only stage exact approved paths that exist in HEAD or the worktree; a deletion is included.
  const tracked=new Set((await git(job,['ls-files','-z'],signal)).toString('utf8').split('\0'))
  const paths=allowed.filter(path=>tracked.has(path)||existsSync(join(job.checkout,path)))
  requireDevelopment(paths.length>0,'没有可提交路径')
  for(const path of paths)if(existsSync(join(job.checkout,path)))fileAt(job,path)
  await git(job,['add','-A','--',...paths],signal)
  const files=await changed(job,signal);requireDevelopment(files.length>0&&files.every(f=>allowed.includes(f)),'没有变更或存在越权变更')
  requireDevelopment((await txt(job,['diff','--name-only'],signal))==='' && (await txt(job,['ls-files','--others','--exclude-standard'],signal))==='','存在未批准的工作区变更')
  const patch=await git(job,['diff','--cached','--binary','--full-index','--no-ext-diff',job.profile.base,'--'],signal)
  requireDevelopment(patch.length>0&&patch.length<=LIMIT,'补丁大小超限');return {tree:await txt(job,['write-tree'],signal),files,patch}
}
/** Only the operator-pinned local test command may execute. This is NOT a
 * security sandbox: trusted code executes as the isolated Desktop's OS user.
 * No shell, no model-supplied executable/argv, no inherited DSH credentials. */
export type CheckTransport=(job:Job,c:Check,signal:AbortSignal)=>Promise<CommandResult>
export const localCheck:CheckTransport=async(job,c,signal)=>{
  requireDevelopment(job.profile.checks.some(check=>canonicalJson(check)===canonicalJson(c)),'命令未获操作者批准')
  const cwd=realpathSync(resolve(job.checkout,c.cwd))
  requireDevelopment(inside(job.checkout,cwd)&&!inside(job.profile.repo,cwd),'验证工作目录越界')
  const bin=executable(c.bin)
  requireDevelopment(bin===c.bin&&!inside(job.profile.lab,bin)&&sha256Hex(readFileSync(bin))===c.bin_sha256,'已批准的验证程序已改变，请重新确认策略')
  return runTrustedLocalCheck({bin,args:c.args,cwd,env:job.env,signal,timeout:c.timeout_ms,maxBytes:CHECK_OUTPUT_LIMIT})
}
/** Never run host Git against a checkout whose metadata was writable by candidate code. */
async function trackedFiles(job:Job,signal:AbortSignal){
  const tree=await git(job,['ls-tree','-r','-z','HEAD'],signal),text=new TextDecoder('utf-8',{fatal:true}).decode(tree)
  const files=text.split('\0').filter(Boolean).map(entry=>{
    const tab=entry.indexOf('\t'),mode=entry.slice(0,6),path=entry.slice(tab+1)
    requireDevelopment(tab>0&&['100644','100755'].includes(mode)&&path.split('/').every(p=>p!==''&&p!=='.'&&p!=='..'&&p.toLowerCase()!=='.git'&&!/[\\:\0]/u.test(p)),'仅支持普通跟踪文件，拒绝子模块或链接')
    return {path,mode}
  });requireDevelopment(files.length<=100_000,'候选文件数超限');return files
}
function trackedDigest(job:Job,files:readonly {path:string;mode:string}[]){
  const hash=createHash('sha256');let total=0
  requireDevelopment(realpathSync(job.checkout)===job.checkout,'候选副本路径变化')
  for(const {path,mode} of files){let file=job.checkout;for(const part of path.split('/')){file=join(file,part);const st=lstatSync(file);requireDevelopment(!st.isSymbolicLink()&&realpathSync(file)===file,'候选副本存在链接或重定向')}
    const st=lstatSync(file);requireDevelopment(st.isFile()&&st.nlink===1&&st.size<=32*1024*1024,'候选跟踪文件类型或大小变化')
    total+=st.size;requireDevelopment(total<=512*1024*1024,'候选文件总量超限')
    const executable=process.platform==='win32'?mode:(st.mode&0o111?'100755':'100644')
    hash.update(canonicalJson([path,executable,sha256Hex(readFileSync(file))]))
  }return hash.digest('hex')
}
export type EditInput={node_id:string;receipt_sha256:string;patch_sha256:string;files:string[];patch:Buffer}
export type CheckResult={id:string;command_sha256:string;exit_code:number|null;signal:string|null;timed_out:boolean;truncated:boolean;stdout_sha256:string;stderr_sha256:string;unchanged:boolean;stdout:Buffer;stderr:Buffer}
export async function verifyDevelopmentJob(job:Job,inputs:readonly EditInput[],signal:AbortSignal,assertCurrent:()=>void,runCheck:CheckTransport=localCheck){
  const p=job.profile,seen=new Set<string>()
  requireDevelopment(inputs.length===Object.keys(p.editor).length&&new Set(inputs.map(i=>i.node_id)).size===inputs.length,'缺少编辑结果')
  for(const [i,input] of inputs.entries()){
    requireDevelopment(Object.hasOwn(p.editor,input.node_id)&&input.patch_sha256===sha256Hex(input.patch)&&input.files.every(f=>p.editor[input.node_id]!.includes(f)),'编辑成果绑定错误')
    for(const f of input.files){const key=f.toLowerCase();requireDevelopment(!seen.has(key),'补丁路径冲突');seen.add(key)}
    const path=join(job.directory,`input-${i}.patch`);writeFileSync(path,input.patch,{flag:'wx'});assertCurrent()
    await git(job,['apply','--check','--index',path],signal);await git(job,['apply','--index',path],signal)
  }
  const files=await changed(job,signal);requireDevelopment(files.length===seen.size&&files.every(f=>seen.has(f.toLowerCase())),'候选变更与编辑回执不符')
  return verifyPreparedCandidate(job,files,p.base,0,signal,assertCurrent,runCheck)
}
/** Repair stays in the trusted, never-executed integration checkout. The
 * failure's test copy is never reused, and the original edit artifacts remain
 * immutable. All required checks run again, not merely the failed one. */
export async function repairDevelopmentJob(job:Job,previous:{candidate:string;tree:string;files:string[]},round:number,seenTrees:readonly string[],signal:AbortSignal,assertCurrent:()=>void,runCheck:CheckTransport=localCheck){
  const p=job.profile
  requireDevelopment(Number.isSafeInteger(round)&&round>=1&&round<=p.max_repair_rounds,'修复轮次超出已批准预算')
  assertCurrent();requireDevelopment(await txt(job,['rev-parse','HEAD'],signal)===previous.candidate,'修复候选已改变')
  const allowed=p.repair_files.filter(f=>previous.files.includes(f))
  const tracked=new Set((await git(job,['ls-files','-z'],signal)).toString('utf8').split('\0'))
  const paths=allowed.filter(path=>tracked.has(path)||existsSync(join(job.checkout,path)))
  if(!paths.length)throw new DevelopmentWriteRejected('没有已批准的修复路径')
  for(const path of paths)if(existsSync(join(job.checkout,path)))fileAt(job,path)
  await git(job,['add','-A','--',...paths],signal)
  const delta=await changed(job,signal,previous.candidate)
  requireDevelopment(delta.every(f=>allowed.includes(f)),'存在未经批准的修复')
  requireDevelopment((await txt(job,['diff','--name-only'],signal))===''&&(await txt(job,['ls-files','--others','--exclude-standard'],signal))==='','修复工作副本存在未批准变更')
  const tree=await txt(job,['write-tree'],signal)
  if(!delta.length||seenTrees.includes(tree))throw new DevelopmentWriteRejected('修复没有产生新的候选内容，请修改后再验证')
  const files=await changed(job,signal)
  // Deliberately keep the original edited set exact. A whole-file revert or
  // newly introduced file needs a new explicit plan, not an implicit expansion.
  if(canonicalJson([...files].sort())!==canonicalJson([...previous.files].sort()))throw new DevelopmentWriteRejected('修复改变了已绑定的变更文件集合，请重新规划或调整修改')
  return verifyPreparedCandidate(job,files,previous.candidate,round,signal,assertCurrent,runCheck)
}
async function verifyPreparedCandidate(job:Job,files:string[],parent:string,round:number,signal:AbortSignal,assertCurrent:()=>void,runCheck:CheckTransport){
  const p=job.profile
  const tree=await txt(job,['write-tree'],signal),candidate=await txt(job,['commit-tree',tree,'-p',parent,'-m','Orchestra verification candidate round '+round],signal)
  await git(job,['checkout','--detach',candidate],signal)
  const patch=await git(job,['diff','--binary','--full-index','--no-ext-diff',p.base,candidate,'--'],signal)
  const stable=async()=>await txt(job,['rev-parse','HEAD'],signal)===candidate&&await txt(job,['write-tree'],signal)===tree&&await txt(job,['status','--porcelain=v1','--untracked-files=no','--ignore-submodules=none'],signal)===''
  const checks:CheckResult[]=[],tracked=await trackedFiles(job,signal),expected=trackedDigest(job,tracked)
  for(const c of p.checks){
    assertCurrent();requireDevelopment(await stable(),'候选代码在测试前发生漂移')
    // Every check starts from a fresh copy of the exact candidate. Provision dependencies in the approved check command.
    const checkDir=join(job.directory,`round-${round}-check-${c.id}`);mkdirSync(checkDir);mkdirSync(join(checkDir,'home'));mkdirSync(join(checkDir,'hooks'))
    const checkJob:Job={profile:p,directory:checkDir,checkout:join(checkDir,'checkout'),env:environment(join(checkDir,'home'))}
    await git(checkJob,['clone','--no-local','--no-hardlinks','--no-checkout','--',job.checkout,checkJob.checkout],signal,checkDir)
    await git(checkJob,['checkout','--detach',candidate],signal)
    const cwd=realpathSync(resolve(checkJob.checkout,c.cwd));requireDevelopment(inside(checkJob.checkout,cwd),'验证目录越界')
    requireDevelopment(await txt(checkJob,['rev-parse','HEAD'],signal)===candidate&&await txt(checkJob,['write-tree'],signal)===tree,'验证副本版本不符')
    assertCurrent()
    requireDevelopment(trackedDigest(checkJob,tracked)===expected,'验证副本内容与候选不一致')
    // Revoke a running check as soon as its attempt or profile authority is lost.
    const authority=new AbortController()
    const monitor=setInterval(()=>{try{assertCurrent()}catch(error){authority.abort(error)}},1000)
    let r:CommandResult
    try{r=await runCheck(checkJob,c,AbortSignal.any([signal,authority.signal]));authority.signal.throwIfAborted()}finally{clearInterval(monitor)}
    let unchanged=false;try{unchanged=await stable()&&trackedDigest(checkJob,tracked)===expected}catch{/* mutated or missing tracked files */}assertCurrent()
    const {stdout,stderr,...result}=r
    checks.push({id:c.id,command_sha256:sha256Hex(canonicalJson(c)),...result,stdout_sha256:sha256Hex(stdout),stderr_sha256:sha256Hex(stderr),unchanged,stdout,stderr})
    if(classifyDevelopmentCheck({...result,unchanged})!=='passed')break
  }
  const passed=checks.length===p.checks.length&&checks.every(c=>classifyDevelopmentCheck(c)==='passed')
  return {candidate,tree,files,patch,checks,passed}
}
