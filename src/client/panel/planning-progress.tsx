import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PlanningProgress } from '../../service/chat-planning-progress.ts'
import { FONT_PX } from './tokens.ts'
import { ApiError } from '../api/client.ts'
import type { ResourcesApi } from '../api/resources.ts'
import type { TaskPlanView } from '../../service/task-planning.ts'

const labels = {
  planning: '正在生成计划', approval: '计划已生成，等待确认', started: '已建立运行',
  failed: '规划中断，请重试', declined: '本次未启动，可取回计划', cancelled: '已取消规划', blocked: '计划需要调整',
}

function isProgress(item: unknown): item is PlanningProgress {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const row = item as Record<string, unknown>
  const question=row.question as PlanningProgress['question']
  if(question!==undefined&&(!question||row.stage!=='blocked'||row.plan_id||row.run_id||typeof question.id!=='string'||typeof question.text!=='string'||!Number.isSafeInteger(question.expires)))return false
  return typeof row.request_key === 'string' && typeof row.title === 'string'
    && typeof row.stage === 'string' && Object.hasOwn(labels, row.stage)
    && typeof row.updated_ms === 'number' && Number.isFinite(row.updated_ms)
    && (row.plan_id === null || typeof row.plan_id === 'string')
    && (row.run_id === null || typeof row.run_id === 'string')
}

function Question({api, item, busy, onSaved}:{
  api:ResourcesApi; item:PlanningProgress; busy:boolean; onSaved:(planId:string)=>void
}) {
  const [answer,setAnswer]=useState('')
  const [sending,setSending]=useState(false)
  const [notice,setNotice]=useState('')
  const active=useRef(false)
  const inFlight=useRef(false)
  useLayoutEffect(()=>{
    active.current=true
    return ()=>{active.current=false}
  },[api])
  const question=item.question!
  const expired=Date.now()>=question.expires
  async function submit() {
    if(inFlight.current||busy||expired||!answer.trim())return
    inFlight.current=true
    setSending(true)
    setNotice('')
    try {
      const {data}=await api.answerPlanningQuestion(item.request_key,question.id,answer.trim())
      if(!data?.plan_id)throw new Error()
      if(active.current)onSaved(data.plan_id)
    } catch (error) {
      if(active.current)setNotice(error instanceof ApiError&&error.code==='CONFIRMATION_REQUIRED'
        ?error.message:'暂未确认保存，答案还在这里。请先查看这条任务的进度。')
    } finally {
      inFlight.current=false
      if(active.current)setSending(false)
    }
  }
  return <form aria-label="补充这条交办" onSubmit={e=>{e.preventDefault();void submit()}}
    style={{display:'grid',gap:9,padding:'12px 0',minWidth:0,overflowWrap:'anywhere'}}>
    <span style={{fontSize:FONT_PX.body}}><bdi>{item.title}</bdi> · {new Date(item.updated_ms).toLocaleString()}</span>
    <label style={{display:'grid',gap:8}}>
      <strong>{question.text}</strong>
      <input className="ops-field" autoComplete="off" value={answer} disabled={busy||sending||expired} maxLength={500}
        onChange={e=>setAnswer(e.currentTarget.value)} placeholder="写一句话即可"
        style={{boxSizing:'border-box',minWidth:0,width:'100%',minHeight:40,padding:'8px 10px',font:'inherit'}} />
    </label>
    <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:10}}>
      <button className="ops-button" type="submit" disabled={busy||sending||expired||!answer.trim()}>
        {sending?'正在更新…':'补充并查看计划'}
      </button>
      <small>{expired?'问题已过期':'不会直接启动任务'}</small>
    </div>
    {notice&&<span role="status">{notice}</span>}
  </form>
}

export function PlanningProgressPanel({ api, onResume, disabled = false }: {
  api: ResourcesApi; onResume: (plan: TaskPlanView) => void; disabled?: boolean
}) {
  const generation = useRef(0)
  const answered = useRef(new Set<string>())
  const selection = useRef(0)
  const latestResume = useRef(onResume)
  useLayoutEffect(() => { latestResume.current = onResume }, [onResume])
  const blocked = useRef(disabled)
  blocked.current = disabled
  const [reading, setReading] = useState<string | null>(null)
  const [items, setItems] = useState<PlanningProgress[]>([])
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  useLayoutEffect(() => {
    selection.current += 1
    setReading(null)
    return () => { selection.current += 1 }
  }, [api, disabled])
  useEffect(() => {
    const current = ++generation.current
    answered.current.clear()
    let timer: ReturnType<typeof setTimeout> | undefined
    setItems([])
    setFailure('')
    async function refresh() {
      try {
        const response = await api.getPlanningProgress()
        if (!Array.isArray(response.data?.items) || !response.data.items.every(isProgress)) {
          throw new Error('Planning progress response is incomplete')
        }
        if (current === generation.current) {
          setItems(response.data.items.filter(item=>!item.question||!answered.current.has(item.question.id)))
          setFailure('')
        }
      } catch {
        if (current === generation.current) setFailure('暂时无法更新规划进度')
      }
      if (current === generation.current) timer = setTimeout(refresh, 2500)
    }
    void refresh()
    return () => { generation.current++; clearTimeout(timer) }
  }, [api, retry])

  async function resume(planId: string) {
    if (blocked.current) return
    const current = generation.current
    const choice = ++selection.current
    setReading(planId)
    try {
      const result = await api.getTaskPlan(planId)
      if (current !== generation.current || choice !== selection.current || blocked.current) return
      if (result.data?.plan_id !== planId) throw new Error('Returned plan does not match the selected plan')
      latestResume.current(result.data)
    } catch {
      if (current === generation.current && choice === selection.current && !blocked.current) {
        setFailure('未能取回这份计划，请重新读取')
      }
    } finally {
      if (current === generation.current && choice === selection.current) setReading(null)
    }
  }
  const visible = items.filter(item => item.stage !== 'started')
  const row = (item: PlanningProgress) => item.question ? <li key={item.question.id}>
    <Question api={api} item={item} busy={disabled||reading!==null} onSaved={id=>{
      answered.current.add(item.question!.id)
      setItems(rows=>rows.filter(row=>row.question?.id!==item.question?.id))
      void resume(id)
    }} />
  </li> : <li key={item.request_key}>
    {item.title || '本次任务'} · {labels[item.stage]}
    {item.plan_id && item.stage !== 'cancelled' && <button className="ops-button" type="button" disabled={disabled || reading !== null}
      onClick={() => { void resume(item.plan_id!) }}>{reading === item.plan_id ? '正在取回计划…' : '核对这份计划'}</button>}
  </li>
  return <section aria-label="会话规划进度">
    {visible.length > 0 && <>
      <h3>会话规划进度</h3>
      <ul>{visible.slice(0, 3).map(row)}</ul>
      {visible.length > 3 && <details>
        <summary>另外 {visible.length - 3} 条规划记录</summary>
        <ul>{visible.slice(3).map(row)}</ul>
      </details>}
    </>}
    {failure && <p>{failure} <button className="ops-button" type="button" onClick={() => setRetry(n => n + 1)}>重新读取</button></p>}
  </section>
}
