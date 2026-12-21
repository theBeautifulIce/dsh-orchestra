import { createRoleChat, roleChatInstructions } from './fixed-role-chat.ts'
import { createTeamCommands, teamInstructions } from './role-team-chat.ts'

type RoleContext = Parameters<ReturnType<typeof createRoleChat>>[1]
type TeamContext = Parameters<ReturnType<typeof createTeamCommands>>[1]
type Context = Omit<RoleContext, 'complete'> & Pick<TeamContext, 'workspaces' | 'origins'> & {
  complete: (input: unknown, check: () => void, instructions: string) => Promise<unknown>
}

export function isManagementAction(action: unknown): action is string {
  return action === 'role-chat' || action === 'role-chat-apply' ||
    (typeof action === 'string' && action.startsWith('team-'))
}

/** Session state belongs to one active profile engine, never to a workspace or an open tab. */
export function createRoleManagement() {
  const role = createRoleChat()
  const team = createTeamCommands()
  return (raw: { action: string }, ctx: Context) => {
    if (raw.action.startsWith('team-')) return team(raw, {
      ...ctx,
      complete: async (input, check) => {
        await ctx.models()
        return ctx.complete(input, check, teamInstructions)
      },
    })
    return role(raw, { ...ctx, complete: (input, check) => ctx.complete(input, check, roleChatInstructions) })
  }
}
