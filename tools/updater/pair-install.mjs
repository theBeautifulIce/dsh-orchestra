import { spawnSync } from 'node:child_process'
import { commandSpec } from './update-dsh-orchestra.mjs'

const [dsh, orchestra, immunity] = process.argv.slice(2)
if (!dsh || !orchestra || !immunity) throw new Error('Expected the Desktop CLI and both release archives')
const spec = commandSpec(dsh, ['plugin','--profile','desktop','add',orchestra,immunity])
const child = spawnSync(spec.file,spec.args,{stdio:'inherit',windowsHide:true,windowsVerbatimArguments:spec.windowsVerbatimArguments})
if (child.error) throw child.error
process.exitCode=child.status??1
