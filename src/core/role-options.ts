import type { EffectiveRole } from './fixed-role.ts'

export const ROLE_CAPABILITY_FIELDS = ['tools', 'skills', 'plugins', 'mcp'] as const
export type RoleCapabilityField = typeof ROLE_CAPABILITY_FIELDS[number]
export type RoleChoice = { id: string; label: string; source?: string; description?: string }
export type ProjectRoleOptions = Partial<Record<RoleCapabilityField, string[]>> & { paired?: boolean }
export type LocalRoleOptions = {
  tools: RoleChoice[]
  skills: RoleChoice[]
}
export type RoleOptions = {
  models: RoleChoice[]
  projects: Record<string, ProjectRoleOptions>
  scope_project: string | null
  local_tools: RoleChoice[]
  local_skills: RoleChoice[]
  project_catalog_error?: string
}

export const AI_HOT_ROLE_TOOL = 'orchestra_public_read'
const biliReads = [
  ['bili_search', '按关键词搜索视频'], ['bili_hot', '查看综合热门视频'],
  ['bili_rank', '查看分区排行榜'], ['bili_video', '查看视频详情'],
  ['bili_article', '查看专栏文章'], ['bili_comments', '查看评论'],
  ['bili_dynamic', '查看动态'], ['bili_feed', '查看动态列表'],
] as const

// The DSH tools API does not return owning plugin IDs. Only label the
// registrations whose origins Orchestra knows; keep other entries explicit.
export const roleBusinessTools: ReadonlyMap<string, RoleChoice> = new Map([
  [AI_HOT_ROLE_TOOL, { id: AI_HOT_ROLE_TOOL, label: '查询资讯、热点和日报', source: 'AI HOT 技能' }],
  ...biliReads.map(([id, label]): [string, RoleChoice] => [id, { id, label, source: 'B 站插件' }]),
])
const dshTools = new Map([
  ['read', '读取文件'], ['read_image', '读取图片'], ['write', '写入文件'], ['edit', '编辑文件'],
  ['glob', '匹配文件名'], ['grep', '搜索文件内容'], ['skill', '加载技能'],
  ['search_context', '搜索会话上下文'], ['run_code', '运行代码'],
  ['list_mcp_resources', '列出 MCP 资源'], ['list_mcp_resource_templates', '列出 MCP 资源模板'],
  ['read_mcp_resource', '读取 MCP 资源'],
])

export function roleToolChoice(id: string, label = id, source = '来源未核验'): RoleChoice {
  const known = roleBusinessTools.get(id)
  if (known) return known
  const builtin = dshTools.get(id)
  return builtin ? { id, label: builtin, source: 'DSH 内置工具' } : { id, label, source }
}

/** A role's default choice must be available in all of its selected projects. */
export function roleCapabilityChoices(
  options: RoleOptions, key: RoleCapabilityField, scope: string,
  projects: readonly string[], endpoint: EffectiveRole['endpoint'],
): RoleChoice[] {
  if ((options.scope_project ?? '') !== scope) return []
  const applicable = scope ? [scope] : projects.length ? projects : Object.keys(options.projects)
  const decoded = (id: string) => key === 'tools' ? roleToolChoice(id, id, '已授权的项目工具')
    : { id, label: id, source: key === 'mcp' ? '已授权的 MCP 工具' : undefined }
  const choices = new Map((options.projects[applicable[0] ?? '']?.[key] ?? [])
    .filter(id => applicable.every(project => options.projects[project]?.[key]?.includes(id)))
    .map(id => [id, decoded(id)]))
  if (endpoint === 'local' && (key === 'tools' || key === 'skills')) {
    const local = key === 'tools' ? options.local_tools : options.local_skills
    for (const option of local ?? []) choices.set(option.id, key === 'tools'
      ? { ...roleToolChoice(option.id), ...option } : option)
  }
  return [...choices.values()]
}
