import { AI_HOT_ROLE_TOOL } from './role-options.ts'
import type { EffectiveRole } from './fixed-role.ts'

/** These are registered commands, not a request to execute them. */
export function workflowCommands(allow: readonly string[] = [], deny: readonly string[] = []) {
  const blocked = new Set(deny)
  return [...new Set(allow.filter(command => !blocked.has(command)))]
}

type RoleRequirements = {
  commands: readonly string[]
  selected?: readonly string[]
  restricted: boolean
  noWorkspaceRead: boolean
  embeddedSkills?: readonly string[]
  attachmentAvailable?: boolean
  development: boolean
  allowsIndependent: boolean
}

type RoleCapabilities = Pick<EffectiveRole,'tools'|'mcp'|'endpoint'|'skills'> & {
  template: Pick<EffectiveRole['template'],'require_attachment'>
}

/** Immutable checks can be repeated for a whole approved plan, including completed steps. */
export function rolePlanIneligibility(role: RoleCapabilities, step: RoleRequirements): string | undefined {
  if (step.development) return '受控研发步骤需要原研发执行身份'
  if (role.endpoint === 'independent' && !step.allowsIndependent) return '独立执行端仅支持只读智能体步骤'
  if ([...role.tools,...role.mcp].some(genericRoleTool)) return '固定角色仅可使用项目限域的业务工具'
  if (role.template.require_attachment && step.attachmentAvailable === false) return '本步骤无法交付角色要求的正式附件'
  if (step.selected?.some(name => !step.commands.includes(name))) return '步骤选用了流程未授权的固定命令'
  if (step.commands.some(name => !role.tools.includes(name))) return '步骤固定命令超出角色工具授权'
  if (step.restricted && step.commands.length) return '任务访问约束禁止未核验的固定执行命令'
  if (step.restricted && role.tools.includes(AI_HOT_ROLE_TOOL)) return '本步骤的访问限制不允许查找 AI HOT 技能'
}

/** Admission checks current grants for a new run. During execution each node
 * checks its own live grants in readyRole, before it receives a session. */
export function roleIneligibility(role: RoleCapabilities, step: RoleRequirements): string | undefined {
  const issue = rolePlanIneligibility(role, step)
  if (issue) return issue
  if (step.noWorkspaceRead && role.endpoint === 'local' && role.skills.some(id => !step.embeddedSkills?.includes(id))) {
    return '本步骤的访问限制不允许读取本机技能'
  }
}

export function genericRoleTool(name:string){
  return ['run_code','bash','shell','terminal','read','write','edit','glob','grep','read_image','skill','search_context','list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'].includes(name)
    || name.startsWith('memory_') || name.startsWith('mcp__fstools__') || name.startsWith('mcp_connector_')
}
