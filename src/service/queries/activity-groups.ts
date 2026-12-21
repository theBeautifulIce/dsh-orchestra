import type { ActivityGroup } from '../../core/activity-browse.ts'
import type { ReadCtx } from './read-tx.ts'

// Two runs may reuse the same step or decision identifier. Never combine across
// runs or infer an association from timing, a shared title or arbitrary prose.
const identity = `CASE
  WHEN run_id<>'' AND decision_id<>'' THEN json_array('decision',run_id,decision_id)
  WHEN run_id<>'' AND (type GLOB 'rework.*' OR type GLOB 'collaboration.*')
    AND (CASE WHEN length(payload_redacted)<=512000 AND json_valid(payload_redacted)
      THEN json_type(payload_redacted,'$.request_id')='text' AND length(json_extract(payload_redacted,'$.request_id')) BETWEEN 1 AND 256 END)
    THEN json_array(substr(type,1,instr(type,'.')-1),run_id,json_extract(payload_redacted,'$.request_id'))
  WHEN run_id<>'' AND node_run_id<>'' THEN json_array('step',run_id,node_run_id)
  ELSE json_array('event',seq) END`

export type Conditions = {conditions:string[];params:unknown[]}

export function restrictToGroup({tx}:ReadCtx, source:Conditions, anchor:number){
  const row=tx.get<{identity:string}>(
    'SELECT '+identity+' AS identity FROM events WHERE '+source.conditions.join(' AND ')+' AND seq=?',
    [...source.params,anchor])
  source.conditions.push('('+identity+')=?')
  source.params.push(row?.identity??null)
}

export function groupPage({tx}:ReadCtx, source:Conditions, page:number, limit:number) {
  const grouped=`WITH grouped AS (
    SELECT ${identity} AS identity,MAX(seq) AS latest,MIN(seq) AS first,COUNT(*) AS total
    FROM events WHERE ${source.conditions.join(' AND ')} GROUP BY 1
  )`
  const count=tx.get<{n:number}>(grouped+' SELECT COUNT(*) AS n FROM grouped',source.params)!.n
  const pages=Math.max(1,Math.ceil(count/limit))
  const at=Math.min(pages,page)
  const selected=tx.all<ActivityGroup & {latest:number}>(grouped+`
    SELECT latest, first, total,json_extract(identity,'$[0]') AS kind,
      EXISTS (SELECT 1 FROM decisions d JOIN human_decision_inbox h ON h.decision_id=d.decision_id
        WHERE json_extract(identity,'$[0]')='decision' AND d.run_id=json_extract(identity,'$[1]')
          AND d.decision_id=json_extract(identity,'$[2]') AND d.status IN ('pending','acknowledged','blocked_for_human')) AS pending
    FROM grouped ORDER BY pending DESC,latest DESC LIMIT ? OFFSET ?`,[...source.params,limit,(at-1)*limit])
  return {count,pages,page:at,selected}
}