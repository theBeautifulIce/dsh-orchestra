import { chainIsIntact, readChain, readChainHead } from '../infra/db/ledger.ts'
import type { ReadTx } from './queries/read-tx.ts'
import type { ParallelPathNode } from './parallel-membership.ts'

export function readBoundSubworkflowRun(tx: ReadTx, secret: string, runId: string, nodeRunId: string) {
  if (!intactBranchChain(tx, secret, nodeRunId)) return undefined
  return tx.get<{ id: string; workflow_id: string; version: string; status: string; cancel_requested_at: string | null }>(`SELECT c.run_id AS id,
    c.workflow_id,CAST(c.workflow_version AS TEXT) AS version,c.status,c.cancel_requested_at
    FROM (SELECT node_run_id,payload FROM node_run_events WHERE node_run_id=? AND type='subworkflow.waiting' ORDER BY seq DESC LIMIT 1) e
    JOIN runs c ON c.run_id=json_extract(e.payload,'$.child_run_id') AND c.parent_node_run_id=e.node_run_id
    WHERE c.parent_run_id=?
      AND json_extract(e.payload,'$.workflow_id')=c.workflow_id
      AND CAST(json_extract(e.payload,'$.workflow_version') AS TEXT)=CAST(c.workflow_version AS TEXT)`, [nodeRunId,runId])
}

export function selectedBranchTarget(tx: ReadTx, nodeRunId: string): string | undefined {
  return tx.get<{ target: string }>(`SELECT json_extract(payload,'$.target_node_id') AS target
    FROM node_run_events WHERE node_run_id=? AND type='branch.selected' ORDER BY seq DESC LIMIT 1`, [nodeRunId])?.target
}

export function branchSkipped(tx: ReadTx, nodeRunId: string): boolean {
  return tx.get("SELECT 1 FROM node_run_events WHERE node_run_id=? AND type='branch.skipped' LIMIT 1", [nodeRunId]) !== undefined
}

export function intactBranchChain(tx: ReadTx, secret: string, nodeRunId: string): boolean {
  return chainIsIntact(secret, readChain(tx, nodeRunId), readChainHead(tx, nodeRunId), true)
}

/** A skipped prerequisite is neutral only while both its ledger and its source route are intact. */
export function verifiedBranchSkip(tx: ReadTx, secret: string, runId: string, nodeRunId: string): boolean {
  return !!verifiedBranchSkipSource(tx, secret, runId, nodeRunId)
}

export function verifiedBranchSkipSource(tx: ReadTx, secret: string, runId: string, nodeRunId: string) {
  if (!intactBranchChain(tx, secret, nodeRunId)) return undefined
  const source = tx.get<ParallelPathNode & { target_id: string }>(`SELECT n.node_run_id,n.node_id,n.attempt,n.status,n.node_type,
      json_extract(e.payload,'$.target_node_id') AS target_id,n.parent_node_run_id FROM node_run_events e JOIN node_runs n
      ON n.node_run_id=json_extract(e.payload,'$.branch_node_run_id') AND n.run_id=? AND n.node_type='branch'
        AND n.status='done' AND n.replacement_node_run_id IS NULL
      WHERE e.type='branch.skipped' AND e.node_run_id=? ORDER BY e.seq DESC LIMIT 1`, [runId,nodeRunId])
  return source && intactBranchChain(tx, secret, source.node_run_id) && selectedBranchTarget(tx, source.node_run_id) === source.target_id ? source : undefined
}
