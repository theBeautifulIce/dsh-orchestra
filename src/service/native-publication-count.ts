import type { ReadTx } from './queries/read-tx.ts'
import { TEXT_PUBLICATION } from './text-result.ts'

/** Host development evidence is bounded by its own fixed plan and receipt
 * protocol. It must not consume the separate model text-file allowance. Only
 * the caller's approved managed node can use this distinction. */
export function countNativePublications(tx: Pick<ReadTx,'get'>, nodeRunId:string, text:boolean, managedDevelopment:boolean):number {
  return tx.get<{n:number}>(`SELECT COUNT(DISTINCT c.file_name) AS n
    FROM artifact_contents c JOIN artifacts a USING(artifact_id) WHERE c.node_run_id=?
    AND (CASE WHEN json_valid(a.evidence_index) THEN json_extract(a.evidence_index,'$.kind')=? ELSE 0 END IS 1)=?
    AND NOT (?=1 AND substr(a.artifact_id,1,4)='dev_' AND CASE WHEN json_valid(a.evidence_index) THEN json_extract(a.evidence_index,'$.kind')='orchestra.development.v1' ELSE 0 END IS 1)`,
    [nodeRunId,TEXT_PUBLICATION,text?1:0,managedDevelopment?1:0])?.n ?? 0
}
