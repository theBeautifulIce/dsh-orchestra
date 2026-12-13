import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import { newerRelease, type UpdateAction, type UpdateStatus } from '../core/plugin-update.ts'
import { jobSchema, type DesktopInstaller } from './desktop-installer.ts'
import { downloadRelease, latestRelease, releaseRef } from './plugin-releases.ts'

const day = 86_400_000
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const stateSchema = z.object({
  automatic: z.boolean(),
  attemptedAt: z.number().int().nonnegative().optional(),
  checkedAt: z.number().int().nonnegative().optional(),
  latest: releaseRef.optional(),
  skipped: z.union([digest, z.array(digest)]).transform(value => typeof value === 'string' ? [value] : value).optional(),
  job: jobSchema.optional(),
}).strict()
type State = z.infer<typeof stateSchema>

export function createPluginUpdates(options: {
  current: string
  installer?: DesktopInstaller
  signal: AbortSignal
  authorized: () => boolean
  trace?: (sample: import('./diagnostic-collector.ts').Sample) => void
  request?: typeof fetch
}) {
  const { current, installer, signal, authorized, request } = options
  const file = installer && join(installer.directory, 'settings.json')
  let state: State = { automatic: false }
  let active: {task:AbortController;automatic:boolean} | undefined
  let busy: 'checking' | 'downloading' | undefined
  let problem: string | undefined
  let damaged = false
  try {
    if (file && existsSync(file)) state = stateSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    damaged = true
  }

  function commit(change: Partial<State>) {
    if (!installer || !file || signal.aborted || !authorized() || damaged) throw Error('not writable')
    const updated = stateSchema.parse({ ...state, ...change })
    mkdirSync(installer.directory, { recursive: true, mode: 0o700 })
    const temp = file + '.' + randomUUID()
    writeFileSync(temp, JSON.stringify(updated), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
    state = updated
  }

  function nextCheckAt() {
    const now=Date.now()
    const last=Math.max(...[state.attemptedAt,state.checkedAt,0].filter((t):t is number=>t!==undefined&&t<=now))
    return last ? last+day : now
  }

  function status(): UpdateStatus {
    const view: UpdateStatus = { supported: !!installer && !damaged, current, phase: 'idle',
      automatic: state.automatic, ...(state.automatic&&{nextCheckAt:nextCheckAt()}), checkedAt: state.checkedAt, latest: state.latest }
    if (damaged) return { ...view, phase: 'failed', message: '更新设置无法读取，已停止自动更新。请检查本机更新记录。' }
    if (busy) return { ...view, phase: busy }
    const lock=installer?.lockNotice?.()
    if (lock && !state.job) return { ...view,phase:'failed',message:lock }
    if (problem) return { ...view, phase: 'failed', message: problem }
    if (state.job && installer) {
      let phase: UpdateStatus['phase']
      try { phase = installer.phase(state.job) } catch {
        return { ...view, phase: 'uncertain', ticket: state.job.ticket, message: '暂时无法确认更新状态。已保留原安排，可取消或稍后重试。' }
      }
      if (lock && (phase==='failed'||phase==='installed')) return {...view,phase:'failed',message:lock}
      if (phase === 'failed') return { ...view, phase, message: '安装未完成。请重新检查更新，或从发布页下载并用离线更新器安装。' }
      return { ...view, phase, ticket: state.job.ticket }
    }
    if (state.automatic && (state.attemptedAt??0)>(state.checkedAt??0))
      return {...view,phase:'failed',message:'上次自动检查未完成，可手动重试。'}
    return view
  }

  function pending() {
    return ['verifying', 'ready', 'installing', 'uncertain'].includes(status().phase)
  }

  function begin(intent: 'check' | 'auto' | Extract<UpdateAction, { action: 'schedule' }>) {
    if (active || !installer || damaged || !authorized() || signal.aborted || pending()) return
    const task = new AbortController()
    if (installer.lockNotice?.()) {
      if (intent!=='auto') throw new OrchError('COMMAND_BUSY','安装锁尚未释放，请刷新更新状态。')
      return
    }
    active = {task,automatic:intent==='auto'}
    const stop = AbortSignal.any([signal, task.signal])
    const live = () => !stop.aborted && authorized() && (intent !== 'auto' || state.automatic)
    problem = undefined
    busy = 'checking'
    const start=performance.now()
    options.trace?.({kind:'update',reason:'checking'})
    // The HTTP action returns immediately. No network or archive inspection on the startup/ledger path.
    void (async () => {
      try {
        // Persist the attempt before the first network request, including offline restarts.
        if (intent==='auto') commit({attemptedAt:Date.now()})
        const latest = await latestRelease(stop, request)
        if (!live()) return
        commit({ latest, checkedAt: Date.now(), attemptedAt:undefined, job: undefined })
        if (intent === 'check' || !newerRelease(latest.version, current)) return
        if (intent === 'auto' && state.skipped?.includes(latest.sha256)) return
        if (intent !== 'auto' && (intent.version !== latest.version || intent.sha256 !== latest.sha256)) {
          problem = '发布版本已变化，请核对新版后再安排更新。'
          return
        }
        busy = 'downloading'
        options.trace?.({kind:'update',reason:'downloading'})
        const data = await downloadRelease(latest, stop, request)
        if (!live()) return
        installer.stage(latest, data, intent === 'auto', job => commit({ job,
          skipped: state.skipped?.filter(hash => hash !== latest.sha256) }))
      } catch {
        if (live()) problem = busy === 'checking'
          ? '暂时无法确认 GitHub 最新正式版，请检查网络或稍后重试。'
          : '下载、校验或准备更新失败，未安排安装。请重新检查更新。'
      } finally {
        options.trace?.({kind:'update',ms:performance.now()-start,
          outcome:stop.aborted?'cancelled':problem?'failed':'ok',reason:problem?busy:state.job?'staged':'finished'})
        if (active?.task === task) { active = undefined; busy = undefined }
      }
    })()
  }

  function cancel(disable = false) {
    if (!installer || !state.job || !state.latest) throw new OrchError('OPERATION_EXPIRED', '待安装版本已变化，请刷新。')
    try { installer.cancel(state.job) } catch {
      throw new OrchError('COMMAND_BUSY', '安装已开始或状态已变化，请刷新查看。')
    }
    commit({ job: undefined, skipped: [...new Set([...(state.skipped ?? []), state.latest.sha256])],
      ...(disable ? { automatic: false } : {}) })
  }

  function act(input: UpdateAction): UpdateStatus {
    if (!installer || damaged || !authorized() || signal.aborted) throw new OrchError('SERVICE_UNAVAILABLE', '当前安装方式不支持在线更新。')
    if (input.action === 'cancel') {
      if (input.ticket !== state.job?.ticket) throw new OrchError('OPERATION_EXPIRED', '待安装版本已变化，请刷新。')
      cancel()
    } else if (input.action === 'automatic') {
      if (!input.enabled) {
        if (active?.automatic) {
          active.task.abort()
          active = undefined
          busy = undefined
        }
        // Revoke the actual ticket even if the progress file is unreadable.
        if (state.job?.automatic) cancel(true)
        else commit({ automatic: false })
      } else {
        if (active) throw new OrchError('COMMAND_BUSY', '正在检查或下载，请稍后操作。')
        commit({ automatic: true })
        begin('auto')
      }
    } else {
      if (active || pending()) throw new OrchError('COMMAND_BUSY', '已有更新正在进行，请稍后查看。')
      if (input.action === 'schedule' && (input.version !== state.latest?.version || input.sha256 !== state.latest.sha256
        || !newerRelease(input.version, current))) throw new OrchError('OPERATION_EXPIRED', '新版信息已过期，请重新检查。')
      begin(input.action === 'schedule' ? input : 'check')
    }
    return status()
  }

  // Wait until after startup and persist the daily interval across restarts.
  let timer: ReturnType<typeof setTimeout> | undefined
  if (installer && !damaged && !signal.aborted) {
    const tick = () => {
      if (signal.aborted) return
      if (state.automatic && nextCheckAt()<=Date.now()) begin('auto')
      timer = setTimeout(tick, 60 * 60_000)
      timer.unref?.()
    }
    timer = setTimeout(tick, 30_000)
    timer.unref?.()
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  }
  return { status, act }
}
