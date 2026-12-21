import { useEffect, useState } from 'react'
import type { ApiClient } from '../api/client.ts'
import type { NodeRunView, RunSummary } from '../api/types.ts'

export type SelectedMember = { id: string; label: string }

export function collaborationMemberNames(members: readonly Pick<NodeRunView, 'title' | 'node_id' | 'node_run_id'>[]) {
  const names = members.map((member) => member.title?.trim() || `步骤 ${member.node_id || member.node_run_id}`)
  return new Map(members.map((member, index) => {
    const name = names[index]!
    const duplicate = names.indexOf(name) !== names.lastIndexOf(name)
    return [member.node_run_id, duplicate ? `${name} · ${member.node_run_id}` : name]
  }))
}

export function CollaborationMembers({ client, selected, onChange, disabled }: {
  client: ApiClient; selected: SelectedMember[]; onChange: (members: SelectedMember[]) => void; disabled: boolean
}) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [cursor, setCursor] = useState<string>()
  const [next, setNext] = useState<string | null>(null)
  const [run, setRun] = useState('')
  const [pages,setPages]=useState<string[]>([])
  const [more,setMore]=useState<string>()
  const [nodes, setNodes] = useState<NodeRunView[]>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [retry, setRetry] = useState(0)
  const [manual, setManual] = useState('')

  useEffect(() => {
    let current = true
    setError(''); setLoading(true)
    void client.get<{ items: RunSummary[]; next_cursor?: string | null }>('/v1/runs', { limit: 50, cursor }).then(({ data }) => {
      if (!current) return
      setRuns((previous) => {
        const byId = new Map((cursor ? previous : []).map((item) => [item.run_id, item]))
        for (const item of data.items) byId.set(item.run_id, item)
        return [...byId.values()]
      })
      setNext(data.next_cursor ?? null)
    }).catch(() => { if (current) setError('运行列表读取失败。') })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [client, cursor, retry])

  useEffect(() => {
    if (!run) return
    let current = true
    setNodes(undefined)
    setMore(undefined)
    setError('')
    void client.get<{ items: NodeRunView[];next_cursor?:string }>('/v1/node-runs', { run_id: run, limit: 12,cursor:pages.at(-1) }).then(({ data }) => {
      if (!current)return
      if(data.items.some(item=>item.run_id!==run))throw Error()
      setNodes(data.items)
      setMore(data.next_cursor||undefined)
    }).catch(() => { if (current) setError('步骤读取失败。') })
    return () => { current = false }
  }, [client, run, pages, retry])

  const remove = (id: string) => onChange(selected.filter((member) => member.id !== id))
  const eligible = nodes?.filter((item) => item.node_type === 'agent') ?? []
  const names = collaborationMemberNames(eligible)
  return <fieldset disabled={disabled} className="ops-stack">
    <legend>哪些执行步骤可以相互核验？</legend>
    <label>任务运行 <select className="ops-field" value={run} onChange={(event) => {
      setRun(event.target.value); setPages([]);setMore(undefined);setNodes(undefined); setError('')
    }}>
      <option value="">{loading ? '读取运行中…' : '选择任务的一次运行'}</option>
      {runs.map((item) => <option key={item.run_id} value={item.run_id} disabled={!!item.status&&item.status!=='running'}>
        {!!item.status&&item.status!=='running'&&'不可参与 · '}{item.task_title || item.workflow_id || '任务'} · {new Date(item.created_at).toLocaleString()} · {item.run_id}
      </option>)}
    </select></label>
    {next && <button className="ops-button" type="button" disabled={loading} onClick={() => setCursor(next!)}>更多运行</button>}
    {error && <p role="alert" data-orchestra-motion="notice">{error} <button className="ops-button" type="button" onClick={() => setRetry((value) => value + 1)}>重新读取</button></p>}
    {run && !nodes && !error && <p role="status">正在读取本次运行的步骤…</p>}
    {run && nodes && eligible.length === 0 && <p>本页没有可选的智能体步骤。</p>}
    {run && (!!pages.length||more)&& <div className="ops-actions">
      <button className="ops-button" type="button" disabled={!pages.length} onClick={()=>setPages(pages.slice(0,-1))}>上一页步骤</button>
      <span>第 {pages.length+1} 页</span>
      <button className="ops-button" type="button" disabled={!more} onClick={()=>more&&setPages([...pages,more])}>下一页步骤</button>
    </div>}
    {run && eligible.map((item) => {
      const unavailable=!!item.replacement_node_run_id||!!item.status&&!['queued','leased','dispatched','started','verifying'].includes(item.status)
      const checked = selected.some((member) => member.id === item.node_run_id)
      const role=item.assignee?.kind==='role'?item.assignee.name:''
      const name=names.get(item.node_run_id)!+(role?' · '+role:'')
      return <label key={item.node_run_id}><input type="checkbox" checked={checked} disabled={!checked && (unavailable||selected.length >= 16)}
        onChange={() => checked ? remove(item.node_run_id) : onChange([...selected, {
          id: item.node_run_id, label: (runs.find((r) => r.run_id === run)?.task_title || run) + ' / ' + name + ' · 第 ' + item.attempt + ' 次',
        }])} /> {name} · 第 {item.attempt} 次 · {item.status_label}{unavailable&&' · 不可参与核验'}</label>
    })}
    <details><summary>通过节点运行 ID 添加其他步骤</summary>
      <label>节点运行 ID <input className="ops-field" value={manual} onChange={(event) => setManual(event.target.value)} /></label>
      <button className="ops-button" type="button" disabled={!manual.trim()} onClick={() => {
        const ids = [...new Set(manual.trim().split(/[\s,，]+/u))].filter((id) => !selected.some((member) => member.id === id))
        if (selected.length + ids.length > 16) { setError('每个范围最多包含 16 个步骤。'); return }
        onChange([...selected, ...ids.map((id) => ({ id, label: id }))]); setManual(''); setError('')
      }}>添加</button>
    </details>
    <span>已选 {selected.length} 个步骤，至少选择两个。</span>
    {selected.length > 0 && <ul>{selected.map((member) => <li key={member.id}>{member.label}{' '}
      <button className="ops-button" type="button" aria-label={'移除 ' + member.label} onClick={() => remove(member.id)}>移除</button></li>)}</ul>}
  </fieldset>
}
