import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PlanGuard } from './team-plan-context.ts'
import { THEMED_COLOR as COLOR } from './tokens.ts'

type PendingExit = { go: () => void; keep?: () => void }
type State = 'editing' | 'saving' | 'unconfirmed'
const Changes = createContext<Map<string, State> | null>(null)

export function SettingsDrafts({ guard, children }: { guard: PlanGuard; children: ReactNode }) {
  const [changes] = useState(() => new Map<string, State>())
  const [exit, setExit] = useState<PendingExit>()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const check: NonNullable<PlanGuard['current']> = (go, keep) => {
      if (!changes.size) go()
      else setExit({ go, keep })
    }
    guard.current = check
    return () => { if (guard.current === check) guard.current = undefined }
  }, [changes, guard])
  useLayoutEffect(() => { if (exit) dialog.current?.showModal?.() }, [exit])
  function stay() {
    exit?.keep?.()
    setExit(undefined)
  }
  return <Changes.Provider value={changes}>
    {children}
    {exit && <dialog ref={dialog} aria-labelledby="settings-exit-title" onCancel={stay}
      style={{ maxWidth:'min(420px,90vw)', background:COLOR.surface, color:'inherit', border:'1px solid currentColor' }}>
      <h3 id="settings-exit-title">离开设置？</h3>
      <p>尚未保存的修改将丢失。请核对以下设置。</p>
      <ul>{Array.from(changes, ([label, state]) => <li key={label}>{label} · {
        state === 'editing' ? '未保存' : state === 'saving' ? '正在提交' : '保存结果待核实'
      }</li>)}</ul>
      {Array.from(changes.values()).some(v => v !== 'editing') && <p>离开不会撤销提交。请返回原会话核对结果。</p>}
      <div className="ops-actions">
        <button type="button" className="ops-button ops-button--primary" onClick={stay}>继续编辑</button>
        <button type="button" className="ops-button" onClick={() => { setExit(undefined); exit.go() }}>放弃并离开</button>
      </div>
    </dialog>}
  </Changes.Provider>
}

export function useSettingsEdit(label: string, dirty: boolean, busy: boolean, pending?: unknown) {
  const changes = useContext(Changes)
  const state = pending ? 'unconfirmed' : busy ? 'saving' : dirty ? 'editing' : undefined
  useLayoutEffect(() => {
    if (!changes || !state) return
    changes.set(label, state)
    return () => { changes.delete(label) }
  }, [changes, label, state])
}

// A background health check may refresh the view, but must never rebase unsaved
// input on a newer revision. Only explicit reload or a completed save replaces it.
export function useEditRevision(client: object, reload: number, dirty: boolean, revision?: number) {
  const edit = useRef<{ client: object; reload: number; revision: number } | undefined>(undefined)
  useLayoutEffect(() => {
    if (!dirty || revision === undefined) edit.current = undefined
    else if (!edit.current) edit.current = { client, reload, revision }
  }, [client, reload, dirty, revision])
  return (incoming: number) => {
    const current = edit.current
    if (!current || current.client !== client || current.reload !== reload) return 'replace'
    return current.revision === incoming ? 'keep' : 'conflict'
  }
}
