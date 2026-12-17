import { useEffect, useRef } from 'react'
import { THEMED_COLOR as COLOR } from './tokens.ts'
import type { RecoveryPreview } from '../../service/commands/task-restart.ts'

const labels = { reuse: '复用', rerun: '重做', blocked: '需核对' }
const css = `
dialog.orc-recovery { box-sizing:border-box; width:min(550px,94vw); max-height:88vh; padding:0; margin:auto; color:var(--orchestra-ink); background:var(--orchestra-surface,#fff); border:1px solid var(--orchestra-line,#ddd); border-radius:14px; box-shadow:0 24px 70px #0f172a38; text-align:left; white-space:normal; font-size:14px; line-height:1.55; overflow:auto }
dialog.orc-recovery::backdrop { background:#10172666 }
.orc-recovery header,.orc-recovery footer { position:sticky; z-index:1; padding:16px 22px; background:var(--orchestra-surface,#fff) }
.orc-recovery header { top:0; border-bottom:1px solid var(--orchestra-line) }
.orc-recovery header b { font-size:19px }
.orc-recovery header div { overflow-wrap:anywhere; color:var(--orchestra-inkMuted) }
.orc-recovery footer { bottom:0; border-top:1px solid var(--orchestra-line); display:flex; gap:8px; flex-wrap:wrap; justify-content:flex-end }
.orc-recovery p { margin:10px 22px; font-size:13px }
.orc-recovery ol { margin:16px 22px; padding:0; list-style:none }
.orc-recovery ol li { position:relative; display:grid; grid-template-columns:28px minmax(0,1fr) auto; gap:10px; padding:0 0 15px; align-items:start; overflow-wrap:anywhere }
.orc-recovery ol li:not(:last-child)::before { content:""; position:absolute; inset:28px auto 0 13px; border-left:1px solid var(--orchestra-line,#ddd) }
.orc-recovery ol li:last-child { padding:0 }
.orc-recovery li strong { display:block; white-space:pre-wrap }
.orc-recovery li small { display:block; color:var(--orchestra-inkMuted); font-size:12px }
.orc-recovery li i,.orc-recovery li span { font-style:normal; text-align:center; font-size:12px; color:#1b53b7; background:#eaf1ff; font-weight:600 }
.orc-recovery li i { width:28px; line-height:28px; border-radius:50% }
.orc-recovery li span { padding:3px 8px; border-radius:6px }
.orc-recovery [data-mode=reuse] :is(i,span) { background:${COLOR.successTint}; color:${COLOR.success} }
.orc-recovery [data-mode=blocked] :is(i,span) { background:#fff1da; color:#874800 }
dialog.orc-recovery footer button { padding:7px 15px; border-radius:6px }
dialog.orc-recovery footer .orc-confirm { background:var(--orchestra-link,#245bd8); color:white; border-color:transparent }
[data-orchestra-style=endfield] dialog.orc-recovery { border-radius:2px }
[data-orchestra-style=endfield] dialog.orc-recovery footer .orc-confirm { background:#fff100; color:#161616 }
`

export function RecoveryDialog({title,restart,busy,preview,error,confirm,cancel}: {
  title: string; restart: boolean; busy: boolean; preview?: RecoveryPreview; error: string
  confirm: () => void; cancel: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (typeof el.showModal === 'function') el.showModal()
    else el.open = true
    return () => el.close?.()
  }, [])
  const positions = new Map(preview?.steps.map((step,i) => [step.id,i+1]))
  const count = (kind: 'reuse' | 'rerun') => preview?.steps.filter(step => step.status === kind).length
  return <dialog ref={ref} className="orc-recovery" aria-label="恢复预览" onCancel={e=>{e.preventDefault();if(!busy)cancel()}}>
    <style>{css}</style>
    <header><b>{restart?'从头重跑':'从失败步骤继续'} · 恢复预览</b><div>{title}</div></header>
    {!preview&&!error&&<p role="status">正在核对原计划、步骤和成果…</p>}
    {preview&&<>
      <p>{preview.allowed ? '复用 '+count('reuse')+' 步，重做 '+count('rerun')+' 步' : '有步骤需要核对，本次不能继续。'}</p>
      <ol>{preview.steps.map((step,i)=><li key={step.id} data-mode={step.status}>
        <i aria-hidden="true">{i+1}</i><div><strong>{step.name}</strong><small>{step.reason}</small>
          {step.depends_on.length>0&&<small>依赖步骤 {step.depends_on.map(id=>positions.get(id)).join('、')}</small>}</div>
        <span>{labels[step.status]}</span></li>)}</ol>
      <p>{preview.allowed?'确认后会再次核验，在原任务下新建一次运行。原记录保留，重做步骤会消耗模型额度。':'原记录保持不变。可返回检查原成果，或预览从头重跑。'}</p>
    </>}
    {error&&<p role="alert">{error}</p>}
    <footer><button type="button" disabled={busy} onClick={cancel}>取消</button>
      {preview?.allowed&&<button type="button" className="orc-confirm" disabled={busy} onClick={confirm}>{busy?'正在核验…':restart?'确认重跑':'确认继续'}</button>}
    </footer>
  </dialog>
}
