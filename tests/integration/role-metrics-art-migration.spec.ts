import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { canonicalJson, sha256Hex } from '../../src/core/canonical.ts'
import { defaultRole } from '../../src/core/fixed-role.ts'
import { uuidv7 } from '../../src/core/ids.ts'
import { applySteps, defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { appendNodeRunEvent, assertChainIntact } from '../../src/infra/db/ledger.ts'
import { makeTx, openDb, withTx } from '../../src/infra/sqlite/driver.ts'
import { inspectLegacySnapshot } from '../../src/service/engine-v2-legacy-inventory.ts'
import { roleDirectory } from '../../src/service/fixed-roles.ts'
import { seed, TEST_SECRET } from '../fixtures/ledger.ts'

it('upcasts v92 artwork once, preserves existing v3 choices and all immutable execution data, and leaves absent artwork readable', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orchestra-role-format-'))
  const file = join(directory, 'ledger.sqlite')
  const steps = loadSteps(defaultMigrationsDir()), oldSteps = steps.filter(s => s.version <= 92)
  const upgrade = steps.find(s => s.version === 93)!
  let db = openDb(file)
  try {
    applySteps(db, oldSteps)
    seed(db)
    const crop = { x: 18, y: 64, zoom: 1.35, fit: 'contain' as const }
    const detail = { x: 83, y: 32, zoom: 2.15, fit: 'cover' as const }
    const frames = [
      { card: crop, detail },
      { card: { ...crop, aspect: 'landscape' }, detail, motion: 'zhuang-fangyi' },
      { card: { ...crop, aspect: 'square' }, detail: { ...detail, aspect: 'landscape' }, motion: 'zhuang-fangyi' },
      null,
    ]
    const ids = frames.map(() => uuidv7()), revisions = [3, 7, 11, 5]
    const image = 'data:image/png;base64,iVBORw0KGgo='
    withTx(db, tx => {
      for (const [i, frame] of frames.entries()) {
        const definition = { ...defaultRole, name: '迁移角色 ' + i, brief: '保留角色设定及卡面' }
        tx.run('INSERT INTO fixed_roles(role_id,revision,art,art_position,framing,art_revision) VALUES(?,1,?,37,?,?)',
          [ids[i], image, frame === null ? null : JSON.stringify(frame), revisions[i]])
        tx.run('INSERT INTO fixed_role_versions(role_id,version,definition,digest,created_at) VALUES(?,1,?,?,?)',
          [ids[i], JSON.stringify(definition), sha256Hex(canonicalJson(definition)), '2026-12-06T08:00:00.000Z'])
      }
      tx.run(`INSERT INTO task_plans(plan_id,created_by,input_json,proposal_json,quality_json,content_hash,launch_operation_id,created_at,owner_task_id)
        VALUES('retained-plan','operator','{}',?,'{"ready":true}','retained-hash','retained-operation','2026-12-06T08:00:00.000Z','t1')`,
      [JSON.stringify({ steps: [{ node_id: 'n1', role_binding: { role_id: ids[0], version: 1 } }] })])
      tx.run("INSERT INTO start_run_operations(operation_id,task_id,run_id,created_at) VALUES('retained-operation','t1','r1','2026-12-06T08:00:00.000Z')")
      appendNodeRunEvent(tx, TEST_SECRET, 'nr1', 'executor.model_used', { attempt: 1, action_generation: 1,
        usage: { provider: 'fixture', model: 'unchanged', observed_request_headers: 1,
          metering: { tokens: { uncached_input_tokens: 17, output_tokens: 8, cache_read_tokens: 0, cache_write_tokens: 0 }, context_compactions: null } } })
    })
    const unchanged = () => ['tasks', 'runs', 'node_runs', 'task_plans', 'start_run_operations', 'fixed_role_versions', 'events', 'node_run_events', 'node_run_chain_heads']
      .map(table => db.raw.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all())
    const before = unchanged()
    const roles = () => ids.map(id => db.raw.prepare('SELECT * FROM fixed_roles WHERE role_id=?').get(id)!)
    const beforeRoles = roles()
    expect(applySteps(db, steps)).toEqual(steps.filter(s=>s.version>92).map(s=>s.version))
    expect(unchanged()).toEqual(before)
    const after = roles()
    expect(after.map(r => r.art_revision)).toEqual([4, 8, 11, 5])
    expect(JSON.parse(String(after[0]!.framing))).toEqual({ card: { ...crop, aspect: 'portrait' }, detail: { ...detail, aspect: 'portrait' }, motion: 'none' })
    expect(JSON.parse(String(after[1]!.framing))).toEqual({ card: { ...crop, aspect: 'landscape' }, detail: { ...detail, aspect: 'portrait' }, motion: 'zhuang-fangyi' })
    expect(after[2]!.framing).toBe(beforeRoles[2]!.framing)
    expect(after[3]!.framing).toBeNull()
    for (const [i, row] of after.entries()) expect({ ...row, framing: null, art_revision: 0 }).toEqual({
      ...beforeRoles[i], thumbnail:null, deleted_at:null, framing: null, art_revision: 0,
    })
    assertChainIntact(makeTx(db.raw), TEST_SECRET, 'nr1')
    const retained = roleDirectory(makeTx(db.raw), new Map(), []).roles.find(r => r.id === ids[3])
    expect(retained).toBeDefined()
    for (const key of ['image','thumbnail','framing','art_revision','has_art']) expect(retained).not.toHaveProperty(key)

    db.raw.close(); db = openDb(file)
    expect(applySteps(db, steps)).toEqual([])
    // The data upcast itself is idempotent, as well as the migration ledger.
    withTx(db, tx => { for (const sql of upgrade.statements) tx.exec(sql) })
    expect(roles()).toEqual(after)
    expect(unchanged()).toEqual(before)
    expect(db.raw.prepare('SELECT version,checksum FROM schema_migrations WHERE version=93').get()).toEqual({ version: 93, checksum: upgrade.checksum })
    // This is the existing legacy inventory guard, not a claim that old binary
    // applySteps rejects future versions. Supported rollback is installer-fenced.
    expect(inspectLegacySnapshot({ tx: makeTx(db.raw), as_of_seq: 0 }, 'old-reader', oldSteps).blockers)
      .toContainEqual({ ledger_id: 'old-reader', code: 'SCHEMA_OR_CHECKSUM_UNSUPPORTED' })
    const blockers = inspectLegacySnapshot({ tx: makeTx(db.raw), as_of_seq: 0 }, 'new-reader', steps).blockers
    expect(blockers).toContainEqual({ ledger_id: 'new-reader', code: 'PROFILE_AUTHORITY_NOT_LEGACY' })
    expect(blockers.some(b => b.code === 'SCHEMA_OR_CHECKSUM_UNSUPPORTED')).toBe(false)
  } finally { db.raw.close(); rmSync(directory, { recursive: true, force: true }) }
})

it('admits the latest role-free schema for legacy inventory and rejects a wrong checksum or an unreviewed future format', () => {
  const db = openDb(':memory:'), steps = loadSteps(defaultMigrationsDir())
  try {
    applySteps(db, steps.filter(s => s.version <= 93))
    const inspect = (catalog = steps) => inspectLegacySnapshot({ tx: makeTx(db.raw), as_of_seq: 0 }, 'fixture-source', catalog).blockers
    expect(inspect()).toEqual([])
    db.raw.prepare("UPDATE schema_migrations SET checksum=? WHERE version=93").run('0'.repeat(64))
    expect(inspect()).toEqual([{ ledger_id: 'fixture-source', code: 'SCHEMA_OR_CHECKSUM_UNSUPPORTED' }])
    db.raw.prepare("UPDATE schema_migrations SET checksum=? WHERE version=93").run(steps.find(s => s.version === 93)!.checksum)
    applySteps(db,steps)
    expect(inspect()).toEqual([])
    const latest=steps.at(-1)!
    db.raw.prepare('UPDATE schema_migrations SET checksum=? WHERE version=?').run('0'.repeat(64),latest.version)
    expect(inspect()).toEqual([{ ledger_id: 'fixture-source', code: 'SCHEMA_OR_CHECKSUM_UNSUPPORTED' }])
    db.raw.prepare('UPDATE schema_migrations SET checksum=? WHERE version=?').run(latest.checksum,latest.version)
    const future = { version: latest.version+1, name: 'unreviewed', checksum: 'a'.repeat(64), statements: [] }
    db.raw.prepare('INSERT INTO schema_migrations (version,name,checksum,applied_at) VALUES(?,?,?,?)').run(future.version, future.name, future.checksum, '2026-12-06T08:00:00.000Z')
    // A matching entry in a supplied catalog is not a substitute for a reviewed legacy version.
    expect(inspect([...steps, future])).toEqual([{ ledger_id: 'fixture-source', code: 'SCHEMA_OR_CHECKSUM_UNSUPPORTED' }])
  } finally { db.raw.close() }
})
