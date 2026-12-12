// Runs only under the Desktop's bundled Node, outside the host process.
// All paths and the expected identity are supplied by the installed plugin, never by the release.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { inspectArchive } from './inspect-package.mjs'
import { update } from './update-dsh-orchestra.mjs'

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}

export function stillAuthorized(job) {
  const path = join(job.home, 'orchestra-updater', 'desktop-releases', 'settings.json')
  const state = JSON.parse(readFileSync(path, 'utf8'))
  return state.job?.ticket === job.ticket && state.job.pid === process.pid && state.job.automatic === job.automatic
    && (!job.automatic || state.automatic === true)
    && state.latest?.version === job.version && state.latest.sha256 === job.sha256
}

export function desktopReopened(executable, processes, platform) {
  const name = basename(executable)
  return processes.split('\n').some(row => {
    const command = basename(row.trim())
    return command === name || (platform === 'linux' && command === name.slice(0, 15))
  })
}

function confirm(job) {
  if (!stillAuthorized(job) || !sameInstallation(job)) throw Error('authorization or installation changed')
  // The shared updater checks tasklist on Windows. A relaunched shell has a different PID.
  if (process.platform !== 'win32') {
    const processes = execFileSync('/bin/ps', ['-A', '-ww', '-o', 'comm='], { encoding: 'utf8', timeout: 5000 })
    if (!processes.trim() || desktopReopened(job.executable, processes, process.platform)) throw Error('desktop must be closed')
  }
}

export function sameInstallation({ home, from, dependency }) {
  const profile = join(home, 'profiles', 'desktop')
  const read = path => JSON.parse(readFileSync(path, 'utf8'))
  const manifest = read(join(profile, 'package.json'))
  const installed = read(join(profile, 'node_modules', 'dsh-orchestra', 'package.json'))
  return installed.name === 'dsh-orchestra' && installed.version === from
    && manifest.dependencies?.['dsh-orchestra'] === dependency
    && manifest.dsh?.profile?.bundles?.includes('dsh-orchestra')
}

export async function installOnExit(job) {
  const { home, command, owner, desktop, version, sha256 } = job
  const progress = phase => {
    writeFileSync('phase.tmp', phase, { mode: 0o600 })
    renameSync('phase.tmp', 'phase')
  }
  const archive = resolve('candidate.tgz')
  try {
    const checked = inspectArchive(archive, { expectedSha256: sha256 })
    if (checked.version !== version || !sameInstallation(job)) throw Error('changed installation')
    progress('ready')
    // On Windows, the host and the Desktop shell are distinct processes.
    // The updater also checks all running Desktop instances before the backup.
    while (existsSync('armed') && (alive(owner) || alive(desktop))) await delay(1200)
    if (!existsSync('armed')) return
    // Cancellation and the install claim compete for the same ticket. Only one can win.
    renameSync('armed', 'claimed')
    progress('installing')
    confirm(job)
    const receipt = await update({ package: archive, sha256, profile: 'desktop', 'dsh-home': home, dsh: command, json: true }, {
      beforeInstall() { confirm(job) },
    })
    if (!receipt.ok || receipt.version !== version || receipt.sha256 !== sha256) throw Error('install incomplete')
    progress('installed')
  } catch {
    progress('failed')
    process.exitCode = 1
  } finally {
    // The permanent archive, backup and receipt are managed by the shared updater.
    rmSync(archive, { force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await installOnExit(JSON.parse(process.argv[2]))
}
