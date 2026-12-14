import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { TERMINAL_STATUSES } from '../src/core/state-machine.ts'
import { terminalRunStatuses } from '../src/core/task-controls.ts'

// 现有长文件只允许缩小。拆分之后同步降低本表的上限。
const exceptions = new Map([
  ['src/executor/dsh-host.ts', 1420],
  ['src/index.ts', 1312],
  ['src/service/chat-native.ts', 1296],
  ['src/service/commands/apply-report.ts', 1080],
  ['src/service/commands/memory-runtime.ts', 1216],
  ['src/service/local-dsh-host.ts', 1052],
  ['src/service/server.ts', 1421],
  ['src/service/task-planning.ts', 1036],
])
const normalLimit = 1000

// 三个列表只在分页成功时相同。失败提示与重试条件分别由各页面管理。
const pageCallbacks = new Set([
  'src/client/panel/decision-inbox.tsx',
  'src/client/panel/unverified-effects.tsx',
  'src/client/panel/workflow-list.tsx',
])
const pageBodyHash = '40181de363e64d586ca3dcf93c55815ac26d42116d8dbea9e422c650a196b013'

function stateKey(values: readonly string[]) {
  return [...values].sort().join('|')
}

const owners = new Map([
  [stateKey(terminalRunStatuses), { file: 'src/core/task-controls.ts', name: 'terminalRunStatuses' }],
  [stateKey(TERMINAL_STATUSES), { file: 'src/core/state-machine.ts', name: 'TERMINAL_STATUSES' }],
])

function declarationName(node: ts.Node) {
  let parent = node.parent
  while (ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent) || ts.isParenthesizedExpression(parent)) {
    parent = parent.parent
  }
  return ts.isVariableDeclaration(parent) ? parent.name.getText() : undefined
}

function valueSpecifier(node: ts.Statement) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause
    if (clause?.isTypeOnly) return
    const names = clause?.namedBindings
    if (!clause?.name && names && ts.isNamedImports(names)
      && names.elements.length && names.elements.every(item => item.isTypeOnly)) return
  } else if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return
    const names = node.exportClause
    if (names && ts.isNamedExports(names) && names.elements.length && names.elements.every(item => item.isTypeOnly)) return
  } else return
  const path = node.moduleSpecifier
  if (path && ts.isStringLiteral(path) && path.text.startsWith('.')) return path.text
}

function findCycles(graph: Map<string, Set<string>>, issues: string[]) {
  const done = new Set<string>()
  const active = new Set<string>()
  function visit(file: string) {
    if (done.has(file)) return
    if (active.has(file)) {
      const chain = [...active]
      issues.push('循环依赖 ' + [...chain.slice(chain.indexOf(file)), file].join(' → '))
      return
    }
    active.add(file)
    for (const next of graph.get(file) ?? []) visit(next)
    active.delete(file)
    done.add(file)
  }
  for (const file of graph.keys()) visit(file)
}

export function architectureIssues(files: ReadonlyMap<string, string>): string[] {
  const issues: string[] = []
  const graph = new Map<string, Set<string>>()
  const bodies = new Map<string, { file: string; line: number }[]>()
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })

  for (const [file, text] of files) {
    const lines = text.split(/\r?\n/).length - Number(text.endsWith('\n'))
    const limit = exceptions.get(file) ?? normalLimit
    if (lines > limit) issues.push(file + ' 超过行数上限 ' + lines + ' / ' + limit)

    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    const line = (node: ts.Node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1
    const imports = new Set<string>()
    graph.set(file, imports)
    for (const statement of tree.statements) {
      const spec = valueSpecifier(statement)
      if (!spec) continue
      const path = posix.join(posix.dirname(file), spec)
      const target = [path, path.replace(/\.([cm]?)jsx?$/, '.$1ts'), path.replace(/\.jsx?$/, '.tsx'),
        path + '.ts', path + '.tsx', path + '/index.ts', path + '/index.tsx'].find(key => files.has(key))
      if (target) imports.add(target)
      else if (/\.[cm]?[jt]sx?$/.test(spec)) issues.push(file + ' 找不到源码 ' + spec)
    }

    function checkStates(values: string[], node: ts.Node) {
      const owner = owners.get(stateKey(values))
      if (owner && (file !== owner.file || declarationName(node) !== owner.name)) {
        issues.push(file + ':' + line(node) + ' 重复终态清单，请复用 ' + owner.name + ' 或 terminal-status.ts')
      }
    }

    function visit(node: ts.Node) {
      if (ts.isArrayLiteralExpression(node)) {
        const elements = [...node.elements]
        if (elements.every(ts.isStringLiteral)) checkStates(elements.map(item => item.text), node)
      }
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
        for (const match of node.text.matchAll(/(?:'[\w]+'\s*,\s*){3,}'[\w]+'/g)) {
          checkStates(match[0].match(/\w+/g) ?? [], node)
        }
      }
      if (ts.isFunctionLike(node) && 'body' in node && node.body && node.body.end - node.body.pos > 90) {
        const body = printer.printNode(ts.EmitHint.Unspecified, node.body, tree)
        if (body.length >= 175) {
          const digest = createHash('sha256').update(body).digest('hex')
          const rows = bodies.get(digest) ?? []
          rows.push({ file, line: line(node) })
          bodies.set(digest, rows)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(tree)
  }
  findCycles(graph, issues)
  for (const [digest, rows] of bodies) {
    if (rows.length < 2) continue
    const paths = new Set(rows.map(row => row.file))
    if (paths.size < 2) continue
    if (digest === pageBodyHash && rows.length === paths.size && rows.every(row => pageCallbacks.has(row.file))) continue
    issues.push('跨文件重复函数体 ' + rows.map(row => row.file + ':' + row.line).join('、'))
  }
  return issues
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const files = new Map<string, string>()
  for (const name of readdirSync('src', { recursive: true, encoding: 'utf8' }).sort()) {
    if (/\.[cm]?tsx?$/.test(name)) files.set('src/' + name.replaceAll('\\', '/'), readFileSync(join('src', name), 'utf8'))
  }
  if (!files.size) throw new Error('src 中找不到 TypeScript 源码')
  const issues = architectureIssues(files)
  if (issues.length) {
    console.error(issues.join('\n'))
    process.exitCode = 1
  } else console.log('结构检查通过，共 ' + files.size + ' 个文件')
}
