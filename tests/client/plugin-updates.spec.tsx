// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { DshTaskCenter } from '../../src/client/dsh-task-center.tsx'
import { updatePath, type UpdateAction, type UpdateStatus } from '../../src/core/plugin-update.ts'
import { renderPanel } from './harness.ts'

it('空白桌面无需选会话，可从设置检查、确认新版、取消和启用自动更新', async () => {
  const calls: UpdateAction[] = []
  const state: UpdateStatus = { supported:true, current:'0.2.4', automatic:false, phase:'idle' }
  const sha256 = 'c'.repeat(64)
  const ticket = '12345678-abcd-4567-abcd-123456789abc'
  const response = (data: unknown) => Response.json({ ok: true, schema_version: 1, as_of_seq: 0, data })
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const query = new URL(String(input), 'http://localhost').searchParams
    if (query.get('path') === updatePath) {
      expect(query.get('scope')).toBe('plugin-update')
      if (init?.method === 'POST') {
        const action: UpdateAction = JSON.parse(String(init.body))
        calls.push(action)
        if (action.action === 'check') state.latest = {version:'0.2.5',sha256,bytes:42}
        if (action.action === 'schedule') Object.assign(state,{phase:'ready',ticket})
        if (action.action === 'cancel') Object.assign(state,{phase:'idle',ticket:undefined})
        if (action.action === 'automatic') state.automatic = action.enabled
      }
      return response(state)
    }
    return response({items:[],decisions:[],ledger_count:0,total:0,workspaces:[],pending_decisions:0,
      lane_counts:{running:0,attention:0,upcoming:0,finished:0},unavailable_ledgers:0,captured_at:'2026-12-12T00:00:00.000Z'})
  })
  const panel = await renderPanel(<DshTaskCenter/>)
  const tap = async (text: string) => {
    await panel.click(panel.findAll('button').find(el => el.textContent?.includes(text))!)
    await panel.flush()
  }
  try {
    await tap('设置')
    expect(panel.text()).toContain('Orchestra v0.2.4')
    expect(calls).toHaveLength(0)
    await tap('检查更新')
    await tap('下载 v0.2.5')
    expect(panel.text()).toContain('已准备好')
    await tap('取消本次更新')
    await panel.click(panel.byRole('switch')[0]!)
    await panel.flush()
    expect(calls).toEqual([{action:'check'},{action:'schedule',version:'0.2.5',sha256},
      {action:'cancel',ticket},{action:'automatic',enabled:true}])
  } finally { panel.unmount(); vi.unstubAllGlobals() }
})
