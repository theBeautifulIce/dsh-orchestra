import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { defaultRole, effectiveRole, type FixedRole } from '../../src/core/fixed-role.ts'
import { readRoleDelivery } from '../../src/core/fixed-role-report.ts'
import { BridgeLedger } from '../../src/executor/bridge-ledger.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { appendNodeRunEvent, assertChainIntact } from '../../src/infra/db/ledger.ts'
import { makeTx, openDb, withTx, type Tx } from '../../src/infra/sqlite/driver.ts'
import { registerRunArtifact } from '../../src/service/artifact-store.ts'
import { loadNodeRun } from '../../src/service/commands/lease.ts'
import { fixedRoleForNode } from '../../src/service/fixed-role-attempt.ts'
import { roleEvidenceIssue } from '../../src/service/fixed-role-evidence.ts'
import { pinRoles, roleProjectKey } from '../../src/service/fixed-roles.ts'
import type { ReadTx } from '../../src/service/queries/read-tx.ts'
import { catalogFor, freshLedger, seed, TEST_SECRET, bindRunVersion } from '../fixtures/ledger.ts'


it('accepts native business evidence only from matching successful start and result receipts of the same resident attempt', () => {
  const fixture = freshLedger()
  try {
    seed(fixture.db)
    withTx(fixture.db, tx => tx.run("UPDATE node_runs SET executor_agent_id='a1', executor_session_id='work1', action_generation=3 WHERE node_run_id='nr1'"))
    const bridge = new BridgeLedger(fixture.db, TEST_SECRET, { nodeRunId: 'nr1', attempt: 1, executorAgentId: 'a1' })
    const role = effectiveRole({ ...defaultRole, tools: ['review_document'] }, project)
    const trace = { kind: 'native_tool', call_id: 'call-review', tool: 'review_document', arguments_hash: 'a'.repeat(64),
      executor_session_id: 'work1', action_generation: 3 }
    let sequence = 0
    function record(type: 'tool.start' | 'tool.result', fields: Record<string, unknown> = {}) {
      bridge.ingest({ seq: ++sequence, type, at: now, toolStartAt: null, attempt: 1, executorAgentId: 'a1',
        payload: { ...trace, ...type === 'tool.result' && { started: true, succeeded: true, result_hash: 'b'.repeat(64) }, ...fields } })
    }
    function issue() {
      return withTx(fixture.db, tx => roleEvidenceIssue(tx, TEST_SECRET, loadNodeRun(tx, 'nr1'), role,
        { status: 'done', output: { delivery: { status: '完成', summary: '完成复核', results: [{ text: '业务工具已复核', evidence: trace.call_id }] } } }, now))
    }
    record('tool.result')
    expect(issue()).toBe('role_delivery_evidence_unbound')
    record('tool.start')
    for (const change of [
      { succeeded: false }, { started: false }, { arguments_hash: 'c'.repeat(64) }, { tool: 'another_tool' },
      { executor_session_id: 'another-session' }, { action_generation: 2 }, { result_hash: '' },
    ]) {
      record('tool.result', change)
      expect(issue()).toBe('role_delivery_evidence_unbound')
    }
    record('tool.result')
    expect(issue()).toBeNull()
    withTx(fixture.db, tx => tx.run("UPDATE node_runs SET attempt=2 WHERE node_run_id='nr1'"))
    expect(issue()).toBe('role_delivery_evidence_unbound')
  } finally {
    fixture.db.raw.close()
  }
})

it('gives the field, permitted states and summary length when requesting a format correction', () => {
  const role = effectiveRole(defaultRole, 'project')
  expect(() => readRoleDelivery(role, { status: 'done', output: { delivery: {
    status: '已知悉', summary: '字'.repeat(61), results: [],
  } } })).toThrow(/status.*「完成」「部分完成」「阻塞」.*summary.*60字|status.*「完成」「部分完成」「阻塞」.*summary.*60 字/u)
})

const now = '2026-12-01T08:00:00.000Z'
it('upgrades an existing v90 ledger in place and reopens with the original unbound workflow and signed history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orchestra-role-upgrade-'))
  const file = join(dir, 'ledger.sqlite')
  const steps = loadSteps(defaultMigrationsDir())
  let db = openDb(file)
  try {
    applySteps(db, steps.filter(step => step.version <= 90))
    seed(db)
    bindRunVersion(db, catalogFor(['n1']))
    function snapshot() {
      return ['tasks', 'runs', 'node_runs', 'events', 'node_run_events', 'node_run_chain_heads', 'workflow_versions']
        .map(table => db.raw.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())
    }
    const existing = snapshot()
    const added = applySteps(db, steps)
    expect(added[0]).toBe(91)
    db.raw.close()
    db = openDb(file)
    expect(applySteps(db, steps)).toEqual([])
    expect(snapshot()).toEqual(existing)
    expect(db.raw.prepare('SELECT count(*) AS n FROM fixed_role_versions').get()).toEqual({ n: 0 })
    const tx = makeTx(db.raw)
    assertChainIntact(tx, TEST_SECRET, 'nr1')
    expect(fixedRoleForNode(tx, 'nr1')).toBeUndefined()
  } finally {
    db.raw.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

const project = roleProjectKey('workspace-a', '/workspace/a')

function forgedRoleRead(): ReadTx {
  return {
    get<T>(sql: string) {
      if (sql.includes("sqlite_master") && sql.includes("name=?")) return { 1: 1 } as T
      if (sql.includes('FROM service_meta WHERE key=?')) return { value: 'profile-authority' } as T
      if (sql.includes('FROM local_execution_sources WHERE source_scope=?')) {
        return { workspace_id: 'workspace-a', workspace_path: '/workspace/a' } as T
      }
      return undefined
    },
    all<T>() { return [] as T[] },
  }
}

it('rejects a planner-invented fixed role ID and a hand-authored role binding', () => {
  const tx = forgedRoleRead()
  const node = [{ id: 'review', type: 'agent' }]
  expect(() => pinRoles(tx, 'trusted-source', [{ node_id: 'review', fixed_role_id: uuidv7(), fixed_role_version: 1 }], node))
    .toThrow(expect.objectContaining({ code: 'WORKFLOW_REVISION_CONFLICT' }))
  expect(() => pinRoles(tx, 'trusted-source', [{ node_id: 'review', role_binding: {
    role_id: uuidv7(), version: 1, project, digest: 'a'.repeat(64),
  } }], node)).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }))
})

it('does not resolve a fake role named by an unbound report when the approved plan has no role pin', () => {
  const fixture = freshLedger()
  try {
    seed(fixture.db)
    bindRunVersion(fixture.db, catalogFor(['n1']))
    const tx = makeTx(fixture.db.raw)
    expect(fixedRoleForNode(tx, 'nr1')).toBeUndefined()
    // This caller-controlled field is deliberately not an input to the resolver.
    const report = { status: 'done', output: { fixed_role_id: uuidv7(), fixed_role: { name: 'fabricated' } } }
    expect('fixed_role_id' in report.output).toBe(true)
    expect(fixedRoleForNode(tx, 'nr1')).toBeUndefined()
  } finally {
    fixture.db.raw.close()
  }
})

it('accepts a completed role report only when its artifact is registered and published for this attempt', () => {
  const fixture = freshLedger()
  try {
    seed(fixture.db)
    bindRunVersion(fixture.db, catalogFor(['n1']))
    const nodeRunId = 'nr1'
    const artifactId = uuidv7()
    const bytes = Buffer.from('A reviewed artifact with enough content for a meaningful report.')
    const artifact = registerRunArtifact(fixture.db, {
      artifactId, runId: 'r1', nodeRunId, fileName: 'review.md', bytes,
    }, now)
    withTx(fixture.db, (tx: Tx) => appendNodeRunEvent(tx, TEST_SECRET, nodeRunId, 'artifact.published_for_attempt', {
      run_id: 'r1', attempt: 1, action_generation: 0, artifact_id: artifact.artifact_id,
      sha256: artifact.sha256, size_bytes: artifact.size_bytes, file_name: 'review.md',
    }))
    const role: FixedRole = { ...defaultRole, name: 'Reviewer', brief: 'Reviews delivered work',
      template: { ...defaultRole.template, require_attachment: true } }
    const report = { status: 'done', output: { delivery: {
      status: '完成', summary: 'Reviewed the submitted artifact.',
      results: [{ text: 'The review is complete.', evidence: artifactId }],
    } } }
    const issue = withTx(fixture.db, (tx: Tx) => roleEvidenceIssue(tx, TEST_SECRET,
      loadNodeRun(tx, nodeRunId), effectiveRole(role, project), report, now))
    expect(issue).toBeNull()
    const invented = { ...report, output: { delivery: { ...report.output.delivery, results: [
      { text: 'Claimed evidence.', evidence: uuidv7() },
    ] } } }
    expect(withTx(fixture.db, (tx: Tx) => roleEvidenceIssue(tx, TEST_SECRET,
      loadNodeRun(tx, nodeRunId), effectiveRole(role, project), invented, now))).toBe('role_delivery_evidence_unbound')
  } finally {
    fixture.db.raw.close()
  }
})
