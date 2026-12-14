import type { MemoryItemInput } from '../../core/memory-canonical.ts'
import type { Db } from '../../infra/sqlite/driver.ts'

export type ItemRow = {
  item_id: string
  batch_id: string
  client_key: string
  action: 'create' | 'update'
  target_id: string | null
  layer: 'L2' | 'L4' | 'L5' | 'L6'
  title: string
  content: string
  tags_json: string | null
  questions_json: string | null
  key: string | null
  importance: number | null
  ttl_days: number | null
  quote: string | null
  reason: string | null
  content_hash: string
  approved_content_hash: string | null
  status: string
  verdict: string | null
  confidence: number | null
  judge_reason: string | null
  applied_item_id: string | null
}

export function loadItems(db: Db, batchId: string): ItemRow[] {
  const rows = db.raw
    .prepare(
      'SELECT item_id, batch_id, client_key, action, target_id, layer, title, content, tags_json, questions_json,' +
        ' key, importance, ttl_days, quote, reason, content_hash, approved_content_hash, status, verdict,' +
        ' confidence, judge_reason, applied_item_id FROM memory_items WHERE batch_id = ? ORDER BY client_key',
    )
    .all(batchId)
  return rows as unknown as ItemRow[]
}

function parseJsonArray(text: string | null): string[] {
  if (!text) return []
  try {
    const parsed: unknown = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((value): value is string => typeof value === 'string')
  } catch {
    return []
  }
}

/** 审批展示、摘要复算和受控写入使用同一字段映射，保留旧空值与数组语义。 */
export function toMemoryItemInput(row: ItemRow): MemoryItemInput {
  return {
    client_key: row.client_key,
    action: row.action,
    target_id: row.target_id,
    layer: row.layer,
    title: row.title,
    content: row.content,
    tags: parseJsonArray(row.tags_json),
    questions: parseJsonArray(row.questions_json),
    key: row.key,
    importance: row.importance,
    ttl_days: row.ttl_days,
    quote: row.quote ?? '',
    reason: row.reason ?? '',
  }
}
