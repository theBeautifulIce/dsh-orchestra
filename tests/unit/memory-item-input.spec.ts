import { expect, it } from 'vitest'
import { contentHash, proposalHash, type MemoryItemInput } from '../../src/core/memory-canonical.ts'
import { toMemoryItemInput, type ItemRow } from '../../src/service/commands/memory-items.ts'

const stored: ItemRow = {
  item_id: 'item', batch_id: 'batch', client_key: '甲', action: 'create', target_id: null,
  layer: 'L4', title: '标题', content: '内容 🌱', key: null, importance: 0, ttl_days: null,
  tags_json: '["乙",1,"甲","乙"]', questions_json: '["第二个",null,"第一个"]', quote: null, reason: null,
  content_hash: 'old', approved_content_hash: null, status: 'proposed', verdict: null,
  confidence: null, judge_reason: null, applied_item_id: null,
}

it('历史条目转换保留顺序与空值，内容和批准提案的摘要与原输入相同', () => {
  const original: MemoryItemInput = {
    client_key: '甲', action: 'create', target_id: null, layer: 'L4', title: '标题', content: '内容 🌱',
    key: null, importance: 0, ttl_days: null, tags: ['乙', '甲', '乙'], questions: ['第二个', '第一个'],
    quote: '', reason: '',
  }
  const item = toMemoryItemInput(stored)
  expect(item).toEqual(original)
  expect(contentHash(item)).toBe(contentHash(original))
  expect(proposalHash([item])).toBe(proposalHash([original]))
})

it.each([null, '', '{bad', '{"a":1}'])('历史可选数组 %s 沿用空数组，不改写存储值', value => {
  const row = { ...stored, tags_json: value, questions_json: value }
  expect(toMemoryItemInput(row)).toMatchObject({ tags: [], questions: [] })
  expect(row.tags_json).toBe(value)
})
