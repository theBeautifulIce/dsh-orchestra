import { spawn } from 'node:child_process'
import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

// A Windows Job Object is a lifetime boundary, NOT a security sandbox. The
// launcher joins its own non-breakaway job before starting candidate code. All
// descendants inherit it. Closing its sole job handle on exit kills survivors.
// No candidate-controlled string is interpolated into PowerShell source.
const windowsLauncher = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Threading;
public static class OrchestraLocalCheck {
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long TotalUser, TotalKernel, PeriodUser, PeriodKernel;
        public uint Faults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting result, int size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    static Exception Error(string stage) { return new Win32Exception(Marshal.GetLastWin32Error(), stage); }
    // Standard Windows argv quoting for .exe programs (including empty args,
    // quotes, and trailing backslashes). ProcessStartInfo does not invoke a shell.
    static string Quote(string s) {
        var b = new StringBuilder("\""); int slashes = 0;
        foreach (char c in s) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { b.Append('\\', slashes * 2 + 1); b.Append(c); }
            else { b.Append('\\', slashes); b.Append(c); }
            slashes = 0;
        }
        b.Append('\\', slashes * 2); return b.Append('"').ToString();
    }
    static uint Active(IntPtr job) {
        Accounting a;
        if (!QueryInformationJobObject(job, 1, out a, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) throw Error("QueryInformationJobObject");
        return a.ActiveProcesses;
    }
    static int Stop(IntPtr job, uint code) {
        // Also terminates this launcher. If termination fails, process exit
        // closes the job handle; the caller still receives a nonzero result.
        TerminateJobObject(job, code); return (int)code;
    }
    public static int Run(string bin, string[] args, string cwd, int timeout) {
        var stop = Task.Factory.StartNew(() => Console.In.Read(), TaskCreationOptions.LongRunning);
        var job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw Error("CreateJobObject");
        bool joined = false;
        try {
            var limits = new Limits { Flags = 0x2000 | 0x0008, ActiveProcessLimit = 128 };
            if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(Limits)))) throw Error("SetInformationJobObject");
            if (!AssignProcessToJobObject(job, GetCurrentProcess())) throw Error("AssignProcessToJobObject (no unsafe fallback)");
            joined = true;
            if (stop.IsCompleted) return Stop(job, 125);
            var psi = new ProcessStartInfo(bin, String.Join(" ", Array.ConvertAll(args, Quote))) {
                WorkingDirectory = cwd, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            using (var p = new Process { StartInfo = psi }) {
                if (!p.Start()) throw new InvalidOperationException("Process.Start failed");
                p.StandardInput.Close();
                var output = p.StandardOutput.BaseStream.CopyToAsync(Console.OpenStandardOutput());
                var error = p.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                var clock = Stopwatch.StartNew();
                while (true) {
                    if (stop.IsCompleted) return Stop(job, 125);
                    if (clock.ElapsedMilliseconds >= timeout) return Stop(job, 124);
                    if (p.WaitForExit(50)) {
                        if (Active(job) == 1 && output.IsCompleted && error.IsCompleted) break;
                        Thread.Sleep(25);
                    }
                }
                // A surviving descendant prevents success. At the deadline the
                // whole job is terminated, even if the initial command exited 0.
                output.GetAwaiter().GetResult(); error.GetAwaiter().GetResult();
                return p.ExitCode;
            }
        } catch { if (joined) return Stop(job, 125); throw; }
        finally { if (!joined) CloseHandle(job); }
        // On normal return the PowerShell process exits with the command's code.
        // Deliberately retain the non-inherited handle until that process exits.
    }
}
'@
try {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { exit 125 }
    $r = ConvertFrom-Json $line
    exit ([OrchestraLocalCheck]::Run([string]$r.bin, [string[]]$r.args, [string]$r.cwd, [int]$r.timeout))
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 125
}
`

export type LocalCheckResult = {exit_code:number|null;signal:string|null;stdout:Buffer;stderr:Buffer;timed_out:boolean;truncated:boolean}
export async function runTrustedLocalCheck(input: {bin:string;args:string[];cwd:string;env:NodeJS.ProcessEnv;timeout:number;maxBytes:number;signal:AbortSignal}):Promise<LocalCheckResult> {
  const {bin,args,cwd,env,timeout,maxBytes,signal}=input
  signal.throwIfAborted()
  const win=process.platform==='win32'
  let executable=bin,argv=args
  if(win){
    const root=process.env.SystemRoot??process.env.WINDIR
    if(!root||!isAbsolute(root))throw new Error('Windows SystemRoot unavailable')
    executable=realpathSync(join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'))
    if(!statSync(executable).isFile())throw new Error('Windows Job launcher unavailable')
    argv=['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(windowsLauncher,'utf16le').toString('base64')]
  }
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,argv,{cwd,env,shell:false,windowsHide:true,detached:!win,stdio:[win?'pipe':'ignore','pipe','pipe']})
    const stdout:Buffer[]=[],stderr:Buffer[]=[]
    let out=0,err=0,timedOut=false,truncated=false,stopping=false,settled=false
    let hard:ReturnType<typeof setTimeout>|undefined
    const kill=()=>{try{if(!win&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL')}catch{/* no success can be issued after stopping */}}
    const clean=()=>{clearTimeout(timer);clearTimeout(hard);signal.removeEventListener('abort',abort)}
    const fail=(e:unknown)=>{if(settled)return;settled=true;clean();kill();reject(e)}
    const stop=()=>{if(stopping||settled)return;stopping=true;if(win)child.stdin?.end();else kill();hard=setTimeout(()=>{kill();fail(new Error('本机验证进程退出未确认，禁止验收；请检查隔离测试环境'))},8000)}
    const abort=()=>stop()
    // Windows compiler/startup has a separate bounded allowance; the launcher
    // enforces the approved command timeout itself. No success after outer timeout.
    const timer=setTimeout(()=>{timedOut=true;stop()},timeout+(win?15000:0))
    signal.addEventListener('abort',abort,{once:true})
    child.once('error',fail)
    child.stdin?.on('error',()=>{if(!stopping)stop()})
    child.stdout?.on('data',(b:Buffer)=>{out+=b.length;if(out<=maxBytes)stdout.push(b);else{truncated=true;stop()}})
    child.stderr?.on('data',(b:Buffer)=>{err+=b.length;if(err<=maxBytes)stderr.push(b);else{truncated=true;stop()}})
    child.once('close',(code,sig)=>{
      if(settled)return;settled=true;clean()
      if(!win&&child.pid){try{process.kill(-child.pid,0);kill();timedOut=true}catch{/* group gone */}}
      if(signal.aborted){reject(signal.reason??new Error('研发验证取消'));return}
      if(stopping&&!timedOut&&!truncated&&code===0){reject(new Error('验证控制通道异常关闭'));return}
      resolve({exit_code:code,signal:sig,stdout:Buffer.concat(stdout),stderr:Buffer.concat(stderr),timed_out:timedOut||(win&&code===124),truncated})
    })
    if(win)child.stdin?.write(JSON.stringify({bin,args,cwd,timeout})+'\n')
    if(signal.aborted)abort()
  })
}
