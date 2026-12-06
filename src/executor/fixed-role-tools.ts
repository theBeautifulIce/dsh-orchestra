import type { Context } from '@deepseek-ai/cordis'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import { PUBLIC_READ_TOOL } from './public-read.ts'

/** Purpose-bound business reads. Execution still checks the original session's tools and permissions. */
const businessReads = new Map([
  [PUBLIC_READ_TOOL, 'AI HOT · 查询当天资讯、热点和日报'],
  ['bili_search', 'B 站 · 按关键词搜索视频'],
  ['bili_hot', 'B 站 · 查看综合热门视频'],
  ['bili_rank', 'B 站 · 查看分区排行榜'],
  ['bili_video', 'B 站 · 查看视频详情'],
  ['bili_article', 'B 站 · 查看专栏文章'],
  ['bili_comments', 'B 站 · 查看评论'],
  ['bili_dynamic', 'B 站 · 查看动态'],
  ['bili_feed', 'B 站 · 查看动态列表'],
])

export type LocalRoleTool = { id: string; label: string }
export const isLocalRoleReadTool = (id: string) => businessReads.has(id)

/** Read the default host preset and, when selected, its authorized workspace's skill metadata. Never borrow an agent session. */
export async function discoverLocalRoleTools(ctx: Context, signal: AbortSignal, cwd?: string): Promise<LocalRoleTool[]> {
  signal.throwIfAborted()
  const tools = ctx.get('tools') as Context['tools'] | undefined
  if (!tools?.get) return []
  const skills = ctx.get('skills') as Context['skills'] | undefined
  const presets = ctx.get('agentPresets') as Context['agentPresets'] | undefined
  let preset: ({ key: ScopeKey } & AsyncDisposable) | undefined
  try {
    if (presets?.acquireScope) {
      try { preset = await presets.acquireScope() } catch { signal.throwIfAborted(); return [] }
    }
    signal.throwIfAborted()
    const scope = preset?.key
    let aihot = false
    if (tools.get('skill', scope) && skills?.list) {
      try {
        const entries = await skills.list({ scope, signal, cwd })
        aihot = entries.some(skill => skill.name === 'aihot' && skill.invocation.modelInvocable
          && (cwd !== undefined || skill.source !== 'project-dsh' && skill.source !== 'project-agents'))
      } catch { signal.throwIfAborted() }
    }
    signal.throwIfAborted()
    return [...businessReads].filter(([id]) => id === PUBLIC_READ_TOOL ? aihot : Boolean(tools.get(id, scope)))
      .map(([id, label]) => ({ id, label }))
  } finally {
    await preset?.[Symbol.asyncDispose]()
  }
}
