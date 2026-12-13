// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createApiClient } from '../../src/client/api/client.ts'
import { ResultReviewSettings } from '../../src/client/panel/result-review-settings.tsx'
import { PanelShell } from '../../src/client/panel/shell.tsx'
import { renderPanel } from './harness.ts'

it('显示默认标准模式，保存丢失回执后沿用同一操作重试并回读', async () => {
  let settings = { revision: 0, mode: 'standard' }
  const posts: Array<{ operation_id: string; expected_revision: number; mode: string }> = []
  const client = createApiClient('http://panel.test', async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/v1/operations/get') {
      return Response.json({ ok: false, schema_version: 1, as_of_seq: 0, error: { code: 'NOT_FOUND' } })
    }
    expect(path).toBe('/v1/settings/result-review')
    if (init?.method === 'POST') {
      const command = JSON.parse(String(init.body))
      posts.push(command)
      if (posts.length === 1) throw new Error('lost response')
      settings = { revision: settings.revision + 1, mode: command.mode }
    }
    return Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data: settings })
  })
  const view = await renderPanel(<PanelShell activeRoute="settings" serviceConnected onNavigate={() => {}}>
    <ResultReviewSettings client={client} />
  </PanelShell>)
  const button = (label: string) => view.findAll('button').find((item) => item.textContent === label)!
  const radios = () => view.findAll('input') as HTMLInputElement[]
  try {
    await view.flush()
    expect(radios().map(i=>i.checked)).toEqual([true,false,false])
    await view.click(radios()[1]!)
    await view.click(button('保存复核设置'))
    await view.flush()
    expect(radios()[0]?.closest('fieldset')?.disabled).toBe(true)
    await view.click(button('查询或重试'))
    await view.flush()
    expect(posts[1]).toEqual(posts[0])
    expect(posts[1]).toMatchObject({ expected_revision: 0, mode: 'sources' })
    expect(radios().map(i=>i.checked)).toEqual([false,true,false])
    await view.click(radios()[2]!)
    await view.click(button('保存复核设置'))
    await view.flush()
    expect(posts[2]).toMatchObject({ expected_revision: 1, mode: 'off' })
    expect(posts[2]?.operation_id).not.toEqual(posts[1]?.operation_id)
  } finally { view.unmount() }
})
