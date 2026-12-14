import type { ReadTx } from './queries/read-tx.ts'
import { catalogTopology, indexTopology, verifiedTopology, type PinnedTopology } from './pinned-topology.ts'
import type { WorkflowCatalog } from './workflows.ts'

export function readRunBinding(tx: ReadTx, runId: string) {
  return tx.get<{
    workflow_id: string; workflow_version: string;
    status: string; cancel_requested_at: string | null; workflow_definition_hash: string | null;
    definition_json: string | null; content_hash: string | null
  }>(`SELECT COALESCE(r.workflow_id,'default') AS workflow_id,r.workflow_version,
    r.status,r.cancel_requested_at,r.workflow_definition_hash,w.definition_json,w.content_hash FROM runs r
    LEFT JOIN workflow_versions w ON w.workflow_id=COALESCE(r.workflow_id,'default') AND w.version=r.workflow_version
    WHERE r.run_id=?`, [runId])
}

const EMPTY_TOPOLOGY = indexTopology([])

/** A null result means the persisted topology could not be verified. */
export function pinnedRunTopology(binding: NonNullable<ReturnType<typeof readRunBinding>>, catalog?: WorkflowCatalog): PinnedTopology | null {
  const hash = binding.workflow_definition_hash
  if (binding.definition_json === null && !hash) return EMPTY_TOPOLOGY
  const stored = binding.definition_json !== null && (!hash || binding.content_hash === hash)
    ? verifiedTopology(binding.definition_json, hash) : null
  if (stored || !hash || !catalog || catalog.hasPersistedStorage()) return stored

  // In-process integrations may still have a legacy storage row. Their frozen catalog
  // can supply the topology only when it matches the exact version hash bound to the run.
  try {
    return catalogTopology(catalog.getImmutable(binding.workflow_id, binding.workflow_version), hash)
  } catch {
    return null
  }
}

export function pinnedTopologyForRun(tx: ReadTx, runId: string): PinnedTopology | null {
  const binding = readRunBinding(tx, runId)
  return binding ? pinnedRunTopology(binding) : null
}
