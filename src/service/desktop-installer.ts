import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ReleaseRef, UpdateStatus } from '../core/plugin-update.ts'

// Only defined in the packaged server bundle. Checkouts and non-Desktop hosts stay read-only.
declare const __ORCHESTRA_VERSION__: string
declare const __ORCHESTRA_INSTALLER__: Record<string, string>
export const pluginVersion = typeof __ORCHESTRA_VERSION__ === 'string' ? __ORCHESTRA_VERSION__ : 'dev'

type Profile = { name?: string; home?: string; dir?: string }
export const jobSchema = z.object({
  ticket: z.string().uuid(), pid: z.number().int().positive(), automatic: z.boolean(),
}).strict()
export type UpdateJob = z.infer<typeof jobSchema>
export type DesktopInstaller = {
  directory: string
  lockNotice?: () => string | undefined
  stage: (release: ReleaseRef, data: Buffer, automatic: boolean, record: (job: UpdateJob) => void) => void
  phase: (job: UpdateJob) => UpdateStatus['phase']
  cancel: (job: UpdateJob) => void
}

// A dead parent alone does not prove that the DSH installer has stopped.
export function updateLockNotice(home:string) {
  const root=join(home,'orchestra-updater')
  const lock=join(root,'desktop.update-lock')
  let owner='所有者未知'
  let backup=join(root,'operations')
  try {
    const file=join(lock,'owner.json')
    if(!lstatSync(lock).isDirectory())throw Error('unknown lock')
    const info=lstatSync(file)
    if(!info.isFile()||info.size>4096)throw Error('unknown owner')
    const data=JSON.parse(readFileSync(file,'utf8'))
    if(Number.isSafeInteger(data.pid)&&data.pid>0) owner='进程 '+data.pid
    if(typeof data.started==='string'&&Number.isFinite(Date.parse(data.started))) owner+=' · '+new Date(data.started).toLocaleString('zh-CN')
    if(typeof data.operation==='string'&&/^[0-9a-fTZ.-]{40,80}$/.test(data.operation))backup=join(backup,data.operation,'backup')
  } catch (e) {
    if((e as NodeJS.ErrnoException).code==='ENOENT'&&!existsSync(lock))return
  }
  return '安装锁仍在（'+owner+'）。请等待安装结束。若曾断电，请先核对更新器、DSH 安装进程、当前版本与备份记录（'+backup+'），确认全部停止后再处理 '+lock+'。'
}

function childEnvironment() {
  // No session/auth tokens, proxy credentials, arbitrary Node options or npm configuration.
  const allowed = /^(?:path|pathext|systemroot|windir|comspec|userprofile|homedrive|homepath|home|appdata|localappdata|tmp|temp|tmpdir|lang|lc_all|xdg_config_home|xdg_cache_home|xdg_data_home)$/i
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)))
  if (process.platform === 'win32') {
    const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    env.PATH = system + ';' + (process.env.PATH ?? '')
    env.ComSpec = join(system, 'cmd.exe')
  }
  return env
}

export function desktopInstaller(profile: Profile | undefined): DesktopInstaller | undefined {
  if (typeof __ORCHESTRA_INSTALLER__ === 'undefined' || profile?.name !== 'desktop'
    || !profile.home || !profile.dir || !isAbsolute(profile.home) || !isAbsolute(profile.dir)) return
  const { home, dir } = profile
  const directory = join(home, 'orchestra-updater', 'desktop-releases')
  const runtime = resolve(dirname(process.execPath), process.platform === 'darwin' ? '../Resources/runtime' : 'resources/runtime')
  const win = process.platform === 'win32'
  const node = join(runtime, 'primary-runtime', 'dependencies', 'node', 'bin', win ? 'node.exe' : 'node')
  const command = join(runtime, 'cli', 'bin', win ? 'dsh.cmd' : 'dsh')
  const entry = join(dir, 'node_modules', 'dsh-orchestra', 'lib', 'index.js')
  const jobFile = (job: UpdateJob, file: string) => join(directory, job.ticket, file)
  function checkIdentity() {
    if (realpathSync(dir) !== realpathSync(join(home, 'profiles', 'desktop'))
      || realpathSync(entry) !== realpathSync(fileURLToPath(import.meta.url))
      || !existsSync(node) || !existsSync(command)) throw Error('unsupported desktop')
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const dependency = manifest.dependencies?.['dsh-orchestra']
    if (typeof dependency !== 'string' || !/^(?:file:|https:\/\/).*\.tgz$/i.test(dependency)
      || !manifest.dsh?.profile?.bundles?.includes('dsh-orchestra')) throw Error('unmanaged installation')
    return dependency
  }
  try { checkIdentity() } catch { return }
  return {
    directory,
    lockNotice:()=>updateLockNotice(home),
    stage(release, data, automatic, record) {
      const dependency = checkIdentity()
      const ticket = randomUUID()
      const cwd = join(directory, ticket)
      mkdirSync(cwd, { mode: 0o700 })
      for (const [name, code] of Object.entries(__ORCHESTRA_INSTALLER__)) {
        writeFileSync(join(cwd, name), code, { mode: 0o600, flag: 'wx' })
      }
      writeFileSync(join(cwd, 'candidate.tgz'), data, { mode: 0o600, flag: 'wx' })
      const input = { home, command, owner: process.pid, desktop: process.ppid, dependency,
        executable: process.execPath, ticket, automatic,
        from: pluginVersion, version: release.version, sha256: release.sha256 }
      const child = spawn(node, ['exit-install.mjs', JSON.stringify(input)], {
        cwd, detached: true, windowsHide: true, shell: false, stdio: 'ignore', env: childEnvironment(),
      })
      child.on('error', () => { /* The status reader detects missing workers, including after restart. */ })
      child.unref()
      if (!child.pid) throw Error('installer unavailable')
      record({ ticket, pid: child.pid, automatic })
      // Arm only after the cancellation ticket has been persisted.
      writeFileSync(join(cwd, 'armed'), '', { flag: 'wx', mode: 0o600 })
    },
    phase(job) {
      const phase = jobFile(job, 'phase')
      let state = 'verifying'
      try { state = readFileSync(phase, 'utf8') } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      if (state === 'installed' || state === 'failed') return state
      try { process.kill(job.pid, 0) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return 'failed'
        throw error
      }
      return state === 'ready' || state === 'installing' ? state : 'verifying'
    },
    cancel(job) {
      const cancelled = jobFile(job, 'cancelled')
      try { renameSync(jobFile(job, 'armed'), cancelled) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        if (existsSync(cancelled) || ['installed', 'failed'].includes(this.phase(job))) return
        throw error
      }
    },
  }
}
