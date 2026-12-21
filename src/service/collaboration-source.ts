import { OrchError } from '../core/errors.ts'
import { isProfileLedger } from './local-profile-authority.ts'
import type { ReadTx } from './queries/read-tx.ts'

// A profile has a single human but multiple independent session sources.
// Reject an unbound member as well as a mixed-source scope, including imported rows.
export const scopeSources = `SELECT m.scope_id, MIN(t.source_scope) AS source_scope
  FROM collaboration_members m
  LEFT JOIN node_runs n ON n.node_run_id=m.node_run_id
  LEFT JOIN runs r ON r.run_id=n.run_id
  LEFT JOIN local_task_sources t ON t.task_id=r.task_id
  GROUP BY m.scope_id
  HAVING COUNT(*) BETWEEN 2 AND 16 AND COUNT(t.source_scope)=COUNT(*)
    AND MIN(t.source_scope)=MAX(t.source_scope)`

export function checkScopeSource(tx:ReadTx,id:string,source?:string){
  if (!isProfileLedger(tx)) return
  const row=tx.get<{source_scope:string}>('SELECT source_scope FROM ('+scopeSources+') WHERE scope_id=?',[id])
  if(!row||!row.source_scope||source!==undefined&&row.source_scope!==source)
    throw new OrchError('FORBIDDEN','协作核验范围与当前来源不一致')
}
