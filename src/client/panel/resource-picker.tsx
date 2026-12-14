import type { FetchLike } from '../api/client.ts'

export type ResourceSource = { id: string; label: string; fetcher: FetchLike; active?: boolean }
export const resourceKey = (workspaceId: string, sessionId: string) => JSON.stringify([workspaceId, sessionId])

export function ResourcePicker({ sources, selected, onChange }: {
  sources: ResourceSource[]; selected?: ResourceSource; onChange: (id: string) => void
}) {
  return <label className="ops-source-selector">来源会话
    <select className="ops-field" title={selected?.label} value={selected?.id ?? ''} onChange={e => onChange(e.target.value)}>
      <option value="">选择工作区与会话</option>
      {sources.map(s => <option key={s.id} value={s.id} title={s.label}>{s.label}</option>)}
    </select>
  </label>
}
