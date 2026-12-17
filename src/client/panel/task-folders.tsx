export type TaskFolder = 'active' | 'archive' | 'trash'

export function TaskFolders({ current, onChange }: { current: TaskFolder; onChange: (folder: TaskFolder) => void }) {
  const folders = [['active','当前任务'],['archive','归档箱'],['trash','回收站']] as const
  return <div role="group" aria-label="任务分组" className="task-view-group">
    {folders.map(([id,label])=><button key={id} type="button" aria-pressed={current===id} onClick={()=>{if(current!==id)onChange(id)}}>{label}</button>)}
  </div>
}
