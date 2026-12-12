import { useId, useRef, useState } from 'react'
import { roleToolChoice, type RoleChoice } from '../../core/role-options.ts'

export function groupChoices(options: readonly RoleChoice[]) {
  const groups = new Map<string, RoleChoice[]>()
  for (const option of options) {
    const name = option.source ?? ''
    const group = groups.get(name) ?? []
    group.push(option)
    groups.set(name, group)
  }
  return groups
}

const searchable = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export function RoleChoicePicker({
  label, values, options, onChange, fallback, empty = '没有可添加的选项。', loading = false, unavailable = false, limit = 32, inline = false,
}: {
  label:string; values:readonly string[]; options:readonly RoleChoice[]; onChange:(ids:string[])=>void
  fallback?:(id:string)=>RoleChoice; empty?:string; loading?:boolean; unavailable?:boolean; limit?:number; inline?:boolean
}) {
  const id = useId()
  const [query,setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const tray = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const byId = new Map(options.map(option => [option.id,option]))
  const selected = groupChoices(values.map(value=>byId.get(value)??fallback?.(value)??{id:value,label:value}))
  const terms = query.trim().split(/\s+/u).map(searchable)
  const matches = options.filter(option=>terms.every(term=>
    searchable([option.label, option.id, option.source, option.description].join(' ')).includes(term)))

  const menu = (
      <div className="role-picker-menu">
        <input ref={search} type="search" value={query} aria-label={'搜索'+label} placeholder="搜索名称、来源或编号"
          onChange={event=>setQuery(event.target.value)}/>
        {loading ? <p role="status">正在读取选项…</p> : unavailable ? <p>选项暂不可用，可在上方重试。</p>
          : matches.length ? <div className="role-picker-options">
            {[...groupChoices(matches)].map(([source, items])=><div key={source}>
              {source&&<p className="role-choice-source">{source}</p>}
              {items.map(option=><label key={option.id} className="role-picker-option">
                <input type="checkbox" checked={values.includes(option.id)} disabled={values.length>=limit&&!values.includes(option.id)}
                  onChange={event=>onChange(event.currentTarget.checked?[...values,option.id]:values.filter(value=>value!==option.id))}/>
                <span><strong>{option.label}</strong>{option.label!==option.id&&<small>{option.id}</small>}
                  {option.description&&<small>{option.description}</small>}</span>
              </label>)}
            </div>)}
          </div> : <p>{query ? '没有匹配的选项。' : empty}</p>}
        {values.length>=limit&&<p>最多选择 {limit} 项。</p>}
      </div>
  )
  return <div className="role-picker" data-inline={inline || undefined} role="group" aria-labelledby={id}>
    <div className="role-picker-title"><strong id={id}>{label}</strong>
      <span>{values.length ? '已选 '+values.length+' / '+limit : '未选择'}</span>
    </div>
    {inline&&menu}
    <div className="role-picker-selected">
      {inline&&<strong>已选{label} · {values.length}</strong>}
      {inline&&!values.length&&<small>在目录中勾选后，这里会按来源列出。</small>}
    {[...selected].map(([source, items])=><div className="role-choice-group" key={source}>
      {source&&<small className="role-choice-source">{source}</small>}
      <ul className="role-choice-chips">{items.map(option=><li key={option.id} data-unavailable={!loading&&!unavailable&&!byId.has(option.id) || undefined}>
        <span title={option.id}>{option.label}</span>
        {!loading&&!unavailable&&!byId.has(option.id)&&<small>当前不可选</small>}
        <button type="button" aria-label={'移除'+option.label} onClick={()=>onChange(values.filter(value=>value!==option.id))}>×</button>
      </li>)}</ul>
    </div>)}
    </div>
    {!inline&&
    <details ref={tray} onToggle={event=>{
      if(event.currentTarget.open)search.current?.focus()
      else setQuery('')
    }} onKeyDown={event=>{
      if(event.key==='Escape'&&tray.current?.open){
        event.preventDefault()
        tray.current.open=false
        summary.current?.focus()
      }
    }}>
      <summary ref={summary}>选择{label}</summary>
      {menu}
    </details>}
  </div>
}

export function RoleToolGroups({ids}:{ids:readonly string[]}) {
  if(!ids.length)return <>无</>
  return <ul className="role-tool-difference">{[...groupChoices(ids.map(id=>roleToolChoice(id)))].map(([source, tools])=><li key={source}>
    <strong>{source}</strong><span>{tools.map(tool=><span key={tool.id} title={tool.id}>{tool.label}</span>)}</span>
  </li>)}</ul>
}
