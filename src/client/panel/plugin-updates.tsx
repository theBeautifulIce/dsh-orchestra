import { useEffect, useMemo, useRef, useState } from 'react'
import { newerRelease, releasesPage, updatePath, type UpdateAction, type UpdateStatus } from '../../core/plugin-update.ts'
import { createApiClient } from '../api/client.ts'
import { createCenterFetcher, localPanelBase } from '../dsh-task-center-api.ts'

const progress = {
  checking: '正在检查最新正式版…',
  downloading: '正在下载正式版并核对 SHA-256…',
  verifying: '正在核对安装包和当前版本…',
  ready: '已准备好。请在方便时从「应用」菜单退出 DSH，安装将在后台完成。仅关闭窗口可能会留在托盘。',
  installing: '正在安装，请稍后再启动 DSH。',
  installed: '上次安装已完成。',
  failed: '更新未完成，请重试。',
  uncertain: '更新状态暂时无法读取。',
  idle: '',
}

function summary(view: UpdateStatus) {
  if (view.message) return view.message
  if (!view.supported) return '当前环境无法自动安装，请使用发布页的安装包和离线更新器。'
  if (view.phase !== 'idle') return progress[view.phase]
  if (!view.latest) return '仅接收 GitHub 正式版。'
  if (newerRelease(view.latest.version, view.current)) return '发现新版 v' + view.latest.version
  return view.latest.version === view.current ? '已是最新正式版' : '当前版本更高，已跳过更新。'
}

const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 14px' } as const
export function PluginUpdates() {
  const client = useMemo(() => createApiClient(localPanelBase, createCenterFetcher('plugin-update')), [])
  const [view, setView] = useState<UpdateStatus>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)
  const running = !!view && ['checking', 'downloading', 'verifying', 'installing'].includes(view.phase)
  async function refresh(action?: UpdateAction) {
    const id = ++seq.current
    if (action) setSaving(true)
    try {
      const response = action ? await client.post<UpdateStatus>(updatePath, action) : await client.get<UpdateStatus>(updatePath)
      if (seq.current === id) {
        setView(response.data)
        setError('')
      }
    } catch (err) {
      if (seq.current === id) setError(err instanceof Error ? err.message : '更新状态读取失败')
    } finally {
      if (seq.current === id) setSaving(false)
    }
  }
  useEffect(() => {
    void refresh()
    return () => { seq.current++ }
  }, [client])
  useEffect(() => {
    if (!view || saving || error) return
    const timeout = setTimeout(() => void refresh(), running ? 1100 : 30000)
    return () => clearTimeout(timeout)
  }, [view, saving, error, running])
  const target = view?.latest
  const ready = view?.phase === 'ready' || view?.phase === 'uncertain'
  const available = target && view && view.phase === 'idle' && newerRelease(target.version, view.current)
  return <section className="ops-surface" aria-labelledby="plugin-update-title" data-orchestra-motion="block">
    <header className="ops-surface-head" style={{ ...row, justifyContent: 'space-between' }}>
      <h2 id="plugin-update-title" className="ops-settings-anchor" tabIndex={-1}>插件更新</h2>
      <div style={row}>
        <a className="ops-meta" href={releasesPage + (target ? '/tag/v' + target.version : '/latest')} target="_blank" rel="noreferrer">发布说明 ↗</a>
        {error ? <button className="ops-button" type="button" disabled={saving} onClick={() => void refresh()}>刷新状态</button>
          : view?.supported && !ready && <button type="button" className="ops-button" disabled={saving || running}
            onClick={() => void refresh({ action: 'check' })}>检查更新</button>}
      </div>
    </header>
    <div className="ops-inset" style={{ display: 'grid', gap: 12 }}>
      {error && <div role="alert">{error}</div>}
      {view ? <>
        <div style={{ ...row, justifyContent: 'space-between' }}>
          <div style={{display: 'grid', gap: 5, flex: '1 1 260px'}}>
            <div style={row}><strong>Orchestra v{view.current}</strong>
              {view.checkedAt && <span className="ops-meta">上次成功检查 {new Date(view.checkedAt).toLocaleString('zh-CN', { hour12: false })}</span>}</div>
            <div role="status">{(running || ready) && target && view.phase !== 'checking' && <strong>v{target.version} · </strong>}{summary(view)}</div>
          </div>
          {available && <button className="ops-button" type="button" disabled={saving || !!error}
            onClick={() => void refresh({ action: 'schedule', version: target.version, sha256: target.sha256 })}>
            下载 v{target.version}，退出后安装</button>}
          {ready && view.ticket && <button type="button" className="ops-button" disabled={saving || !!error}
            onClick={() => void refresh({ action: 'cancel', ticket: view.ticket! })}>取消本次更新</button>}
        </div>
        {view.supported && <div style={{display: 'grid', gap: 5}}>
          <label style={{ ...row, width: 'fit-content', cursor: 'pointer' }}>
            <input type="checkbox" role="switch" style={{ margin: 0, flexShrink: 0 }} checked={view.automatic}
              disabled={saving || !!error || (running && !view.automatic) || view.phase === 'installing'}
              onChange={e => void refresh({ action: 'automatic', enabled: e.target.checked })}/>
            自动更新正式版
          </label>
          {view.automatic&&view.nextCheckAt&&<span className="ops-meta">下次自动检查不早于 {new Date(view.nextCheckAt).toLocaleString('zh-CN',{hour12:false})}，网络失败也可手动重试。</span>}
          <span className="ops-meta">开启后每天检查一次。新版校验通过后，等你退出 DSH 再备份和安装，不会自动重启。</span>
        </div>}
      </> : !error && <span role="status">读取本机版本…</span>}
    </div>
  </section>
}
