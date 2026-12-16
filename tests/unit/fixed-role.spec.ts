import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultMigrationsDir, loadSteps } from '../../src/infra/db/migrate.ts'
import { applySteps } from '../../src/infra/db/migrate.ts'
import { openDb } from '../../src/infra/sqlite/driver.ts'
import { inspectLegacySnapshot } from '../../src/service/engine-v2-legacy-inventory.ts'
import { withReadTx } from '../../src/service/queries/read-tx.ts'
import { optionalTool } from '../../src/executor/fixed-role-runtime.ts'
import { effectiveRole, defaultRole, roleDefinitionSchema, roleDeliverySchema, roleGrade } from '../../src/core/fixed-role.ts'

const definition = {
  ...defaultRole,
  name: 'Research analyst',
  brief: 'Summarizes project evidence',
  instructions: 'Read the supplied evidence and report verifiable findings.',
  tags: ['research', 'analysis'],
  projects: ['project-a'],
}

describe('fixed role schemas and grade', () => {
  it('preserves the old digest input and never marks fixed commands or skill readers optional',()=>{
    const old={...definition,tools:['a','b'],mcp:['remote']}
    const before=effectiveRole(old,'project-a')
    expect(Object.hasOwn(before,'optional_tools')).toBe(false)
    expect(optionalTool(before,'tools','a',[])).toBe(false)
    const next=effectiveRole({...old,optional_tools:['a','orchestra_public_read'],optional_mcp:['remote']},'project-a')
    expect(optionalTool(next,'tools','a',[])).toBe(true)
    expect(optionalTool(next,'tools','b',[])).toBe(false)
    expect(optionalTool(next,'tools','a',['a'])).toBe(false)
    expect(optionalTool(next,'mcp','remote',[])).toBe(true)
    expect(optionalTool(next,'tools','orchestra_public_read',[])).toBe(false)
    expect(effectiveRole(old,'project-a')).toStrictEqual(before)
  })
  it('accepts a complete role definition and rejects unknown root fields', () => {
    expect(roleDefinitionSchema.parse(definition)).toEqual(definition)
    expect(roleDefinitionSchema.safeParse({ ...definition, legacy: true }).success).toBe(false)
  })

  it('validates bounded names, unique lists, and project-specific settings overrides', () => {
    expect(roleDefinitionSchema.safeParse({ ...definition, tags: ['research', 'research'] }).success).toBe(false)
    expect(roleDefinitionSchema.safeParse({ ...definition, name: 'line one\nline two' }).success).toBe(false)
    expect(roleDefinitionSchema.safeParse({ ...definition, overrides: { 'project-a': { model: 'model-x' } } }).success).toBe(true)
    expect(roleDefinitionSchema.safeParse({ ...definition, overrides: { 'project-a': { model: 7 } } }).success).toBe(false)
  })

  it('accepts completed delivery only with evidence and within its result cap', () => {
    const schema = roleDeliverySchema(2)
    const valid = {
      status: '完成', summary: 'Reviewed the source material.',
      results: [{ text: 'The report identifies three milestones.', evidence: 'report.md:2-4' }],
    }
    expect(schema.safeParse(valid).success).toBe(true)
    expect(schema.safeParse({ ...valid, results: [] }).success).toBe(false)
    expect(schema.safeParse({ ...valid, results: [...valid.results, ...valid.results, ...valid.results] }).success).toBe(false)
    expect(schema.safeParse({ ...valid, gap: 'unresolved item', next: 'review later' }).success).toBe(false)
  })

  it('requires gap and next step for partial or blocked delivery', () => {
    const schema = roleDeliverySchema(2)
    const result = { text: 'One source was checked.', evidence: 'source.md:1' }
    expect(schema.safeParse({ status: '部分完成', summary: 'Partially checked.', results: [result] }).success).toBe(false)
    expect(schema.safeParse({ status: '部分完成', summary: 'Partially checked.', results: [result], gap: 'One source is missing.', next: 'Request the missing source.' }).success).toBe(true)
    expect(schema.safeParse({ status: '阻塞', summary: 'Unable to start.', results: [], gap: 'No source was provided.', next: 'Provide the source file.' }).success).toBe(true)
  })

  it('applies the 5, 20, and 50 completion grade thresholds', () => {
    expect([0, 4, 5, 19, 20, 49, 50].map(roleGrade)).toEqual(['R', 'R', 'SR', 'SR', 'SSR', 'SSR', 'UR'])
  })
})

describe('fixed role schema migration', () => {
  it('applies migration 091 to an empty ledger, creates empty role tables, and is idempotent', () => {
    const migrations = defaultMigrationsDir()
    expect(readdirSync(migrations)).toContain('091_fixed_roles.sql')
    const steps = loadSteps(migrations)
    expect(steps.some(step => step.version === 91 && step.name === 'fixed_roles')).toBe(true)

    const db = openDb(join(mkdtempSync(join(tmpdir(), 'orchestra-fixed-roles-')), 'ledger.sqlite'))
    try {
      expect(applySteps(db, steps)).toContain(91)
      const tables = ['fixed_roles', 'fixed_role_versions', 'fixed_role_proposals', 'fixed_role_contributions']
      for (const table of tables) {
        expect(db.raw.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 })
      }
      expect(applySteps(db, steps)).toEqual([])
      expect(db.raw.prepare('SELECT name FROM schema_migrations WHERE version=91').get()).toEqual({ name: 'fixed_roles' })
    } finally {
      db.raw.close()
    }
  })
})

it('upgrades an existing 091 role without opting it in and fences 092 role authority during read-only legacy preflight',()=>{
  const dir=mkdtempSync(join(tmpdir(),'orchestra-auto-migration-')),db=openDb(join(dir,'ledger.sqlite'))
  try {
    const steps=loadSteps(defaultMigrationsDir())
    expect(applySteps(db,steps.filter(step=>step.version<=91)).at(-1)).toBe(91)
    db.raw.prepare("INSERT INTO fixed_roles(role_id,revision) VALUES('existing',1)").run()
    db.raw.prepare("INSERT INTO fixed_role_versions VALUES('existing',1,?,'original-digest','2026-12-01')").run(JSON.stringify(definition))
    const existing=db.raw.prepare('SELECT * FROM fixed_role_versions').all()
    expect(applySteps(db,steps.filter(step=>step.version<=92))).toEqual([92])
    expect(db.raw.prepare('SELECT * FROM fixed_role_versions').all()).toEqual(existing)
    expect(db.raw.prepare('SELECT * FROM fixed_role_auto_preferences').all()).toEqual([])
    expect(db.raw.prepare('SELECT * FROM fixed_role_auto_tasks').all()).toEqual([])
    db.raw.prepare("INSERT INTO fixed_role_auto_preferences VALUES('existing','consent',0,'[]')").run()
    const audit=withReadTx(db,ctx=>inspectLegacySnapshot(ctx,'history',steps))
    expect(audit.blockers.map(b=>b.code)).toContain('PROFILE_AUTHORITY_NOT_LEGACY')
    expect(audit.blockers.map(b=>b.code)).not.toContain('SCHEMA_OR_CHECKSUM_UNSUPPORTED')
    expect(applySteps(db,steps.filter(step=>step.version<=92))).toEqual([])
  } finally {db.raw.close();rmSync(dir,{recursive:true,force:true})}
})
