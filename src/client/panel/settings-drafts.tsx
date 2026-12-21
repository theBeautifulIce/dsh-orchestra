import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PlanGuard } from './team-plan-context.ts'
import { THEMED_COLOR as COLOR } from './tokens.ts'

type PendingExit = { go: () => void; keep?: () => void }
type State = 'editing' | 'saving' | 'unconfirmed'
const Changes = createContext<((label: string, state?: State) => void) | null>(null)

export function SettingsDrafts({ guard, children, name='设置' }: { guard: PlanGuard; children: ReactNode; name?:string }) {
  const [changes, setChanges] = useState(() => new Map<string, State>())
  const update = useCallback((label: string, state?: State) => {
    setChanges(previous => {
      if (previous.get(label) === state) return previous
      const next = new Map(previous)
      if (state) next.set(label, state)
      else next.delete(label)
      return next
    })
  }, [])
  const editing = Array.from(changes.values()).includes('editing')
  const pending = Array.from(changes.values()).some(value => value !== 'editing')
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
  return <Changes.Provider value={update}>
    {children}
    {exit && <dialog ref={dialog} aria-labelledby="settings-exit-title" onCancel={stay}
      style={{ maxWidth:'min(420px,90vw)', background:COLOR.surface, color:'inherit', border:'1px solid currentColor' }}>
      <h3 id="settings-exit-title">离开{name}？</h3>
      <div aria-live="polite">
        {changes.size === 0 && <p>当前没有未保存的修改。</p>}
        {editing && <p>尚未保存的修改将丢失。请核对以下{name}。</p>}
        {changes.size > 0 && <ul>{Array.from(changes, ([label, state]) => <li key={label}>{label} · {
          state === 'editing' ? '未保存' : state === 'saving' ? '正在提交' : '保存结果待核实'
        }</li>)}</ul>}
        {pending && <p>离开不会撤销提交。请返回原会话核对结果。</p>}
      </div>
      <div className="ops-actions">
        <button type="button" className="ops-button ops-button--primary" onClick={stay}>{editing ? '继续编辑' : '留在'+name}</button>
        <button type="button" className="ops-button" onClick={() => { setExit(undefined); exit.go() }}>{editing ? '放弃并离开' : '离开'+name}</button>
      </div>
    </dialog>}
  </Changes.Provider>
}

export function useSettingsEdit(label: string, dirty: boolean, busy: boolean, pending?: unknown) {
  const update = useContext(Changes)
  const state = pending ? 'unconfirmed' : busy ? 'saving' : dirty ? 'editing' : undefined
  useLayoutEffect(() => {
    if (!update || !state) return
    update(label, state)
    return () => update(label)
  }, [update, label, state])
}

// These forms lock editing until the next read. Once the POST receipt is
// confirmed the old snapshot may still differ, but it is no longer a draft.
export function useRevisionedSettings(label: string, client: object, reload: number, revision: number | undefined,
  dirty: boolean, busy: boolean, pending?: unknown) {
  const [committed, setCommitted] = useState(false)
  const editing = dirty && !committed
  useSettingsEdit(label, editing, busy, pending)
  const edit = useRef<{ client: object; reload: number; revision: number } | undefined>(undefined)
  useLayoutEffect(() => {
    if (!dirty) setCommitted(false)
    if ((!editing && !pending) || revision === undefined) edit.current = undefined
    else if (!edit.current) edit.current = { client, reload, revision }
  }, [client, reload, dirty, editing, pending, revision])

  // A background health check must never rebase unsaved input on a newer
  // revision. Only explicit reload or a completed save replaces it.
  function refresh(incoming: number) {
    const current = edit.current
    if (!current || current.client !== client || current.reload !== reload) return 'replace'
    return current.revision === incoming ? 'keep' : 'conflict'
  }
  return { refresh, markCommitted: () => setCommitted(true) }
}
