import { spawnSync } from 'node:child_process'
import { commandSpec } from './update-dsh-orchestra.mjs'

const [dsh, orchestra, immunity, ...links] = process.argv.slice(2)
const plugins = new Set(['dsh-orchestra', 'dsh-memory-plugin'])
if (!dsh || !orchestra || !immunity || links.some(name => !plugins.has(name)) || new Set(links).size !== links.length) {
  throw new Error('Expected the Desktop CLI, two release archives and verified linked plugin names')
}
function pnpm(args) {
  const spec = commandSpec(dsh, ['plugin', '--profile', 'desktop', ...args])
  const child = spawnSync(spec.file, spec.args, { stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: spec.windowsVerbatimArguments })
  if (child.error) throw child.error
  if (child.status !== 0) process.exit(child.status ?? 1)
}
// pnpm can keep an old link resolution even after it sets the new file specifier.
// Remove just the verified direct links. DSH reconciles enabled bundles after each command,
// so pnpm must also install the remaining bundles into the transaction's fresh node_modules.
if (links.length) pnpm(['remove', ...links, '--config.ignore-scripts=true'])
pnpm(['add', orchestra, immunity])
