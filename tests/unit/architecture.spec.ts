import { describe, expect, it } from 'vitest'
import { terminalRunStatuses } from '../../src/core/task-controls.ts'
import { TERMINAL_STATUSES } from '../../src/core/state-machine.ts'
import { architectureIssues } from '../../scripts/check-architecture.ts'

const check = (a: string, b = '', c = '') => architectureIssues(new Map([
  ['src/a.ts', a], ['src/b.tsx', b], ['src/c.ts', c],
]))

describe('源码结构检查', () => {
  it('报告经过重导出和副作用导入的完整循环', () => {
    expect(check("export { b } from './b.js'", "import './c.ts'", "export * from './a.ts'"))
      .toEqual(['循环依赖 src/a.ts → src/b.tsx → src/c.ts → src/a.ts'])
  })

  it('纯类型不形成运行时依赖，混合导入仍计入', () => {
    const fromA = "import './a.ts'"
    for (const code of ["import type { B } from './b.tsx'", "import { type B } from './b.tsx'",
      "export type * from './b.tsx'", "export { type B } from './b.tsx'"]) {
      expect(check(code, fromA)).toEqual([])
    }
    expect(check("import { type B, value } from './b.tsx'", fromA)).toEqual([expect.stringContaining('循环依赖')])
  })

  it('捕获自引用和缺少的本地源码，不拦截外部包', () => {
    expect(check("import './a.ts'")).toEqual([expect.stringContaining('循环依赖')])
    expect(check("import './absent.ts'")).toEqual([expect.stringContaining('absent.ts')])
    expect(check("import 'node:crypto'")).toEqual([])
  })

  it.each([['运行', terminalRunStatuses], ['步骤', TERMINAL_STATUSES]] as const)('发现完整的%s终态数组与 SQL，兼容独立旧值', (_, states) => {
    const list = [...states].reverse().map(s => "'" + s + "'").join(', ')
    const issues = check('const a = [' + list + '] as const', 'const query = "status NOT IN (' + list + ')"')
    expect(issues).toEqual([expect.stringContaining('重复终态'), expect.stringContaining('重复终态')])
    expect(check("const legacy = [...statuses, 'cancelled']", "const old = ['done', 'cancelled']")).toEqual([])
  })

  it('能识别带参数的 SQL 模板中的完整清单', () => {
    const states = TERMINAL_STATUSES.map(s => "'" + s + "'").join(', ')
    const sql = 'const filter = `where id = ${id} and status in (' + states + ')`'
    expect(check(sql)).toEqual([expect.stringContaining('重复终态')])
  })

  it('原文件同名定义放行，不能把第二份清单藏在同一个文件', () => {
    const literal = JSON.stringify(TERMINAL_STATUSES)
    const source = 'export const TERMINAL_STATUSES = ' + literal + ' as const\nconst copy = ' + literal
    expect(architectureIssues(new Map([['src/core/state-machine.ts', source]])))
      .toEqual([expect.stringContaining('state-machine.ts:2')])
  })

  it('跨文件长函数改名或加注释仍能检出，短回调和不同实现放行', () => {
    const body = 'return [' + Array.from({ length: 65 }, (_, i) => i).join(',') + ']'
    const a = 'function a() { ' + body + ' }'
    expect(check(a, 'function b() { /* existing */ ' + body + ' }')).toEqual([expect.stringContaining('重复函数体')])
    expect(check(a, 'function b() { ' + body + '.reverse() }')).toEqual([])
    expect(check('const a = () => true', 'const b = () => true')).toEqual([])
  })

  it('统一换行计数，旧文件限额不能由其他文件借用', () => {
    const line = '// line\r\n'
    expect(check(line.repeat(1000))).toEqual([])
    expect(check(line.repeat(1001))).toEqual([expect.stringContaining('1001 / 1000')])
    expect(architectureIssues(new Map([['src/index.ts', line.repeat(1312)]]))).toEqual([])
    expect(architectureIssues(new Map([['src/index.ts', line.repeat(1313)]]))).toEqual([expect.stringContaining('1313 / 1312')])
  })
})
