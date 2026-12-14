import { expect, it, vi } from 'vitest'
import { ApiError, createApiClient } from '../../src/client/api/client.ts'
import { isAmbiguous, recoverResult } from '../../src/client/api/operation-receipt.ts'

it.each([
  ['applied', '{"result":false}', false],
  ['applied', '{"result":0}', 0],
  ['applied', '{"old":1}', { old: 1 }],
  ['running', '{"result":true}', null],
  ['rejected', '{"result":true}', null],
  ['applied', 'invalid', null],
  ['applied', null, null],
] as const)('只读取原操作，兼容状态 %s 和回执 %s', async (status, receipt_json, expected) => {
  const fetcher = vi.fn(async () => Response.json({
    ok: true, schema_version: 1, as_of_seq: 1, data: { status, receipt_json },
  }))
  const client = createApiClient('http://localhost', fetcher)
  const get = vi.spyOn(client, 'get')
  expect(await recoverResult(client, 'original')).toEqual(expected)
  expect(get).toHaveBeenCalledWith('/v1/operations/get', { operation_id: 'original' })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('明确的拒绝和非接口错误不能当作结果未知', () => {
  expect(isAmbiguous(new ApiError('OPERATION_TIMEOUT', '', true))).toBe(true)
  expect(isAmbiguous(new ApiError('FORBIDDEN', '', false))).toBe(false)
  expect(isAmbiguous(new Error('OPERATION_TIMEOUT'))).toBe(false)
})
