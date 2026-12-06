// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import type { FetchLike } from '../../src/client/api/client.ts'
import { PanelHost } from '../../src/client/panel-host.tsx'
import { deferred, renderPanel } from './harness.ts'

it('shows the protocol as unknown until a successful health probe and after losing the connection', async () => {
  const initial = deferred<Response>()
  const healthy = () => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data: {} })
  let health = () => initial.promise
  const fetcher: FetchLike = async (url) => {
    if (new URL(String(url)).pathname === '/health') return health()
    return new Response('', { headers: { 'content-type': 'text/event-stream' } })
  }

  const view = await renderPanel(<PanelHost baseUrl="http://panel.test" fetcher={fetcher} initialRoute="settings" />)
  const protocol = () => view.findAll('dt').find(label => label.textContent === '协议版本')?.nextElementSibling?.textContent
  const refresh = () => view.click(view.findAll('button').find(button => button.textContent === '重新检测')!)
  try {
    expect(protocol()).toBe('未知')
    await act(async () => { initial.resolve(healthy()) })
    expect(protocol()).toBe('与服务一致')

    health = async () => { throw new Error('Disconnected') }
    await refresh()
    expect(protocol()).toBe('未知')

    health = async () => healthy()
    await refresh()
    expect(protocol()).toBe('与服务一致')

    health = async () => Response.json({ ok: true, schema_version: 99, as_of_seq: 0, data: {} })
    await refresh()
    expect(view.byRole('alert').some(alert => alert.textContent?.includes('服务与面板版本不一致'))).toBe(true)
  } finally {
    view.unmount()
  }
})
