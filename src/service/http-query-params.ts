import { OrchError } from '../core/errors.ts'

export function intParam(url: URL, name: string, fallback: number): number {
  const raw = url.searchParams.get(name)
  if (raw === null) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0) throw new OrchError('PAYLOAD_SCHEMA_INVALID', '查询参数不合法', { name, value: raw })
  return n
}

export function stringParam(url: URL, name: string, maxLength = 256): string | undefined {
  const value = url.searchParams.get(name)
  if (value === null) return undefined
  if (value.length > maxLength) throw new OrchError('RANGE_TOO_LARGE', '查询参数太长', { name, limit: maxLength })
  return value
}

export function nodeListParams(url: URL) {
  return {
    limit: Math.min(intParam(url, 'limit', 100), 200),
    cursor: stringParam(url, 'cursor', 512),
    only: stringParam(url, 'only', 32) === 'attention' ? 'attention' as const : undefined,
  }
}
