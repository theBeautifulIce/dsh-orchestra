import { useState } from 'react'
import { ApiError } from '../api/client.ts'
import type { TaskCommands } from '../api/task-commands.ts'
import { newOperationId } from '../api/workflow-commands.ts'
import { PanelCommandButton } from './shell.tsx'

export function StartMemory({runId, commands, onOpenMemory, retry = false}: {
  runId: string
  commands: Pick<TaskCommands, 'startMemory'>
  onOpenMemory: () => void
  retry?: boolean
}) {
  const [newBatch, setNewBatch] = useState(retry)
  const [reason, setReason] = useState('')
  const [operationId, setOperationId] = useState<string>()
  const [state, setState] = useState<'idle' | 'busy' | 'unknown' | 'done' | 'error'>('idle')
  const [errorText, setErrorText] = useState('')

  async function submit() {
    if (state === 'busy' || !reason.trim()) return
    const id = operationId ?? newOperationId()
    setOperationId(id)
    setState('busy')
    try {
      if (newBatch) await commands.startMemory(runId, reason.trim(), id, true)
      else await commands.startMemory(runId, reason.trim(), id)
      setState('done')
    } catch (error) {
      if (error instanceof ApiError && error.code === 'OPERATION_OUTCOME_UNKNOWN') {
        setState('unknown')
      } else {
        setOperationId(undefined)
        setState('error')
        setErrorText(error instanceof Error ? error.message : '暂时无法发起记忆整理。')
      }
    }
  }

  return <details style={{ marginTop: 18 }}>
    <summary>{retry ? '按原运行重新整理' : '整理为记忆'}</summary>
    {state === 'done'
      ? <><p role="status">已取得整理回执。{!newBatch && '若已整理过，将显示原批次。'}</p><button type="button" className="ops-button" onClick={onOpenMemory}>查看记忆批次</button></>
      : <form onSubmit={(event) => { event.preventDefault(); void submit() }} style={{ display: 'grid', gap: 8, marginTop: 8 }}>
        <label style={{ display: 'grid', gap: 6 }}>希望下次复用什么？<textarea className="ops-field" rows={3} style={{ width: '100%', resize: 'vertical' }} value={reason} required maxLength={500} placeholder="例如：保留这次核对数据口径的步骤和验证依据" disabled={state === 'busy' || state === 'unknown'} onChange={(event) => setReason(event.target.value)} /></label>
        {!retry && <label><input type="checkbox" checked={newBatch} disabled={state === 'busy' || state === 'unknown'}
          onChange={e=>setNewBatch(e.target.checked)}/> 已有批次结束后新建批次并重新审批</label>}
        <p className="ops-meta">{newBatch ? '保留原记录。使用本次要求重新提议，不沿用旧审批。' : '已整理过的运行默认返回原批次。新提议需在审批中心核对。'}</p>
        {state === 'error' && <p role="alert" data-orchestra-motion="notice">{errorText}</p>}
        {state === 'unknown' && <p role="status">结果暂不可确认。再次查询会保留原回执编号。</p>}
        <PanelCommandButton type="submit" disabled={state === 'busy' || !reason.trim()}>{state === 'unknown' ? '查询或重试' : newBatch ? '新建批次并重新审批' : '发起整理'}</PanelCommandButton>
      </form>}
  </details>
}
