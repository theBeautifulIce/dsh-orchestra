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
  development: boolean
  allowsIndependent: boolean
}

/** Shared by planning, restart inspection, admission and live host preflight.
 * The host must additionally check the active project's grants and availability. */
export function roleIneligibility(role: Pick<EffectiveRole,'tools'|'mcp'|'endpoint'>, step: RoleRequirements): string | undefined {
  if (step.development) return '受控研发步骤需要原研发执行身份'
  if (role.endpoint === 'independent' && !step.allowsIndependent) return '独立执行端仅支持只读智能体步骤'
  if ([...role.tools,...role.mcp].some(genericRoleTool)) return '固定角色仅可使用项目限域的业务工具'
  if (step.selected?.some(name => !step.commands.includes(name))) return '步骤选用了流程未授权的固定命令'
  if (step.commands.some(name => !role.tools.includes(name))) return '步骤固定命令超出角色工具授权'
  if (step.restricted && step.commands.length) return '任务访问约束禁止未核验的固定执行命令'
  if (step.restricted && role.tools.includes(AI_HOT_ROLE_TOOL)) return '本步骤的访问限制不允许查找 AI HOT 技能'
}

export function genericRoleTool(name:string){
  return ['run_code','bash','shell','terminal','read','write','edit','glob','grep','read_image','skill','search_context','list_mcp_resources','list_mcp_resource_templates','read_mcp_resource'].includes(name)
    || name.startsWith('memory_') || name.startsWith('mcp__fstools__') || name.startsWith('mcp_connector_')
}
