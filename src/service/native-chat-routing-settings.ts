import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { OrchError } from '../core/errors.ts'
import { openDb } from '../infra/sqlite/driver.ts'

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const viewSchema = z.strictObject({ enabled: z.boolean(), revision })
export const nativeChatRoutingUpdate = z.strictObject({ enabled: z.boolean(), expected_revision: revision })
const defaults = { enabled: false, revision: 0 }
const key = 'native_chat_auto_route'

export type NativeChatRoutingView = z.infer<typeof viewSchema>

export function createNativeChatRoutingSettings(profileDir: string) {
  if (!isAbsolute(profileDir)) throw new Error('DSH profile directory must be absolute')
  const file = join(profileDir, 'orchestra', 'chat-settings.sqlite')

  function decode(row: { value: string } | undefined) {
    const historical = row ? viewSchema.parse(JSON.parse(row.value)) : defaults
    return { enabled: false, revision: historical.revision }
  }

  function read(): NativeChatRoutingView {
    try {
      if (!statSync(profileDir).isDirectory()) throw new Error('DSH profile is not a directory')
      try { statSync(file) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...defaults }
        throw error
      }
      const db = openDb(file, { readonly: true, busyTimeoutMs: 100 })
      try {
        return decode(db.raw.prepare('SELECT value FROM service_meta WHERE key = ?').get(key) as { value: string } | undefined)
      } finally { db.raw.close() }
    } catch {
      throw new OrchError('SERVICE_UNAVAILABLE', '无法读取自动接管设置')
    }
  }

  // Compatibility read only. Keep the original value and held-draft records on disk.
  // No active code can re-enable the retired intake or mutate its checkpoints.
  return { read }
}
