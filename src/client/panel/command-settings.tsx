import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_TASK_COMMAND, type TaskCommandCheck, type TaskCommandView } from '../../core/task-command.ts'
import { createTaskCommandApi } from '../api/task-command.ts'
import type { ApiClient } from '../api/client.ts'
import type { ClientCommandReservations } from '../dsh-command-reservations.ts'

/** The command is fixed, rather than a second user-configurable admission policy. */
export function CommandSettings({ client, reloadVersion = 0, clientCommands }: {
  client: ApiClient; reloadVersion?: number; writable?: boolean; clientCommands?: ClientCommandReservations
}) {
  const api = useMemo(() => createTaskCommandApi(client), [client])
  const [reload, setReload] = useState(0)
  const [view, setView] = useState<TaskCommandView>()
  const [check, setCheck] = useState<TaskCommandCheck>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    const request = new AbortController()
    setView(undefined); setCheck(undefined); setError(undefined)
    void api.read(request.signal).then(data => {
      if (request.signal.aborted) return
      if (data.name !== DEFAULT_TASK_COMMAND) { setError('当前宿主未使用固定任务命令，请核对插件版本。'); return }
      setView(data)
      const local = clientCommands?.activate(data.name, data.revision)
      setCheck(local && !local.available ? local : data.check)
    }).catch(() => { if (!request.signal.aborted) setError('暂时无法读取任务命令。请重新读取。') })
    return () => request.abort()
  }, [api, reloadVersion, reload, clientCommands])
  const conflicts = check && !check.available ? check.conflicts.map(row => row.label).join('；') : undefined
  return <section className="ops-surface" data-orchestra-motion="block" aria-labelledby="task-command-title">
    <header className="ops-surface-head"><h2 id="task-command-title" className="ops-settings-anchor" tabIndex={-1}>任务命令</h2></header>
    <div className="ops-inset ops-setting-body">
      <div className="ops-setting-row">
        <div className="ops-setting-copy"><label htmlFor="task-command-input" className="ops-setting-label">明确交办</label>
          <p className="ops-setting-help">只有 /orc 交办会进入 Orchestra 的任务准备流程。普通聊天不会自动创建任务。</p>
          <p className="ops-setting-help">可直接描述任务，也可在讨论完成后输入 /orc 开始做吧。</p>
        </div>
        <div className="ops-setting-control"><input id="task-command-input" className="ops-field" value={'/' + DEFAULT_TASK_COMMAND} readOnly aria-describedby="task-command-feedback" /></div>
      </div>
      <p id="task-command-feedback" className="ops-setting-feedback" data-orchestra-motion="notice" role={error || conflicts ? 'alert' : 'status'}>
        {error ?? (conflicts ? `/${DEFAULT_TASK_COMMAND} 不可用：${conflicts}。请先解除宿主冲突。` : !view ? '正在读取任务命令…' : `/${DEFAULT_TASK_COMMAND} 可用。`)}
      </p>
      <div className="ops-actions"><button type="button" className="ops-button" onClick={() => setReload(value => value + 1)}>重新检查</button></div>
      <p className="ops-setting-note">已确认的旧任务、待办和成果不受入口变更影响。上下文中的模型建议不构成执行授权。</p>
    </div>
  </section>
}
