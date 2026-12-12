import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopReopened, sameInstallation, stillAuthorized } from '../exit-install.mjs'

test('the installer re-reads the exact ticket, opt-in, archive, version and installation after exit', t => {
  const home = mkdtempSync(join(tmpdir(), 'orchestra-claim-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const state = join(home, 'orchestra-updater', 'desktop-releases')
  const profile = join(home, 'profiles', 'desktop')
  const installed = join(profile, 'node_modules', 'dsh-orchestra')
  mkdirSync(state, { recursive: true })
  mkdirSync(installed, { recursive: true })
  const job = { home, ticket: 'job-one', automatic: true, version: '0.2.5', sha256: 'a'.repeat(64),
    from: '0.2.4', dependency: 'file:old.tgz' }
  const save = changes => writeFileSync(join(state, 'settings.json'), JSON.stringify({
    job: { ticket: job.ticket, automatic: true, pid: process.pid },
    automatic: true, latest: { version: job.version, sha256: job.sha256 }, ...changes,
  }))
  save({})
  assert.equal(stillAuthorized(job), true)
  for (const change of [{ automatic: false }, { job: undefined }, { job: { ticket: 'job-two', automatic: true, pid: process.pid } },
    { latest: { version: '0.2.6', sha256: job.sha256 } }, { latest: { version: job.version, sha256: 'b'.repeat(64) } }]) {
    save(change)
    assert.equal(stillAuthorized(job), false)
  }
  save({ automatic: false, job: { ticket: job.ticket, automatic: false, pid: process.pid } })
  assert.equal(stillAuthorized({ ...job, automatic: false }), true)
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { 'dsh-orchestra': job.dependency }, dsh: { profile: { bundles: ['dsh-orchestra'] } },
  }))
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ name: 'dsh-orchestra', version: job.from }))
  assert.equal(sameInstallation(job), true)
  assert.equal(sameInstallation({ ...job, from: '0.2.3' }), false)
  assert.equal(sameInstallation({ ...job, dependency: 'file:other.tgz' }), false)
})

test('restarted Desktop shells include macOS bundle paths and short Linux process names', () => {
  const path = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  assert.equal(desktopReopened(path, ' /bin/ps\n' + path + '\n', 'darwin'), true)
  assert.equal(desktopReopened(path, 'node\nDeepSeek Harnes\n', 'linux'), true)
  assert.equal(desktopReopened(path, 'node\n/bin/ps\n', 'linux'), false)
})
