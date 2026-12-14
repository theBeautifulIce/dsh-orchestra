import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { version } from '../../src/index.ts'
import { pluginVersion } from '../../src/service/desktop-installer.ts'
import { updatePath } from '../../src/core/plugin-update.ts'
import { installLocalDshHost, localDshHostConfig } from '../../src/service/local-dsh-host.ts'

it('源码导出清单版本，开发环境仍禁用桌面安装', async () => {
  expect(version).toBe(JSON.parse(await readFile('package.json', 'utf8')).version)
  expect(pluginVersion).toBe('dev')
})

it('桌面更新与任务执行、会话和账本无关，只接受本机面板严格限定的操作', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orch-local-updates-'))
  const serve = vi.fn(async () => { throw Error('should not start') })
  const ctx = new Context()
  let fetch!: (r: Request) => Promise<Response>
  const listener = { host: '127.0.0.1' }
  ctx.provide('profileContext', { name: 'desktop', dir })
  ctx.provide('webServer', listener)
  ctx.provide('credentials', {})
  ctx.provide('workspaceRegistry', { list: () => [] })
  ctx.provide('connection', { fetch: { register(route: { fetch: typeof fetch }) { fetch = route.fetch } } })
  const plugin = ctx.plugin(host => installLocalDshHost(host, localDshHostConfig.parse({
    local: { enabled: true, dataDirectory: join(dir, 'personal') },
  }).local, serve, true))
  try {
    await plugin.await()
    await expect.poll(() => typeof fetch).toBe('function')
    const call = (body?: unknown, extra: Record<string, string> = {}, scope = 'plugin-update') => {
      const headers = { host: 'localhost:1234', 'x-orchestra-request': '1', 'content-type': 'application/json', ...extra }
      const search = new URLSearchParams({ path: updatePath, scope })
      return fetch(new Request('http://dsh.internal/api/orchestra.request?' + search, {
        headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      }))
    }
    expect(await (await call()).json()).toMatchObject({ok:true, data:{supported:false, automatic:false}})
    expect((await call({action:'check'})).status).toBe(503)
    expect((await call({action:'check', url:'file:///tmp/plugin.tgz'})).status).toBe(400)
    expect((await call({action:'automatic', enabled:true, profile:'web'})).status).toBe(400)
    for (const scope of ['task-center', 'task-manage', 'role-manager', '']) {
      expect((await call({action:'check'}, {}, scope)).status).toBe(403)
    }
    for (const [key, value] of Object.entries({host:'evil.com', origin:'https://example.org', 'sec-fetch-site':'cross-site',
      'x-orchestra-request':'', 'content-type':'text/plain'})) {
      expect((await call({action:'check'}, {[key]:value})).status).toBe(403)
    }
    listener.host = '0.0.0.0'
    expect((await call()).status).toBe(403)
    expect(serve).not.toHaveBeenCalled()
  } finally {
    await plugin.dispose()
    await rm(dir, {recursive:true, force:true})
  }
})
