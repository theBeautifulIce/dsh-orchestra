import type { Context } from '@deepseek-ai/cordis'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { roleBusinessTools, type LocalRoleOptions, type RoleChoice } from '../core/role-options.ts'
import { PUBLIC_READ_TOOL } from './public-read.ts'

export const isLocalRoleReadTool = (id: string) => roleBusinessTools.has(id)

/** Read the default host preset and, when selected, its authorized workspace's skill metadata. Never borrow an agent session. */
export async function discoverLocalRoleOptions(ctx: Context, signal: AbortSignal, cwd?: string): Promise<LocalRoleOptions> {
  signal.throwIfAborted()
  const tools = ctx.get('tools') as Context['tools'] | undefined
  if (!tools?.get) return {tools: [], skills: []}
  const skills = ctx.get('skills') as Context['skills'] | undefined
  const presets = ctx.get('agentPresets') as Context['agentPresets'] | undefined
  let preset: ({ key: ScopeKey } & AsyncDisposable) | undefined
  try {
    if (presets?.acquireScope) {
      try { preset = await presets.acquireScope() } catch { signal.throwIfAborted(); return {tools: [], skills: []} }
    }
    signal.throwIfAborted()
    const scope = preset?.key
    let availableSkills: RoleChoice[] = []
    if (tools.get('skill', scope) && skills?.list) {
      try {
        const entries = await skills.list({ scope, signal, cwd })
        availableSkills = entries.flatMap(skill => {
          const projectSkill = skill.source === 'project-dsh' || skill.source === 'project-agents'
          return skill.invocation.modelInvocable && (cwd !== undefined || !projectSkill)
            ? [{ id:skill.name, label:skill.name === 'aihot' ? 'AI HOT' : skill.name,
              description:skill.description.slice(0,120), source:projectSkill ? '项目技能' : '本机技能' }]
            : []
        })
      } catch { signal.throwIfAborted() }
    }
    signal.throwIfAborted()
    const aihot = availableSkills.some(skill => skill.id === 'aihot')
    return {
      tools: [...roleBusinessTools.values()].filter(({id}) => id === PUBLIC_READ_TOOL ? aihot : Boolean(tools.get(id, scope))),
      skills: availableSkills,
    }
  } finally {
    await preset?.[Symbol.asyncDispose]()
  }
}
