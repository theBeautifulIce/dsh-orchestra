import {test} from 'node:test'
import assert from 'node:assert/strict'
import {taskAccess,restrictedTaskToolReason} from '../../src/core/task-access.ts'
import {developmentConstraintConflict} from '../../src/core/development-access.ts'
const contract=(...kinds)=>({constraints:kinds.map(kind=>({kind}))})
test('no external tools is a restrictive capability, denies even trusted file-free tools and opaque execution; does not change model infrastructure',()=>{
 const access=taskAccess(contract('no_external_tools'))
 assert.deepEqual([access.noExternalTools,access.noNetwork,access.noWorkspaceRead,access.noWorkspaceWrite,access.restricted,access.noOpaqueCode],[true,true,true,true,true,true])
 for(const trusted of [false,true])assert.match(restrictedTaskToolReason(contract('no_external_tools'),trusted),/外部工具或服务/)
 assert.equal(taskAccess(contract('no_external_tools')).noExtraAgents,false)
 assert.equal(taskAccess(contract('no_external_tools','no_extra_agents')).noExtraAgents,true)
 assert.equal(taskAccess(contract('no_workspace_files')).noWorkspaceRead,false)
 assert.equal(restrictedTaskToolReason(contract('no_workspace_read'),true),undefined)
 assert.equal(developmentConstraintConflict({kind:'no_external_tools',quote:'不调用外部工具或服务'},{max_repair_rounds:0,repair_files:[]}), 'conflict')
})
