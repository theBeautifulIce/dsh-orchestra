import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { newerRelease, releasesPage, type ReleaseRef } from '../../src/core/plugin-update.ts'
import { updateLockNotice, type DesktopInstaller } from '../../src/service/desktop-installer.ts'
import { downloadRelease, latestRelease, parseRelease, updateAction } from '../../src/service/plugin-releases.ts'
import { createPluginUpdates } from '../../src/service/plugin-updates.ts'

const data = 'archive'
const ref = { version: '0.2.10', bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
const asset = { name: 'dsh-orchestra-0.2.10.tgz', size: data.length, digest: 'sha256:' + ref.sha256,
  browser_download_url: releasesPage + '/download/v0.2.10/dsh-orchestra-0.2.10.tgz', state: 'uploaded' }
const release = { draft: false, prerelease: false, tag_name: 'v0.2.10', assets: [asset] }
const signal = new AbortController().signal
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f(); vi.useRealTimers() })

it('只认固定仓库唯一的正式版资产，语义版本按数字比较，相等和较旧版本均跳过', () => {
  expect(parseRelease(release)).toEqual(ref)
  expect(newerRelease('0.2.10', '0.2.9')).toBe(true)
  for (const v of ['0.2.9', '0.2.8', '0.1.23', '0.3.0-alpha.1', '0.03.1', '0.2.9+local', 'dev']) {
    expect(newerRelease(v, '0.2.9')).toBe(false)
  }
  for (const patch of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.2.11' },
    { assets: [] }, { assets: [asset, asset] }, ...[
      { state: 'new' }, { digest: undefined }, { digest: 'sha256:abc' }, { size: 80 * 1024 * 1024 },
      { browser_download_url: 'https://example.org/package.tgz' }, { name: '../other.tgz' },
    ].map(change => ({ assets: [{ ...asset, ...change }] }))]) {
    expect(() => parseRelease({ ...release, ...patch })).toThrow()
  }
  expect(updateAction.safeParse({ action: 'check', url: asset.browser_download_url }).success).toBe(false)
  expect(updateAction.safeParse({ action: 'automatic', enabled: 'yes' }).success).toBe(false)
})

it('只跟随 GitHub 资产跳转，拒绝超限、截断、摘要不符和二次跳转，不发送宿主凭据', async () => {
  const redirect = (url: string) => new Response(null, { status: 302, headers: { location: url } })
  const github = 'https://release-assets.githubusercontent.com/path'
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(release))
    .mockResolvedValueOnce(redirect(github)).mockResolvedValueOnce(new Response(data))
  expect(await latestRelease(signal, transport)).toEqual(ref)
  expect(await downloadRelease(ref, signal, transport)).toEqual(Buffer.from(data))
  expect(transport.mock.calls.map(call => call[0])).toEqual([
    'https://api.github.com/repos/theBeautifulIce/dsh-orchestra/releases/latest', asset.browser_download_url, github,
  ])
  for (const [, init] of transport.mock.calls) {
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual' })
    expect(new Headers(init?.headers).has('authorization')).toBe(false)
  }
  for (const response of [redirect(github + '.extra'), redirect('https://other.example/'),
    redirect('https://user@release-assets.githubusercontent.com/a'), new Response('wrong!!'), new Response('x'),
    new Response(data + 'x'), new Response(data, { status: 403 }), new Response(data, { headers: { 'content-length': '99' } })]) {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response).mockResolvedValueOnce(redirect(github))
    await expect(downloadRelease(ref, signal, request)).rejects.toThrow()
    expect(request.mock.calls.length).toBeLessThanOrEqual(2)
  }
})

function setup(current = '0.2.9') {
  const directory = mkdtempSync(join(tmpdir(), 'orc-update-'))
  const request = vi.fn<typeof fetch>(async (url) => String(url).includes('/releases/latest') ? Response.json(release) : new Response(data))
  const ticket = randomUUID()
  const stage = vi.fn<DesktopInstaller['stage']>((value, buffer, automatic, record) => {
    expect(value).toEqual(ref)
    expect(buffer).toEqual(Buffer.from(data))
    record({ ticket, pid: 12, automatic })
  })
  const installer: DesktopInstaller = { directory, stage, phase: () => 'ready', cancel: vi.fn() }
  const authorized = vi.fn(() => true)
  const start = () => {
    const stop = new AbortController()
    cleanup.push(() => stop.abort())
    return { ...createPluginUpdates({ installer, current, signal: stop.signal, request, authorized }), stop }
  }
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
  return { start, request, installer, stage, ticket, authorized, directory }
}
const schedule = (value: ReleaseRef) => ({ action: 'schedule', version: value.version, sha256: value.sha256 } as const)

it('初始不联网，手动检查只读元数据，安排时重新匹配版本与摘要，重复和过期操作不能生效', async () => {
  const { start, request, stage, installer, ticket } = setup()
  const app = start()
  expect(app.status()).toMatchObject({ automatic: false, phase: 'idle' })
  expect(request).not.toHaveBeenCalled()
  expect(() => app.act(schedule(ref))).toThrow()
  expect(app.act({ action: 'check' }).phase).toBe('checking')
  expect(() => app.act({ action: 'check' })).toThrow()
  await expect.poll(() => app.status().phase).toBe('idle')
  expect(request).toHaveBeenCalledTimes(1)
  expect(stage).not.toHaveBeenCalled()
  expect(() => app.act(schedule({ ...ref, sha256: '0'.repeat(64) }))).toThrow()
  app.act(schedule(ref))
  await expect.poll(() => app.status().phase).toBe('ready')
  expect(stage).toHaveBeenCalledTimes(1)
  expect(() => app.act({ action: 'cancel', ticket: randomUUID() })).toThrow()
  expect(app.act({ action: 'cancel', ticket }).phase).toBe('idle')
  expect(installer.cancel).toHaveBeenCalledOnce()
  expect(() => app.act({ action: 'cancel', ticket })).toThrow()
  app.stop.abort()
  expect(start().status()).toMatchObject({ automatic: false, phase: 'idle', latest: ref })
})

it('确认期间换包需要重新确认，检查失败只提示且可重试', async () => {
  const { start, request, stage } = setup()
  const app = start()
  request.mockRejectedValueOnce(new Error('secret upstream error'))
  app.act({ action: 'check' })
  await expect.poll(() => app.status().phase).toBe('failed')
  expect(JSON.stringify(app.status())).not.toContain('secret')
  app.act({ action: 'check' })
  await expect.poll(() => app.status().phase).toBe('idle')
  request.mockResolvedValueOnce(Response.json({ ...release, assets: [{ ...asset, digest: 'sha256:' + 'f'.repeat(64) }] }))
  app.act(schedule(ref))
  await expect.poll(() => app.status().phase).toBe('failed')
  expect(stage).not.toHaveBeenCalled()
})

it('开启后自动下载，取消的版本不会在下一次自动检查时重新排队，关闭后重启不访问网络', async () => {
  vi.useFakeTimers()
  const { start, request, ticket, stage } = setup()
  const app = start()
  await vi.advanceTimersByTimeAsync(86_400_000)
  expect(request).not.toHaveBeenCalled()
  app.act({ action: 'automatic', enabled: true })
  await vi.advanceTimersByTimeAsync(800)
  expect(app.status().phase).toBe('ready')
  app.act({ action: 'cancel', ticket })
  app.stop.abort()
  const next = start()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(request).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(86_400_000)
  expect(request).toHaveBeenCalledTimes(3)
  expect(stage).toHaveBeenCalledTimes(1)
  next.act({ action: 'automatic', enabled: false })
  next.stop.abort()
  expect(start().status().automatic).toBe(false)
  await vi.advanceTimersByTimeAsync(90_000_000)
  expect(request).toHaveBeenCalledTimes(3)
})

it('关闭自动更新可撤销待安装版本，关停宿主或授权丢失后异步下载不能创建安装任务', async () => {
  const { start, installer, request, stage, authorized } = setup()
  const app = start()
  app.act({ action: 'automatic', enabled: true })
  await expect.poll(() => app.status().phase).toBe('ready')
  app.act({ action: 'automatic', enabled: false })
  expect(installer.cancel).toHaveBeenCalledOnce()
  const refetch = () => request.mockImplementationOnce(async () => {
    authorized.mockReturnValue(false)
    return Response.json(release)
  })
  refetch()
  app.act({ action: 'check' })
  await expect.poll(() => app.status().phase).toBe('idle')
  expect(() => app.act({ action: 'check' })).toThrow()
  authorized.mockReturnValue(true)
  app.act(schedule(ref))
  app.stop.abort()
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(stage).toHaveBeenCalledTimes(1)
})

it('取消多个版本后，旧正式版重新成为 Latest 时仍需手动排队', async () => {
  vi.useFakeTimers()
  const { start, request, stage, ticket } = setup()
  const app = start()
  app.act({ action: 'automatic', enabled: true })
  await vi.advanceTimersByTimeAsync(600)
  app.act({ action: 'cancel', ticket })
  const nextData = 'another'
  const nextRelease = JSON.parse(JSON.stringify(release).replaceAll('0.2.10', '0.2.11'))
  nextRelease.assets[0].digest = 'sha256:' + createHash('sha256').update(nextData).digest('hex')
  request.mockResolvedValueOnce(Response.json(nextRelease)).mockResolvedValueOnce(new Response(nextData))
  stage.mockImplementationOnce((_, __, automatic, record) => record({ ticket, pid: 12, automatic }))
  await vi.advanceTimersByTimeAsync(90_000_000)
  expect(app.status().phase).toBe('ready')
  app.act({ action: 'cancel', ticket })
  app.stop.abort()
  const next = start()
  await vi.advanceTimersByTimeAsync(90_000_000)
  expect(next.status()).toMatchObject({phase:'idle', latest:ref})
  expect(stage).toHaveBeenCalledTimes(2)
  next.act(schedule(ref))
  await vi.advanceTimersByTimeAsync(100)
  expect(next.status().phase).toBe('ready')
  expect(stage).toHaveBeenCalledTimes(3)
})

it('进度文件读取异常时不能覆盖排队记录，关闭自动更新仍撤销实际票据', async () => {
  const { start, installer, request, ticket } = setup()
  const app = start()
  app.act({ action: 'automatic', enabled: true })
  await expect.poll(() => app.status().phase).toBe('ready')
  installer.phase = () => { throw Error('sharing violation') }
  expect(app.status()).toMatchObject({ phase: 'uncertain', ticket })
  expect(() => app.act({ action: 'check' })).toThrow()
  expect(request).toHaveBeenCalledTimes(2)
  expect(app.act({ action: 'automatic', enabled: false })).toMatchObject({automatic:false, phase:'idle'})
  expect(installer.cancel).toHaveBeenCalledWith({ ticket, automatic:true, pid:12 })
  app.stop.abort()
  expect(start().status()).toMatchObject({automatic:false, phase:'idle'})
})

it('未能撤销真实票据时不能显示已关闭', async () => {
  const { start, installer, ticket } = setup()
  const app = start()
  app.act({ action: 'automatic', enabled: true })
  await expect.poll(() => app.status().phase).toBe('ready')
  installer.cancel = () => { throw Error('already claimed') }
  expect(() => app.act({action:'automatic',enabled:false})).toThrow()
  expect(app.status()).toMatchObject({ automatic:true, ticket })
})

it.each(['0.2.10', '0.3.0'])('同版或新版 %s 不会下载旧版，损坏的设置不会开启更新', async current => {
  const { start, directory, stage, request } = setup(current)
  const app = start()
  app.act({ action: 'automatic', enabled: true })
  await expect.poll(() => app.status().phase).toBe('idle')
  expect(request).toHaveBeenCalledOnce()
  expect(stage).not.toHaveBeenCalled()
  app.stop.abort()
  writeFileSync(join(directory, 'settings.json'), '{"automatic":"true"}')
  expect(start().status()).toMatchObject({ phase: 'failed', automatic: false, supported: false })
})

it('check network failures with a fake clock',async()=>{
 vi.useFakeTimers()
 const {start,request}=setup()
 request.mockRejectedValue(Error('offline fixture'))
 const app=start();app.act({action:'automatic',enabled:true})
 const counts=[]
 for(const t of [40,30000,3600000,3600000]){await vi.advanceTimersByTimeAsync(t);counts.push(request.mock.calls.length)}
 expect(counts).toEqual([1,1,1,1])
 expect(app.status().checkedAt).toBeUndefined()
 app.stop.abort()
 const restarted=start()
 await vi.advanceTimersByTimeAsync(30_000)
 expect(request).toHaveBeenCalledTimes(1)
 expect(restarted.status().nextCheckAt).toBeGreaterThan(Date.now())
 await vi.advanceTimersByTimeAsync(86_400_000)
 expect(request).toHaveBeenCalledTimes(2)
 restarted.act({action:'check'})
 await vi.advanceTimersByTimeAsync(40)
 expect(request).toHaveBeenCalledTimes(3)
 expect(app.status().automatic).toBeTruthy()
})
it('manual scheduling then turn auto off during download',async()=>{
 vi.useFakeTimers()
 const {start,request,ticket,stage}=setup()
 const app=start()
 app.act({action:'automatic',enabled:true})
 await vi.advanceTimersByTimeAsync(500)
 app.act({action:'cancel',ticket})
 const commits=stage.mock.calls.length
 let releaseFetch:(v:Response)=>void=()=>{}
 request.mockImplementationOnce(async()=>Response.json(release)).mockImplementationOnce(async()=>new Promise<Response>(res=>{releaseFetch=res}))
 app.act(schedule(ref))
 await vi.advanceTimersByTimeAsync(40)
 const before=app.status().phase
 app.act({action:'automatic',enabled:false})
 releaseFetch(new Response(data))
 await vi.advanceTimersByTimeAsync(500)
 expect(app.status()).toMatchObject({phase:'ready',automatic:false})
 expect(stage.mock.calls.length-commits).toBe(1)
 expect(stage.mock.calls.at(-1)?.[2]).toBe(false)
 expect(before).toBe('downloading')
})

it('keeps active and unknown installer locks and reports the actual owner and backup',()=>{
 const {directory,installer,start}=setup()
 installer.lockNotice=()=>updateLockNotice(directory)
 const lock=join(directory,'orchestra-updater','desktop.update-lock')
 mkdirSync(lock,{recursive:true})
 const app=start()
 expect(app.status().message).toContain('所有者未知')
 const operation='2026-12-12T05-00-00-000Z-'+randomUUID()
 writeFileSync(join(lock,'owner.json'),JSON.stringify({pid:process.pid,operation,started:new Date().toISOString()}))
 expect(app.status().message).toContain('进程 '+process.pid)
 expect(app.status().message).toContain(join(operation,'backup'))
 expect(()=>app.act({action:'check'})).toThrow('安装锁')
 expect(existsSync(lock)).toBe(true)
})
